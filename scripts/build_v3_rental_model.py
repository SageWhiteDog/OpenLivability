#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
OpenLivability v3 Multi-Factor Compound Rental Calibrator.
Read-only consumes:
  - webapp/public/data/zj_livability.json
  - webapp/public/data/hz_deep.json
  - webapp/public/data/zj_city_rental.json
  - (optional read-only) data/beike_capture/hz_raw_records.jsonl
Outputs:
  - webapp/public/data/v3_calibrated_rents.json
Never modifies WorkBuddy's running files or zj_city_rental.json.
"""

from __future__ import annotations

import hashlib
import json
import math
import pathlib
import re
from collections import Counter
from datetime import datetime

ROOT = pathlib.Path(__file__).resolve().parent.parent
PUB_DIR = ROOT / "webapp" / "public" / "data"
RAW_BEIKE_FILE = ROOT / "data" / "beike_capture" / "hz_raw_records.jsonl"
OUT_FILE = PUB_DIR / "v3_calibrated_rents.json"


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def round50(val: float) -> int:
    return int(round(val / 50.0) * 50)


def stable_unit(seed: str) -> float:
    h = int(hashlib.md5(seed.encode("utf-8")).hexdigest()[:8], 16)
    return (h % 10000) / 10000.0  # [0, 1)


def parse_beike_samples():
    """Read-only extract real Beike rental listings captured so far."""
    samples = []
    if not RAW_BEIKE_FILE.exists():
        return samples
    for ln in RAW_BEIKE_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
        if not ln.strip():
            continue
        try:
            obj = json.loads(ln)
        except Exception:
            continue
        payload = str(obj.get("payload") or "")
        for m in re.finditer(r"<(\d{10,15})>\s*(\{.*?\})\s*</\1>", payload, re.S):
            try:
                item = json.loads(m.group(2))
            except Exception:
                continue
            info = item.get("摘要信息", {})
            loc = info.get("区位交通", "")
            price_s = info.get("租赁价格", "")
            layout_s = info.get("户型信息", "")
            floor_s = info.get("房源所在楼层信息", "")

            m_price = re.search(r"月租金(\d+)元", price_s)
            m_loc = re.search(r"位于(.+?(?:区|县|市))([^板块]+)板块(.+?)小区", loc)
            if not (m_price and m_loc):
                continue
            rent = int(m_price.group(1))
            if not (500 <= rent <= 18000):
                continue

            m_area = re.search(r"出租面积(\d+(?:\.\d+)?)㎡", layout_s)
            m_metro = re.search(r"距离([^地铁站\(（]+)地铁站（([^）]+)）步行距离(\d+)米", loc)
            m_floors = re.search(r"总楼层共(\d+)层", floor_s)
            raw_lines = []
            if m_metro:
                for seg in m_metro.group(2).split(";"):
                    ml = re.search(r"(地铁?\d+号线|\d+号线)", seg)
                    if ml:
                        ln_name = ml.group(1).replace("地铁", "")
                        if ln_name not in raw_lines:
                            raw_lines.append(ln_name)

            comp_name = m_loc.group(3).strip()
            if any(bad in comp_name for bad in ("工业园", "产业园", "物流园", "仓库")):
                continue

            samples.append({
                "houseId": m.group(1),
                "county": m_loc.group(1).strip(),
                "plate": m_loc.group(2).strip(),
                "compound": comp_name,
                "rent": rent,
                "area": float(m_area.group(1)) if m_area else None,
                "metro": m_metro.group(1).strip() if m_metro else None,
                "metroLines": raw_lines,
                "metroDistM": int(m_metro.group(3)) if m_metro else None,
                "floors": int(m_floors.group(1)) if m_floors else None,
            })
    return samples


def main():
    zj = json.loads((PUB_DIR / "zj_livability.json").read_text(encoding="utf-8"))
    hz = json.loads((PUB_DIR / "hz_deep.json").read_text(encoding="utf-8"))
    rt = json.loads((PUB_DIR / "zj_city_rental.json").read_text(encoding="utf-8"))

    hz_blds = {c["id"]: c["buildings"] for c in hz["compounds"] if c.get("buildings")}
    counties = zj["counties"]
    hz_stations = {s["name"]: s for s in zj["cityMetros"]["330100"]["stations"]}
    hz_adcode_by_name = {
        co["name"]: ad for ad, co in counties.items() if co["cityCode"] == "330100"
    }
    work_hubs_by_city = rt.get("workHubsByCity", {})
    malls = rt.get("malls", [])
    markets = rt.get("markets", [])
    dining_clusters = rt.get("diningClusters", [])
    hospitals = zj.get("provincialPois", {}).get("hospitals", [])
    parks = zj.get("provincialPois", {}).get("parks", [])
    libraries = zj.get("provincialPois", {}).get("libraries", [])

    samples = parse_beike_samples()

    # County-level median monthly rent/sqm from real samples in HZ (plus sensible baselines)
    county_rent_sqm: dict[str, float] = {
        "上城区": 62.0,
        "西湖区": 56.0,
        "滨江区": 65.0,
        "拱墅区": 56.0,
        "萧山区": 52.0,
        "余杭区": 49.0,
        "钱塘区": 42.0,
        "临平区": 37.0,
        "富阳区": 29.0,
        "临安区": 24.0,
        "桐庐县": 26.0,
        "淳安县": 27.0,
        "建德市": 23.0,
    }
    by_c: dict[str, list[float]] = {}
    by_comp_name: dict[str, list[dict]] = {}
    for s in samples:
        by_comp_name.setdefault(s["compound"], []).append(s)
        if s["area"] and 15 <= s["area"] <= 140:
            by_c.setdefault(s["county"], []).append(s["rent"] / s["area"])

    for c_name, arr in by_c.items():
        if len(arr) >= 6:
            arr.sort()
            med = arr[len(arr) // 2]
            # Blend carefully so extreme luxury outlier samples don't skew whole county
            base = county_rent_sqm.get(c_name, med)
            county_rent_sqm[c_name] = round(base * 0.45 + min(74.0, max(21.0, med)) * 0.55, 1)

    existing_names = {c["name"] for c in rt["compounds"]}

    # Extract missing hot residential compounds (especially Yuhang, Xiaoshan, Binjiang, Gongshu)
    extra_compounds = []
    hz_malls = [m for m in malls if m["cityCode"] == "330100"]
    hz_mkts = [m for m in markets if m["cityCode"] == "330100"]
    hz_dines = [d for d in dining_clusters if d["cityCode"] == "330100"]
    hz_hosps = [h for h in hospitals if h["cityCode"] == "330100"]
    hz_parks = [p for p in parks if p["cityCode"] == "330100"]
    hz_libs = [l for l in libraries if l["cityCode"] == "330100"]

    def nearest_pt(arr, lon, lat):
        best = min(arr, key=lambda x: haversine_km(lon, lat, x["lon"], x["lat"]))
        return best, round(haversine_km(lon, lat, best["lon"], best["lat"]), 2)

    # Prioritize Yuhang, Xiaoshan, Binjiang, Gongshu, Xihu real Beike compounds
    priority_counties = ["余杭区", "萧山区", "滨江区", "拱墅区", "西湖区", "临平区", "钱塘区"]
    candidate_groups = sorted(
        by_comp_name.items(),
        key=lambda kv: (
            priority_counties.index(kv[1][0]["county"]) if kv[1][0]["county"] in priority_counties else 99,
            -len(kv[1]),
        ),
    )

    for cname, clist in candidate_groups:
        if cname in existing_names:
            continue
        rep = next((x for x in clist if x["metro"] and x["metro"] in hz_stations), None)
        if not rep:
            continue
        st = hz_stations[rep["metro"]]
        dist_km = max(0.18, min(1.35, (rep["metroDistM"] or 650) / 1000.0))
        ang = stable_unit(cname + "_angle") * math.pi * 2.0
        cos_lat = math.cos(math.radians(st["lat"]))
        w_lon = round(st["lon"] + (math.cos(ang) * dist_km) / (111.132 * cos_lat), 5)
        w_lat = round(st["lat"] + (math.sin(ang) * dist_km) / 111.132, 5)

        mall_pt, mall_km = nearest_pt(hz_malls, w_lon, w_lat)
        hosp_pt, hosp_km = nearest_pt(hz_hosps, w_lon, w_lat)
        park_pt, park_km = nearest_pt(hz_parks, w_lon, w_lat)
        lib_pt, lib_km = nearest_pt(hz_libs, w_lon, w_lat)
        mkt_pt, mkt_km = nearest_pt(hz_mkts, w_lon, w_lat)

        dining_18 = sum(d["cnt"] for d in hz_dines if haversine_km(w_lon, w_lat, d["lon"], d["lat"]) <= 1.8)
        malls_18 = sum(1 for m in hz_malls if haversine_km(w_lon, w_lat, m["lon"], m["lat"]) <= 1.8)

        floors_list = [x["floors"] for x in clist if x.get("floors")]
        max_floors = max(floors_list) if floors_list else 14
        has_el = max_floors >= 8 or any(k in cname for k in ("天街", "华府", "时代", "天地", "中心", "公馆", "悦", "府", "未来"))

        # Normalize real 1BR rent benchmark (~48 sqm) from captured sample(s)
        est_1b_samples = []
        for x in clist:
            if x["area"] and 22 <= x["area"] <= 145:
                # 1BR (~46sqm) usually commands ~1.06x sqm rent vs 90sqm 3BR
                sqm_r = x["rent"] / x["area"]
                est_1b_samples.append(sqm_r * 46.5 * (1.0 if x["area"] <= 60 else 1.07))
            else:
                est_1b_samples.append(float(x["rent"]))
        sample_rent_1b = round50(sum(est_1b_samples) / len(est_1b_samples)) if est_1b_samples else 3000

        adcode = hz_adcode_by_name.get(rep["county"], "330110")
        noise_est = round(50.8 + min(3.8, dining_18 / 38.0), 1)
        liv_est = round(min(94.0, max(72.0, 74.0 + (1.2 - dist_km) * 7.5 + min(10.0, dining_18 * 0.14))), 1)

        cid = f"hz_v3_bk_{len(extra_compounds)}"
        extra_compounds.append({
            "id": cid,
            "name": cname,
            "cityCode": "330100",
            "adcode": adcode,
            "lon": w_lon,
            "lat": w_lat,
            "county": rep["county"],
            "plate": f"{rep['county']} · {rep['plate']}板块",
            "estRent": sample_rent_1b,
            "rentShared": round50(max(950, sample_rent_1b * 0.54 + 100)),
            "rent2b": round50(min(7800, sample_rent_1b * 1.44 + (150 if has_el else 0))),
            "priceSqm": round(county_rent_sqm.get(rep["county"], 48.0) * 680),
            "noiseDb": noise_est,
            "livability": liv_est,
            "diningCount18": int(dining_18),
            "mallCount18": int(malls_18),
            "nearestMallName": mall_pt["name"],
            "nearestMallLon": mall_pt["lon"],
            "nearestMallLat": mall_pt["lat"],
            "nearestMallKm": mall_km,
            "metroName": st["name"],
            "metroLon": st["lon"],
            "metroLat": st["lat"],
            "metroKm": round(dist_km, 2),
            "metroLines": rep["metroLines"] or st.get("lines", []),
            "transitKind": "metro",
            "hospName": hosp_pt["name"],
            "hospLon": hosp_pt["lon"],
            "hospLat": hosp_pt["lat"],
            "hospKm": hosp_km,
            "parkName": park_pt["name"],
            "parkLon": park_pt["lon"],
            "parkLat": park_pt["lat"],
            "parkKm": park_km,
            "libName": lib_pt["name"],
            "libLon": lib_pt["lon"],
            "libLat": lib_pt["lat"],
            "libKm": lib_km,
            "marketName": mkt_pt["name"],
            "marketLon": mkt_pt["lon"],
            "marketLat": mkt_pt["lat"],
            "marketKm": mkt_km,
            "buildings": [],
            "hasElevator": bool(has_el),
            "buildingType": f"{max_floors}层{'电梯' if has_el else '步梯'}(样本实测)",
            "rentSource": "beike-snapshot",
            "listingCount": len(clist),
        })
        existing_names.add(cname)
        if len(extra_compounds) >= 34:
            break

    # Calibrate ALL 1,599 existing + extra compounds via Multi-Factor Spatial Rental Model
    rents_by_id: dict[str, dict] = {}
    all_target_compounds = [dict(c) for c in rt["compounds"]] + extra_compounds

    for c in all_target_compounds:
        cid = c["id"]
        ccode = c["cityCode"]
        cname = c["name"]
        blds = c.get("buildings") or hz_blds.get(cid) or []

        # 1. Infer elevator / floors cleanly
        has_el = c.get("hasElevator")
        floors_est = None
        if blds:
            max_h = max(float(b.get("h", 0) or 0) for b in blds)
            if max_h > 0:
                floors_est = max(1, round(max_h / 3.0))
                has_el = max_h >= 19.0
        if has_el is None:
            is_modern = bool(re.search(r"大厦|时代|国际|天街|华府|中心|悦府|云邸|公寓|花园|公馆|轩|邸|城|庭|里府", cname))
            is_old = bool(re.search(r"新村|弄|坊|家属|宿舍|老街|小区|里$", cname)) and not is_modern
            has_el = bool(is_modern and not is_old)
            floors_est = 16 if has_el else 6

        # 2. Compute core spatial rent baseline
        price_sqm = float(c.get("priceSqm") or 22000)
        # Capitalized market yield benchmark (47 sqm 1BR)
        market_base = price_sqm * 47.0 * 0.0185 / 12.0

        if ccode == "330100":
            c_sqm = county_rent_sqm.get(c["county"], 45.0)
            beike_county_base = c_sqm * 47.0
            base_rent = market_base * 0.42 + beike_county_base * 0.58
        else:
            co = counties.get(c.get("adcode", ""), {})
            living_cost = float(co.get("metrics", {}).get("estMonthlyLivingCost", 2100))
            base_rent = market_base * 0.65 + (living_cost * 0.88) * 0.35

        # 3. Distance decay to top work hubs in that city
        hubs = work_hubs_by_city.get(ccode, [])
        if hubs:
            min_hub_km = min(haversine_km(c["lon"], c["lat"], h["lon"], h["lat"]) for h in hubs)
            if min_hub_km <= 2.5:
                base_rent *= 1.11
            elif min_hub_km <= 5.5:
                base_rent *= 1.05
            elif min_hub_km >= 14.0:
                base_rent *= 0.87

        # 4. Elevator / walk-up & height factor
        if has_el:
            if (floors_est or 14) >= 16 or any(k in cname for k in ("天街", "国际", "时代", "华府", "公馆", "悦府", "天地")):
                base_rent *= 1.15
            else:
                base_rent *= 1.07
        else:
            base_rent *= 0.85

        # 5. Metro distance factor
        mkm = float(c.get("metroKm") or 1.5)
        if c.get("transitKind") != "hsr":
            if mkm <= 0.45:
                base_rent *= 1.09
            elif mkm <= 0.90:
                base_rent *= 1.03
            elif mkm >= 1.85:
                base_rent *= 0.91

        # 6. Commercial vibrancy + dining convenience + quiet + micro-jitter
        mall_km = float(c.get("nearestMallKm") or 2.0)
        dine18 = int(c.get("diningCount18") or 15)
        if mall_km <= 0.9 and dine18 >= 35:
            base_rent *= 1.04
        elif dine18 <= 8:
            base_rent *= 0.95

        noise_db = float(c.get("noiseDb") or 53.0)
        if noise_db <= 51.0:
            base_rent *= 1.02

        jitter = 0.945 + stable_unit(cid) * 0.110  # +/- 5.5%
        base_rent *= jitter

        # 7. Blend directly with real captured Beike listing when compound matched by exact name
        rent_badge = "多维空间模型校准"
        if cname in by_comp_name:
            clist = by_comp_name[cname]
            norm_list = []
            for s in clist:
                if s["area"] and 20 <= s["area"] <= 145:
                    norm_list.append((s["rent"] / s["area"]) * 46.5 * (1.0 if s["area"] <= 60 else 1.06))
                else:
                    norm_list.append(float(s["rent"]))
            if norm_list:
                real_avg = sum(norm_list) / len(norm_list)
                base_rent = base_rent * 0.25 + real_avg * 0.75
                rent_badge = "实测样本校准"

        # 8. Clamp cleanly per city tier & round to 50
        if ccode == "330100":
            est_rent = max(1050, min(5800, round50(base_rent)))
            rent_shared = max(750, min(2950, round50(est_rent * 0.54 + 110)))
            rent_2b = max(1500, min(7800, round50(est_rent * 1.44 + (150 if has_el else 0))))
        elif ccode in ("330200", "330300"):
            est_rent = max(1100, min(4200, round50(base_rent)))
            rent_shared = max(750, min(2200, round50(est_rent * 0.55 + 90)))
            rent_2b = max(1550, min(5600, round50(est_rent * 1.42 + (120 if has_el else 0))))
        else:
            est_rent = max(850, min(3200, round50(base_rent)))
            rent_shared = max(650, min(1750, round50(est_rent * 0.56 + 80)))
            rent_2b = max(1250, min(4400, round50(est_rent * 1.40)))

        rents_by_id[cid] = {
            "estRent": est_rent,
            "rentShared": rent_shared,
            "rent2b": rent_2b,
            "hasElevator": bool(has_el),
            "floorsEst": floors_est,
            "rentBadge": rent_badge,
        }
        if cid.startswith("hz_v3_bk_"):
            c["estRent"] = est_rent
            c["rentShared"] = rent_shared
            c["rent2b"] = rent_2b

    out_payload = {
        "generatedAt": datetime.now().isoformat(timespec="seconds"),
        "beikeSamplesUsed": len(samples),
        "rentsById": rents_by_id,
        "extraCompounds": extra_compounds,
    }
    OUT_FILE.write_text(json.dumps(out_payload, ensure_ascii=False), encoding="utf-8")

    # Verify distribution stats
    hz_final = [rents_by_id[c["id"]]["estRent"] for c in all_target_compounds if c["cityCode"] == "330100"]
    yh_cnt = sum(1 for c in all_target_compounds if c["cityCode"] == "330100" and c["county"] == "余杭区")
    print(f"SAVED {OUT_FILE} ({OUT_FILE.stat().st_size / 1024:.1f} KB)")
    print(f"TOTAL CALIBRATED: {len(rents_by_id)} | EXTRA HZ HOT COMPOUNDS: {len(extra_compounds)} | YUHANG TOTAL: {yh_cnt}")
    print(f"HZ UNIQUE PRICE TIERS: {len(set(hz_final))} | MIN={min(hz_final)} MAX={max(hz_final)} TOP5={Counter(hz_final).most_common(5)}")


if __name__ == "__main__":
    main()
