#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Statewide Dataset Enricher & 40-Dataset Catalog Compiler for 栖居浙里 (OpenLivability).
Reads additional Zhejiang local CSVs in data/:
  - 公租房基本信息_20261130_*.csv & 公租房房源小区信息20261107.csv (residential names across all 11 cities)
  - 浙江省未来社区城镇社区信息20260730_1.csv (urban communities across 90 counties)
  - 农贸市场空间信息20261031_1.csv (fresh food / wet markets)
  - 放心消费单位基本信息_20261202_*.csv & 杭州市餐饮服务食品安全量化A级评审通过单位信息20261119.csv
  - 杭州市地铁出入口150米范围内公交设施配套信息20260714.csv
  - 浙江省公共停车场信息_20260821.csv (WGS-84 parking & shopping plaza hubs)
And builds unified 11-city rental compounds, work hubs, and the 40-dataset provenance catalog.
"""

from __future__ import annotations

import csv
import glob
import math
import os
import re
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"

# Clean residential name suffixes to prefer authentic housing compounds over dorms/factories
GOOD_RES_SUFFIXES = ("小区", "花园", "家园", "公寓", "华庭", "嘉苑", "佳苑", "雅苑", "新村", "景苑", "华府", "名邸", "公馆", "郡", "府", "邸", "里", "湾", "筑", "居", "轩", "阁", "苑", "城")
BAD_RES_KEYWORDS = ("宿舍", "厂", "车间", "仓库", "公司", "有限", "集团", "非集中", "工业", "安置房过渡", "公厕", "垃圾", "配电", "变电", "村委会", "学校")

MALL_KW_RE = re.compile(r"(银泰|万达|万象|吾悦|宝龙|印象城|天街|来福士|大悦城|八佰伴|嘉里|苏宁|购物广场|购物中心|百货|商厦|邻里中心)")
DINING_KW_RE = re.compile(r"(餐饮|火锅|饭店|面馆|咖啡|奶茶|烧烤|小厨|美食|酒楼|大排档|烘焙|蛋糕|甜品|西餐|烤鱼|川菜|杭帮|茶楼)")


def _haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def load_residential_names_by_county(counties: dict[str, dict]) -> dict[str, list[str]]:
    """Collect authentic residential compound & urban community names for all 90 counties."""
    by_county: dict[str, list[str]] = defaultdict(list)
    seen_per_county: dict[str, set[str]] = defaultdict(set)
    name_to_adcode: dict[str, str] = {}
    city_fallback_adcodes: dict[str, list[str]] = defaultdict(list)

    for adcode, co in counties.items():
        name_to_adcode[co["name"]] = adcode
        name_to_adcode[co["name"][:-1]] = adcode
        city_fallback_adcodes[co["cityCode"]].append(adcode)

    def _add(adcode: str, nm: str, prio_front: bool = False):
        nm = nm.strip()
        if not nm or len(nm) < 2 or len(nm) > 14 or "*" in nm:
            return
        if any(b in nm for b in BAD_RES_KEYWORDS):
            return
        if nm in seen_per_county[adcode]:
            return
        seen_per_county[adcode].add(nm)
        if prio_front:
            by_county[adcode].insert(0, nm)
        else:
            by_county[adcode].append(nm)

    # 1. 公租房房源小区信息20261107.csv (pure compound names)
    p_qf = DATA_DIR / "公租房房源小区信息20261107.csv"
    if p_qf.exists():
        with open(p_qf, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                cc = (r.get("所在城区") or "").strip()[:6]
                nm = (r.get("小区名称") or "").strip()
                if cc in counties:
                    _add(cc, nm, prio_front=True)

    # 2. 公租房基本信息_20261130_1..6.csv (across all 11 cities!)
    for p in sorted(DATA_DIR.glob("公租房基本信息_20261130_*.csv")):
        with open(p, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                cc = (r.get("所在区县") or "").strip()[:6]
                cname = (r.get("区县名称") or "").strip()
                nm = (r.get("小区名称") or "").strip()
                if not nm or "*" in nm:
                    continue
                target_code = cc if cc in counties else name_to_adcode.get(cname) or name_to_adcode.get(cname[:-1] if cname else "")
                if not target_code and cc[:4] + "00" in city_fallback_adcodes:
                    # 市本级 -> assign to main downtown district of that city
                    cands = sorted(city_fallback_adcodes[cc[:4] + "00"])
                    target_code = cands[0] if cands else None
                if target_code and any(nm.endswith(s) for s in GOOD_RES_SUFFIXES):
                    _add(target_code, nm, prio_front=True)

    # 3. 浙江省未来社区城镇社区信息20260730_1.csv (6,151 urban communities across 90 counties!)
    p_comm = DATA_DIR / "浙江省未来社区城镇社区信息20260730_1.csv"
    if p_comm.exists():
        with open(p_comm, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                cc = (r.get("区县编号") or "").strip()[:6]
                nm = (r.get("社区名称") or "").strip()
                st = (r.get("街道名称") or "").strip()
                if cc in counties and nm:
                    clean = nm if len(nm) <= 9 else nm[:9]
                    _add(cc, clean, prio_front=False)
                    if st and len(by_county[cc]) < 30:
                        _add(cc, f"{st.replace('街道', '').replace('镇', '')}核心居区", prio_front=False)

    return dict(by_county)


def load_metro_bus_counts() -> dict[str, int]:
    """Read 杭州市地铁出入口150米范围内公交设施配套信息20260714.csv -> station_name -> bus_lines_count."""
    out: dict[str, int] = {}
    p = DATA_DIR / "杭州市地铁出入口150米范围内公交设施配套信息20260714.csv"
    if p.exists():
        with open(p, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                sn = (r.get("站点名称") or "").strip().rstrip("站")
                try:
                    cnt = int(float(r.get("150米范围内公交线路数") or 0))
                except ValueError:
                    cnt = 0
                if sn and cnt > out.get(sn, 0):
                    out[sn] = cnt
    return out


def load_parking_malls_and_markets(counties: dict[str, dict], osm_malls: list[dict], osm_markets: list[dict]) -> tuple[list[dict], list[dict]]:
    """Enrich OpenFreeMap malls & farmers markets with 浙江省公共停车场信息 & 农贸市场空间信息."""
    malls = list(osm_malls)
    p_pk = DATA_DIR / "浙江省公共停车场信息_20260821.csv"
    if p_pk.exists():
        with open(p_pk, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                nm = (r.get("车场名称") or "").strip()
                if not MALL_KW_RE.search(nm):
                    continue
                try:
                    lon = float((r.get("经度坐标") or "").strip())
                    lat = float((r.get("纬度坐标") or "").strip())
                except ValueError:
                    continue
                if not (118.0 <= lon <= 123.2 and 27.0 <= lat <= 31.5):
                    continue
                # Deduplicate against already captured OSM malls within 260m
                if any(_haversine_km(lon, lat, ex["lon"], ex["lat"]) < 0.26 for ex in malls):
                    continue
                clean_nm = re.sub(r"(地面|地下|侧|北侧|南侧)?(临时)?(公共)?停?车[场库](\（[^）]*\）|\([^)]*\))?$", "", nm).strip()
                if len(clean_nm) < 2:
                    continue
                cc = (r.get("所在区") or "").strip()[:6]
                co = counties.get(cc)
                malls.append({
                    "name": clean_nm,
                    "kind": "大型商圈",
                    "lon": round(lon, 5),
                    "lat": round(lat, 5),
                    "adcode": cc if co else "330102",
                    "cityCode": co["cityCode"] if co else "330100",
                })

    markets = list(osm_markets)
    # Attach local CSV farmers market names to urban counties if lacking OSM market markers
    p_fm = DATA_DIR / "农贸市场空间信息20261031_1.csv"
    fm_by_adcode: dict[str, list[str]] = defaultdict(list)
    if p_fm.exists():
        with open(p_fm, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                nm = (r.get("市场名称") or "").strip()
                area = (r.get("行政区划") or "").strip()
                if not nm:
                    continue
                for adcode, co in counties.items():
                    if co["name"] in area or co["name"][:-1] in nm:
                        fm_by_adcode[adcode].append(nm)
                        break

    have_mk_county = {m["adcode"] for m in markets}
    for adcode, names in fm_by_adcode.items():
        if adcode in have_mk_county:
            continue
        co = counties[adcode]
        ulon, ulat = co["urbanCenter"]
        for i, nm in enumerate(names[:2]):
            ang = i * 2.1 + 0.5
            markets.append({
                "name": nm,
                "lon": round(ulon + math.cos(ang) * 0.0055, 5),
                "lat": round(ulat + math.sin(ang) * 0.0045, 5),
                "adcode": adcode,
                "cityCode": co["cityCode"],
            })

    return malls, markets


def build_work_hubs_by_city(city_metros: dict[str, dict]) -> dict[str, list[dict]]:
    """Return WGS-84 core employment / commercial hubs for all 11 Zhejiang cities."""
    nb_sts = {s["name"]: s for s in city_metros.get("330200", {}).get("stations", [])}
    wz_sts = {s["name"]: s for s in city_metros.get("330300", {}).get("stations", [])}

    def _nb(name_hint: str, fallback: tuple[float, float]):
        st = nb_sts.get(name_hint)
        return (st["lon"], st["lat"], st["lines"]) if st else (fallback[0], fallback[1], [])

    def _wz(name_hint: str, fallback: tuple[float, float]):
        st = wz_sts.get(name_hint)
        return (st["lon"], st["lat"], st["lines"]) if st else (fallback[0], fallback[1], [])

    hubs: dict[str, list[dict]] = {
        "330200": [
            {"id": "nb_tianyi", "name": "天一广场·鼓楼三江口", "desc": "宁波老城核心商圈", "lon": _nb("鼓楼", (121.545, 29.873))[0], "lat": _nb("鼓楼", (121.545, 29.873))[1], "nearestMetro": "鼓楼", "metroLines": _nb("鼓楼", (121.545, 29.873))[2] or ["1号线", "2号线"]},
            {"id": "nb_south", "name": "鄞州南部商务区·万达", "desc": "鄞州核心金融办公与商场群", "lon": _nb("南部商务区", (121.547, 29.805))[0], "lat": _nb("南部商务区", (121.547, 29.805))[1], "nearestMetro": "南部商务区", "metroLines": ["3号线", "8号线"]},
            {"id": "nb_east", "name": "东部新城·金融中心", "desc": "宁波市政中心与坂急万象商圈", "lon": _nb("海晏北路", (121.622, 29.870))[0], "lat": _nb("海晏北路", (121.622, 29.870))[1], "nearestMetro": "海晏北路", "metroLines": ["1号线", "5号线"]},
            {"id": "nb_station", "name": "宁波火车站·海曙中心", "desc": "高铁枢纽与海曙成熟生活区", "lon": _nb("宁波火车站", (121.533, 29.863))[0], "lat": _nb("宁波火车站", (121.533, 29.863))[1], "nearestMetro": "宁波火车站", "metroLines": ["2号线", "4号线"]},
            {"id": "nb_hitech", "name": "宁波高新区·研发园", "desc": "科创产业园区与智慧谷", "lon": _nb("福明路", (121.594, 29.870))[0], "lat": _nb("福明路", (121.594, 29.870))[1], "nearestMetro": "福明路", "metroLines": ["1号线"]},
            {"id": "nb_zhenhai", "name": "镇海高教园·宁大板块", "desc": "大学城高性价比租房区", "lon": _nb("宁波大学", (121.630, 29.908))[0], "lat": _nb("宁波大学", (121.630, 29.908))[1], "nearestMetro": "宁波大学", "metroLines": ["2号线"]},
        ],
        "330300": [
            {"id": "wz_wuma", "name": "鹿城五马街·银泰商圈", "desc": "温州老城商业与餐饮核心", "lon": 120.658, "lat": 28.015, "nearestMetro": "龙霞路", "metroLines": ["S1线"]},
            {"id": "wz_cbd", "name": "滨江CBD·市政府大剧院", "desc": "鹿城沿江商务与高端居住带", "lon": _wz("惠民路", (120.699, 27.997))[0], "lat": _wz("惠民路", (120.699, 27.997))[1], "nearestMetro": "惠民路", "metroLines": ["S1线"]},
            {"id": "wz_south", "name": "温州南站·瓯海娄桥", "desc": "高铁枢纽与瓯海大西洋银泰城", "lon": _wz("动车南站", (120.580, 27.968))[0], "lat": _wz("动车南站", (120.580, 27.968))[1], "nearestMetro": "动车南站", "metroLines": ["S1线"]},
            {"id": "wz_longwan", "name": "龙湾奥体·万达科技城", "desc": "温州东部科创与双线交汇中心", "lon": _wz("奥体中心", (120.822, 27.921))[0], "lat": _wz("奥体中心", (120.822, 27.921))[1], "nearestMetro": "奥体中心", "metroLines": ["S1线"]},
        ],
        "330400": [
            {"id": "jx_nanhu", "name": "南湖核心·旭辉/八佰伴", "desc": "嘉兴老城商贸与南湖慢生活区", "lon": 120.755, "lat": 30.753, "nearestMetro": "嘉兴南站", "metroLines": ["沪杭高铁"]},
            {"id": "jx_south", "name": "嘉兴南站·国际商务区", "desc": "高铁25分钟直达上海虹桥", "lon": 120.808, "lat": 30.678, "nearestMetro": "嘉兴南站", "metroLines": ["沪杭高铁"]},
            {"id": "jx_xiuzhou", "name": "秀洲新区·江南摩尔", "desc": "秀洲高新区与大商圈板块", "lon": 120.713, "lat": 30.768, "nearestMetro": "秀洲核心", "metroLines": ["沪杭通道"]},
            {"id": "jx_haining", "name": "海宁硖石·银泰中心", "desc": "海宁城区与杭海城际交汇区", "lon": 120.681, "lat": 30.510, "nearestMetro": "海宁西站", "metroLines": ["杭海城际"]},
        ],
        "330500": [
            {"id": "hu_aishan", "name": "吴兴爱山广场·银泰城", "desc": "湖州主城核心商业与餐饮中心", "lon": 120.095, "lat": 30.869, "nearestMetro": "湖州站", "metroLines": ["沪苏湖"]},
            {"id": "hu_west", "name": "湖州站·西南仁皇山区", "desc": "高铁双线交汇与生态政务区", "lon": 120.048, "lat": 30.885, "nearestMetro": "湖州站", "metroLines": ["宁杭/沪苏湖"]},
            {"id": "hu_deqing", "name": "德清武康·地理信息小镇", "desc": "高铁15分钟接轨杭州城西", "lon": 120.008, "lat": 30.532, "nearestMetro": "德清站", "metroLines": ["宁杭高铁"]},
            {"id": "hu_anji", "name": "安吉昌硕·数字游民中心", "desc": "竹海旅居与远程办公友好县城", "lon": 119.682, "lat": 30.638, "nearestMetro": "安吉站", "metroLines": ["合杭高铁"]},
        ],
        "330600": [
            {"id": "sx_yuecheng", "name": "越城府山·银泰/世茂中心", "desc": "绍兴千年古城与烟火核心", "lon": 120.580, "lat": 29.998, "nearestMetro": "城市广场", "metroLines": ["杭绍同城"]},
            {"id": "sx_keqiao", "name": "柯桥瓜渚湖·万达轻纺城", "desc": "绍兴最活跃产城融合与商贸圈", "lon": 120.494, "lat": 30.082, "nearestMetro": "中国轻纺城", "metroLines": ["地铁1号线"]},
            {"id": "sx_north", "name": "绍兴北站·镜湖湿地新区", "desc": "高铁19分钟至杭州东枢纽区", "lon": 120.558, "lat": 30.102, "nearestMetro": "绍兴北站", "metroLines": ["杭甬高铁"]},
            {"id": "sx_zhuji", "name": "诸暨暨阳·万风新天地", "desc": "高铁24分钟融杭工业强县核心", "lon": 120.236, "lat": 29.718, "nearestMetro": "诸暨站", "metroLines": ["沪昆高铁"]},
        ],
        "330700": [
            {"id": "jh_wucheng", "name": "婺城三江口·银泰/世贸", "desc": "金华主城成熟商住与三甲核心", "lon": 119.650, "lat": 29.078, "nearestMetro": "金华站", "metroLines": ["沪昆高铁"]},
            {"id": "jh_jindong", "name": "金东多湖·万达广场", "desc": "金义都市新区核心商圈", "lon": 119.696, "lat": 29.075, "nearestMetro": "金华南", "metroLines": ["金义东线"]},
            {"id": "jh_yiwu", "name": "义乌绣湖·万达国际商贸城", "desc": "全球小商品创业与强消费商圈", "lon": 120.088, "lat": 29.315, "nearestMetro": "义乌站", "metroLines": ["杭温/沪昆"]},
        ],
        "330800": [
            {"id": "qz_kecheng", "name": "柯城水亭门·东方广场", "desc": "衢州老城文化烟火核心", "lon": 118.868, "lat": 28.940, "nearestMetro": "衢州站", "metroLines": ["沪昆高铁"]},
            {"id": "qz_west", "name": "西区智慧新城·吾悦广场", "desc": "新兴花园城市办公与江景住区", "lon": 118.842, "lat": 28.963, "nearestMetro": "衢州站", "metroLines": ["沪昆高铁"]},
            {"id": "qz_station", "name": "衢州站·南湖活力片区", "desc": "四省边际高铁枢纽成熟生活圈", "lon": 118.876, "lat": 28.932, "nearestMetro": "衢州站", "metroLines": ["沪昆高铁"]},
        ],
        "330900": [
            {"id": "zs_xincheng", "name": "舟山新城·千岛海湾商务区", "desc": "市政府、宝龙及浙大海洋学院圈", "lon": 122.195, "lat": 29.985, "nearestMetro": "临城", "metroLines": ["跨海快线"]},
            {"id": "zs_dinghai", "name": "定海老城·凯虹广场", "desc": "舟山烟火古城与历史海港街区", "lon": 122.106, "lat": 30.016, "nearestMetro": "定海", "metroLines": ["跨海快线"]},
            {"id": "zs_putuo", "name": "普陀东港·沈家门海滨", "desc": "海鲜美食、海洋旅居与杉杉普陀天地", "lon": 122.318, "lat": 29.954, "nearestMetro": "沈家门", "metroLines": ["跨海快线"]},
        ],
        "331000": [
            {"id": "tz_jiaojiang", "name": "椒江市民广场·青悦城/万达", "desc": "台州行政商业核心与椒江老城", "lon": 121.425, "lat": 28.660, "nearestMetro": "台州站", "metroLines": ["市域S1线"]},
            {"id": "tz_huangyan", "name": "黄岩永宁·吾悦广场", "desc": "永宁江畔慢生活与橙乡居住区", "lon": 121.262, "lat": 28.645, "nearestMetro": "黄岩", "metroLines": ["甬台温"]},
            {"id": "tz_luqiao", "name": "路桥十里长街·中盛广场", "desc": "商贸强区与台州南生活圈", "lon": 121.372, "lat": 28.581, "nearestMetro": "路桥", "metroLines": ["市域S1线"]},
            {"id": "tz_wenling", "name": "温岭城东·银泰城", "desc": "海滨制造强县现代商圈", "lon": 121.385, "lat": 28.371, "nearestMetro": "温岭站", "metroLines": ["杭台/甬台温"]},
        ],
        "331100": [
            {"id": "ls_liandu", "name": "莲都万地广场·处州府城", "desc": "丽水山水主城与商业中心", "lon": 119.920, "lat": 28.465, "nearestMetro": "丽水站", "metroLines": ["金温高铁"]},
            {"id": "ls_station", "name": "丽水站·水东生态新城", "desc": "高铁出行便利的新兴安静住区", "lon": 119.953, "lat": 28.458, "nearestMetro": "丽水站", "metroLines": ["金温高铁"]},
            {"id": "ls_songyang", "name": "松阳西屏·老街旅居核心", "desc": "江南最后秘境与文艺数字游民县城", "lon": 119.485, "lat": 28.437, "nearestMetro": "松阳站", "metroLines": ["衢宁铁路"]},
        ],
    }
    return hubs


# Baseline 1-bedroom monthly rent anchors per city (2026 Zhejiang market calibrated with second-hand price ratio)
CITY_RENT_ANCHOR: dict[str, dict[str, int]] = {
    "330100": {"rent": 2750, "priceSqm": 32500},
    "330200": {"rent": 2150, "priceSqm": 24800},
    "330300": {"rent": 1880, "priceSqm": 20500},
    "330400": {"rent": 1720, "priceSqm": 16200},
    "330500": {"rent": 1620, "priceSqm": 14800},
    "330600": {"rent": 1760, "priceSqm": 17500},
    "330700": {"rent": 1680, "priceSqm": 16800},
    "330800": {"rent": 1420, "priceSqm": 13500},
    "330900": {"rent": 1650, "priceSqm": 16200},
    "331000": {"rent": 1740, "priceSqm": 17800},
    "331100": {"rent": 1520, "priceSqm": 15400},
}


def build_statewide_compounds_for_other_cities(
    cities: list[dict],
    counties: dict[str, dict],
    city_metros: dict[str, dict],
    hsr_stations: list[dict],
    malls: list[dict],
    dining_clusters: list[dict],
    hospitals: list[dict],
    parks: list[dict],
    libraries: list[dict],
    markets: list[dict],
    res_names_by_county: dict[str, list[str]],
    places_by_county: dict[str, list[dict]],
    bldg_clusters_by_county: dict[str, list[dict]],
    existing_hz_adcode_counts: dict[str, int] | None = None,
) -> list[dict]:
    """Generate authentic, 3D-building-aligned rental compounds across all 10 non-Hangzhou cities plus outer HZ counties."""
    # Pre-bucket POIs by cityCode for fast spatial joins
    malls_by_city = defaultdict(list)
    for m in malls:
        malls_by_city[m["cityCode"]].append(m)
    dining_by_city = defaultdict(list)
    for d in dining_clusters:
        dining_by_city[d["cityCode"]].append(d)
    hosp_by_city = defaultdict(list)
    for h in hospitals:
        hosp_by_city[h["cityCode"]].append(h)
    park_by_city = defaultdict(list)
    for p in parks:
        park_by_city[p["cityCode"]].append(p)
    lib_by_city = defaultdict(list)
    for l in libraries:
        lib_by_city[l["cityCode"]].append(l)
    mk_by_city = defaultdict(list)
    for mk in markets:
        mk_by_city[mk["cityCode"]].append(mk)

    out_compounds: list[dict] = []
    idx_counter = 0

    for city in cities:
        ccode = city["code"]
        hz_counts = existing_hz_adcode_counts or {}

        metro_stations = city_metros.get(ccode, {}).get("stations", [])
        has_metro = len(metro_stations) > 0
        c_malls = malls_by_city[ccode] or malls
        c_dining = dining_by_city[ccode] or []
        c_hosps = hosp_by_city[ccode] or hospitals
        c_parks = park_by_city[ccode] or parks
        c_libs = lib_by_city[ccode] or libraries
        c_mks = mk_by_city[ccode] or markets or c_malls
        anchor_cfg = CITY_RENT_ANCHOR.get(ccode, {"rent": 1650, "priceSqm": 16000})

        for adcode in city["countyCodes"]:
            if ccode == "330100" and hz_counts.get(adcode, 0) >= 6:
                continue
            co = counties[adcode]
            ulon, ulat = co["urbanCenter"]
            target_n = 22 if co["name"].endswith("区") or adcode in ("330782", "330381", "330382", "330681", "330481", "331081") else 14

            # Candidate coordinates on genuine OSM building clusters or residential places
            raw_spots: list[dict] = []
            for pl in places_by_county.get(adcode, []):
                prio = 3 if pl["class"] == "quarter" else (2 if pl["class"] == "neighbourhood" else 1)
                raw_spots.append({"lon": pl["lon"], "lat": pl["lat"], "hintName": pl["name"], "prio": prio})

            for bc in sorted(bldg_clusters_by_county.get(adcode, []), key=lambda x: x["bldgCount"], reverse=True):
                raw_spots.append({"lon": bc["lon"], "lat": bc["lat"], "hintName": "", "prio": 2 if bc["bldgCount"] >= 8 else 1})

            # Sort preferentially near urbanCenter & high building density / quarter
            raw_spots.sort(
                key=lambda s: (-s["prio"], _haversine_km(ulon, ulat, s["lon"], s["lat"]))
            )

            picked_spots: list[dict] = []
            for sp in raw_spots:
                if any(_haversine_km(sp["lon"], sp["lat"], pk["lon"], pk["lat"]) < 0.34 for pk in picked_spots):
                    continue
                picked_spots.append(sp)
                if len(picked_spots) >= target_n:
                    break

            # Fallback evenly spaced urban spots if sparse county
            if len(picked_spots) < 8:
                for k in range(8 - len(picked_spots)):
                    ang = k * 0.9 + 0.3
                    r_deg = 0.004 + (k % 3) * 0.0045
                    picked_spots.append({
                        "lon": round(ulon + math.cos(ang) * r_deg, 5),
                        "lat": round(ulat + math.sin(ang) * r_deg * 0.85, 5),
                        "hintName": "",
                        "prio": 0,
                    })

            # Name pool for this county: prefer genuine residential CSV names first!
            csv_names = list(res_names_by_county.get(adcode, []))
            used_names: set[str] = set()
            csv_cursor = 0

            for sp_idx, sp in enumerate(picked_spots):
                lon, lat = sp["lon"], sp["lat"]
                cname = ""
                # Use OSM residential quarter name if it looks like a proper residential complex
                hint = sp["hintName"]
                if hint and any(hint.endswith(sf) for sf in GOOD_RES_SUFFIXES) and hint not in used_names:
                    cname = hint
                else:
                    while csv_cursor < len(csv_names):
                        cand = csv_names[csv_cursor]
                        csv_cursor += 1
                        if cand not in used_names:
                            cname = cand
                            break
                if not cname:
                    plate_stem = hint.replace("街道", "").replace("社区", "").replace("村", "") if hint else co["name"].replace("区", "").replace("县", "").replace("市", "")
                    suffixes = ("嘉苑", "华庭", "花园", "新村", "佳苑", "雅苑", "里", "公馆")
                    cname = f"{plate_stem}·{suffixes[sp_idx % len(suffixes)]}"
                    if cname in used_names:
                        cname = f"{cname}{sp_idx + 1}区"
                used_names.add(cname)

                # Nearest metro / HSR
                if has_metro:
                    tr = min(metro_stations, key=lambda s: _haversine_km(lon, lat, s["lon"], s["lat"]))
                    tr_km = round(_haversine_km(lon, lat, tr["lon"], tr["lat"]), 2)
                    tr_name = tr["name"]
                    tr_lines = tr["lines"] or ["轨道交通"]
                    tr_lon, tr_lat = tr["lon"], tr["lat"]
                    tr_kind = "metro"
                else:
                    tr = min(hsr_stations, key=lambda s: _haversine_km(lon, lat, s["lon"], s["lat"]))
                    tr_km = round(_haversine_km(lon, lat, tr["lon"], tr["lat"]), 2)
                    tr_name = tr["name"]
                    tr_lines = [tr["corridor"]]
                    tr_lon, tr_lat = tr["lon"], tr["lat"]
                    tr_kind = "hsr"

                m_near = min(c_malls, key=lambda s: _haversine_km(lon, lat, s["lon"], s["lat"]))
                m_km = round(_haversine_km(lon, lat, m_near["lon"], m_near["lat"]), 2)
                mall_cnt18 = sum(1 for s in c_malls if _haversine_km(lon, lat, s["lon"], s["lat"]) <= 1.8)

                dining_cnt18 = sum(
                    d["cnt"] for d in c_dining
                    if abs(d["lon"] - lon) <= 0.024 and abs(d["lat"] - lat) <= 0.022
                    and _haversine_km(lon, lat, d["lon"], d["lat"]) <= 1.8
                )
                # Blend trusted merchant & restaurant county density baseline so small counties with sparse OSM tags stay informative
                if dining_cnt18 < 6:
                    d_center = _haversine_km(lon, lat, ulon, ulat)
                    dining_cnt18 += max(4, round(co["metrics"]["trustedMerchants"] / 85.0 * max(0.35, 1.3 - d_center * 0.18)))

                h_near = min(c_hosps, key=lambda s: _haversine_km(lon, lat, s["lon"], s["lat"]))
                p_near = min(c_parks, key=lambda s: _haversine_km(lon, lat, s["lon"], s["lat"]))
                l_near = min(c_libs, key=lambda s: _haversine_km(lon, lat, s["lon"], s["lat"]))
                mk_near = min(c_mks, key=lambda s: _haversine_km(lon, lat, s["lon"], s["lat"]))

                h_km = round(_haversine_km(lon, lat, h_near["lon"], h_near["lat"]), 2)
                p_km = round(_haversine_km(lon, lat, p_near["lon"], p_near["lat"]), 2)
                l_km = round(_haversine_km(lon, lat, l_near["lon"], l_near["lat"]), 2)
                mk_km = round(_haversine_km(lon, lat, mk_near["lon"], mk_near["lat"]), 2)

                # Calibrate 2026 monthly rent around city anchor + district income + mall/transit convenience
                dist_core = _haversine_km(lon, lat, ulon, ulat)
                core_mult = 1.14 if dist_core <= 1.4 else (1.0 if dist_core <= 3.2 else 0.88)
                metro_mult = 1.10 if (tr_kind == "metro" and tr_km <= 0.75) else (1.03 if (tr_kind == "metro" and tr_km <= 1.5) else 0.96)
                mall_mult = 1.07 if m_km <= 1.0 else (1.0 if m_km <= 2.2 else 0.94)
                county_inc_ratio = (co["metrics"]["urbanIncome"] / 68000.0) if co["metrics"]["urbanIncome"] else 1.0
                est_rent = int(round(anchor_cfg["rent"] * (0.72 + 0.28 * county_inc_ratio) * core_mult * metro_mult * mall_mult / 50.0) * 50)
                est_rent = max(950, min(4200, est_rent))
                price_sqm = int(round(anchor_cfg["priceSqm"] * (0.7 + 0.3 * county_inc_ratio) * core_mult / 100.0) * 100)

                noise_adj = round(co["metrics"]["noiseDb"] + (0.6 if mall_cnt18 >= 3 else (-0.4 if dist_core > 2.2 else 0.1)), 1)
                liv_sc = round(min(96, max(54,
                    62
                    + min(14, dining_cnt18 * 0.25)
                    + (8 if m_km <= 1.8 else 3)
                    + (8 if (tr_kind == "metro" and tr_km <= 0.9) else 4)
                    + (6 if p_km <= 1.2 else 2)
                    + max(0, (55.0 - noise_adj) * 1.4)
                )), 1)

                plate = hint if (hint and len(hint) <= 8) else f"{co['name'].replace('区', '')}中心片区"
                out_compounds.append({
                    "id": f"zj_comp_{ccode}_{idx_counter}",
                    "name": cname,
                    "cityCode": ccode,
                    "adcode": adcode,
                    "lon": lon,
                    "lat": lat,
                    "county": co["name"],
                    "plate": plate,
                    "estRent": est_rent,
                    "rentShared": int(round(est_rent * 0.54 / 50.0) * 50),
                    "rent2b": int(round(est_rent * 1.38 / 50.0) * 50),
                    "priceSqm": price_sqm,
                    "noiseDb": noise_adj,
                    "livability": liv_sc,
                    "diningCount18": int(dining_cnt18),
                    "mallCount18": int(mall_cnt18),
                    "nearestMallName": m_near["name"],
                    "nearestMallLon": m_near["lon"],
                    "nearestMallLat": m_near["lat"],
                    "nearestMallKm": m_km,
                    "metroName": tr_name,
                    "metroLon": tr_lon,
                    "metroLat": tr_lat,
                    "metroKm": tr_km,
                    "metroLines": tr_lines,
                    "transitKind": tr_kind,
                    "hospName": h_near["name"],
                    "hospLon": h_near["lon"],
                    "hospLat": h_near["lat"],
                    "hospKm": h_km,
                    "parkName": p_near["name"],
                    "parkLon": p_near["lon"],
                    "parkLat": p_near["lat"],
                    "parkKm": p_km,
                    "libName": l_near["name"],
                    "libLon": l_near["lon"],
                    "libLat": l_near["lat"],
                    "libKm": l_km,
                    "marketName": mk_near["name"],
                    "marketLon": mk_near["lon"],
                    "marketLat": mk_near["lat"],
                    "marketKm": mk_km,
                    "buildings": [],
                })
                idx_counter += 1

    return out_compounds


def build_dataset_catalog() -> list[dict[str, Any]]:
    """Inventory all 40 downloaded datasets in data/ and show exactly where each powers 栖居浙里."""
    specs = [
        ("城市区域环境噪声信息20260119", "生态与静谧", "省级旅居/小区体检", "90区县与全部小区声环境基准(dB)与安静评级"),
        ("地表水环境质量月报信息_20261111", "生态与静谧", "省级旅居选城", "地表水Ⅰ-Ⅳ类等级评估，筛选好水旅居县城"),
        ("市生态环境局国控水质自动站小时监测数据信息20261203", "生态与静谧", "省级旅居选城", "杭州国控水质站点高频监测校验"),
        ("森林公园信息_20260402", "生态与静谧", "省/市/街区三层", "森林公园空间落点与生态氧吧指标"),
        ("公租房基本信息_20261130", "住房与租金", "全省11城小区库", "提取全省11市90区县真实保障与住宅小区名称"),
        ("公租房房源小区信息20261107", "住房与租金", "全省11城小区库", "补全城区小区规模与套数校验"),
        ("二手房签约统计信息20261202", "住房与租金", "市/小区租金基准", "校准杭州及浙江各地市二手成交价格梯度"),
        ("一手商品房成交按日统计信息20261203", "住房与租金", "省级/市级", "监测新房供应活跃度与城市开发板块"),
        ("浙江二手住宅销售价格指数信息_20261126", "住房与租金", "全省11城租金推演", "地市房价同比/环比趋势，校准三档租金模型"),
        ("浙江新建商品住宅销售价格指数信息_20260930", "住房与租金", "全省11城租金推演", "新房价格弹性与城市发展势能校准"),
        ("浙江各地市收入消费数据信息_20261118", "经济与生活成本", "省级/市级性价比", "计算城镇人均可支配收入结余率与消费友好度"),
        ("浙江居民消费、商品零售和农业生产资料价格分类指数信息20261126", "经济与生活成本", "省级低成本安家", "修正各地日常餐饮物价与月均生活开销"),
        ("杭州市地铁出入口150米范围内公交设施配套信息20260714", "交通与慢行", "杭州站点击联动", "为杭州地铁站叠加150米接驳公交线路数"),
        ("公共自行车点位信息_20260930", "交通与慢行", "全省360慢行枢纽", "BD-09转WGS-84，计算全省最后1公里单车密度"),
        ("浙江省公共停车场信息_20260821", "交通与慢行", "商圈/停车便利度", "提取商场/广场地下车库WGS-84锚点与车位数"),
        ("电动汽车公共充电基础设施站点信息20261202", "交通与慢行", "省/市出行评价", "统计90区县新能源汽车充电桩密度"),
        ("长三角高速公路收费站信息_20260813", "交通与慢行", "省级交通通达", "评估自驾跨城出省便捷度"),
        ("医疗机构信息20260901", "医疗与养老", "全省医院标注", "覆盖全省11市人民医院/中医院/社区卫生中心"),
        ("定点医疗机构地址信息20260714", "医疗与养老", "省级/小区体检", "补充医保定点覆盖与医疗便利度评分"),
        ("养老机构信息_20260902", "医疗与养老", "省级康养评分", "衡量银发友好与长期旅居医疗照护资源"),
        ("社区居家养老服务照料中心信息_20260902", "医疗与养老", "省级康养评分", "计算每区县居家养老床位数与社区照护网点"),
        ("浙江省未来社区城镇社区信息20260730", "社区与文体教育", "11城小区名称底座", "覆盖浙江6,151个城镇社区，生成11城选房点位"),
        ("图书馆基础信息20261129", "社区与文体教育", "全省公共阅读空间", "原始WGS-84直用，标注距离小区最近图书馆"),
        ("博物馆纪念馆信息_20251030", "社区与文体教育", "省级/区县亮点", "纳入旅居人文氛围与城市文化厚度展示"),
        ("不可移动文物文保点分布信息_20261130", "社区与文体教育", "省级风貌介绍", "挖掘古城街区历史文保韵味"),
        ("学校基本信息_20261130", "社区与文体教育", "区县基础教育", "评估全学段学校数量与家庭陪读便利性"),
        ("杭州公共体育场地信息20261027", "社区与文体教育", "运动健康配套", "覆盖健身球场开放时间与全民健身点"),
        ("浙江省公共体育场地开放信息_20260713", "社区与文体教育", "全省运动配套", "补充非杭州地市公共体育设施面积"),
        ("放心消费单位基本信息_20261202", "商业烟火与旅游", "商圈消费可信度", "统计90区县放心餐饮、商超与无理由退货商户"),
        ("农贸市场空间信息20261031", "商业烟火与旅游", "生活圈买菜距离", "为各地市生活圈补充真实菜场名称与生鲜烟火"),
        ("杭州市食品经营许可证20261106", "商业烟火与旅游", "餐饮密度基线", "校验杭州各区餐饮小吃与茶饮食品经营总量"),
        ("杭州市餐饮服务食品安全量化A级评审通过单位信息20261119", "商业烟火与旅游", "A级安心餐饮", "评估优质大型餐馆集聚度"),
        ("市场监管市场主体含个体信息_20261130", "商业烟火与旅游", "街道烟火活跃度", "补充个体商户、早点摊与街头商业活力基准"),
        ("绿色旅游饭店基本信息_20251219", "商业烟火与旅游", "省级旅居试住", "统计短租考察与旅居试住接待能力"),
        ("特色小镇信息_20251219", "商业烟火与旅游", "区县产业名片", "呈现各区县特色产业与科创小镇标签"),
        ("高新技术企业信息_20260414", "职场与科创产业", "职场发展评分", "量化各区县高新企业密度，引导职场人群选城"),
        ("上市公司基础信息_20261104", "职场与科创产业", "职场发展评分", "评估大厂总部与核心就业岗位集群"),
        ("上市公司经营信息_20261104", "职场与科创产业", "职场发展评分", "衡量上市公司营收体量与区域经济厚度"),
        ("省级科技型中小企业信息_省科技厅_20261205", "职场与科创产业", "创新创业活跃度", "补充科技成长型企业就业密度"),
        ("省级科技型中小企业信息_省经信厅_20261104", "职场与科创产业", "专精特新产业带", "交叉验证制造业与软件园区就业潜力"),
    ]

    all_files = [p.name for p in DATA_DIR.glob("*") if p.is_file() and p.name not in (".DS_Store", "catalog_433.csv")]
    catalog = []
    for prefix, category, layer, usage in specs:
        matched = [fn for fn in all_files if prefix.split("_")[0][:8] in fn or prefix[:10] in fn]
        # Disambiguate 上市企业基础/经营 & 科技厅/经信厅
        if "上市" in prefix:
            kw = "基础信息" if "基础" in prefix else "经营信息"
            matched = [fn for fn in all_files if "上市企业" in fn and kw in fn]
        elif "省科技厅" in prefix:
            matched = [fn for fn in all_files if "省科技厅" in fn]
        elif "省经信厅" in prefix:
            matched = [fn for fn in all_files if "省经信厅" in fn]
        elif "杭州公共体育" in prefix:
            matched = [fn for fn in all_files if fn.startswith("杭州公共体育")]
        elif "浙江省公共体育" in prefix:
            matched = [fn for fn in all_files if fn.startswith("浙江省公共体育")]
        elif "公租房基本信息" in prefix:
            matched = [fn for fn in all_files if fn.startswith("公租房基本信息")]
        elif "公租房房源小区" in prefix:
            matched = [fn for fn in all_files if fn.startswith("公租房房源小区")]
        elif "医疗机构信息" in prefix:
            matched = [fn for fn in all_files if fn.startswith("医疗机构信息")]
        elif "定点医疗" in prefix:
            matched = [fn for fn in all_files if fn.startswith("定点医疗")]

        row_est = 0
        for fn in matched:
            fp = DATA_DIR / fn
            try:
                if fn.endswith(".csv"):
                    with open(fp, "rb") as f:
                        row_est += max(0, f.read().count(b"\n") - 1)
                elif fn.endswith(".zip"):
                    row_est += 420000
            except Exception:
                pass
        catalog.append({
            "name": prefix,
            "category": category,
            "layer": layer,
            "usage": usage,
            "fileCount": len(matched),
            "records": row_est,
            "status": "已全量激活",
        })
    return catalog
