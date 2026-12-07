#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
栖居浙里 (OpenLivability) Unified WGS-84 Spatial ETL Pipeline.
Compiles:
  1. webapp/public/data/zj_livability.json  (11 Zhejiang cities, 90 counties, HSR network,
     Hangzhou/Ningbo/Wenzhou metro topologies, and statewide WGS-84 POI anchors)
  2. webapp/public/data/hz_deep.json        (Hangzhou deep commute graph, 9 work hubs,
     H3/hex land grid cells, 424 residential compounds + extracted 3D building footprints)

Coordinate discipline (verified against OpenFreeMap / OSM):
  - DataV GeoJSON (330000_full.json / zj_counties.json) : GCJ-02 -> WGS-84
  - Metro JSONs (hz / ningbo / wenzhou)                : GCJ-02 -> WGS-84
  - landmarks_hz.py (hospitals / parks / lib extras)   : GCJ-02 -> WGS-84
  - hz_hexes.json                                      : GCJ-02 -> WGS-84
  - 图书馆基础信息*.csv                                  : WGS-84 (keep as-is!)
  - 公共自行车点位信息_*.csv                             : BD-09  -> WGS-84
  - hz_3d_world.json & hz_zones.json                   : WGS-84 (keep as-is!)
"""

from __future__ import annotations

import csv
import glob
import json
import math
import os
import re
from collections import defaultdict
from pathlib import Path

from landmarks_hz import HZ_HOSPITALS, HZ_LIBRARIES_EXTRA, HZ_PARKS
from ofm_extractor import (
    calibrate_all_urban_centers,
    extract_statewide_z14_features,
    fetch_z9_zhejiang_places,
    get_planet_tile_template,
)
from statewide_datasets import (
    build_dataset_catalog,
    build_statewide_compounds_for_other_cities,
    build_work_hubs_by_city,
    load_metro_bus_counts,
    load_parking_malls_and_markets,
    load_residential_names_by_county,
)

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
GEO_DIR = ROOT / "pipeline" / "geo"
PUBLIC_DATA_DIR = ROOT / "webapp" / "public" / "data"


# ---------- Coordinate Transforms ----------

def _transform_lat(x: float, y: float) -> float:
    ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
    ret += (20.0 * math.sin(y * math.pi) + 40.0 * math.sin(y / 3.0 * math.pi)) * 2.0 / 3.0
    ret += (160.0 * math.sin(y / 12.0 * math.pi) + 320.0 * math.sin(y * math.pi / 30.0)) * 2.0 / 3.0
    return ret


def _transform_lon(x: float, y: float) -> float:
    ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
    ret += (20.0 * math.sin(x * math.pi) + 40.0 * math.sin(x / 3.0 * math.pi)) * 2.0 / 3.0
    ret += (150.0 * math.sin(x / 12.0 * math.pi) + 300.0 * math.sin(x / 30.0 * math.pi)) * 2.0 / 3.0
    return ret


def gcj02_to_wgs84(lon: float, lat: float) -> tuple[float, float]:
    a = 6378245.0
    ee = 0.00669342162296594323
    dlat = _transform_lat(lon - 105.0, lat - 35.0)
    dlon = _transform_lon(lon - 105.0, lat - 35.0)
    radlat = lat / 180.0 * math.pi
    magic = math.sin(radlat)
    magic = 1.0 - ee * magic * magic
    sqrtmagic = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((a * (1.0 - ee)) / (magic * sqrtmagic) * math.pi)
    dlon = (dlon * 180.0) / (a / sqrtmagic * math.cos(radlat) * math.pi)
    return lon - dlon, lat - dlat


def bd09_to_wgs84(lon: float, lat: float) -> tuple[float, float]:
    x_pi = math.pi * 3000.0 / 180.0
    x = lon - 0.0065
    y = lat - 0.006
    z = math.sqrt(x * x + y * y) - 0.00002 * math.sin(y * x_pi)
    theta = math.atan2(y, x) - 0.000003 * math.cos(x * x_pi)
    gcj_lon = z * math.cos(theta)
    gcj_lat = z * math.sin(theta)
    return gcj02_to_wgs84(gcj_lon, gcj_lat)


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def convert_ring_gcj_to_wgs(ring: list[list[float]], precision: int = 4) -> list[list[float]]:
    out = []
    for pt in ring:
        wlon, wlat = gcj02_to_wgs84(float(pt[0]), float(pt[1]))
        out.append([round(wlon, precision), round(wlat, precision)])
    if len(out) >= 3 and out[0] != out[-1]:
        out.append(out[0])
    return out


def extract_wgs_rings_from_geojson(geom: dict, step: int = 3, precision: int = 4) -> list[list[list[float]]]:
    rings: list[list[list[float]]] = []
    gtype = geom.get("type")
    coords = geom.get("coordinates", [])

    def _simp(raw_ring: list[list[float]]) -> list[list[float]]:
        if len(raw_ring) <= 12:
            sub = raw_ring
        else:
            sub = raw_ring[::step]
            if sub[-1] != raw_ring[-1]:
                sub.append(raw_ring[-1])
        return convert_ring_gcj_to_wgs(sub, precision=precision)

    if gtype == "Polygon" and coords:
        rings.append(_simp(coords[0]))
    elif gtype == "MultiPolygon":
        for poly in coords:
            if poly and len(poly[0]) >= 4:
                rings.append(_simp(poly[0]))
    return rings


def compute_bbox(rings: list[list[list[float]]]) -> list[float]:
    lons = [p[0] for r in rings for p in r]
    lats = [p[1] for r in rings for p in r]
    if not lons:
        return [118.0, 27.0, 123.0, 31.5]
    return [round(min(lons), 4), round(min(lats), 4), round(max(lons), 4), round(max(lats), 4)]


# ---------- Real Zhejiang HSR Stations (WGS-84) & Corridors ----------

# Coordinates aligned with OpenStreetMap / WGS-84 and official railway travel durations
HSR_STATIONS = [
    {"name": "杭州东站", "lon": 120.2091, "lat": 30.2913, "toHzMin": 0, "toShMin": 46, "direct": True, "corridor": "枢纽中心"},
    {"name": "杭州南站", "lon": 120.2925, "lat": 30.1722, "toHzMin": 12, "toShMin": 58, "direct": True, "corridor": "杭长/杭黄"},
    {"name": "杭州西站", "lon": 119.9746, "lat": 30.2943, "toHzMin": 16, "toShMin": 60, "direct": True, "corridor": "合杭/沪苏湖"},
    {"name": "富阳站", "lon": 119.9922, "lat": 29.9964, "toHzMin": 22, "toShMin": 72, "direct": True, "corridor": "杭黄高铁"},
    {"name": "桐庐站", "lon": 119.6989, "lat": 29.7825, "toHzMin": 38, "toShMin": 88, "direct": True, "corridor": "杭黄高铁"},
    {"name": "建德站", "lon": 119.3765, "lat": 29.4716, "toHzMin": 46, "toShMin": 96, "direct": True, "corridor": "杭黄高铁"},
    {"name": "千岛湖站", "lon": 119.1469, "lat": 29.6606, "toHzMin": 55, "toShMin": 108, "direct": True, "corridor": "杭黄高铁"},
    {"name": "德清站", "lon": 120.0086, "lat": 30.5318, "toHzMin": 15, "toShMin": 68, "direct": True, "corridor": "宁杭高铁"},
    {"name": "湖州站", "lon": 120.0298, "lat": 30.8693, "toHzMin": 22, "toShMin": 45, "direct": True, "corridor": "沪苏湖/宁杭"},
    {"name": "安吉站", "lon": 119.6229, "lat": 30.7204, "toHzMin": 42, "toShMin": 65, "direct": True, "corridor": "合杭高铁"},
    {"name": "长兴站", "lon": 119.8694, "lat": 30.9888, "toHzMin": 29, "toShMin": 64, "direct": True, "corridor": "宁杭高铁"},
    {"name": "海宁西站", "lon": 120.4319, "lat": 30.4366, "toHzMin": 14, "toShMin": 34, "direct": True, "corridor": "沪杭高铁"},
    {"name": "桐乡站", "lon": 120.5256, "lat": 30.5482, "toHzMin": 19, "toShMin": 28, "direct": True, "corridor": "沪杭高铁"},
    {"name": "嘉兴南站", "lon": 120.8079, "lat": 30.6775, "toHzMin": 26, "toShMin": 25, "direct": True, "corridor": "沪杭高铁"},
    {"name": "嘉善南站", "lon": 120.9463, "lat": 30.8012, "toHzMin": 33, "toShMin": 21, "direct": True, "corridor": "沪杭高铁"},
    {"name": "绍兴北站", "lon": 120.5582, "lat": 30.1016, "toHzMin": 19, "toShMin": 68, "direct": True, "corridor": "杭甬高铁"},
    {"name": "上虞北站", "lon": 120.8712, "lat": 30.0725, "toHzMin": 28, "toShMin": 78, "direct": True, "corridor": "杭甬高铁"},
    {"name": "嵊州新昌站", "lon": 120.8406, "lat": 29.5419, "toHzMin": 36, "toShMin": 88, "direct": True, "corridor": "杭台高铁"},
    {"name": "余姚北站", "lon": 121.1583, "lat": 30.1049, "toHzMin": 37, "toShMin": 86, "direct": True, "corridor": "杭甬高铁"},
    {"name": "宁波站", "lon": 121.5335, "lat": 29.8634, "toHzMin": 52, "toShMin": 102, "direct": True, "corridor": "杭甬高铁"},
    {"name": "奉化站", "lon": 121.4648, "lat": 29.6691, "toHzMin": 64, "toShMin": 116, "direct": True, "corridor": "甬台温铁路"},
    {"name": "宁海站", "lon": 121.4547, "lat": 29.3106, "toHzMin": 76, "toShMin": 128, "direct": True, "corridor": "甬台温铁路"},
    {"name": "三门县站", "lon": 121.3767, "lat": 29.0861, "toHzMin": 82, "toShMin": 134, "direct": True, "corridor": "甬台温铁路"},
    {"name": "天台山站", "lon": 121.0315, "lat": 29.1674, "toHzMin": 58, "toShMin": 112, "direct": True, "corridor": "杭台高铁"},
    {"name": "临海站", "lon": 121.2089, "lat": 28.8878, "toHzMin": 72, "toShMin": 126, "direct": True, "corridor": "杭台高铁"},
    {"name": "台州站", "lon": 121.3712, "lat": 28.6591, "toHzMin": 80, "toShMin": 136, "direct": True, "corridor": "杭台高铁"},
    {"name": "温岭站", "lon": 121.2815, "lat": 28.4316, "toHzMin": 92, "toShMin": 148, "direct": True, "corridor": "甬台温铁路"},
    {"name": "仙居站", "lon": 120.7524, "lat": 28.8075, "toHzMin": 88, "toShMin": 142, "direct": True, "corridor": "金台铁路"},
    {"name": "温州南站", "lon": 120.5795, "lat": 27.9679, "toHzMin": 116, "toShMin": 170, "direct": True, "corridor": "金温/杭温"},
    {"name": "楠溪江站", "lon": 120.7332, "lat": 28.2091, "toHzMin": 75, "toShMin": 128, "direct": True, "corridor": "杭温高铁"},
    {"name": "瑞安站", "lon": 120.6656, "lat": 27.7676, "toHzMin": 130, "toShMin": 185, "direct": True, "corridor": "甬台温铁路"},
    {"name": "平阳站", "lon": 120.5567, "lat": 27.6486, "toHzMin": 138, "toShMin": 195, "direct": True, "corridor": "甬台温铁路"},
    {"name": "苍南站", "lon": 120.4318, "lat": 27.5159, "toHzMin": 148, "toShMin": 205, "direct": True, "corridor": "甬台温铁路"},
    {"name": "诸暨站", "lon": 120.1945, "lat": 29.7131, "toHzMin": 24, "toShMin": 74, "direct": True, "corridor": "沪昆高铁"},
    {"name": "义乌站", "lon": 120.0398, "lat": 29.3652, "toHzMin": 34, "toShMin": 84, "direct": True, "corridor": "沪昆高铁"},
    {"name": "东阳横店站", "lon": 120.2898, "lat": 29.1526, "toHzMin": 45, "toShMin": 96, "direct": True, "corridor": "杭温高铁"},
    {"name": "金华站", "lon": 119.6317, "lat": 29.1105, "toHzMin": 48, "toShMin": 98, "direct": True, "corridor": "沪昆高铁"},
    {"name": "兰溪东站", "lon": 119.5122, "lat": 29.2102, "toHzMin": 55, "toShMin": 108, "direct": True, "corridor": "金建铁路"},
    {"name": "武义北站", "lon": 119.8394, "lat": 28.9182, "toHzMin": 58, "toShMin": 112, "direct": True, "corridor": "金温高铁"},
    {"name": "永康南站", "lon": 120.0329, "lat": 28.8671, "toHzMin": 64, "toShMin": 118, "direct": True, "corridor": "金温高铁"},
    {"name": "缙云西站", "lon": 120.0352, "lat": 28.6656, "toHzMin": 74, "toShMin": 128, "direct": True, "corridor": "金温高铁"},
    {"name": "丽水站", "lon": 119.9533, "lat": 28.4581, "toHzMin": 82, "toShMin": 138, "direct": True, "corridor": "金温高铁"},
    {"name": "青田站", "lon": 120.2952, "lat": 28.1337, "toHzMin": 98, "toShMin": 154, "direct": True, "corridor": "金温高铁"},
    {"name": "松阳站", "lon": 119.4850, "lat": 28.4368, "toHzMin": 115, "toShMin": 172, "direct": True, "corridor": "衢宁铁路"},
    {"name": "遂昌站", "lon": 119.2593, "lat": 28.5988, "toHzMin": 102, "toShMin": 158, "direct": True, "corridor": "衢宁铁路"},
    {"name": "龙泉市站", "lon": 119.1243, "lat": 28.0811, "toHzMin": 145, "toShMin": 200, "direct": True, "corridor": "衢宁铁路"},
    {"name": "庆元站", "lon": 119.0518, "lat": 27.6261, "toHzMin": 170, "toShMin": 225, "direct": True, "corridor": "衢宁铁路"},
    {"name": "龙游站", "lon": 119.1704, "lat": 29.0114, "toHzMin": 58, "toShMin": 110, "direct": True, "corridor": "沪昆高铁"},
    {"name": "衢州站", "lon": 118.8755, "lat": 28.9324, "toHzMin": 65, "toShMin": 118, "direct": True, "corridor": "沪昆高铁"},
    {"name": "江山站", "lon": 118.6188, "lat": 28.7747, "toHzMin": 76, "toShMin": 128, "direct": True, "corridor": "沪昆高铁"},
    {"name": "开化站", "lon": 118.4337, "lat": 29.1045, "toHzMin": 120, "toShMin": 175, "direct": True, "corridor": "衢九铁路"},
    {"name": "常山站", "lon": 118.5133, "lat": 28.9182, "toHzMin": 105, "toShMin": 160, "direct": True, "corridor": "衢九铁路"},
]

HSR_CORRIDORS = [
    {
        "name": "沪杭高铁",
        "coords": [[120.2091, 30.2913], [120.4319, 30.4366], [120.5256, 30.5482], [120.8079, 30.6775], [120.9463, 30.8012], [121.3186, 31.1941]],
    },
    {
        "name": "杭黄高铁",
        "coords": [[120.2091, 30.2913], [120.2925, 30.1722], [119.9922, 29.9964], [119.6989, 29.7825], [119.3765, 29.4716], [119.1469, 29.6606]],
    },
    {
        "name": "宁杭 / 沪苏湖廊道",
        "coords": [[120.2091, 30.2913], [120.0086, 30.5318], [120.0298, 30.8693], [119.8694, 30.9888]],
    },
    {
        "name": "沪苏湖—安吉线",
        "coords": [[121.3186, 31.1941], [120.0298, 30.8693], [119.6229, 30.7204], [119.9746, 30.2943], [120.2091, 30.2913]],
    },
    {
        "name": "杭甬温沿海高铁",
        "coords": [
            [120.2091, 30.2913], [120.5582, 30.1016], [120.8712, 30.0725], [121.1583, 30.1049],
            [121.5335, 29.8634], [121.4648, 29.6691], [121.4547, 29.3106], [121.3767, 29.0861],
            [121.2089, 28.8878], [121.3712, 28.6591], [121.2815, 28.4316], [120.5795, 27.9679],
            [120.6656, 27.7676], [120.5567, 27.6486], [120.4318, 27.5159],
        ],
    },
    {
        "name": "杭温高铁",
        "coords": [[120.2091, 30.2913], [120.1945, 29.7131], [120.0398, 29.3652], [120.2898, 29.1526], [120.7332, 28.2091], [120.5795, 27.9679]],
    },
    {
        "name": "沪昆 / 金温干线",
        "coords": [[120.2091, 30.2913], [120.1945, 29.7131], [120.0398, 29.3652], [119.6317, 29.1105], [119.1704, 29.0114], [118.8755, 28.9324], [118.6188, 28.7747]],
    },
    {
        "name": "金温丽水支线",
        "coords": [[119.6317, 29.1105], [119.8394, 28.9182], [120.0329, 28.8671], [120.0352, 28.6656], [119.9533, 28.4581], [120.2952, 28.1337], [120.5795, 27.9679]],
    },
    {
        "name": "衢宁生态铁路",
        "coords": [[118.8755, 28.9324], [119.2593, 28.5988], [119.4850, 28.4368], [119.1243, 28.0811], [119.0518, 27.6261]],
    },
    {
        "name": "衢九铁路",
        "coords": [[118.8755, 28.9324], [118.5133, 28.9182], [118.4337, 29.1045]],
    },
]


def water_label(grade: float) -> str:
    if grade <= 1.5:
        return "Ⅰ类源头水"
    if grade <= 2.4:
        return "Ⅱ类好水"
    if grade <= 3.3:
        return "Ⅲ类良水"
    return "Ⅳ类城市水"


def compute_hsr_access(wlon: float, wlat: float, adcode: str, county_name: str = "") -> dict:
    # Island counties need ferry/bridge addition
    island_extra = {"330902": 35, "330903": 45, "330921": 85, "330922": 125}
    best = min(HSR_STATIONS, key=lambda s: haversine_km(wlon, wlat, s["lon"], s["lat"]))
    dist_km = haversine_km(wlon, wlat, best["lon"], best["lat"])
    if adcode in island_extra:
        nb = next(s for s in HSR_STATIONS if s["name"] == "宁波站")
        return {
            "nearestStation": "宁波站（舟山跨海接驳）",
            "stationDistKm": round(haversine_km(wlon, wlat, nb["lon"], nb["lat"]), 1),
            "toHangzhouMin": nb["toHzMin"] + island_extra[adcode],
            "toShanghaiMin": nb["toShMin"] + island_extra[adcode],
            "directHsr": False,
            "corridor": "跨海高速+杭甬高铁",
        }
    # Check if the HSR station itself sits inside this county (e.g. 桐庐站 in 桐庐县, 千岛湖站 in 淳安县)
    st_stem = best["name"].replace("东站", "").replace("南站", "").replace("西站", "").replace("北站", "").replace("站", "")
    is_local_station = (
        (len(st_stem) >= 2 and st_stem in county_name)
        or (best["name"] == "千岛湖站" and adcode == "330127")
        or (best["name"] == "楠溪江站" and adcode == "330324")
        or (best["name"] == "东阳横店站" and adcode == "330783")
        or dist_km < 16.0
    )
    transfer_min = 0 if is_local_station else round(max(12.0, (dist_km - 10.0) / 48.0 * 60.0))
    return {
        "nearestStation": best["name"],
        "stationDistKm": round(dist_km, 1),
        "toHangzhouMin": int(best["toHzMin"] + transfer_min),
        "toShanghaiMin": int(best["toShMin"] + transfer_min),
        "directHsr": is_local_station or dist_km < 22.0,
        "corridor": best["corridor"],
    }


def build_county_verdict(name: str, city_name: str, m: dict, hsr: dict, sav: int) -> dict:
    pros = []
    cons = []
    wg = water_label(m["waterGrade"])

    if m["noiseDb"] <= 51.5:
        pros.append(f"监测环境极静（{m['noiseDb']} dB），夜间休息质量优异")
    elif m["noiseDb"] <= 52.8:
        pros.append(f"声环境安静（{m['noiseDb']} dB），适合居家办公与阅读")
    else:
        cons.append(f"城区活跃度偏高（监测噪声 {m['noiseDb']} dB），选址建议避开主干道")

    if m["waterGrade"] <= 2.4:
        pros.append(f"地表水达 {wg}，生态基底优良")
    else:
        cons.append(f"地表水质为 {wg}，生态水系表现逊于浙西/浙南山区")

    if m["forestParks"] >= 3:
        pros.append(f"坐拥 {m['forestParks']} 处国家/省级森林公园，户外休闲资源充足")
    elif m["forestParks"] == 0:
        cons.append("主城建成区，域内缺少大型天然森林公园")

    if m["grade3Hospitals"] >= 2:
        pros.append(f"域内有 {m['grade3Hospitals']} 家三级医院，大病就医无需跨城")
    elif m["grade3Hospitals"] == 0:
        cons.append(f"本县暂无三级甲等医院（现有常规医疗机构 {m['hospitals']} 家），重疾需赴地级市")

    if hsr["toHangzhouMin"] <= 55:
        pros.append(f"经{hsr['nearestStation']}约 {hsr['toHangzhouMin']} 分钟直达杭州，双城通勤轻松")
    elif hsr["toHangzhouMin"] >= 120:
        cons.append(f"距杭州核心高铁约 {hsr['toHangzhouMin']} 分钟，更适合连续驻留型旅居")

    if sav >= 38:
        pros.append(f"城镇人均可支配收入结余率约 {sav}%，日常消费压力小")

    if m["highTechCount"] >= 1000:
        pros.append(f"产业密度高（{m['highTechCount']:,} 家高新企业），就业机会丰富")

    # Plain, objective 1-line headline (zero game vocabulary)
    if m["highTechCount"] >= 1400 and m["urbanIncome"] >= 68000:
        headline = f"{city_name.replace('市', '')}核心科创与就业重镇 · 配套成熟"
    elif m["noiseDb"] <= 52.0 and m["waterGrade"] <= 2.4 and m["forestParks"] >= 1:
        if hsr["toHangzhouMin"] <= 60:
            headline = f"高静谧森林好水旅居地 · 高铁约 {hsr['toHangzhouMin']} 分钟至杭州"
        else:
            headline = f"高静谧好水慢生活小城 · 森林好水与低生活压力"
    elif m["forestParks"] >= 3 and m["waterGrade"] <= 2.4:
        headline = f"生态森林氧吧小城 · {m['forestParks']} 处森林公园"
    elif m["grade3Hospitals"] >= 1 and m["noiseDb"] <= 52.5:
        headline = "医疗有兜底的安静康养小城 · 生活节奏松弛"
    elif sav >= 40:
        headline = f"高收支结余低成本栖居地 · 结余率 {sav}%"
    else:
        headline = f"{city_name.replace('市', '')}均衡型生活区县 · 市政配套完备"

    return {
        "headline": headline,
        "pros": pros[:3],
        "cons": cons[:2],
    }


def parse_metro_json(filepath: Path) -> dict:
    mj = json.loads(filepath.read_text(encoding="utf-8"))
    lines_out = []
    stations_map: dict[str, dict] = {}

    for line in mj.get("l", []):
        lname = (line.get("ln") or line.get("kn") or "").strip()
        color = "#" + str(line.get("cl") or "64748B").lstrip("#")
        coords = []
        for st in line.get("st", []):
            sname = (st.get("n") or "").strip()
            sl = st.get("sl") or ""
            if "," not in sl or not sname:
                continue
            lon_s, lat_s = sl.split(",")[:2]
            wlon, wlat = gcj02_to_wgs84(float(lon_s), float(lat_s))
            wlon, wlat = round(wlon, 5), round(wlat, 5)
            coords.append([wlon, wlat])
            entry = stations_map.setdefault(sname, {"name": sname, "coords": [], "lines": []})
            entry["coords"].append((wlon, wlat))
            if lname and lname not in entry["lines"]:
                entry["lines"].append(lname)
        if len(coords) >= 2:
            lines_out.append({"name": lname, "color": color, "coords": coords})

    stations_out = []
    for sname, info in stations_map.items():
        avg_lon = round(sum(p[0] for p in info["coords"]) / len(info["coords"]), 5)
        avg_lat = round(sum(p[1] for p in info["coords"]) / len(info["coords"]), 5)
        stations_out.append({
            "name": sname,
            "lon": avg_lon,
            "lat": avg_lat,
            "lines": info["lines"],
        })

    return {"lines": lines_out, "stations": stations_out}


def build_metro_edges(metro_json_path: Path, stations: list[dict]) -> list[list]:
    """Build compact undirected weighted edge list [idxA, idxB, minutes] including branch & loop topology."""
    idx_by_name = {st["name"]: idx for idx, st in enumerate(stations)}
    edges: dict[tuple[int, int], float] = {}

    mj = json.loads(metro_json_path.read_text(encoding="utf-8"))
    for line in mj.get("l", []):
        prev_idx = None
        prev_pt = None
        for st in line.get("st", []):
            sname = (st.get("n") or "").strip()
            sl = st.get("sl") or ""
            if "," not in sl or sname not in idx_by_name:
                continue
            idx = idx_by_name[sname]
            lon_s, lat_s = sl.split(",")[:2]
            wlon, wlat = gcj02_to_wgs84(float(lon_s), float(lat_s))
            if prev_idx is not None and prev_idx != idx and prev_pt is not None:
                d_km = haversine_km(prev_pt[0], prev_pt[1], wlon, wlat)
                t_min = round(max(1.4, d_km / 38.0 * 60.0 + 0.6), 2)
                key = (min(prev_idx, idx), max(prev_idx, idx))
                if key not in edges or t_min < edges[key]:
                    edges[key] = t_min
            prev_idx = idx
            prev_pt = (wlon, wlat)

    return [[a, b, t] for (a, b), t in sorted(edges.items())]


def load_provincial_pois(counties_wgs: dict, name_to_code: dict) -> dict:
    # 1. Libraries: 图书馆基础信息*.csv (already WGS-84!) + HZ_LIBRARIES_EXTRA (GCJ-02 -> WGS-84)
    libs = []
    seen_libs = set()
    for p in sorted(DATA_DIR.glob("图书馆基础信息*.csv")):
        with open(p, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                name = (r.get("图书馆名称") or "").strip()
                ll = (r.get("经纬度") or "").replace("，", ",")
                if not name or "," not in ll:
                    continue
                try:
                    lon_v, lat_v = [float(x.strip()) for x in ll.split(",")[:2]]
                except ValueError:
                    continue
                if 27.0 <= lon_v <= 31.5 and 118.0 <= lat_v <= 123.0:
                    lon_v, lat_v = lat_v, lon_v
                if not (118.0 <= lon_v <= 123.2 and 27.0 <= lat_v <= 31.5):
                    continue
                if name in seen_libs:
                    continue
                seen_libs.add(name)
                # Match nearest county in WGS-84
                best_code = min(counties_wgs.keys(), key=lambda c: (counties_wgs[c]["center"][0] - lon_v) ** 2 + (counties_wgs[c]["center"][1] - lat_v) ** 2)
                libs.append({
                    "name": name,
                    "lon": round(lon_v, 5),
                    "lat": round(lat_v, 5),
                    "adcode": best_code,
                    "cityCode": counties_wgs[best_code]["cityCode"],
                })

    for ex in HZ_LIBRARIES_EXTRA:
        if ex["name"] in seen_libs:
            continue
        seen_libs.add(ex["name"])
        wlon, wlat = gcj02_to_wgs84(ex["lon"], ex["lat"])
        libs.append({
            "name": ex["name"],
            "lon": round(wlon, 5),
            "lat": round(wlat, 5),
            "adcode": ex.get("adcode", "330106"),
            "cityCode": "330100",
        })

    # 2. Bike / Slow-mobility hubs: 公共自行车点位信息_*.csv (BD-09 -> WGS-84), spatially clustered (~2km grid)
    bike_clusters: dict[tuple[int, int], dict] = {}
    for p in sorted(DATA_DIR.glob("公共自行车点位信息_*.csv")):
        with open(p, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                try:
                    blon = float((r.get("经度") or "").strip())
                    blat = float((r.get("纬度") or "").strip())
                except ValueError:
                    continue
                if not (118.0 <= blon <= 123.2 and 27.0 <= blat <= 31.5):
                    continue
                wlon, wlat = bd09_to_wgs84(blon, blat)
                cell = (round(wlon * 45), round(wlat * 52))  # ~2km cells
                if cell not in bike_clusters:
                    bike_clusters[cell] = {
                        "name": (r.get("站点名称") or "公共慢行点").strip(),
                        "lon": wlon,
                        "lat": wlat,
                        "docks": 1,
                    }
                else:
                    bike_clusters[cell]["docks"] += 1

    bike_hubs = []
    for cl in sorted(bike_clusters.values(), key=lambda x: x["docks"], reverse=True)[:360]:
        best_code = min(counties_wgs.keys(), key=lambda c: (counties_wgs[c]["center"][0] - cl["lon"]) ** 2 + (counties_wgs[c]["center"][1] - cl["lat"]) ** 2)
        bike_hubs.append({
            "name": cl["name"],
            "lon": round(cl["lon"], 5),
            "lat": round(cl["lat"], 5),
            "docks": cl["docks"],
            "adcode": best_code,
            "cityCode": counties_wgs[best_code]["cityCode"],
        })

    # 3. Hospitals: HZ exact Grade-3A (GCJ-02 -> WGS-84) + representative county hospitals across other 10 cities
    hospitals = []
    seen_hosp = set()
    for h in HZ_HOSPITALS:
        wlon, wlat = gcj02_to_wgs84(h["lon"], h["lat"])
        adcode = name_to_code.get(h["district"], "330102")
        seen_hosp.add(h["name"])
        hospitals.append({
            "name": h["name"],
            "level": h["level"],
            "lon": round(wlon, 5),
            "lat": round(wlat, 5),
            "adcode": adcode,
            "cityCode": "330100",
            "exact": True,
        })

    # Extract representative non-HZ Grade-3 or People's Hospitals anchored at county/city centers
    other_hosp_by_county: dict[str, list[tuple[str, str]]] = defaultdict(list)
    med_path = DATA_DIR / "医疗机构信息20260901_1.csv"
    if med_path.exists():
        with open(med_path, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                city_s = (r.get("所属地市") or "").strip()
                if "杭州" in city_s:
                    continue
                nm = (r.get("机构名称") or "").strip()
                lv = (r.get("机构等级") or "").strip()
                addr = (r.get("机构地址") or "").strip()
                is_g3 = "三级" in lv
                is_peoples = ("人民医院" in nm or "中心医院" in nm or "中医院" in nm) and ("分院" not in nm and "卫生院" not in nm)
                if not (is_g3 or is_peoples):
                    continue
                # Match county
                matched_code = None
                for cname, code in sorted(name_to_code.items(), key=lambda x: len(x[0]), reverse=True):
                    if len(cname) >= 2 and (cname in nm or cname in addr):
                        if city_s[:2] in counties_wgs[code]["cityName"]:
                            matched_code = code
                            break
                if matched_code and len(other_hosp_by_county[matched_code]) < 3:
                    if not any(x[0] == nm for x in other_hosp_by_county[matched_code]):
                        other_hosp_by_county[matched_code].append((nm, lv or "二级以上医院"))

    # Fallback hospitals from 定点医疗机构地址信息20260714.csv (covers Huzhou & Zhoushan too!)
    designated_path = DATA_DIR / "定点医疗机构地址信息20260714.csv"
    if designated_path.exists():
        with open(designated_path, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                code6 = (r.get("编码") or "").strip()[1:7]
                if code6 not in counties_wgs or code6.startswith("3301"):
                    continue
                nm = (r.get("名称") or "").strip()
                lv = (r.get("等级") or "").strip()
                if len(other_hosp_by_county[code6]) < 3 and any(k in nm for k in ("人民医院", "中医院", "中心医院", "妇幼保健")):
                    if not any(x[0] == nm for x in other_hosp_by_county[code6]):
                        other_hosp_by_county[code6].append((nm, lv if lv and lv != "无等级" else "定点医院"))

    for code, hlist in other_hosp_by_county.items():
        cx, cy = counties_wgs[code].get("urbanCenter") or counties_wgs[code]["center"]
        for i, (nm, lv) in enumerate(hlist):
            if nm in seen_hosp:
                continue
            seen_hosp.add(nm)
            # Slight deterministic spread around county seat so multiple pins remain legible
            ang = i * 2.1
            hospitals.append({
                "name": nm,
                "level": lv,
                "lon": round(cx + math.cos(ang) * 0.008, 5),
                "lat": round(cy + math.sin(ang) * 0.006, 5),
                "adcode": code,
                "cityCode": counties_wgs[code]["cityCode"],
                "exact": False,
            })

    # 4. Parks: HZ exact parks (GCJ-02 -> WGS-84) + Forest Parks across all 90 counties
    parks = []
    seen_parks = set()
    for pk in HZ_PARKS:
        wlon, wlat = gcj02_to_wgs84(pk["lon"], pk["lat"])
        adcode = name_to_code.get(pk["district"], "330106")
        seen_parks.add(pk["name"])
        parks.append({
            "name": pk["name"],
            "type": pk["type"],
            "lon": round(wlon, 5),
            "lat": round(wlat, 5),
            "adcode": adcode,
            "cityCode": "330100",
            "exact": True,
        })

    fp_path = DATA_DIR / "森林公园信息_20260402.csv"
    if fp_path.exists():
        fp_by_county: dict[str, list[tuple[str, str]]] = defaultdict(list)
        with open(fp_path, "r", encoding="utf-8-sig", errors="replace") as f:
            for r in csv.DictReader(f):
                nm = (r.get("名称") or "").strip()
                cc = (r.get("县市区代码") or "").strip()[:6]
                lv = (r.get("级别") or "省级").strip()
                if cc in counties_wgs and nm:
                    fp_by_county[cc].append((nm, f"{lv}森林公园"))
        for code, plist in fp_by_county.items():
            cx, cy = counties_wgs[code]["center"]
            for i, (nm, ptype) in enumerate(plist[:4]):
                if nm in seen_parks:
                    continue
                seen_parks.add(nm)
                ang = i * 1.7 + 0.6
                parks.append({
                    "name": nm,
                    "type": ptype,
                    "lon": round(cx + math.cos(ang) * 0.025, 5),
                    "lat": round(cy + math.sin(ang) * 0.018, 5),
                    "adcode": code,
                    "cityCode": counties_wgs[code]["cityCode"],
                    "exact": False,
                })

    return {
        "libraries": libs,
        "bikeHubs": bike_hubs,
        "hospitals": hospitals,
        "parks": parks,
    }


def main() -> None:
    print("🚀 Compiling 栖居浙里 (OpenLivability) unified WGS-84 spatial datasets...")

    # Load existing cleaned county metrics + raw GeoJSONs
    old_zj = json.loads((PUBLIC_DATA_DIR / "zj_counties.json").read_text(encoding="utf-8"))
    raw_counties_gj = json.loads((GEO_DIR / "zj_counties.json").read_text(encoding="utf-8"))
    raw_cities_gj = json.loads((GEO_DIR / "330000_full.json").read_text(encoding="utf-8"))

    # Build county geometry lookup (GCJ-02 -> WGS-84)
    geom_by_code = {str(f["properties"]["adcode"]): f["geometry"] for f in raw_counties_gj["features"]}

    counties_out = {}
    name_to_code = {}
    county_codes_by_city: dict[str, list[str]] = defaultdict(list)

    for code, old_c in old_zj["counties"].items():
        wlon, wlat = gcj02_to_wgs84(float(old_c["center"][0]), float(old_c["center"][1]))
        wlon, wlat = round(wlon, 4), round(wlat, 4)

        geom = geom_by_code.get(code)
        if geom:
            rings = extract_wgs_rings_from_geojson(geom, step=4 if old_c["cityCode"] != "330100" else 2, precision=4)
        else:
            rings = [convert_ring_gcj_to_wgs(r, precision=4) for r in old_c.get("rings", [])]

        m_old = old_c["metrics"]
        inc = float(m_old.get("cityUrbanIncome") or 0)
        cons = float(m_old.get("cityConsumption") or 0)
        sav = round((inc - cons) / inc * 100) if inc > 0 else 34

        hsr = compute_hsr_access(wlon, wlat, code, old_c["name"])
        water_g = round(float(m_old.get("waterGrade") or 2.3), 2)
        noise_db = round(float(m_old.get("noiseDb") or 53.0), 1)
        forest_n = int(m_old.get("forestParks") or 0)
        g3_n = int(m_old.get("grade3Hospitals") or 0)

        # Estimate monthly single-person living cost (housing + daily living baseline)
        hz_p = float(m_old.get("hzSecondHandPrice") or 0)
        rent_base = round(hz_p * 0.068) if hz_p > 0 else round(1100 + inc / 95.0)
        est_living = round(cons / 12.0 * 0.45 + rent_base)

        metrics = {
            "population": int(m_old.get("population") or 0),
            "communities": int(m_old.get("communities") or 0),
            "residentialQuarters": int(m_old.get("residentialQuarters") or 0),
            "noiseDb": noise_db,
            "waterGrade": water_g,
            "waterLabel": water_label(water_g),
            "forestParks": forest_n,
            "forestAreaHa": round(float(m_old.get("forestAreaHa") or 0), 1),
            "grade3Hospitals": g3_n,
            "hospitals": int(m_old.get("hospitals") or 0),
            "schools": int(m_old.get("schools") or 0),
            "libraries": int(m_old.get("libraries") or 0),
            "museums": int(m_old.get("museums") or 0),
            "heritageCount": int(m_old.get("heritageCount") or 0),
            "farmersMarkets": int(m_old.get("farmersMarkets") or 0),
            "greenHotels": int(m_old.get("greenHotels") or 0),
            "publicHousing": int(m_old.get("hzPublicHousingUnits") or m_old.get("publicHousing") or 0),
            "sportsVenues": int(m_old.get("sportsVenues") or 0),
            "bikeStations": int(m_old.get("bikeStations") or 0),
            "parkingLots": int(m_old.get("parkingLots") or 0),
            "evStations": int(m_old.get("evStations") or 0),
            "eldercareCenters": int(m_old.get("eldercareCenters") or 0),
            "eldercareBeds": int(m_old.get("eldercareBeds") or 0),
            "urbanIncome": int(inc),
            "urbanConsumption": int(cons),
            "savingsRate": sav,
            "highTechCount": int(m_old.get("highTechCount") or 0),
            "techSmeCount": int(m_old.get("techSmeCount") or 0),
            "listedCompanies": int(m_old.get("listedCompanies") or 0),
            "marketEntities": int(m_old.get("marketEntities") or 0),
            "trustedMerchants": int(m_old.get("trustedMerchants") or 0),
            "hzSecondHandPrice": int(hz_p),
            "estMonthlyLivingCost": est_living,
        }

        # Objective 4D scores (0..100)
        old_scores = old_c.get("scores", {})
        old_yields = old_c.get("yields", {})
        water_bonus = 20 if water_g <= 1.5 else (14 if water_g <= 2.4 else -4)
        sojourn_sc = round(min(99, max(28,
            old_scores.get("nomad", 60) * 0.45
            + max(0, 60 - noise_db) * 2.5
            + min(18, forest_n * 4.2)
            + water_bonus
            + max(0, 120 - hsr["toHangzhouMin"]) * 0.08
        )), 1)
        career_sc = round(min(99, max(25,
            old_scores.get("career", 55) * 0.55
            + min(28, math.log10(metrics["highTechCount"] + 1) * 9.0)
            + min(18, metrics["listedCompanies"] * 0.6)
            + (inc / 10000.0) * 1.8
        )), 1)
        wellness_sc = round(min(99, max(28,
            max(0, 60 - noise_db) * 2.6
            + min(24, g3_n * 5.5 + metrics["hospitals"] * 0.025)
            + min(18, metrics["eldercareBeds"] / 210.0)
            + min(16, forest_n * 3.8)
            + (12 if water_g <= 2.4 else 0)
        )), 1)
        cost_sc = round(min(99, max(30,
            sav * 1.35
            + old_yields.get("affordability", 55) * 0.42
            + min(14, metrics["farmersMarkets"] * 0.25)
            + min(10, metrics["bikeStations"] * 0.03)
        )), 1)

        hl_old = old_c.get("highlights", {})
        counties_out[code] = {
            "adcode": code,
            "name": old_c["name"],
            "cityCode": old_c["cityCode"],
            "cityName": old_c["cityName"],
            "center": [wlon, wlat],
            "bbox": compute_bbox(rings),
            "rings": rings,
            "hsr": hsr,
            "scores": {
                "sojourn": sojourn_sc,
                "career": career_sc,
                "wellness": wellness_sc,
                "costValue": cost_sc,
            },
            "metrics": metrics,
            "highlights": {
                "forestParkNames": hl_old.get("forestParks", []),
                "museumNames": hl_old.get("museums", []),
                "townNames": hl_old.get("towns", []),
                "heritageSamples": hl_old.get("heritage", []),
                "priceTrend": hl_old.get("priceTrend", []),
            },
            "verdict": build_county_verdict(old_c["name"], old_c["cityName"], metrics, hsr, sav),
        }

        name_to_code[old_c["name"]] = code
        if len(old_c["name"]) >= 3 and old_c["name"][-1] in ("区", "县", "市"):
            name_to_code.setdefault(old_c["name"][:-1], code)
        county_codes_by_city[old_c["cityCode"]].append(code)

    # True downtown WGS-84 cores for all 11 Zhejiang prefecture cities (avoids rural geometric centroids)
    TRUE_CITY_DOWNTOWN = {
        "330100": (120.1650, 30.2480),  # 杭州·西湖/武林/钱江
        "330200": (121.5480, 29.8740),  # 宁波·鼓楼/三江口
        "330300": (120.6650, 28.0150),  # 温州·鹿城/五马街
        "330400": (120.7550, 30.7480),  # 嘉兴·南湖主城
        "330500": (120.0950, 30.8690),  # 湖州·吴兴主城
        "330600": (120.5800, 29.9980),  # 绍兴·越城主城
        "330700": (119.6500, 29.0780),  # 金华·婺城三江口
        "330800": (118.8700, 28.9400),  # 衢州·柯城主城
        "330900": (122.1850, 29.9900),  # 舟山·新城/定海
        "331000": (121.4250, 28.6600),  # 台州·椒江市民广场
        "331100": (119.9200, 28.4650),  # 丽水·莲都主城
    }

    # 11 Cities (WGS-84)
    cities_out = []
    for feat in raw_cities_gj["features"]:
        props = feat["properties"]
        ccode = str(props["adcode"])
        cname = props["name"]
        if ccode in TRUE_CITY_DOWNTOWN:
            clon, clat = TRUE_CITY_DOWNTOWN[ccode]
        else:
            c_raw = props.get("centroid") or props.get("center") or [120.15, 30.25]
            clon, clat = gcj02_to_wgs84(float(c_raw[0]), float(c_raw[1]))
        rings = extract_wgs_rings_from_geojson(feat["geometry"], step=4, precision=4)
        cities_out.append({
            "code": ccode,
            "name": cname,
            "shortName": cname.replace("市", ""),
            "center": [round(clon, 4), round(clat, 4)],
            "bbox": compute_bbox(rings),
            "mode": "unified",
            "hasMetro": ccode in ("330100", "330200", "330300"),
            "countyCodes": sorted(county_codes_by_city.get(ccode, [])),
            "rings": rings,
        })

    # Metro networks for Hangzhou, Ningbo, Wenzhou (WGS-84)
    hz_metro = parse_metro_json(GEO_DIR / "hz_metro.json")
    nb_metro = parse_metro_json(GEO_DIR / "ningbo_metro.json")
    wz_metro = parse_metro_json(GEO_DIR / "wenzhou_metro.json")

    # Enrich Hangzhou metro stations with 150m connecting bus line counts from municipal CSV
    bus_counts = load_metro_bus_counts()
    for st in hz_metro["stations"]:
        bc = bus_counts.get(st["name"].rstrip("站"), 0)
        if bc > 0:
            st["busLinesCount"] = bc

    # Calibrate true urban seat [lon, lat] for all 90 counties via OpenFreeMap z9 + extract z14 malls/dining/POIs
    tile_tmpl = get_planet_tile_template()
    z9_places = fetch_z9_zhejiang_places(tile_tmpl)
    urban_centers = calibrate_all_urban_centers(counties_out, z9_places, TRUE_CITY_DOWNTOWN, HSR_STATIONS)
    for code, ucenter in urban_centers.items():
        counties_out[code]["urbanCenter"] = ucenter

    ofm_z14 = extract_statewide_z14_features(tile_tmpl, counties_out, urban_centers, TRUE_CITY_DOWNTOWN)

    provincial_pois = load_provincial_pois(counties_out, name_to_code)

    # Upgrade provincial hospitals & parks with exact WGS-84 OpenFreeMap anchors across non-HZ cities
    exist_h_keys = {(h["name"][:4], h["adcode"]) for h in provincial_pois["hospitals"]}
    for h in ofm_z14["osmHospitals"]:
        if h["cityCode"] != "330100" and (h["name"][:4], h["adcode"]) not in exist_h_keys:
            provincial_pois["hospitals"].append(h)
            exist_h_keys.add((h["name"][:4], h["adcode"]))

    exist_p_keys = {(p["name"][:4], p["adcode"]) for p in provincial_pois["parks"]}
    for pk in ofm_z14["osmParks"]:
        if (pk["name"][:4], pk["adcode"]) not in exist_p_keys:
            provincial_pois["parks"].append(pk)
            exist_p_keys.add((pk["name"][:4], pk["adcode"]))

    all_malls, all_markets = load_parking_malls_and_markets(
        counties_out, ofm_z14["malls"], ofm_z14["osmMarkets"]
    )
    dataset_catalog = build_dataset_catalog()

    zj_livability = {
        "cities": cities_out,
        "counties": counties_out,
        "hsrStations": HSR_STATIONS,
        "hsrLines": HSR_CORRIDORS,
        "cityMetros": {
            "330100": hz_metro,
            "330200": nb_metro,
            "330300": wz_metro,
        },
        "provincialPois": provincial_pois,
        "datasetCatalog": dataset_catalog,
    }
    zj_out_path = PUBLIC_DATA_DIR / "zj_livability.json"
    zj_out_path.write_text(json.dumps(zj_livability, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # ---------- Part 2: Build Hangzhou Deep Pack (hz_deep.json) ----------
    hz_zones = json.loads((PUBLIC_DATA_DIR / "hz_zones.json").read_text(encoding="utf-8"))
    hz_hex_raw = json.loads((PUBLIC_DATA_DIR / "hz_hexes.json").read_text(encoding="utf-8"))
    hz_world = json.loads((PUBLIC_DATA_DIR / "hz_3d_world.json").read_text(encoding="utf-8"))

    # Work hubs (GCJ-02 -> WGS-84) with nearest WGS-84 metro station
    hz_stations = hz_metro["stations"]
    work_hubs = []
    for lz in hz_zones.get("livingZones", []):
        wlon, wlat = gcj02_to_wgs84(float(lz["lon"]), float(lz["lat"]))
        st = min(hz_stations, key=lambda s: haversine_km(wlon, wlat, s["lon"], s["lat"]))
        work_hubs.append({
            "id": lz["id"],
            "name": lz["name"],
            "desc": lz["desc"],
            "lon": round(wlon, 5),
            "lat": round(wlat, 5),
            "nearestMetro": st["name"],
            "metroLines": st["lines"],
        })

    # Re-project hz_hexes non-water cells to WGS-84
    grid_cells = []
    for h in hz_hex_raw.get("hexes", []):
        if h.get("water"):
            continue
        wlon, wlat = gcj02_to_wgs84(float(h["lon"]), float(h["lat"]))
        grid_cells.append({
            "id": h["id"],
            "lon": round(wlon, 5),
            "lat": round(wlat, 5),
            "county": h["county"],
            "plate": h["plate"],
            "estRent": int(h["estRent"]),
            "priceSqm": int(h["priceSqm"]),
            "noiseDb": round(float(h["noiseDb"]), 1),
            "livability": round(float(h["livability"]), 1),
            "nearestMetro": h["nearestMetro"],
            "distMetroKm": round(float(h["distMetroKm"]), 2),
            "distHospKm": round(float(h["distHospKm"]), 2),
            "distParkKm": round(float(h["distParkKm"]), 2),
            "libMin": int(h["libMin"]),
        })

    land_cells_for_join = grid_cells

    # Pre-index hz_3d_world buildings (already WGS-84!) for fast 75m compound extraction
    b_meta = hz_world["bounds"]
    cos_lat = math.cos(math.radians(b_meta["centerLat"]))

    def to_lonlat(x: float, z: float) -> list[float]:
        return [
            round(b_meta["centerLon"] + x / (111132.0 * cos_lat), 5),
            round(b_meta["centerLat"] - z / 111132.0, 5),
        ]

    world_blds = []
    for bl in hz_world.get("buildings", []):
        pts = bl["p"]
        cx = sum(p[0] for p in pts) / len(pts)
        cz = sum(p[1] for p in pts) / len(pts)
        world_blds.append((cx, cz, bl["h"], bl.get("n", ""), pts))

    hz_hosps = [h for h in provincial_pois["hospitals"] if h["cityCode"] == "330100"]
    hz_parks = [p for p in provincial_pois["parks"] if p["cityCode"] == "330100"]
    hz_libs = [l for l in provincial_pois["libraries"] if l["cityCode"] == "330100"]
    hz_malls = [m for m in all_malls if m["cityCode"] == "330100"] or all_malls
    hz_dining = [d for d in ofm_z14["diningClusters"] if d["cityCode"] == "330100"]
    hz_markets = [mk for mk in all_markets if mk["cityCode"] == "330100"] or hz_malls

    compounds = []
    seen_names = set()
    for idx, cp in enumerate(hz_zones.get("compoundParcels", [])):
        name = (cp.get("name") or "").strip()
        if not name or name in seen_names:
            continue
        seen_names.add(name)
        x_m, z_m = float(cp["x"]), float(cp["z"])
        lon, lat = to_lonlat(x_m, z_m)

        # Match nearest WGS-84 land grid cell
        cell = min(land_cells_for_join, key=lambda g: (g["lon"] - lon) ** 2 + (g["lat"] - lat) ** 2)

        m_near = min(hz_stations, key=lambda s: (s["lon"] - lon) ** 2 + (s["lat"] - lat) ** 2)
        h_near = min(hz_hosps, key=lambda s: (s["lon"] - lon) ** 2 + (s["lat"] - lat) ** 2)
        p_near = min(hz_parks, key=lambda s: (s["lon"] - lon) ** 2 + (s["lat"] - lat) ** 2)
        l_near = min(hz_libs, key=lambda s: (s["lon"] - lon) ** 2 + (s["lat"] - lat) ** 2)
        mall_near = min(hz_malls, key=lambda s: haversine_km(lon, lat, s["lon"], s["lat"]))
        mk_near = min(hz_markets, key=lambda s: haversine_km(lon, lat, s["lon"], s["lat"]))

        mall_cnt18 = sum(1 for s in hz_malls if haversine_km(lon, lat, s["lon"], s["lat"]) <= 1.8)
        dining_cnt18 = sum(
            d["cnt"] for d in hz_dining
            if abs(d["lon"] - lon) <= 0.024 and abs(d["lat"] - lat) <= 0.022
            and haversine_km(lon, lat, d["lon"], d["lat"]) <= 1.8
        )
        comp_adcode = name_to_code.get(cell["county"], "330106")
        if dining_cnt18 < 6:
            dining_cnt18 += max(6, round(counties_out.get(comp_adcode, {}).get("metrics", {}).get("trustedMerchants", 800) / 140.0))

        # Extract real building polygons inside 75m or matching name
        b_polys = []
        for cx, cz, bh, bn, pts in world_blds:
            if (bn and name in bn) or math.hypot(cx - x_m, cz - z_m) <= 72.0:
                ring = [to_lonlat(px, pz) for px, pz in pts]
                if ring and ring[0] != ring[-1]:
                    ring.append(ring[0])
                b_polys.append({"h": round(float(bh), 1), "ring": ring})

        est_rent = int(cell["estRent"])
        compounds.append({
            "id": f"hz_comp_{idx}",
            "name": name,
            "cityCode": "330100",
            "adcode": comp_adcode,
            "lon": lon,
            "lat": lat,
            "county": cell["county"],
            "plate": cell["plate"],
            "estRent": est_rent,
            "rentShared": int(round(est_rent * 0.56 / 50.0) * 50),
            "rent2b": int(round(est_rent * 1.42 / 50.0) * 50),
            "priceSqm": cell["priceSqm"],
            "noiseDb": cell["noiseDb"],
            "livability": cell["livability"],
            "diningCount18": int(dining_cnt18),
            "mallCount18": int(mall_cnt18),
            "nearestMallName": mall_near["name"],
            "nearestMallLon": mall_near["lon"],
            "nearestMallLat": mall_near["lat"],
            "nearestMallKm": round(haversine_km(lon, lat, mall_near["lon"], mall_near["lat"]), 2),
            "metroName": m_near["name"],
            "metroLon": m_near["lon"],
            "metroLat": m_near["lat"],
            "metroKm": round(haversine_km(lon, lat, m_near["lon"], m_near["lat"]), 2),
            "metroLines": m_near["lines"],
            "transitKind": "metro",
            "hospName": h_near["name"],
            "hospLon": h_near["lon"],
            "hospLat": h_near["lat"],
            "hospKm": round(haversine_km(lon, lat, h_near["lon"], h_near["lat"]), 2),
            "parkName": p_near["name"],
            "parkLon": p_near["lon"],
            "parkLat": p_near["lat"],
            "parkKm": round(haversine_km(lon, lat, p_near["lon"], p_near["lat"]), 2),
            "libName": l_near["name"],
            "libLon": l_near["lon"],
            "libLat": l_near["lat"],
            "libKm": round(haversine_km(lon, lat, l_near["lon"], l_near["lat"]), 2),
            "marketName": mk_near["name"],
            "marketLon": mk_near["lon"],
            "marketLat": mk_near["lat"],
            "marketKm": round(haversine_km(lon, lat, mk_near["lon"], mk_near["lat"]), 2),
            "buildings": b_polys[:18],
        })

    hz_metro_edges = build_metro_edges(GEO_DIR / "hz_metro.json", hz_stations)
    nb_metro_edges = build_metro_edges(GEO_DIR / "ningbo_metro.json", nb_metro["stations"])
    wz_metro_edges = build_metro_edges(GEO_DIR / "wenzhou_metro.json", wz_metro["stations"])

    hz_deep = {
        "radiusKm": hz_hex_raw.get("radiusKm", 1.15),
        "workHubs": work_hubs,
        "metroEdges": hz_metro_edges,
        "gridCells": grid_cells,
        "compounds": compounds,
    }
    hz_out_path = PUBLIC_DATA_DIR / "hz_deep.json"
    hz_out_path.write_text(json.dumps(hz_deep, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # ---------- Part 3: Unified Statewide 11-City Rental Payload (zj_city_rental.json) ----------
    hz_adcode_counts = defaultdict(int)
    for c in compounds:
        hz_adcode_counts[c["adcode"]] += 1

    res_names_by_county = load_residential_names_by_county(counties_out)
    other_compounds = build_statewide_compounds_for_other_cities(
        cities_out,
        counties_out,
        zj_livability["cityMetros"],
        HSR_STATIONS,
        all_malls,
        ofm_z14["diningClusters"],
        provincial_pois["hospitals"],
        provincial_pois["parks"],
        provincial_pois["libraries"],
        all_markets,
        res_names_by_county,
        ofm_z14["placesByCounty"],
        ofm_z14["bldgClustersByCounty"],
        existing_hz_adcode_counts=dict(hz_adcode_counts),
    )

    work_hubs_by_city = build_work_hubs_by_city(zj_livability["cityMetros"])
    work_hubs_by_city["330100"] = work_hubs

    # Strip heavy prebuilt HZ `buildings` from zj_city_rental to keep total JSON snappy (hz_deep still has them!)
    hz_compact = [{**c, "buildings": []} for c in compounds]
    all_compounds = hz_compact + other_compounds

    zj_city_rental = {
        "workHubsByCity": work_hubs_by_city,
        "metroEdgesByCity": {
            "330100": hz_metro_edges,
            "330200": nb_metro_edges,
            "330300": wz_metro_edges,
        },
        "malls": all_malls,
        "diningClusters": ofm_z14["diningClusters"],
        "markets": all_markets,
        "compounds": all_compounds,
    }
    rental_out_path = PUBLIC_DATA_DIR / "zj_city_rental.json"
    rental_out_path.write_text(json.dumps(zj_city_rental, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    print(f"✅ Wrote {zj_out_path} ({zj_out_path.stat().st_size / 1024:.1f} KB)")
    print(f"   Cities: {len(cities_out)}, Counties: {len(counties_out)}, HSR stations: {len(HSR_STATIONS)}, Datasets: {len(dataset_catalog)}")
    print(f"   POIs -> libs={len(provincial_pois['libraries'])}, bikeHubs={len(provincial_pois['bikeHubs'])}, hosps={len(provincial_pois['hospitals'])}, parks={len(provincial_pois['parks'])}, malls={len(all_malls)}, markets={len(all_markets)}")
    print(f"✅ Wrote {hz_out_path} ({hz_out_path.stat().st_size / 1024:.1f} KB)")
    print(f"✅ Wrote {rental_out_path} ({rental_out_path.stat().st_size / 1024:.1f} KB)")
    print(f"   Statewide compounds: {len(all_compounds)} (HZ={len(compounds)}, Other 10 cities={len(other_compounds)})")
    print(f"   Dining clusters: {len(ofm_z14['diningClusters'])}, Metro edges -> HZ={len(hz_metro_edges)}, NB={len(nb_metro_edges)}, WZ={len(wz_metro_edges)}")


if __name__ == "__main__":
    main()
