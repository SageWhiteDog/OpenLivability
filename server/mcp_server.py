#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
OpenLivability (栖居浙里) Native Standard MCP Server (JSON-RPC 2.0).
Zero third-party MCP SDK dependency; works via:
  1) stdio (supports both newline-delimited JSON-RPC and Content-Length framed messages)
  2) HTTP POST /api/mcp (imported by server/app.py via handle_mcp_jsonrpc)
  3) CLI self-test: python3 server/mcp_server.py --self-test
"""

from __future__ import annotations

import argparse
import heapq
import json
import os
import sys
from typing import Any

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

import app as core_app

SERVER_INFO = {"name": "openlivability-zhejiang-mcp", "version": "3.0.0"}
SUPPORTED_PROTOCOL_VERSION = "2024-11-05"

CITY_CORE_LANDMARKS_WGS84: dict[str, list[dict[str, Any]]] = {
    "330100": [
        {"name": "西湖·湖滨龙翔桥", "lon": 120.1636, "lat": 30.2547, "category": "scenic"},
        {"name": "灵隐飞来峰景区", "lon": 120.1014, "lat": 30.2407, "category": "scenic"},
        {"name": "西溪国家湿地公园", "lon": 120.0628, "lat": 30.2678, "category": "park"},
        {"name": "杭州东站枢纽", "lon": 120.2091, "lat": 30.2913, "category": "hub"},
        {"name": "萧山国际机场", "lon": 120.4323, "lat": 30.2361, "category": "hub"},
    ],
    "330200": [
        {"name": "天一广场·老外滩", "lon": 121.5503, "lat": 29.8732, "category": "scenic"},
        {"name": "东钱湖度假区", "lon": 121.6525, "lat": 29.7845, "category": "scenic"},
        {"name": "宁波站", "lon": 121.5364, "lat": 29.8623, "category": "hub"},
    ],
    "330300": [
        {"name": "江心屿风景区", "lon": 120.6438, "lat": 28.0273, "category": "scenic"},
        {"name": "五马街历史街区", "lon": 120.6582, "lat": 28.0126, "category": "scenic"},
        {"name": "温州南站", "lon": 120.5872, "lat": 27.9675, "category": "hub"},
    ],
    "330400": [{"name": "南湖景区", "lon": 120.7586, "lat": 30.7568, "category": "scenic"}],
    "330500": [{"name": "衣裳街·爱山广场", "lon": 120.0956, "lat": 30.8692, "category": "scenic"}],
    "330600": [{"name": "鲁迅故里街区", "lon": 120.5833, "lat": 29.9942, "category": "scenic"}],
    "330700": [{"name": "万佛塔·古子城", "lon": 119.6542, "lat": 29.1045, "category": "scenic"}],
    "330800": [{"name": "水亭门古城街区", "lon": 118.8648, "lat": 28.9587, "category": "scenic"}],
    "330900": [{"name": "朱家尖蜈蚣峙码头", "lon": 122.3694, "lat": 29.9395, "category": "hub"}],
    "331000": [{"name": "椒江市民广场", "lon": 121.4207, "lat": 28.6561, "category": "park"}],
    "331100": [{"name": "处州公园·南明湖", "lon": 119.9228, "lat": 28.4586, "category": "park"}],
}

TOOLS_SCHEMA: list[dict[str, Any]] = [
    {
        "name": "search_zhejiang_counties",
        "description": "按旅居/职场/康养/低成本偏好、高铁至杭沪时间、声环境噪声与三甲医院要求检索浙江省全部 90 个区县。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "goal": {
                    "type": "string",
                    "enum": ["sojourn", "career", "wellness", "costValue"],
                    "default": "sojourn",
                    "description": "评分目标：sojourn(旅居慢生活) | career(职场发展) | wellness(康养医疗) | costValue(低成本安家)",
                },
                "max_hsr_hangzhou_min": {"type": "number", "description": "高铁至杭州东最大分钟数，如 60"},
                "max_hsr_shanghai_min": {"type": "number", "description": "高铁至上海虹桥最大分钟数，如 90"},
                "max_noise_db": {"type": "number", "description": "区域声环境噪声上限(dB)，如 52.0"},
                "require_grade3_hospital": {"type": "boolean", "description": "是否要求境内有三甲医院"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 5},
            },
        },
    },
    {
        "name": "search_rental_compounds",
        "description": "检索浙江 11 市 1,633 个小区租房候选，支持城市/区县、预算上限、上班地/地标关键词、地铁线路、电梯筛选及安静/烟火偏好。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "city_name_or_code": {"type": "string", "default": "杭州市", "description": "城市名（如 杭州/宁波）或行政代码（如 330100）"},
                "county_name": {"type": "string", "description": "可选区县筛选（如 西湖区、滨江区、鄞州区）"},
                "max_rent": {"type": "number", "description": "整租一居月租上限（元），如 3200"},
                "destination_keyword": {"type": "string", "description": "上班点或景点关键词（如 滨江、未来科技城、西湖、天一广场）"},
                "metro_line": {"type": "string", "description": "指定地铁线路（如 1号线、3号线）"},
                "only_elevator": {"type": "boolean", "default": False, "description": "是否仅筛选电梯房（高层/小高层）"},
                "prefer_vibrant": {"type": "boolean", "default": False, "description": "是否优先餐饮商超烟火旺盛小区"},
                "prefer_quiet": {"type": "boolean", "default": False, "description": "是否优先低噪声安静小区"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 6},
            },
        },
    },
    {
        "name": "get_compound_spotlight_detail",
        "description": "获取指定小区的聚光灯 1.8km~3.8km 全量生活圈画像：三级月租（自动兼容贝壳快照）、电梯/楼层推测、地铁/商场/医院/公园/菜场配套、城市地标距离、以及缓存的真实高德周边门店明细。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "compound_id_or_name": {"type": "string", "description": "小区 ID（如 hz_comp_0）或小区名称（如 秋水苑）"},
                "city_name_or_code": {"type": "string", "description": "可选城市名或代码，同名小区消歧时使用"},
                "radius_km": {"type": "number", "default": 1.8, "description": "聚光灯半径（km），建议 1.8 / 2.8 / 3.8"},
            },
            "required": ["compound_id_or_name"],
        },
    },
    {
        "name": "plan_multimodal_commute",
        "description": "规划小区（或任意 WGS-84 坐标）至上班点/地标的公交地铁、电瓶车骑行、驾车三种方式耗时与距离对比（自动处理 WGS-84 ↔ GCJ-02 转换并优先命中高德实景缓存）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "origin_compound_or_coords": {"type": "string", "description": "起点小区名/ID，或 'lon,lat' (WGS-84)"},
                "destination_name_or_coords": {"type": "string", "description": "终点地标/上班地名称（如 西湖、滨江高新、杭州东站）或 'lon,lat' (WGS-84)"},
                "city_name_or_code": {"type": "string", "default": "330100", "description": "所属城市名或代码"},
            },
            "required": ["origin_compound_or_coords", "destination_name_or_coords"],
        },
    },
]


def _resolve_city_code(city_ref: str | None) -> str:
    if not city_ref:
        return "330100"
    ref = str(city_ref).strip()
    for c in core_app.STORE.cities:
        if ref == c["code"] or c["shortName"] in ref or ref in c["name"]:
            return c["code"]
    return "330100"


def _load_beike_snapshot_readonly() -> dict[str, Any]:
    path = core_app.BEIKE_HZ_SNAPSHOT_FILE
    if not os.path.exists(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _find_compound(ref: str, city_ref: str | None = None) -> dict[str, Any] | None:
    target = ref.strip()
    pool = core_app.STORE.all_compounds
    if city_ref:
        ccode = _resolve_city_code(city_ref)
        filtered = [c for c in pool if c.get("cityCode") == ccode]
        if filtered:
            pool = filtered
    for c in pool:
        if c["id"] == target or c["name"] == target:
            return c
    for c in pool:
        if target in c["name"] or c["name"] in target:
            return c
    if city_ref:
        return _find_compound(ref, None)
    return None


def _resolve_point(ref: str, city_code: str) -> tuple[str, float, float] | None:
    s = ref.strip()
    if "," in s:
        parts = [p.strip() for p in s.split(",")]
        if len(parts) == 2:
            try:
                return s, float(parts[0]), float(parts[1])
            except ValueError:
                pass
    comp = _find_compound(s, city_code)
    if comp:
        return comp["name"], float(comp["lon"]), float(comp["lat"])
    for hub in core_app.STORE.work_hubs_by_city.get(city_code, []):
        if s in hub["name"] or hub["name"] in s or s.lower() in hub["id"]:
            return hub["name"], float(hub["lon"]), float(hub["lat"])
    for lm in CITY_CORE_LANDMARKS_WGS84.get(city_code, []):
        if s in lm["name"] or lm["name"] in s:
            return lm["name"], float(lm["lon"]), float(lm["lat"])
    for kws, cc, hub_ref in core_app.DEST_ALIASES:
        if any(k in s for k in kws):
            if isinstance(hub_ref, dict):
                return hub_ref["name"], float(hub_ref["lon"]), float(hub_ref["lat"])
            hub = next((h for h in core_app.STORE.work_hubs_by_city.get(cc, []) if h["id"] == hub_ref), None)
            if hub:
                return hub["name"], float(hub["lon"]), float(hub["lat"])
    for ml in core_app.STORE.malls:
        if ml.get("cityCode") == city_code and (s in ml["name"] or ml["name"] in s):
            return ml["name"], float(ml["lon"]), float(ml["lat"])
    return None


def _tool_search_zhejiang_counties(args: dict[str, Any]) -> dict[str, Any]:
    goal = str(args.get("goal") or "sojourn")
    if goal not in ("sojourn", "career", "wellness", "costValue"):
        goal = "sojourn"
    max_hz = args.get("max_hsr_hangzhou_min")
    max_sh = args.get("max_hsr_shanghai_min")
    max_noise = args.get("max_noise_db")
    req_g3 = bool(args.get("require_grade3_hospital", False))
    limit = max(1, min(20, int(args.get("limit") or 5)))

    matched = []
    for co in core_app.STORE.counties.values():
        m = co["metrics"]
        if max_hz is not None and co["hsr"]["toHangzhouMin"] > float(max_hz):
            continue
        if max_sh is not None and co["hsr"]["toShanghaiMin"] > float(max_sh):
            continue
        if max_noise is not None and m["noiseDb"] > float(max_noise):
            continue
        if req_g3 and m["grade3Hospitals"] < 1:
            continue
        matched.append(co)

    matched.sort(key=lambda c: c["scores"].get(goal, c["scores"]["sojourn"]), reverse=True)
    out = []
    for co in matched[:limit]:
        m = co["metrics"]
        center = co.get("urbanCenter") or co["center"]
        out.append({
            "adcode": co["adcode"],
            "city": co["cityName"],
            "county": co["name"],
            "score": co["scores"].get(goal),
            "urbanCenterWgs84": center,
            "hsr": {
                "nearestStation": co["hsr"]["nearestStation"],
                "toHangzhouMin": co["hsr"]["toHangzhouMin"],
                "toShanghaiMin": co["hsr"]["toShanghaiMin"],
            },
            "metrics": {
                "noiseDb": m["noiseDb"],
                "waterLabel": m["waterLabel"],
                "forestParks": m["forestParks"],
                "grade3Hospitals": m["grade3Hospitals"],
                "savingsRate": m["savingsRate"],
                "estMonthlyLivingCost": m["estMonthlyLivingCost"],
            },
            "headline": co["verdict"]["headline"],
            "pros": co["verdict"]["pros"][:2],
            "cons": co["verdict"]["cons"][:1],
        })
    return {"totalMatched": len(matched), "goal": goal, "counties": out}


def _tool_search_rental_compounds(args: dict[str, Any]) -> dict[str, Any]:
    ccode = _resolve_city_code(args.get("city_name_or_code"))
    county_kw = str(args.get("county_name") or "").strip()
    max_rent = args.get("max_rent")
    dest_kw = str(args.get("destination_keyword") or "").strip()
    metro_line = str(args.get("metro_line") or "").strip()
    only_elevator = bool(args.get("only_elevator", False))
    prefer_vibrant = bool(args.get("prefer_vibrant", False))
    prefer_quiet = bool(args.get("prefer_quiet", False))
    limit = max(1, min(20, int(args.get("limit") or 6)))

    target_county = None
    if county_kw:
        target_county = next(
            (co for co in core_app.STORE.counties.values() if co["cityCode"] == ccode and (county_kw in co["name"] or co["name"][:-1] in county_kw)),
            None,
        )

    dest = None
    if dest_kw:
        resolved = _resolve_point(dest_kw, ccode)
        if resolved:
            dest = {"name": resolved[0], "lon": resolved[1], "lat": resolved[2]}

    parsed = {
        "targetCounty": target_county,
        "destination": dest,
        "metroLines": [metro_line] if metro_line else [],
        "maxRent": float(max_rent) if max_rent is not None else None,
        "onlyElevator": only_elevator,
        "needHosp": False,
        "needForest": False,
        "needQuiet": prefer_quiet,
        "needVibrant": prefer_vibrant,
        "nearMetro": bool(metro_line),
        "ebikeMode": False,
    }
    _, shortlist, strict_n = core_app.score_city_compounds(ccode, parsed)

    snap = _load_beike_snapshot_readonly()
    matched_snap = snap.get("matchedCompounds", {}) if isinstance(snap, dict) else {}

    results = []
    for c in shortlist[:limit]:
        meta = core_app.infer_compound_housing_meta(c)
        snap_item = matched_snap.get(c["id"], {})
        est_rent = snap_item.get("estRentReal") or c["estRent"]
        dist_dest = round(core_app.haversine_km(c["lon"], c["lat"], dest["lon"], dest["lat"]), 2) if dest else None
        results.append({
            "id": c["id"],
            "name": c["name"],
            "cityCode": c["cityCode"],
            "county": c["county"],
            "plate": c["plate"],
            "wgs84": [c["lon"], c["lat"]],
            "estRent": est_rent,
            "rentShared": snap_item.get("rentShared") or c.get("rentShared"),
            "rent2b": snap_item.get("rent2b") or c.get("rent2b"),
            "rentSource": "beike-snapshot" if snap_item.get("estRentReal") else "gov-calibrated",
            "housingProfile": meta,
            "nearestMetro": f"{c['metroName']} ({c['metroKm']}km, {','.join(c.get('metroLines', [])[:2])})",
            "nearestMall": f"{c.get('nearestMallName')} ({c.get('nearestMallKm')}km)",
            "diningCount18": c.get("diningCount18", 0),
            "noiseDb": c["noiseDb"],
            "distanceToDestinationKm": dist_dest,
        })

    return {
        "cityCode": ccode,
        "strictMatchCount": strict_n,
        "destination": dest,
        "compounds": results,
    }


def _tool_get_compound_spotlight_detail(args: dict[str, Any]) -> dict[str, Any]:
    ref = str(args.get("compound_id_or_name") or "").strip()
    city_ref = args.get("city_name_or_code")
    radius_km = float(args.get("radius_km") or 1.8)
    comp = _find_compound(ref, city_ref)
    if not comp:
        return {"error": f"未找到匹配小区：{ref}"}

    ccode = comp["cityCode"]
    lon, lat = float(comp["lon"]), float(comp["lat"])
    gcj_lon, gcj_lat = core_app.wgs84_to_gcj02(lon, lat)

    metro_stations = core_app.STORE.city_metros.get(ccode, {}).get("stations", [])
    nearby_metros = []
    for st in metro_stations:
        km = round(core_app.haversine_km(lon, lat, st["lon"], st["lat"]), 2)
        if km <= radius_km + 0.6:
            nearby_metros.append({
                "name": st["name"],
                "lines": st.get("lines", []),
                "km": km,
                "walkMin": max(2, round(km * 13.5)),
            })
    nearby_metros.sort(key=lambda x: x["km"])

    nearby_malls = []
    for ml in core_app.STORE.malls:
        if ml.get("cityCode") != ccode:
            continue
        km = round(core_app.haversine_km(lon, lat, ml["lon"], ml["lat"]), 2)
        if km <= radius_km + 0.8:
            nearby_malls.append({"name": ml["name"], "kind": ml.get("kind", "商超"), "km": km})
    nearby_malls.sort(key=lambda x: x["km"])

    landmarks = []
    for lm in CITY_CORE_LANDMARKS_WGS84.get(ccode, []):
        km = round(core_app.haversine_km(lon, lat, lm["lon"], lm["lat"]), 2)
        landmarks.append({
            "name": lm["name"],
            "category": lm["category"],
            "straightKm": km,
            "estMetroOrBusMin": max(8, round(km * 3.1 + 8)),
            "estDriveMin": max(6, round(km * 2.1 + 4)),
        })

    # Include cached Amap real POIs if available for this compound
    cache_snapshot = core_app.AMAP_CACHE.snapshot_dict()
    cached_real_pois: dict[str, Any] = {}
    for cat in ("dining_all", "takeout_night", "coffee_tea", "malls_supermarket"):
        ckey_v1 = f"poi:{comp['id']}:{cat}:v1"
        ckey_legacy = f"poi:{comp['id']}:{cat}"
        if ckey_v1 in cache_snapshot:
            cached_real_pois[cat] = cache_snapshot[ckey_v1][:10]
        elif ckey_legacy in cache_snapshot:
            cached_real_pois[cat] = cache_snapshot[ckey_legacy][:10]

    snap = _load_beike_snapshot_readonly()
    snap_item = snap.get("matchedCompounds", {}).get(comp["id"], {}) if isinstance(snap, dict) else {}

    meta = core_app.infer_compound_housing_meta(comp)
    dining_cnt = comp.get("diningCount18", 0)
    takeout_level = "夜宵外卖极旺" if dining_cnt >= 45 else "日常外卖丰富" if dining_cnt >= 16 else "清静需外扩"

    return {
        "id": comp["id"],
        "name": comp["name"],
        "cityCode": ccode,
        "county": comp["county"],
        "plate": comp["plate"],
        "coords": {"wgs84": [lon, lat], "gcj02": [gcj_lon, gcj_lat]},
        "spotlightRadiusKm": radius_km,
        "rent": {
            "estRent": snap_item.get("estRentReal") or comp["estRent"],
            "rentShared": snap_item.get("rentShared") or comp.get("rentShared"),
            "rent2b": snap_item.get("rent2b") or comp.get("rent2b"),
            "priceSqm": snap_item.get("priceSqmReal") or comp.get("priceSqm"),
            "source": "beike-snapshot" if snap_item.get("estRentReal") else "政务签约租售比口径估算",
            "listingCount": snap_item.get("listingCount"),
        },
        "housingProfile": {**meta, "takeoutLevel": takeout_level},
        "utilities": {
            "nearestMetro": {"name": comp["metroName"], "km": comp["metroKm"], "lines": comp.get("metroLines", [])},
            "nearbyMetros": nearby_metros[:5],
            "nearbyMalls": nearby_malls[:5],
            "nearestHospital": {"name": comp["hospName"], "km": comp["hospKm"]},
            "nearestPark": {"name": comp["parkName"], "km": comp["parkKm"]},
            "nearestLibrary": {"name": comp["libName"], "km": comp["libKm"]},
            "nearestMarket": {"name": comp["marketName"], "km": comp["marketKm"]},
            "diningClusterCount18": dining_cnt,
            "noiseDb": comp["noiseDb"],
        },
        "landmarkReachability": landmarks,
        "cachedAmapRealPois": cached_real_pois,
    }


def _dijkstra_metro_min(city_code: str, lon1: float, lat1: float, lon2: float, lat2: float) -> tuple[int | None, str]:
    net = core_app.STORE.city_metros.get(city_code, {})
    stations = net.get("stations", [])
    edges = core_app.STORE.metro_edges_by_city.get(city_code, [])
    if not stations or not edges:
        return None, ""
    n = len(stations)
    adj: list[list[tuple[int, float]]] = [[] for _ in range(n)]
    for a, b, w in edges:
        if a < n and b < n:
            adj[a].append((b, float(w)))
            adj[b].append((a, float(w)))

    start_cands = sorted(
        ((i, core_app.haversine_km(lon1, lat1, s["lon"], s["lat"])) for i, s in enumerate(stations)),
        key=lambda x: x[1],
    )[:3]
    dist = [float("inf")] * n
    prev = [-1] * n
    pq: list[tuple[float, int]] = []
    for idx, km in start_cands:
        w = km * 13.5 + 2.5
        if w < dist[idx]:
            dist[idx] = w
            heapq.heappush(pq, (w, idx))

    while pq:
        d, u = heapq.heappop(pq)
        if d > dist[u]:
            continue
        for v, w in adj[u]:
            nd = d + w
            if nd < dist[v]:
                dist[v] = nd
                prev[v] = u
                heapq.heappush(pq, (nd, v))

    end_cands = sorted(
        ((i, core_app.haversine_km(lon2, lat2, s["lon"], s["lat"])) for i, s in enumerate(stations)),
        key=lambda x: x[1],
    )[:3]
    best_total = float("inf")
    best_end = -1
    for idx, km in end_cands:
        tot = dist[idx] + km * 13.5 + 1.5
        if tot < best_total:
            best_total = tot
            best_end = idx
    if best_end < 0 or best_total == float("inf"):
        return None, ""
    path_idxs = []
    cur = best_end
    while cur != -1 and len(path_idxs) < 40:
        path_idxs.append(cur)
        cur = prev[cur]
    path_idxs.reverse()
    s_start = stations[path_idxs[0]]["name"] if path_idxs else ""
    s_end = stations[best_end]["name"]
    return round(best_total), f"从 {s_start}站 乘地铁至 {s_end}站（共经过 {len(path_idxs)} 站）"


def _tool_plan_multimodal_commute(args: dict[str, Any]) -> dict[str, Any]:
    ccode = _resolve_city_code(args.get("city_name_or_code"))
    orig_ref = str(args.get("origin_compound_or_coords") or "").strip()
    dest_ref = str(args.get("destination_name_or_coords") or "").strip()

    orig_comp = _find_compound(orig_ref, ccode)
    orig = (orig_comp["name"], float(orig_comp["lon"]), float(orig_comp["lat"])) if orig_comp else _resolve_point(orig_ref, ccode)
    dest = _resolve_point(dest_ref, ccode)
    if not orig:
        return {"error": f"无法解析起点：{orig_ref}"}
    if not dest:
        return {"error": f"无法解析终点：{dest_ref}"}

    o_name, o_lon, o_lat = orig
    d_name, d_lon, d_lat = dest

    # Prefer cached Amap multimodal result when present
    cache_snap = core_app.AMAP_CACHE.snapshot_dict()
    if orig_comp:
        for k, val in cache_snap.items():
            if k.startswith(f"route:{orig_comp['id']}:") and isinstance(val, dict):
                t_name = val.get("targetName", "")
                if d_name in t_name or t_name in d_name or core_app.haversine_km(d_lon, d_lat, val.get("targetLon", 0), val.get("targetLat", 0)) < 0.35:
                    return {"origin": o_name, "destination": t_name or d_name, "source": "amap-live-cache", "modes": val}

    straight_km = core_app.haversine_km(o_lon, o_lat, d_lon, d_lat)
    road_km = round(max(0.4, straight_km * 1.28), 2)
    riding_min = max(4, round(road_km * 3.8 + 2))
    driving_min = max(4, round(road_km * 2.25 + 4))
    metro_min, metro_desc = _dijkstra_metro_min(ccode, o_lon, o_lat, d_lon, d_lat)
    bus_fallback_min = max(8, round(road_km * 4.2 + 8))
    transit_min = min(metro_min, bus_fallback_min) if metro_min is not None else bus_fallback_min

    return {
        "origin": {"name": o_name, "wgs84": [o_lon, o_lat], "gcj02": list(core_app.wgs84_to_gcj02(o_lon, o_lat))},
        "destination": {"name": d_name, "wgs84": [d_lon, d_lat], "gcj02": list(core_app.wgs84_to_gcj02(d_lon, d_lat))},
        "straightDistanceKm": round(straight_km, 2),
        "source": "spatial-est",
        "transit": {
            "timeMin": transit_min,
            "summary": metro_desc if metro_min is not None and metro_min <= bus_fallback_min else "城区常规公交/短途接驳估算",
        },
        "riding": {"timeMin": riding_min, "distanceKm": road_km},
        "driving": {"timeMin": driving_min, "distanceKm": road_km},
    }


TOOL_HANDLERS = {
    "search_zhejiang_counties": _tool_search_zhejiang_counties,
    "search_rental_compounds": _tool_search_rental_compounds,
    "get_compound_spotlight_detail": _tool_get_compound_spotlight_detail,
    "plan_multimodal_commute": _tool_plan_multimodal_commute,
}


def handle_mcp_jsonrpc(req: dict[str, Any]) -> dict[str, Any] | None:
    """Process a single JSON-RPC 2.0 MCP message; returns None for notifications."""
    req_id = req.get("id")
    method = req.get("method", "")
    params = req.get("params") or {}

    if method == "notifications/initialized" or (method.startswith("notifications/") and req_id is None):
        return None

    if method == "initialize":
        client_ver = params.get("protocolVersion") or SUPPORTED_PROTOCOL_VERSION
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": client_ver,
                "serverInfo": SERVER_INFO,
                "capabilities": {"tools": {"listChanged": False}},
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS_SCHEMA}}

    if method == "tools/call":
        t_name = str(params.get("name") or "")
        t_args = params.get("arguments") or {}
        handler = TOOL_HANDLERS.get(t_name)
        if not handler:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Unknown tool: {t_name}"},
            }
        try:
            payload = handler(t_args)
            is_err = isinstance(payload, dict) and "error" in payload and len(payload) == 1
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False, indent=2)}],
                    "isError": is_err,
                },
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps({"error": str(exc)}, ensure_ascii=False)}],
                    "isError": True,
                },
            }

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def _serve_stdio():
    """Serve MCP over stdin/stdout supporting both newline JSON-RPC and Content-Length framing."""
    stdin_buf = sys.stdin.buffer
    stdout_buf = sys.stdout.buffer

    while True:
        line_bytes = stdin_buf.readline()
        if not line_bytes:
            break
        line = line_bytes.decode("utf-8", errors="replace").strip()
        if not line:
            continue

        framed = False
        if line.lower().startswith("content-length:"):
            framed = True
            content_len = int(line.split(":", 1)[1].strip())
            while True:
                hdr = stdin_buf.readline()
                if not hdr or hdr in (b"\r\n", b"\n"):
                    break
            body = stdin_buf.read(content_len).decode("utf-8", errors="replace")
        else:
            body = line

        try:
            req = json.loads(body)
        except json.JSONDecodeError:
            continue

        resp = handle_mcp_jsonrpc(req)
        if resp is None:
            continue
        raw = json.dumps(resp, ensure_ascii=False).encode("utf-8")
        if framed:
            header = f"Content-Length: {len(raw)}\r\n\r\n".encode("ascii")
            stdout_buf.write(header + raw)
        else:
            stdout_buf.write(raw + b"\n")
        stdout_buf.flush()


def _run_self_test():
    init_resp = handle_mcp_jsonrpc({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}})
    assert init_resp and init_resp["result"]["serverInfo"]["name"] == "openlivability-zhejiang-mcp"

    list_resp = handle_mcp_jsonrpc({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
    tools = list_resp["result"]["tools"]
    assert len(tools) == 4, f"Expected 4 tools, got {len(tools)}"
    print(f"[MCP tools/list] OK ({len(tools)} tools): {[t['name'] for t in tools]}")

    cases = [
        ("search_zhejiang_counties", {"goal": "sojourn", "max_hsr_hangzhou_min": 60, "max_noise_db": 52.0, "limit": 3}),
        ("search_rental_compounds", {"city_name_or_code": "杭州市", "max_rent": 3500, "destination_keyword": "滨江", "limit": 3}),
        ("get_compound_spotlight_detail", {"compound_id_or_name": "秋水苑", "city_name_or_code": "杭州市", "radius_km": 1.8}),
        ("plan_multimodal_commute", {"origin_compound_or_coords": "秋水苑", "destination_name_or_coords": "西湖", "city_name_or_code": "330100"}),
    ]
    for idx, (name, args) in enumerate(cases, 10):
        res = handle_mcp_jsonrpc({"jsonrpc": "2.0", "id": idx, "method": "tools/call", "params": {"name": name, "arguments": args}})
        assert res and res["result"]["isError"] is False, f"{name} returned error: {res}"
        parsed = json.loads(res["result"]["content"][0]["text"])
        print(f"[MCP tools/call:{name}] OK keys={list(parsed.keys())}")
    print("✅ OpenLivability MCP self-test passed (4/4 tools)!")


def main():
    parser = argparse.ArgumentParser(description="OpenLivability (栖居浙里) Native MCP Server")
    parser.add_argument("--self-test", action="store_true", help="Run non-interactive JSON-RPC self-test on all 4 tools")
    args = parser.parse_args()
    if args.self_test:
        _run_self_test()
    else:
        _serve_stdio()


if __name__ == "__main__":
    main()
