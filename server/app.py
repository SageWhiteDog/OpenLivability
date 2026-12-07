#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
栖居浙里 (OpenLivability) Backend Server v3.
- Python stdlib ThreadingHTTPServer + httpx
- Reads zj_livability.json, hz_deep.json & zj_city_rental.json (all 11 cities, unified WGS-84)
- Auto-loads DEEPSEEK_*, AMAP_* from api_keys.txt and BEIKE_* from .env.local (never logs or leaks secrets)
- Exposes /api/amap/boot.js + /_AMapService/{v3,v4,v5}/* reverse proxy injecting jscode server-side
- Exposes persistent cache /api/amap/cache (data/amap_enrichment_cache.json)
- Exposes non-blocking read-only /api/beike/hz-snapshot bridge for parallel WorkBuddy capture
- Exposes native JSON-RPC 2.0 MCP endpoint POST /api/mcp (delegating to server/mcp_server.py)
"""

from __future__ import annotations

import json
import math
import mimetypes
import os
import re
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, parse_qsl, unquote, urlencode, urlparse

import httpx

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

mimetypes.add_type("text/javascript", ".mjs")

BASE_DIR = os.path.dirname(CURRENT_DIR)
DATA_PUBLIC_DIR = os.path.join(BASE_DIR, "webapp", "public", "data")
DIST_DIR = os.path.join(BASE_DIR, "webapp", "dist")
GLOBAL_KEY_FILE = os.environ.get("OPENLIVABILITY_KEY_FILE") or os.path.join(os.path.dirname(BASE_DIR), "api_keys.txt")
LOCAL_ENV_FILE = os.path.join(BASE_DIR, ".env.local")
BEIKE_CACHE_FILE = os.path.join(BASE_DIR, "data", "beike_snapshot_cache.json")
BEIKE_HZ_SNAPSHOT_FILE = os.path.join(BASE_DIR, "data", "beike_hz_rental_snapshot.json")
AMAP_CACHE_FILE = os.path.join(BASE_DIR, "data", "amap_enrichment_cache.json")

_PI = 3.1415926535897932384626
_A = 6378245.0
_EE = 0.00669342162296594323

_AMAP_SUBPATH_RE = re.compile(r"^/(v3|v4|v5)/[A-Za-z0-9/_-]+$")
_AMAP_CACHE_LOCK = threading.Lock()


def _out_of_china(lng: float, lat: float) -> bool:
    return not (72.004 <= lng <= 137.8347 and 0.8293 <= lat <= 55.8271)


def _transform_lat(x: float, y: float) -> float:
    ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * _PI) + 20.0 * math.sin(2.0 * x * _PI)) * 2.0 / 3.0
    ret += (20.0 * math.sin(y * _PI) + 40.0 * math.sin(y / 3.0 * _PI)) * 2.0 / 3.0
    ret += (160.0 * math.sin(y / 12.0 * _PI) + 320.0 * math.sin(y * _PI / 30.0)) * 2.0 / 3.0
    return ret


def _transform_lng(x: float, y: float) -> float:
    ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * _PI) + 20.0 * math.sin(2.0 * x * _PI)) * 2.0 / 3.0
    ret += (20.0 * math.sin(x * _PI) + 40.0 * math.sin(x / 3.0 * _PI)) * 2.0 / 3.0
    ret += (150.0 * math.sin(x / 12.0 * _PI) + 300.0 * math.sin(x / 30.0 * _PI)) * 2.0 / 3.0
    return ret


def wgs84_to_gcj02(lng: float, lat: float) -> tuple[float, float]:
    """WGS-84 -> GCJ-02."""
    if _out_of_china(lng, lat):
        return lng, lat
    dlat = _transform_lat(lng - 105.0, lat - 35.0)
    dlng = _transform_lng(lng - 105.0, lat - 35.0)
    radlat = lat / 180.0 * _PI
    magic = math.sin(radlat)
    magic = 1 - _EE * magic * magic
    sqrtmagic = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((_A * (1 - _EE)) / (magic * sqrtmagic) * _PI)
    dlng = (dlng * 180.0) / (_A / sqrtmagic * math.cos(radlat) * _PI)
    return round(lng + dlng, 6), round(lat + dlat, 6)


def gcj02_to_wgs84(lng: float, lat: float, iterations: int = 3) -> tuple[float, float]:
    """GCJ-02 -> WGS-84."""
    if _out_of_china(lng, lat):
        return lng, lat
    w_lng, w_lat = lng, lat
    for _ in range(iterations):
        g_lng, g_lat = wgs84_to_gcj02(w_lng, w_lat)
        w_lng += lng - g_lng
        w_lat += lat - g_lat
    return round(w_lng, 6), round(w_lat, 6)


def _parse_env_file(path: str, target: dict[str, str]):
    if not os.path.exists(path):
        return
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            val = v.strip().strip('"').strip("'")
            if val:
                target[k.strip()] = val


def load_api_configs() -> dict[str, str]:
    cfg: dict[str, str] = {}
    _parse_env_file(GLOBAL_KEY_FILE, cfg)
    _parse_env_file(LOCAL_ENV_FILE, cfg)

    api_key = os.environ.get("DEEPSEEK_API_KEY") or cfg.get("DEEPSEEK_API_KEY", "")
    base_url = os.environ.get("DEEPSEEK_BASE_URL") or cfg.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com")
    base_url = base_url.rstrip("/")
    if not base_url.endswith("/v1") and not base_url.endswith("/chat/completions"):
        endpoint = f"{base_url}/v1/chat/completions"
    elif base_url.endswith("/v1"):
        endpoint = f"{base_url}/chat/completions"
    else:
        endpoint = base_url

    return {
        "deepseek_api_key": api_key,
        "deepseek_endpoint": endpoint,
        "beike_key": os.environ.get("BEIKE_APP_KEY") or cfg.get("BEIKE_APP_KEY", ""),
        "beike_secret": os.environ.get("BEIKE_APP_SECRET") or cfg.get("BEIKE_APP_SECRET", ""),
        "amap_js_key": os.environ.get("AMAP_JS_KEY") or cfg.get("AMAP_JS_KEY", ""),
        "amap_security_code": os.environ.get("AMAP_SECURITY_CODE") or cfg.get("AMAP_SECURITY_CODE", ""),
        "amap_web_key": os.environ.get("AMAP_WEB_KEY") or cfg.get("AMAP_WEB_KEY", ""),
        "amap_web_secret": os.environ.get("AMAP_WEB_SECRET") or cfg.get("AMAP_WEB_SECRET", ""),
    }


_API_CFG = load_api_configs()
DEEPSEEK_API_KEY = _API_CFG["deepseek_api_key"]
DEEPSEEK_ENDPOINT = _API_CFG["deepseek_endpoint"]
BEIKE_APP_KEY = _API_CFG["beike_key"]
BEIKE_APP_SECRET = _API_CFG["beike_secret"]
AMAP_JS_KEY = _API_CFG["amap_js_key"]
AMAP_SECURITY_CODE = _API_CFG["amap_security_code"]
AMAP_WEB_KEY = _API_CFG["amap_web_key"]
AMAP_WEB_SECRET = _API_CFG["amap_web_secret"]


def mask_secret(val: str) -> str:
    if not val:
        return ""
    if len(val) <= 8:
        return val[:2] + "••••"
    return f"{val[:4]}••••{val[-4:]}"


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


class AmapCacheStore:
    """Thread-safe persistent JSON cache for coordinate-corrected Amap enrichment results."""

    MAX_ITEMS = 1500

    def __init__(self, path: str):
        self.path = path
        self.data: dict[str, Any] = {}
        self.load()

    def load(self):
        if os.path.exists(self.path):
            try:
                with open(self.path, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                    if isinstance(loaded, dict):
                        self.data = loaded
            except Exception:
                self.data = {}

    def get(self, key: str):
        with _AMAP_CACHE_LOCK:
            if key in self.data:
                return {"hit": True, "data": self.data[key]}
            return {"hit": False}

    def put(self, key: str, value: Any) -> int:
        with _AMAP_CACHE_LOCK:
            if key in self.data:
                del self.data[key]
            self.data[key] = value
            while len(self.data) > self.MAX_ITEMS:
                oldest = next(iter(self.data))
                del self.data[oldest]
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            tmp_path = f"{self.path}.tmp.{os.getpid()}"
            with open(tmp_path, "w", encoding="utf-8") as f:
                json.dump(self.data, f, ensure_ascii=False)
            os.replace(tmp_path, self.path)
            return len(self.data)

    def snapshot_dict(self) -> dict[str, Any]:
        with _AMAP_CACHE_LOCK:
            return dict(self.data)


AMAP_CACHE = AmapCacheStore(AMAP_CACHE_FILE)


class BeikeOpenClient:
    """Official Beike Open Platform (open.ke.com) OAuth2 client with persistent local cache."""

    TOKEN_URL = "https://gw-open.ke.com/oauth/token"
    ASSESS_URL = "https://gw-open.ke.com/api/assessPrice"

    def __init__(self):
        self._access_token = ""
        self._expires_at = 0.0
        self.cache: dict[str, dict] = {}
        self._load_cache()

    def _load_cache(self):
        if os.path.exists(BEIKE_CACHE_FILE):
            try:
                with open(BEIKE_CACHE_FILE, "r", encoding="utf-8") as f:
                    self.cache = json.load(f)
            except Exception:
                self.cache = {}

    def _save_cache(self):
        try:
            with open(BEIKE_CACHE_FILE, "w", encoding="utf-8") as f:
                json.dump(self.cache, f, ensure_ascii=False, indent=2)
        except Exception:
            pass

    def status(self, snapshot_total: int) -> dict:
        return {
            "provider": "贝壳开放平台 (gw-open.ke.com)",
            "oauthEndpoint": self.TOKEN_URL,
            "configuredAppSecret": bool(BEIKE_APP_SECRET),
            "appSecretMask": mask_secret(BEIKE_APP_SECRET),
            "configuredAppKey": bool(BEIKE_APP_KEY),
            "oauthReady": bool(BEIKE_APP_KEY and BEIKE_APP_SECRET),
            "snapshotMode": "全省11城本地2026基准快照已落盘复用",
            "snapshotCompoundsCount": snapshot_total,
            "liveCachedQuotesCount": len(self.cache),
            "note": (
                "OAuth2凭证就绪（若业务接口提示配额为0，默认采用政务签约租售比口径及WorkBuddy快照）"
                if (BEIKE_APP_KEY and BEIKE_APP_SECRET)
                else "当前采用全省11城本地校准快照；选中小区后可直接跳转对应城市贝壳实时房源检索。"
            ),
        }

    def get_access_token(self) -> str:
        if self._access_token and time.time() < self._expires_at - 60:
            return self._access_token
        if not (BEIKE_APP_KEY and BEIKE_APP_SECRET):
            return ""
        with httpx.Client(timeout=10.0) as client:
            resp = client.post(
                self.TOKEN_URL,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                data={
                    "grant_type": "client_credentials",
                    "client_id": BEIKE_APP_KEY,
                    "client_secret": BEIKE_APP_SECRET,
                },
            )
            payload = resp.json()
            if payload.get("code") == 0 and payload.get("data", {}).get("access_token"):
                self._access_token = payload["data"]["access_token"]
                ttl = int(payload["data"].get("expires_in", 3600))
                self._expires_at = time.time() + ttl
                return self._access_token
        return ""

    def assess_property(self, city_name: str, city_code: str, address: str, resblock: str, area: float = 55.0) -> dict:
        cache_key = f"{city_code}:{resblock}"
        if cache_key in self.cache:
            return {"source": "local-cache", "data": self.cache[cache_key]}
        token = self.get_access_token()
        if not token:
            return {"source": "snapshot-only", "error": "缺少BEIKE_APP_KEY，已使用本地城市基准价快照"}
        try:
            with httpx.Client(timeout=12.0) as client:
                resp = client.post(
                    self.ASSESS_URL,
                    headers={
                        "Content-Type": "application/x-www-form-urlencoded",
                        "access_token": token,
                    },
                    data={
                        "assessType": "AUTO_TO_ARTIFICIAL_ASSESS",
                        "standPriceAssessBuildArea": str(area),
                        "standDetailedAddress": address,
                        "standCity": city_name,
                        "cityGbCode": city_code,
                        "standResblock": resblock,
                    },
                )
                data = resp.json()
                if data.get("code") == 0:
                    self.cache[cache_key] = data.get("data", {})
                    self._save_cache()
                    return {"source": "beike-live", "data": self.cache[cache_key]}
                return {"source": "beike-error", "data": data}
        except Exception as exc:
            return {"source": "beike-exception", "error": str(exc)}


BEIKE_CLIENT = BeikeOpenClient()


def infer_compound_housing_meta(c: dict) -> dict:
    """Infer elevator vs walk-up & era metadata transparently from 3D building heights or name signals."""
    if c.get("hasElevator") is not None:
        has_el = bool(c["hasElevator"])
        return {
            "hasElevatorLikely": has_el,
            "elevatorType": c.get("buildingType") or ("电梯住宅" if has_el else "步梯多层"),
            "elevatorBadge": "🛗电梯" if has_el else "🪜步梯",
            "buildYear": c.get("buildYear"),
            "provenance": "贝壳快照实测",
        }
    blds = c.get("buildings") or []
    if blds:
        heights = [float(b.get("h", 0) or 0) for b in blds if b.get("h")]
        max_h = max(heights) if heights else 0.0
        floors = max(1, round(max_h / 3.0)) if max_h > 0 else 0
        if max_h >= 24.0:
            return {
                "hasElevatorLikely": True,
                "elevatorType": "高层电梯",
                "elevatorBadge": "🛗电梯",
                "floorsEst": floors,
                "provenance": f"OSM 3D 最高约{round(max_h)}m(≈{floors}层)",
            }
        if max_h >= 19.0:
            return {
                "hasElevatorLikely": True,
                "elevatorType": "小高层电梯",
                "elevatorBadge": "🛗电梯",
                "floorsEst": floors,
                "provenance": f"OSM 3D 最高约{round(max_h)}m(≈{floors}层)",
            }
        if max_h > 0:
            return {
                "hasElevatorLikely": False,
                "elevatorType": "多层步梯",
                "elevatorBadge": "🪜步梯",
                "floorsEst": floors,
                "provenance": f"OSM 3D 均高≤18m(≈{floors}层)",
            }
    name = c.get("name", "")
    is_modern_name = bool(re.search(r"大厦|时代|国际|天街|华府|中心|悦府|云邸|公寓|花园|公馆|轩|邸|城", name))
    is_old_walkup = bool(re.search(r"新村|弄|坊|家属|宿舍|老街|里$", name)) and not is_modern_name
    if is_old_walkup:
        return {
            "hasElevatorLikely": False,
            "elevatorType": "多层步梯(推测)",
            "elevatorBadge": "🪜步梯?",
            "provenance": "街区名称形态估算(待3D采样)",
        }
    if is_modern_name:
        return {
            "hasElevatorLikely": True,
            "elevatorType": "电梯住宅(推测)",
            "elevatorBadge": "🛗电梯?",
            "provenance": "小区名称形态估算(待3D采样)",
        }
    return {
        "hasElevatorLikely": False,
        "elevatorType": "混合住宅",
        "elevatorBadge": "🏢住宅",
        "provenance": "待进入3D街道实景采样",
    }


class DataStore:
    def __init__(self):
        self.cities = []
        self.counties = {}
        self.city_metros = {}
        self.provincial_pois = {}
        self.work_hubs = []
        self.work_hubs_by_city = {}
        self.metro_edges_by_city = {}
        self.hz_compounds = []
        self.all_compounds = []
        self.malls = []
        self.markets = []
        self.dining_clusters = []
        self.hz_hospitals = []
        self.dataset_catalog = []
        self.reload()

    def reload(self):
        def _read(fn):
            p = os.path.join(DATA_PUBLIC_DIR, fn)
            if os.path.exists(p):
                with open(p, "r", encoding="utf-8") as f:
                    return json.load(f)
            return {}

        zj = _read("zj_livability.json")
        hz = _read("hz_deep.json")
        rt = _read("zj_city_rental.json")
        self.cities = zj.get("cities", [])
        self.counties = zj.get("counties", {})
        self.city_metros = zj.get("cityMetros", {})
        self.provincial_pois = zj.get("provincialPois", {})
        self.dataset_catalog = zj.get("datasetCatalog", [])
        self.hz_hospitals = [
            h for h in self.provincial_pois.get("hospitals", []) if h.get("cityCode") == "330100"
        ]
        self.work_hubs = hz.get("workHubs", [])
        self.hz_compounds = hz.get("compounds", [])
        self.work_hubs_by_city = rt.get("workHubsByCity", {"330100": self.work_hubs})
        self.metro_edges_by_city = rt.get("metroEdgesByCity", {})
        self.malls = rt.get("malls", [])
        self.markets = rt.get("markets", [])
        self.dining_clusters = rt.get("diningClusters", [])

        # Merge hz_deep building footprints & v3_calibrated_rents into unified compounds strictly in memory (read-only)
        hz_blds = {c["id"]: c["buildings"] for c in self.hz_compounds if c.get("buildings")}
        cal = _read("v3_calibrated_rents.json")
        rents_by_id = cal.get("rentsById", {}) if isinstance(cal, dict) else {}
        extra_compounds = cal.get("extraCompounds", []) if isinstance(cal, dict) else []

        raw_compounds = rt.get("compounds", []) or self.hz_compounds
        merged = []
        seen_names = set()
        for c in list(raw_compounds) + list(extra_compounds):
            item = dict(c)
            if not item.get("buildings") and item.get("id") in hz_blds:
                item["buildings"] = hz_blds[item["id"]]
            rinfo = rents_by_id.get(item.get("id"))
            if isinstance(rinfo, dict):
                item["estRent"] = rinfo.get("estRent", item["estRent"])
                item["rentShared"] = rinfo.get("rentShared", item.get("rentShared"))
                item["rent2b"] = rinfo.get("rent2b", item.get("rent2b"))
                if rinfo.get("hasElevator") is not None:
                    item["hasElevator"] = rinfo["hasElevator"]
                if rinfo.get("rentBadge"):
                    item["rentBadge"] = rinfo["rentBadge"]
            if item.get("name"):
                seen_names.add(item["name"])
            merged.append(item)
        self.all_compounds = merged
        self.hz_compounds = [c for c in merged if c.get("cityCode") == "330100"]


STORE = DataStore()

CN_NUM_MAP = {
    "一": "1", "二": "2", "三": "3", "四": "4", "五": "5",
    "六": "6", "七": "7", "八": "8", "九": "9", "十": "10", "十九": "19", "十六": "16",
}

DEST_ALIASES = [
    (["西湖", "湖滨", "龙翔桥"], "330100", {"name": "西湖·湖滨龙翔桥", "lon": 120.1636, "lat": 30.2547}),
    (["灵隐"], "330100", {"name": "灵隐飞来峰景区", "lon": 120.1014, "lat": 30.2407}),
    (["西溪湿地", "西溪公园"], "330100", {"name": "西溪国家湿地公园", "lon": 120.0628, "lat": 30.2678}),
    (["滨江", "网易", "海康", "吉利", "物联网街", "长河"], "330100", "binjiang"),
    (["未来科技城", "阿里", "西溪园区", "淘宝城", "欧美金融城"], "330100", "weilai"),
    (["钱江新城", "市民中心", "来福士", "万象城"], "330100", "qianjiang"),
    (["奥体", "钱江世纪城", "大莲花", "亚运"], "330100", "aoti"),
    (["下沙", "高教园", "金沙湖", "大学城"], "330100", "xiasha"),
    (["运河", "拱宸桥", "拱墅"], "330100", "gongshu"),
    (["武林", "武林广场", "凤起路", "市中心"], "330100", "wulin"),
    (["之江", "转塘", "湘湖"], "330100", "zhijiang"),
    (["天一", "鼓楼", "三江口"], "330200", "nb_tianyi"),
    (["南部商务区", "鄞州万达"], "330200", "nb_south"),
    (["东部新城", "海晏"], "330200", "nb_east"),
    (["五马街", "鹿城"], "330300", "wz_wuma"),
    (["温州南", "娄桥", "瓯海"], "330300", "wz_south"),
    (["国际商贸城", "义乌"], "330700", "jh_yiwu"),
    (["椒江", "市民广场"], "331000", "tz_jiaojiang"),
    (["爱山广场", "吴兴"], "330500", "hu_aishan"),
    (["南湖", "旭辉"], "330400", "jx_nanhu"),
    (["越城", "府山"], "330600", "sx_yuecheng"),
    (["柯桥", "瓜渚湖"], "330600", "sx_keqiao"),
]


def parse_intent(query: str, current_scale: str, active_city_code: str, context: dict | None = None):
    q = query.strip()
    ctx = context or {}

    matched_cities = [c for c in STORE.cities if c["shortName"] in q]
    matched_counties = [co for co in STORE.counties.values() if co["name"][:-1] in q and len(co["name"]) >= 2]

    is_followup = any(
        k in q
        for k in [
            "降", "便宜点", "便宜一点", "贵了", "加点", "高一点", "再", "换成", "换安静", "换个", "只要",
            "只看", "不要步梯", "电梯", "靠西湖", "离西湖", "近地铁", "不换乘", "电瓶车", "骑车", "不坐地铁",
            "夜宵", "外卖", "靠公园", "近一点",
        ]
    ) and not matched_cities and "浙江" not in q and "全省" not in q and "县城" not in q

    prov_keywords = [
        "浙江", "全省", "县城", "旅居", "高铁", "出发", "对比", "康养", "养老", "数字游民", "海边", "慢生活", "森林公园", "水质",
    ]
    rental_keywords = [
        "小区", "租房", "月租", "房租", "合租", "整租", "地铁", "号线", "上班", "通勤",
        "万达", "银泰", "商场", "吃饭", "餐饮", "美食", "逛街", "医院", "滨江", "未来科技城",
        "电梯", "步梯", "西湖", "夜宵", "外卖", "降", "电瓶车", "骑车",
    ]

    is_compare = "对比" in q or (len(matched_cities) + len(matched_counties) >= 2 and "小区" not in q)
    rental_hit = any(k in q for k in rental_keywords) or is_followup
    prov_hit = (any(k in q for k in prov_keywords) and not rental_hit) or is_compare

    target_city = matched_cities[0] if matched_cities else None
    target_county = matched_counties[0] if matched_counties else None
    if not target_city and target_county:
        target_city = next((c for c in STORE.cities if c["code"] == target_county["cityCode"]), None)
    if not target_city and is_followup and ctx.get("targetCityCode"):
        target_city = next((c for c in STORE.cities if c["code"] == ctx["targetCityCode"]), None)
    if not target_county and is_followup and ctx.get("targetAdcode"):
        target_county = STORE.counties.get(ctx["targetAdcode"])

    # Extract metro lines
    q_norm = q
    for cn, dig in CN_NUM_MAP.items():
        q_norm = q_norm.replace(f"{cn}号线", f"{dig}号线")
    metro_lines = []
    for m in re.finditer(r"(\d{1,2})\s*号线", q_norm):
        ln = f"{m.group(1)}号线"
        if ln not in metro_lines:
            metro_lines.append(ln)
    if not metro_lines and is_followup and ctx.get("metroLines") and "不坐地铁" not in q:
        metro_lines = list(ctx["metroLines"])

    # Extract rent budget (handles relative delta like "降500")
    max_rent = ctx.get("maxRent") if is_followup else None
    m_delta_down = re.search(r"(?:降|少|减|便宜)\s*(\d{2,4})", q)
    m_delta_up = re.search(r"(?:加|多|升|提)\s*(\d{2,4})", q)
    m_rent = re.search(r"(\d{3,4})\s*(?:元|块|/月|一月|每月|以内|以下|左右)?", q)
    if m_delta_down:
        delta = int(m_delta_down.group(1))
        base = int(ctx.get("maxRent") or 3200)
        max_rent = max(1200, base - delta)
    elif m_delta_up:
        delta = int(m_delta_up.group(1))
        base = int(ctx.get("maxRent") or 2800)
        max_rent = min(6500, base + delta)
    elif m_rent and any(k in q for k in ["租", "预算", "便宜", "元", "块", "性价比", "以内", "以下"]):
        rv = int(m_rent.group(1))
        if 800 <= rv <= 9500:
            max_rent = rv
    elif any(k in q for k in ["便宜一点", "更便宜", "预算低"]):
        max_rent = max(1400, int((ctx.get("maxRent") or 3000) - 500))
    elif any(k in q for k in ["便宜", "性价比", "低成本", "刚毕业"]):
        max_rent = 2600

    # Extract HSR time constraint
    hsr_origin = "shanghai" if "上海" in q else "hangzhou"
    max_hsr_min = None
    m_hr = re.search(r"(\d+(?:\.\d+)?)\s*(?:小时|h)", q, re.I)
    if m_hr and ("高铁" in q or "动车" in q or "出发" in q):
        max_hsr_min = int(float(m_hr.group(1)) * 60)

    # Match work destination / scenic landmark in any of the 11 cities
    dest = None
    for kws, ccode, hub_ref in DEST_ALIASES:
        if any(k in q for k in kws):
            if isinstance(hub_ref, dict):
                dest = dict(hub_ref)
                if not target_city:
                    target_city = next((c for c in STORE.cities if c["code"] == ccode), None)
            else:
                hub = next((h for h in STORE.work_hubs_by_city.get(ccode, []) if h["id"] == hub_ref), None)
                if hub:
                    dest = {"name": hub["name"], "lon": hub["lon"], "lat": hub["lat"]}
                    if not target_city:
                        target_city = next((c for c in STORE.cities if c["code"] == ccode), None)
            break

    if not dest and "东站" in q:
        dest = {"name": "杭州东站", "lon": 120.2091, "lat": 30.2913}
        if not target_city:
            target_city = next((c for c in STORE.cities if c["code"] == "330100"), None)

    if not dest:
        for ml in STORE.malls:
            if len(ml["name"]) >= 3 and ml["name"] in q:
                dest = {"name": ml["name"], "lon": ml["lon"], "lat": ml["lat"]}
                if not target_city:
                    target_city = next((c for c in STORE.cities if c["code"] == ml["cityCode"]), None)
                break

    for kw in ["浙大一院", "浙一", "浙大二院", "浙二", "邵逸夫", "省中医", "省人民", "市一"]:
        if kw in q and not dest:
            for hp in STORE.hz_hospitals:
                if kw.replace("浙一", "浙大一院").replace("浙二", "浙大二院") in hp["name"]:
                    dest = {"name": hp["name"], "lon": hp["lon"], "lat": hp["lat"]}
                    if not target_city:
                        target_city = next((c for c in STORE.cities if c["code"] == "330100"), None)
                    break
            break

    if not dest and is_followup and ctx.get("destination"):
        dest = ctx["destination"]

    if prov_hit:
        mode = "province"
    elif rental_hit or target_city or target_county or dest or current_scale == "city":
        resolved_city = (target_city["code"] if target_city else active_city_code) or "330100"
        mode = "hangzhou" if resolved_city == "330100" else "city"
    else:
        mode = "province"

    resolved_city_code = (target_city["code"] if target_city else active_city_code) or "330100"
    if not dest and target_county and not is_followup:
        uc = target_county.get("urbanCenter") or target_county["center"]
        dest = {"name": target_county["name"], "lon": uc[0], "lat": uc[1]}

    need_quiet = any(k in q for k in ["安静", "极静", "不吵", "清静", "噪音", "噪声"]) or (is_followup and bool(ctx.get("needQuiet")) and not any(k in q for k in ["热闹", "夜宵", "吃喝"]))
    need_vibrant = any(k in q for k in ["吃", "餐饮", "美食", "商场", "逛街", "商圈", "万达", "银泰", "热闹", "夜宵", "外卖"]) or (is_followup and bool(ctx.get("needVibrant")) and "安静" not in q)
    need_forest = any(k in q for k in ["森林", "公园", "山", "自然", "散步"]) or (is_followup and bool(ctx.get("needForest")))
    only_elevator = any(k in q for k in ["电梯", "次新", "不要步梯", "新一点"]) or (is_followup and bool(ctx.get("onlyElevator")))
    near_metro = any(k in q for k in ["近地铁", "不换乘", "地铁直达", "走路到地铁"])
    ebike_mode = any(k in q for k in ["电瓶车", "骑车", "骑行", "不坐地铁"])

    return {
        "mode": mode,
        "resolvedCityCode": resolved_city_code,
        "metroLines": metro_lines,
        "maxRent": max_rent,
        "needQuiet": need_quiet,
        "needWater": any(k in q for k in ["好水", "水质", "山好水", "空气", "生态"]),
        "needForest": need_forest,
        "needHosp": any(k in q for k in ["医院", "三甲", "医疗", "康养", "养老"]),
        "needVibrant": need_vibrant,
        "needCareer": any(k in q for k in ["工作", "高新", "互联网", "打拼", "创业"]),
        "onlyElevator": only_elevator,
        "nearMetro": near_metro,
        "ebikeMode": ebike_mode,
        "hsrOrigin": hsr_origin,
        "maxHsrMin": max_hsr_min,
        "destination": dest,
        "targetCity": target_city,
        "targetCounty": target_county,
        "mentionedCounties": matched_counties,
        "mentionedCities": matched_cities,
    }


def score_city_compounds(city_code: str, parsed: dict):
    pool = [c for c in STORE.all_compounds if c.get("cityCode") == city_code]
    if not pool:
        pool = STORE.hz_compounds
    if parsed["targetCounty"]:
        sub = [c for c in pool if c.get("adcode") == parsed["targetCounty"]["adcode"]]
        if len(sub) >= 3:
            pool = sub

    dest = parsed["destination"]
    lines = parsed["metroLines"]
    max_rent = parsed["maxRent"]

    def _ok(c, relax=1.0):
        if lines and not any(ln in c.get("metroLines", []) for ln in lines):
            return False
        if max_rent and c["estRent"] > max_rent * (1.0 + (relax - 1.0) * 0.25):
            return False
        if parsed.get("onlyElevator") and relax == 1.0:
            meta = infer_compound_housing_meta(c)
            if not meta["hasElevatorLikely"]:
                return False
        if parsed.get("nearMetro") and c["metroKm"] > (0.95 * relax):
            return False
        if parsed["needHosp"] and c["hospKm"] > 2.4 * relax:
            return False
        if parsed["needForest"] and c["parkKm"] > 2.0 * relax:
            return False
        if parsed["needQuiet"] and c["noiseDb"] > 53.5 + (relax - 1.0) * 2.5:
            return False
        if dest and haversine_km(c["lon"], c["lat"], dest["lon"], dest["lat"]) > (8.0 if lines else 5.5) * relax:
            return False
        return True

    matched = [c for c in pool if _ok(c, 1.0)]
    strict_n = len(matched)
    if len(matched) < 5:
        matched = [c for c in pool if _ok(c, 1.5)]
    if len(matched) < 3:
        matched = list(pool)

    def _rank(c):
        sc = c["livability"] * 0.72
        if dest:
            d = haversine_km(c["lon"], c["lat"], dest["lon"], dest["lat"])
            weight = 7.8 if parsed.get("ebikeMode") else 6.2
            sc += max(0.0, 9.0 - d) * weight
        if lines and any(ln in c.get("metroLines", []) for ln in lines):
            sc += 18.0 + max(0.0, 1.5 - c["metroKm"]) * 10.0
        if parsed.get("nearMetro"):
            sc += max(0.0, 1.8 - c["metroKm"]) * 14.0
        if max_rent:
            sc += max(0.0, (max_rent + 300 - c["estRent"]) / 160.0)
        if parsed["needVibrant"]:
            sc += min(22.0, c.get("diningCount18", 0) * 0.22) + max(0.0, 3.0 - c.get("nearestMallKm", 3.0)) * 5.5
        if parsed["needHosp"]:
            sc += max(0.0, 3.5 - c["hospKm"]) * 5.5
        if parsed["needForest"]:
            sc += max(0.0, 2.5 - c["parkKm"]) * 6.5
        if parsed["needQuiet"]:
            sc += max(0.0, 56.0 - c["noiseDb"]) * 3.5
        if parsed.get("onlyElevator"):
            meta = infer_compound_housing_meta(c)
            if meta["hasElevatorLikely"]:
                sc += 14.0
        return sc

    matched.sort(key=_rank, reverse=True)
    picked = []
    for c in matched:
        if any(haversine_km(c["lon"], c["lat"], p["lon"], p["lat"]) < 0.45 for p in picked):
            continue
        picked.append(c)
        if len(picked) >= 3:
            break

    shortlist = []
    for c in matched:
        if any(haversine_km(c["lon"], c["lat"], p["lon"], p["lat"]) < 0.22 for p in shortlist):
            continue
        shortlist.append(c)
        if len(shortlist) >= 10:
            break

    return picked, shortlist, strict_n


def score_counties(parsed: dict):
    all_c = list(STORE.counties.values())
    if parsed["mentionedCounties"] or parsed["mentionedCities"]:
        explicit = []
        seen = set()
        for co in parsed["mentionedCounties"]:
            if co["adcode"] not in seen:
                seen.add(co["adcode"])
                explicit.append(co)
        for ci in parsed["mentionedCities"]:
            city_cos = [STORE.counties[code] for code in ci["countyCodes"] if code in STORE.counties]
            city_cos.sort(key=lambda x: x["scores"]["sojourn"], reverse=True)
            for co in city_cos[:2]:
                if co["adcode"] not in seen:
                    seen.add(co["adcode"])
                    explicit.append(co)
        if explicit:
            return explicit[:4], len(explicit)

    def _ok(co, relax=1.0):
        m = co["metrics"]
        if parsed["needQuiet"] and m["noiseDb"] > 52.2 + (relax - 1.0) * 2.5:
            return False
        if parsed["needWater"] and m["waterGrade"] > (2.4 if relax == 1.0 else 3.2):
            return False
        if parsed["needForest"] and m["forestParks"] < (1 if relax == 1.0 else 0):
            return False
        if parsed["needHosp"] and m["grade3Hospitals"] < (1 if relax == 1.0 else 0):
            return False
        if parsed["maxHsrMin"]:
            t = co["hsr"]["toShanghaiMin"] if parsed["hsrOrigin"] == "shanghai" else co["hsr"]["toHangzhouMin"]
            if t > parsed["maxHsrMin"] * relax:
                return False
        return True

    matched = [c for c in all_c if _ok(c, 1.0)]
    strict_n = len(matched)
    if len(matched) < 4:
        matched = [c for c in all_c if _ok(c, 1.45)]
    if len(matched) < 3:
        matched = all_c

    def _rank(co):
        if parsed["needCareer"]:
            return co["scores"]["career"]
        if parsed["needHosp"]:
            return co["scores"]["wellness"]
        sc = co["scores"]["sojourn"]
        if parsed["hsrOrigin"] == "shanghai":
            sc += max(0.0, 150.0 - co["hsr"]["toShanghaiMin"]) * 0.12
        else:
            sc += max(0.0, 120.0 - co["hsr"]["toHangzhouMin"]) * 0.12
        return sc

    matched.sort(key=_rank, reverse=True)
    return matched[:4], strict_n


def build_fallback_reply(parsed: dict, candidates: list, mode: str) -> str:
    if not candidates:
        return "当前条件较严格，建议放宽 1 项预算或通勤条件后再试。"
    lines = ["已为您在地图上点亮推荐聚光灯与备选缩圈池（可点下方微调胶囊继续收窄），重点推荐以下 3 处：\n"]
    for i, item in enumerate(candidates[:3], 1):
        if mode in ("hangzhou", "city"):
            meta = infer_compound_housing_meta(item)
            lines.append(
                f"**{i}. {item['name']}**（{item['county']} · {meta['elevatorBadge']} · 整租约 ¥{item['estRent']:,}/月）\n"
                f"- **聚光灯实测**：1.8km餐饮约 **{item.get('diningCount18', 15)} 处**，近 **{item.get('nearestMallName', '城区商圈')}**（{item.get('nearestMallKm', 1.2)}km），交通 **{item['metroName']}**（{item['metroKm']}km），噪声 {item['noiseDb']} dB。\n"
                f"- **诚实提醒**：{meta['elevatorType']}（{meta['provenance']}），实际挂牌租金受楼层朝向与装修影响。"
            )
        else:
            m = item["metrics"]
            lines.append(
                f"**{i}. {item['cityName'].replace('市','')} · {item['name']}**（{item['verdict']['headline']}）\n"
                f"- **空间实测**：监测噪声 **{m['noiseDb']} dB**，{m['waterLabel']}，森林公园 **{m['forestParks']}** 处，经{item['hsr']['nearestStation']}约 **{item['hsr']['toHangzhouMin']} 分钟**至杭州。\n"
                f"- **诚实提醒**：{item['verdict']['cons'][0] if item['verdict']['cons'] else '建议结合季节实地短住体验后再做长居决定。'}"
            )
    return "\n\n".join(lines)


def build_followup_chips(parsed: dict, mode: str) -> list[str]:
    if mode == "province":
        return [
            "高铁到杭州 1 小时内、更安静的地方",
            "三甲医院和医疗配套更好的城市",
            "看杭州未来科技城租房小区",
            "看宁波南部商务区附近小区",
        ]
    chips = []
    if not parsed.get("maxRent") or parsed["maxRent"] > 2200:
        chips.append("太贵了，预算降500")
    if not parsed.get("onlyElevator"):
        chips.append("只看有电梯的小区")
    chips.append("换安静点靠大公园的")
    if parsed["resolvedCityCode"] == "330100":
        chips.append("想离西湖更近一点")
    else:
        chips.append("我骑电瓶车不坐地铁，要夜宵外卖方便")
    return chips[:4]


def call_deepseek(query: str, parsed: dict, candidates: list, strict_n: int, mode: str):
    if not DEEPSEEK_API_KEY:
        return build_fallback_reply(parsed, candidates, mode), "local-engine"

    dossier = []
    for item in candidates[:3]:
        if mode in ("hangzhou", "city"):
            meta = infer_compound_housing_meta(item)
            dossier.append({
                "name": item["name"],
                "county": item["county"],
                "estRent": item["estRent"],
                "rentShared": item.get("rentShared"),
                "housingType": meta["elevatorType"],
                "diningCount18": item.get("diningCount18"),
                "nearestMall": f"{item.get('nearestMallName')}({item.get('nearestMallKm')}km)",
                "nearestTransit": f"{item['metroName']}({item['metroKm']}km)",
                "nearestHospital": f"{item['hospName']}({item['hospKm']}km)",
                "noiseDb": item["noiseDb"],
            })
        else:
            m = item["metrics"]
            dossier.append({
                "name": f"{item['cityName'].replace('市','')}·{item['name']}",
                "toHangzhouMin": item["hsr"]["toHangzhouMin"],
                "toShanghaiMin": item["hsr"]["toShanghaiMin"],
                "nearestStation": item["hsr"]["nearestStation"],
                "noiseDb": m["noiseDb"],
                "waterLabel": m["waterLabel"],
                "forestParks": m["forestParks"],
                "grade3Hospitals": m["grade3Hospitals"],
                "savingsRate": m["savingsRate"],
                "cons": item["verdict"]["cons"],
            })

    system_prompt = (
        "你是《栖居浙里 · OpenLivability》的开源旅居与租房 AI 空间买手，覆盖浙江全省 11 个设区市。"
        "你保持中立客观，不替任何中介推销，严禁使用游戏化术语。\n"
        "要求：\n"
        "1. 开头用 1 句话说明已开启聚光灯并刷新备选缩圈池（或省级推荐县城）；\n"
        "2. 严格按候选列表顺序给出 1、2、3 推荐，引用真实实测数字（如整租估算/电梯楼型、周边餐饮密度、最近商场及距离、地铁/高铁距离、噪声 dB）；\n"
        "3. 每条必须包含 1 个具体优点和 1 个诚实避坑提醒；\n"
        "4. 全文控制在 240–360 字，简洁清晰。"
    )
    user_msg = (
        f"用户需求：{query}\n"
        f"模式：{mode}，严格符合约束数量：{strict_n}\n"
        f"实测 Top 候选：\n{json.dumps(dossier, ensure_ascii=False)}"
    )

    try:
        with httpx.Client(timeout=22.0) as client:
            resp = client.post(
                DEEPSEEK_ENDPOINT,
                headers={"Authorization": f"Bearer {DEEPSEEK_API_KEY}", "Content-Type": "application/json"},
                json={
                    "model": "deepseek-chat",
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_msg},
                    ],
                    "temperature": 0.35,
                    "max_tokens": 750,
                },
            )
            resp.raise_for_status()
            return resp.json()["choices"][0]["message"]["content"].strip(), "deepseek-chat"
    except Exception:
        return build_fallback_reply(parsed, candidates, mode), "local-fallback"


class AppHandler(SimpleHTTPRequestHandler):
    def _send_bytes(self, raw: bytes, content_type: str, status: int = 200, cache_control: str = "no-store"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", cache_control)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(raw)

    def _send_json(self, obj, status=200):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send_bytes(raw, "application/json; charset=utf-8", status=status)

    def _proxy_amap(self, method: str, parsed_url, body: bytes | None = None):
        if not (AMAP_JS_KEY and AMAP_SECURITY_CODE):
            return self._send_json({"status": "0", "info": "AMAP_PROXY_NOT_CONFIGURED"}, status=503)
        sub = parsed_url.path[len("/_AMapService"):]
        if not _AMAP_SUBPATH_RE.match(sub):
            return self._send_json({"status": "0", "info": "INVALID_AMAP_SUBPATH"}, status=400)

        qs = [(k, v) for k, v in parse_qsl(parsed_url.query, keep_blank_values=True) if k != "jscode"]
        qs.append(("jscode", AMAP_SECURITY_CODE))
        upstream_url = f"https://restapi.amap.com{sub}?{urlencode(qs)}"

        fwd_headers = {
            "User-Agent": self.headers.get("User-Agent", "Mozilla/5.0"),
        }
        if method == "POST" and self.headers.get("Content-Type"):
            fwd_headers["Content-Type"] = self.headers["Content-Type"]

        try:
            with httpx.Client(timeout=14.0) as client:
                if method == "POST":
                    resp = client.post(upstream_url, content=body or b"", headers=fwd_headers)
                else:
                    resp = client.get(upstream_url, headers=fwd_headers)
            ctype = resp.headers.get("Content-Type", "application/json; charset=utf-8")
            self._send_bytes(resp.content, ctype, status=resp.status_code)
        except Exception as exc:
            self._send_json({"status": "0", "info": f"PROXY_UPSTREAM_ERROR: {type(exc).__name__}"}, status=502)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)

        if parsed.path.startswith("/_AMapService/"):
            return self._proxy_amap("GET", parsed)

        if parsed.path == "/api/amap/boot.js":
            if AMAP_JS_KEY and AMAP_SECURITY_CODE:
                # Never expose AMAP_SECURITY_CODE here; JS SDK routes via /_AMapService where jscode is appended server-side
                script = f"""(function () {{
  window._AMapSecurityConfig = {{
    serviceHost: window.location.origin + '/_AMapService'
  }};
  window.__amapDisabled = false;
  var _promise = null;
  window.__loadOpenLivabilityAmap = function () {{
    if (window.AMap && window.AMap.PlaceSearch) return Promise.resolve(window.AMap);
    if (_promise) return _promise;
    _promise = new Promise(function (resolve) {{
      var s = document.createElement('script');
      s.async = true;
      s.src = 'https://webapi.amap.com/maps?v=2.0&key={AMAP_JS_KEY}&plugin=AMap.PlaceSearch,AMap.Transfer,AMap.Driving,AMap.Riding,AMap.Walking,AMap.AutoComplete';
      s.onload = function () {{
        if (window.AMap && typeof window.AMap.plugin === 'function') {{
          window.AMap.plugin(['AMap.PlaceSearch', 'AMap.Transfer', 'AMap.Driving', 'AMap.Riding', 'AMap.Walking', 'AMap.AutoComplete'], function () {{
            resolve(window.AMap);
          }});
        }} else {{
          resolve(window.AMap || null);
        }}
      }};
      s.onerror = function () {{ resolve(null); }};
      document.head.appendChild(s);
    }});
    return _promise;
  }};
}})();
"""
            else:
                script = """(function () {
  window.__amapDisabled = true;
  window.__loadOpenLivabilityAmap = function () { return Promise.resolve(null); };
})();
"""
            return self._send_bytes(script.encode("utf-8"), "application/javascript; charset=utf-8")

        if parsed.path == "/api/amap/cache":
            qmap = parse_qs(parsed.query)
            key = (qmap.get("key") or [""])[0].strip()
            if not key:
                return self._send_json({"hit": False, "error": "missing key"}, status=400)
            return self._send_json(AMAP_CACHE.get(key))

        if parsed.path == "/api/beike/hz-snapshot":
            if not os.path.exists(BEIKE_HZ_SNAPSHOT_FILE):
                return self._send_json({"ready": False})
            try:
                with open(BEIKE_HZ_SNAPSHOT_FILE, "r", encoding="utf-8") as f:
                    snap = json.load(f)
                return self._send_json({"ready": True, "snapshot": snap})
            except (json.JSONDecodeError, OSError):
                return self._send_json({"ready": False})

        if parsed.path == "/api/health":
            return self._send_json({
                "ok": True,
                "app": "栖居浙里 · OpenLivability",
                "deepseekConfigured": bool(DEEPSEEK_API_KEY),
                "beikeSecretConfigured": bool(BEIKE_APP_SECRET),
                "amapProxyReady": bool(AMAP_JS_KEY and AMAP_SECURITY_CODE),
                "mcpToolsCount": 4,
                "cities": len(STORE.cities),
                "counties": len(STORE.counties),
                "hzCompounds": len(STORE.hz_compounds),
                "totalCompounds": len(STORE.all_compounds),
                "malls": len(STORE.malls),
                "datasets": len(STORE.dataset_catalog),
            })

        if parsed.path == "/api/beike/status":
            return self._send_json(BEIKE_CLIENT.status(len(STORE.all_compounds)))

        decoded_path = unquote(parsed.path)
        rel = decoded_path.lstrip("/") or "index.html"
        if ".." in rel.replace("\\", "/").split("/") or rel.startswith("/"):
            self.send_error(403, "Forbidden")
            return
        dist_real = os.path.realpath(DIST_DIR)
        pub_real = os.path.realpath(os.path.join(BASE_DIR, "webapp", "public"))
        raw_candidates = [
            (dist_real, os.path.join(DIST_DIR, rel)),
            (pub_real, os.path.join(BASE_DIR, "webapp", "public", rel)),
        ]
        is_asset = rel.endswith((".js", ".mjs", ".css", ".json", ".png", ".jpg", ".svg", ".pbf", ".ico", ".webp"))
        if not is_asset:
            raw_candidates.append((dist_real, os.path.join(DIST_DIR, "index.html")))
        target = None
        for root_real, cand in raw_candidates:
            cand_real = os.path.realpath(cand)
            if (cand_real == root_real or cand_real.startswith(root_real + os.sep)) and os.path.isfile(cand_real):
                target = cand_real
                break
        if not target:
            self.send_error(404, "File not found")
            return
        ctype, _ = mimetypes.guess_type(target)
        with open(target, "rb") as f:
            raw = f.read()
        self._send_bytes(raw, ctype or "application/octet-stream", status=200, cache_control="no-store, must-revalidate")

    def do_POST(self):
        parsed_url = urlparse(self.path)
        try:
            length = max(0, min(5 * 1024 * 1024, int(self.headers.get("Content-Length", "0"))))
        except ValueError:
            return self._send_json({"error": "Invalid Content-Length"}, status=400)
        raw_body = self.rfile.read(length) if length > 0 else b""

        if parsed_url.path.startswith("/_AMapService/"):
            return self._proxy_amap("POST", parsed_url, body=raw_body)

        body = raw_body.decode("utf-8", errors="replace")
        try:
            payload = json.loads(body) if body else {}
        except json.JSONDecodeError:
            return self._send_json({"error": "Invalid JSON"}, status=400)

        if parsed_url.path == "/api/amap/cache":
            key = str(payload.get("key") or "").strip()
            data = payload.get("data")
            if not key or data is None:
                return self._send_json({"ok": False, "error": "missing key or data"}, status=400)
            count = AMAP_CACHE.put(key, data)
            return self._send_json({"ok": True, "count": count})

        if parsed_url.path == "/api/mcp":
            import mcp_server
            resp = mcp_server.handle_mcp_jsonrpc(payload)
            if resp is None:
                return self._send_bytes(b"", "application/json", status=202)
            return self._send_json(resp)

        if parsed_url.path == "/api/beike/valuate":
            res = BEIKE_CLIENT.assess_property(
                city_name=payload.get("cityName", "杭州市"),
                city_code=payload.get("cityCode", "330100"),
                address=payload.get("address", ""),
                resblock=payload.get("resblock", ""),
                area=float(payload.get("area", 55.0)),
            )
            return self._send_json(res)

        if parsed_url.path != "/api/advisor":
            return self._send_json({"error": "Not found"}, status=404)

        query = (payload.get("query") or "").strip()
        if not query:
            return self._send_json({"error": "请输入旅居或租房需求"}, status=400)

        if not STORE.counties or not STORE.all_compounds:
            STORE.reload()

        context = payload.get("context") if isinstance(payload.get("context"), dict) else {}
        parsed = parse_intent(query, payload.get("scale", "province"), payload.get("activeCityCode", "330100"), context=context)
        mode = parsed["mode"]
        shortlist_ids: list[str] = []

        if mode in ("hangzhou", "city"):
            ccode = parsed["resolvedCityCode"]
            cands, shortlist, strict_n = score_city_compounds(ccode, parsed)
            shortlist_ids = [c["id"] for c in shortlist]
            recs = []
            for c in cands:
                meta = infer_compound_housing_meta(c)
                recs.append({
                    "id": c["id"],
                    "kind": "compound",
                    "label": c["name"],
                    "cityCode": c["cityCode"],
                    "adcode": c.get("adcode", ""),
                    "lon": c["lon"],
                    "lat": c["lat"],
                    "score": c["livability"],
                    "subtitle": f"{c['county']} · {meta['elevatorBadge']} · ¥{c['estRent']}/月 · {c.get('nearestMallName', '')} {c.get('nearestMallKm', '')}km",
                })
            map_action = {
                "mode": mode,
                "summary": f"已定位并开启聚光灯：{ '、'.join(c['name'] for c in cands[:3]) }",
                "targetCityCode": ccode,
                "targetAdcode": parsed["targetCounty"]["adcode"] if parsed["targetCounty"] else None,
                "highlightAdcodes": [],
                "highlightCompounds": [c["name"] for c in cands[:3]],
                "highlightMetroLines": parsed["metroLines"],
                "destination": parsed["destination"],
            }
        else:
            cands, strict_n = score_counties(parsed)
            recs = [
                {
                    "id": co["adcode"],
                    "kind": "county",
                    "label": f"{co['cityName'].replace('市', '')} · {co['name']}",
                    "cityCode": co["cityCode"],
                    "adcode": co["adcode"],
                    "lon": co["center"][0],
                    "lat": co["center"][1],
                    "score": co["scores"]["sojourn"],
                    "subtitle": f"高铁{co['hsr']['toHangzhouMin']}min · {co['metrics']['noiseDb']}dB · 结余{co['metrics']['savingsRate']}%",
                }
                for co in cands[:3]
            ]
            target_city_code = parsed["targetCity"]["code"] if parsed["targetCity"] else (cands[0]["cityCode"] if cands else None)
            target_adcode = parsed["targetCounty"]["adcode"] if parsed["targetCounty"] else (cands[0]["adcode"] if cands else None)
            map_action = {
                "mode": "province",
                "summary": f"已高亮推荐区域：{ '、'.join(c['name'] for c in cands[:3]) }",
                "targetCityCode": target_city_code,
                "targetAdcode": target_adcode,
                "highlightAdcodes": [c["adcode"] for c in cands[:4]],
                "highlightCompounds": [],
                "highlightMetroLines": [],
                "destination": None,
            }

        reply_text, engine = call_deepseek(query, parsed, cands, strict_n, mode)
        followups = build_followup_chips(parsed, mode)

        return self._send_json({
            "success": True,
            "engine": engine,
            "filters": {
                "maxRent": parsed["maxRent"],
                "onlyElevator": parsed.get("onlyElevator", False),
            },
            "resolvedContext": {
                "targetCityCode": parsed["resolvedCityCode"],
                "targetAdcode": parsed["targetCounty"]["adcode"] if parsed["targetCounty"] else None,
                "maxRent": parsed["maxRent"],
                "destination": parsed["destination"],
                "metroLines": parsed["metroLines"],
                "needQuiet": parsed["needQuiet"],
                "needVibrant": parsed["needVibrant"],
                "needForest": parsed["needForest"],
                "onlyElevator": parsed.get("onlyElevator", False),
            },
            "strictMatchCount": strict_n,
            "recommendations": recs,
            "shortlistIds": shortlist_ids,
            "suggestedFollowUps": followups,
            "mapAction": map_action,
            "reply": reply_text,
        })

    def log_message(self, format, *args):
        print(f"[OpenLivability API] {self.address_string()} - {format % args}")


def main():
    sys.modules.setdefault("app", sys.modules[__name__])
    port = int(os.environ.get("PORT", "8088"))
    server = ThreadingHTTPServer(("0.0.0.0", port), AppHandler)
    print(f"✨ OpenLivability v3 (栖居浙里) running at http://127.0.0.1:{port}")
    print(
        f"   DeepSeek: {bool(DEEPSEEK_API_KEY)} | Amap Proxy: {bool(AMAP_JS_KEY and AMAP_SECURITY_CODE)} | "
        f"Beike: {bool(BEIKE_APP_SECRET)}"
    )
    print(
        f"   Loaded: {len(STORE.cities)} cities, {len(STORE.counties)} counties, "
        f"{len(STORE.all_compounds)} statewide compounds, {len(STORE.malls)} malls, {len(STORE.dataset_catalog)} datasets"
    )
    server.serve_forever()


if __name__ == "__main__":
    main()
