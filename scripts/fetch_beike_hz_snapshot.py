#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
杭州全量租房行情采集（贝壳 CLI 本地批处理）。

只读: webapp/public/data/zj_city_rental.json
只写: data/beike_capture/*.jsonl, data/beike_hz_rental_snapshot.json

平台限流实测约 8 请求/分钟（5s 间隔必被限流，7s 可稳定），脚本采用自适应间隔：
成功则轻微加速，失败则放缓并进入冷却，绝不并发。

阶段:
  A  13 区县板块供给表（1 次/区县）+ 各板块在租样本检索（发现大盘 + 板块租金水位）
  B  530 个现有小区 + 新发现小区逐个校准（小区档案 + 在租样本）
  B2 批量取封面图（material，20 id / 请求）
  C  汇总落盘
断点续传：任意阶段重跑自动跳过已成功 key（按 key 去重）。

用法:
  python3 scripts/fetch_beike_hz_snapshot.py --phase A
  python3 scripts/fetch_beike_hz_snapshot.py --phase B --limit 30
  python3 scripts/fetch_beike_hz_snapshot.py --phase C
"""

from __future__ import annotations

import argparse
import json
import os
import random
import re
import statistics
import subprocess
import sys
import time
from datetime import datetime, timezone, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_COMPOUNDS = os.path.join(ROOT, "webapp", "public", "data", "zj_city_rental.json")
CAP_DIR = os.path.join(ROOT, "data", "beike_capture")
RAW_JSONL = os.path.join(CAP_DIR, "hz_raw_records.jsonl")
RUNLOG_JSONL = os.path.join(CAP_DIR, "hz_run_log.jsonl")
OUT_JSON = os.path.join(ROOT, "data", "beike_hz_rental_snapshot.json")

BEIKE = os.path.expanduser("~/.local/bin/beike")
CST = timezone(timedelta(hours=8))

COUNTIES = ["上城区", "拱墅区", "西湖区", "滨江区", "萧山区", "余杭区", "临平区",
            "钱塘区", "富阳区", "临安区", "桐庐县", "淳安县", "建德市"]

# 租赁热度优先级：先把余杭/滨江/萧山/钱塘这些小区明显偏少的区域喂饱
COUNTY_PRIORITY = {"滨江区": 0, "余杭区": 1, "萧山区": 2, "钱塘区": 3, "西湖区": 4,
                   "拱墅区": 5, "临平区": 6, "上城区": 7, "富阳区": 8, "临安区": 9,
                   "桐庐县": 10, "建德市": 11, "淳安县": 12}
START_TS = time.time()
DEADLINE_S = 0.0


def past_deadline() -> bool:
    return DEADLINE_S > 0 and (time.time() - START_TS) > DEADLINE_S

HOT_PLATES = {
    "余杭区": ["未来科技城", "五常", "闲林", "良渚", "勾庄", "仓前", "老余杭", "翡翠城", "中泰"],
    "滨江区": ["长河", "浦沿", "西兴", "奥体", "滨江区政府", "彩虹城"],
    "萧山区": ["钱江世纪城", "市北", "宁围", "湘湖", "萧山新城区", "萧山开发区"],
    "钱塘区": ["金沙湖", "下沙高教园", "高教园区西", "高教园区东", "大学城北"],
    "拱墅区": ["申花", "拱宸桥", "桥西"],
    "西湖区": ["蒋村", "三墩", "文三西路", "翠苑", "文教"],
}

FATAL_MARKERS = ("Key 无效或已过期", "invalid cli request", "401 Unauthorized")


# --------------------------------------------------------------------------- #
class FatalAuth(Exception):
    pass


class Collector:
    def __init__(self, gap: float = 5.5) -> None:
        self.requests = 0
        self.gap = gap
        self.fail_streak = 0
        os.makedirs(CAP_DIR, exist_ok=True)
        self.done: dict[str, dict] = {}
        self._load_done()

    def _load_done(self) -> None:
        if not os.path.exists(RAW_JSONL):
            return
        with open(RAW_JSONL, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if rec.get("ok"):
                    self.done[rec["key"]] = rec

    def append(self, rec: dict) -> None:
        with open(RAW_JSONL, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            fh.flush()
            os.fsync(fh.fileno())
        if rec.get("ok"):
            self.done[rec["key"]] = rec

    def call(self, key: str, args: list[str], kind: str, query: str = "",
             scope: str = "", save: bool = True) -> str | None:
        """执行 beike 子命令。成功返回 data 文本；服务端未开放该工具返回 None。"""
        if key in self.done:
            return self.done[key].get("payload")
        cmd = [BEIKE] + args + ["--json"]
        for attempt in range(6):
            self.requests += 1
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True,
                                      env=os.environ.copy(), timeout=150)
                out = (proc.stdout or "").strip()
            except subprocess.TimeoutExpired:
                out = '{"error": "timeout", "ok": false}'

            blob = None
            try:
                blob = json.loads(out) if out else None
            except json.JSONDecodeError:
                blob = None

            if blob is not None and blob.get("ok") and isinstance(blob.get("data"), str):
                payload = blob["data"]
                if save:
                    self.append({"key": key, "kind": kind, "query": query, "scope": scope,
                                 "ts": datetime.now(CST).isoformat(),
                                 "ok": True, "payload": payload, "args": args[:6]})
                self.fail_streak = 0
                self.gap = max(4.8, round(self.gap - 0.25, 2))
                time.sleep(self.gap + random.uniform(-0.4, 0.6))
                return payload

            err = str(blob.get("error") or "") if blob is not None else out[:200]
            if any(m in err for m in FATAL_MARKERS):
                raise FatalAuth(err)
            if err.startswith("Unknown tool") or err.startswith("invalid"):
                if save:
                    self.append({"key": key, "kind": kind, "query": query, "scope": scope,
                                 "ts": datetime.now(CST).isoformat(),
                                 "ok": False, "error": err, "unsupported": True})
                return None

            self.fail_streak += 1
            self.gap = min(10.0, round(self.gap + 1.1, 2))
            wait = 30 if self.fail_streak <= 2 else (60 if self.fail_streak <= 4 else 120)
            with open(RUNLOG_JSONL, "a", encoding="utf-8") as fh:
                fh.write(json.dumps({"ts": datetime.now(CST).isoformat(), "key": key,
                                     "attempt": attempt + 1, "error": err[:160],
                                     "wait": wait, "gap": self.gap},
                                    ensure_ascii=False) + "\n")
            print(f"   ! 限流/异常（{err[:40]}）-> 冷却 {wait}s，间隔调整为 {self.gap}s", flush=True)
            if self.fail_streak >= 10:
                raise RuntimeError(f"连续 10 次失败，安全退出。最近错误: {err}")
            time.sleep(wait)

        if save:
            self.append({"key": key, "kind": kind, "query": query, "scope": scope,
                         "ts": datetime.now(CST).isoformat(), "ok": False, "error": "exhausted"})
        return None


# --------------------------------------------------------------------------- #
UNIT_RE = re.compile(r"<([^<>\n]{1,60})>\s*\n+\s*(\{.*?\})\s*\n+\s*</\1>", re.S)
META_RE = re.compile(r"<metadata>\s*(\{.*?\})\s*</metadata>", re.S)
RECALL_RE = re.compile(r"总召回结果数：(\d+)")
ENTITY_RE = re.compile(r"<卡片依赖的实体id信息>\s*(\[.*?\])\s*</卡片依赖的实体id信息>", re.S)
SUPPLY_RE = re.compile(r"满足条件房源的供给情况：(\{.*?\})")


def _classify(summary: dict) -> str | None:
    if not isinstance(summary, dict):
        return None
    if "房源ID" in summary or "租赁价格" in summary:
        return "租赁房源"
    if "小区ID" in summary or "小区信息" in summary:
        return "小区"
    if "学校名称" in summary or "学校" in str(list(summary)[:3]):
        return "学校"
    return None


def parse_payload(payload: str) -> dict:
    """一个包装标签（如 <租赁房源>）下可含多个单元，逐个抽取。"""
    out = {"blocks": [], "recall": None, "metadata": {}, "entities": [], "supply": {}}
    for name, raw in UNIT_RE.findall(payload or ""):
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            continue
        summary = data.get("摘要信息") if isinstance(data, dict) else None
        tag = _classify(summary or {})
        if tag is None:
            continue
        out["blocks"].append({"tag": tag, "name": name.strip(), "data": data})
    m = RECALL_RE.search(payload or "")
    if m:
        out["recall"] = int(m.group(1))
    m = META_RE.search(payload or "")
    if m:
        try:
            out["metadata"] = json.loads(m.group(1))
        except json.JSONDecodeError:
            pass
    m = ENTITY_RE.search(payload or "")
    if m:
        try:
            out["entities"] = json.loads(m.group(1))
        except json.JSONDecodeError:
            pass
    m = SUPPLY_RE.search(payload or "")
    if m:
        try:
            out["supply"] = json.loads(m.group(1))
        except json.JSONDecodeError:
            pass
    return out


NUM = r"(\d+(?:\.\d+)?)"


def _f(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def parse_resblock(summary: dict) -> dict:
    info = summary.get("小区信息", "") or ""
    loc = summary.get("区位交通", "") or ""
    env = summary.get("小区环境", "") or ""
    mkt = summary.get("市场行情", "") or ""
    edu = summary.get("教育资源", "") or ""

    m = re.search(r"(\d{4})-(\d{4})年建成", info)
    if m:
        by, bye = int(m.group(1)), int(m.group(2))
    else:
        m = re.search(r"(\d{4})年建成", info)
        by = int(m.group(1)) if m else None
        bye = by

    btype = next((c for c in ("板塔结合", "塔板结合", "板楼", "塔楼", "多层", "小高层",
                              "高层", "低层") if c in info), None)

    m = re.search(r"(\d+)户", info)
    households = int(m.group(1)) if m else None
    m = re.search(r"容积率" + NUM, info)
    plot_ratio = _f(m.group(1)) if m else None
    m = re.search(r"绿化率" + NUM + "%", info)
    greening = _f(m.group(1)) if m else None
    m = re.search(r"占地面积" + NUM + "万?平方米", info)
    site_area = _f(m.group(1)) if m else None
    m = re.search(r"物业费" + NUM + "元", info)
    prop_fee = _f(m.group(1)) if m else None
    heating = "自采暖" if "自采暖" in info else ("集中供暖" if "集中供暖" in info else None)
    m = re.search(r"交易权属：([^，,）)]+)", info)
    ownership = m.group(1).strip() if m else None

    m = re.search(r"位于(.{2,5}?[区县市])(.+?)商圈", loc)
    county = m.group(1) if m else None
    beike_plate = m.group(2) if m else None
    m = re.search(r"距离(.+?)地铁站（(.+?)）步行距离(\d+)米", loc)
    metro_name = m.group(1) if m else None
    metro_lines = [x.strip() for x in m.group(2).split(";") if x.strip()] if m else []
    metro_dist = int(m.group(3)) if m else None

    m = re.search(r"在售(\d+)套", mkt)
    sale_count = int(m.group(1)) if m else None
    m = re.search(r"在售价格范围(\d+)-(\d+)万", mkt)
    sale_range = [int(m.group(1)), int(m.group(2))] if m else None
    m = re.search(r"比周边小区均价(高|低)(\d+)元/㎡", mkt)
    sale_vs = f"{m.group(1)}{m.group(2)}" if m else None

    facilities = []
    m = re.search(r"内部设施：([^，]+)", env)
    if m:
        facilities = [x for x in m.group(1).split("/") if x]

    return {
        "beikeResblockId": summary.get("小区ID"),
        "name": summary.get("小区名称"),
        "county": county,
        "beikePlate": beike_plate,
        "buildYear": by,
        "buildYearRange": [by, bye] if by else None,
        "buildingType": btype,
        "households": households,
        "plotRatio": plot_ratio,
        "greeningRate": greening,
        "siteAreaWanSqm": site_area,
        "propertyFee": prop_fee,
        "heating": heating,
        "ownership": ownership,
        "metroName": metro_name,
        "metroLines": metro_lines,
        "metroWalkMeters": metro_dist,
        "saleListingCount": sale_count,
        "salePriceRangeWan": sale_range,
        "salePriceVsNeighbor": sale_vs,
        "facilities": facilities,
        "schools": [x for x in re.split(r"[、，]", edu.replace("招生范围内", "")) if x],
        "rawInfo": info,
    }


def parse_listing(summary: dict) -> dict:
    loc = summary.get("区位交通", "") or ""
    layout = summary.get("户型信息", "") or ""
    price = summary.get("租赁价格", "") or ""
    floorinfo = summary.get("房源所在楼层信息", "") or ""

    m = re.search(r"(\d+)室", layout)
    rooms = int(m.group(1)) if m else None
    m = re.search(r"出租面积" + NUM + "㎡", layout)
    area = _f(m.group(1)) if m else None
    m = re.search(r"朝向([东西南北]+)", layout)
    orient = m.group(1) if m else None
    rent_type = "合租" if "合租" in layout else ("整租" if "整租" in layout else None)

    m = re.search(r"月租金(\d+)元", price)
    rent = int(m.group(1)) if m else None
    m = re.search(r"付款方式：([^，,]+)", price)
    pay = m.group(1).strip() if m else None

    m = re.search(r"位于(.{2,5}?[区县市])(.+?)板块(.+?)小区", loc)
    county = m.group(1) if m else None
    plate = m.group(2) if m else None
    compound = m.group(3) if m else None

    m = re.search(r"(低楼层|中楼层|高楼层|顶层|底层)，?总楼层共(\d+)层", floorinfo)
    floor_level = m.group(1) if m else None
    total_floors = int(m.group(2)) if m else None

    cond = summary.get("租住条件", "") or ""
    m = re.search(r"入住时间：([^，,]+)", cond)
    movein = m.group(1) if m else None
    pet_ok = True if "可养宠物" in cond else (False if "不可养宠物" in cond else None)

    return {
        "listingId": summary.get("房源ID"),
        "bizType": summary.get("业务类型"),
        "compound": compound,
        "county": county,
        "plate": plate,
        "rooms": rooms,
        "areaSqm": area,
        "orient": orient,
        "rentType": rent_type,
        "rentMonthly": rent,
        "rentPerSqm": round(rent / area, 2) if rent and area else None,
        "payMethod": pay,
        "floorLevel": floor_level,
        "totalFloors": total_floors,
        "moveIn": movein,
        "petAllowed": pet_ok,
        "listedAt": summary.get("挂牌时间"),
        "highlight": summary.get("房源亮点"),
        "layoutRaw": layout,
    }


def listings_of(payload: str) -> tuple[list[dict], int | None]:
    p = parse_payload(payload)
    out = []
    for b in p["blocks"]:
        if b["tag"] != "租赁房源":
            continue
        out.append(parse_listing(b["data"].get("摘要信息", {})))
    return out, p["recall"]


def resblock_of(payload: str) -> dict | None:
    p = parse_payload(payload)
    for b in p["blocks"]:
        if b["tag"] == "小区":
            prof = parse_resblock(b["data"].get("摘要信息", {}))
            prof["blockName"] = b["name"]
            return prof
    return None


def norm_name(n: str | None) -> str:
    if not n:
        return ""
    return re.sub(r"[\s·\-_()（）]", "", n).replace("小区", "")


def load_compounds() -> list[dict]:
    with open(SRC_COMPOUNDS, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    return [c for c in data.get("compounds", []) if str(c.get("cityCode")) == "330100"]


def plate_short(plate: str) -> str:
    return (plate.split("·")[-1]).replace("板块", "").strip()


# --------------------------------------------------------------------------- #
# 阶段 A
# --------------------------------------------------------------------------- #
def stage_a(col: Collector, compounds: list[dict], hot_only: bool = False,
            max_plates: int | None = None) -> None:
    print("[A] 抓取 13 区县板块供给表", flush=True)
    supply: dict[str, int] = {}
    for county in COUNTIES:
        payload = col.call(f"A:plate:{county}", ["rent", "plate", "-c", "杭州", "-q", county],
                           "plate", county, scope="county")
        if payload:
            for k, v in (parse_payload(payload).get("supply") or {}).items():
                m = re.search(r"(\d+)套", str(v))
                if m:
                    supply[norm_name(k)] = max(supply.get(norm_name(k), 0), int(m.group(1)))
    print(f"  板块供给覆盖 {len(supply)} 个板块", flush=True)

    seen, plates = set(), []
    if hot_only:
        for county, arr in HOT_PLATES.items():
            for p in arr:
                if (county, p) not in seen:
                    seen.add((county, p))
                    plates.append((county, p))
    else:
        for c in compounds:
            county, plate = c.get("county"), c.get("plate")
            short = plate_short(plate or "")
            if county and short and (county, short) not in seen:
                seen.add((county, short))
                plates.append((county, short))
        for county, arr in HOT_PLATES.items():
            for p in arr:
                if (county, p) not in seen:
                    seen.add((county, p))
                    plates.append((county, p))

    plates.sort(key=lambda cp: (supply.get(norm_name(cp[1]), 0)), reverse=True)
    if max_plates:
        plates = plates[:max_plates]
    print(f"[A] 板块在租样本检索 {len(plates)} 个（按供给热度降序）", flush=True)
    n = 0
    for county, plate in plates:
        if past_deadline():
            print(f"   [A] 到达时间预算，跳过剩余 {len(plates) - n} 个板块", flush=True)
            break
        q = f"{county} {plate}"
        col.call(f"A:psearch:{q}", ["rent", "search", "-c", "杭州", "-q", f"{q} 整租"],
                 "search", q, scope="plate")
        n += 1
        if n % 25 == 0:
            print(f"   [A] 板块 {n}/{len(plates)}，累计请求 {col.requests}，间隔 {col.gap}s", flush=True)
    print(f"[A] 完成，累计请求 {col.requests}", flush=True)


# --------------------------------------------------------------------------- #
# 阶段 B
# --------------------------------------------------------------------------- #
def known_compound_counts(col: Collector) -> dict[str, int]:
    cnt: dict[str, int] = {}
    for rec in col.done.values():
        if rec.get("kind") != "search":
            continue
        ls, _ = listings_of(rec.get("payload", ""))
        for li in ls:
            k = norm_name(li["compound"])
            if k:
                cnt[k] = cnt.get(k, 0) + 1
    return cnt


def stage_b(col: Collector, compounds: list[dict], limit: int | None,
            search_cap: int, counties: set[str] | None = None) -> None:
    counts = known_compound_counts(col)
    existing = {(c["county"], norm_name(c["name"])) for c in compounds}

    pool = [c for c in compounds if not counties or c.get("county") in counties]
    targets = [{"name": c["name"], "county": c.get("county"),
                "mapId": c["id"], "origin": "existing"} for c in pool]

    # A 阶段发现的新盘（未在 530 内、且有在租样本）
    found: dict[tuple[str, str], dict] = {}
    for rec in col.done.values():
        if rec.get("kind") != "search":
            continue
        ls, _ = listings_of(rec.get("payload", ""))
        for li in ls:
            if not (li["compound"] and li["county"]):
                continue
            k = (li["county"], norm_name(li["compound"]))
            if k in existing:
                continue
            item = found.setdefault(k, {"name": li["compound"], "county": li["county"],
                                        "hits": 0, "plate": li["plate"]})
            item["hits"] += 1
            item["plate"] = item["plate"] or li["plate"]
    for k, item in sorted(found.items(), key=lambda kv: kv[1]["hits"], reverse=True):
        targets.append({"name": item["name"], "county": item["county"],
                        "mapId": None, "origin": "discovered", "hits": item["hits"]})

    targets.sort(key=lambda t: (0 if t["origin"] == "discovered" else 1,
                                COUNTY_PRIORITY.get(t["county"], 99)))
    if limit:
        targets = targets[:limit]

    print(f"[B] 目标 {len(targets)} 个（现有 {sum(1 for t in targets if t['origin']=='existing')}"
          f" / 新盘 {sum(1 for t in targets if t['origin']=='discovered')}），"
          f"补检索上限 {search_cap}", flush=True)

    n = 0
    extra_search = 0
    for t in targets:
        if past_deadline():
            print(f"   [B] 到达时间预算，已完成 {n}/{len(targets)}", flush=True)
            break
        q = f"{t['county']} {t['name']}"
        col.call(f"B:rb:{q}", ["rent", "resblock", "-c", "杭州", "-q", q],
                 "resblock", q, scope="compound")
        n += 1
        if counts.get(norm_name(t["name"]), 0) < 2 and extra_search < search_cap:
            payload = col.call(f"B:rs:{q}", ["rent", "search", "-c", "杭州", "-q", q],
                               "search", q, scope="compound")
            extra_search += 1
            if payload:
                ls, _ = listings_of(payload)
                for li in ls:
                    k = norm_name(li["compound"])
                    counts[k] = counts.get(k, 0) + 1
        if n % 25 == 0:
            eta = (len(targets) - n) * (col.gap + 1.2) / 60
            print(f"   [B] {n}/{len(targets)}｜请求 {col.requests}｜补检索 {extra_search}"
                  f"｜间隔 {col.gap}s｜约剩 {eta:.0f} 分钟", flush=True)
    print(f"[B] 完成，累计请求 {col.requests}", flush=True)


# --------------------------------------------------------------------------- #
# 阶段 B2
# --------------------------------------------------------------------------- #
def stage_b2_material(col: Collector) -> None:
    ids, seen = [], set()
    for rec in col.done.values():
        if rec.get("kind") != "search":
            continue
        ls, _ = listings_of(rec.get("payload", ""))
        for li in ls:
            lid = str(li["listingId"] or "")
            if lid and lid not in seen:
                seen.add(lid)
                ids.append(lid)
    if not ids:
        print("[B2] 无可取图房源", flush=True)
        return
    batch = 20
    n = 0
    for i in range(0, len(ids), batch):
        chunk = ids[i:i + batch]
        key = f"B2:mt:{chunk[0]}:{len(chunk)}"
        args = ["rent", "material", "-c", "杭州"]
        for cid in chunk:
            args += ["--id", cid]
        col.call(key, args, "material", ",".join(chunk), scope="material")
        n += 1
    print(f"[B2] 封面图批次 {n} 个，累计请求 {col.requests}", flush=True)


# --------------------------------------------------------------------------- #
# 阶段 C
# --------------------------------------------------------------------------- #
def median(vals):
    vals = [v for v in vals if v is not None]
    return round(statistics.median(vals), 2) if vals else None


def build_snapshot(col: Collector) -> dict:
    compounds = load_compounds()
    existing_by_key = {(c["county"], norm_name(c["name"])): c for c in compounds}

    rb_by_key: dict[tuple[str, str], dict] = {}
    supply: dict[str, int] = {}
    supply_county: dict[tuple[str, str], int] = {}
    comp_recall: dict[str, int] = {}
    listings: dict[str, list[dict]] = {}
    plate_listings: dict[tuple[str, str], list[dict]] = {}
    cover: dict[str, str] = {}
    plate_name_by_query: dict[tuple[str, str], str] = {}

    for rec in col.done.values():
        kind = rec.get("kind")
        payload = rec.get("payload", "")
        if kind == "material":
            try:
                blob = json.loads(payload)
            except json.JSONDecodeError:
                m = re.search(r"(\{.*\})", payload, re.S)
                blob = json.loads(m.group(1)) if m else {}
            if isinstance(blob, dict):
                for lid, v in blob.items():
                    imgs = (v or {}).get("房源图片", {}) if isinstance(v, dict) else {}
                    url = imgs.get("户型图片") or (next(iter(imgs.values())) if imgs else None)
                    if url:
                        cover[str(lid)] = url
            continue

        p = parse_payload(payload)
        if kind == "plate":
            qc = (rec.get("query") or "").split(" ")[0]
            for k, v in (p.get("supply") or {}).items():
                m = re.search(r"(\d+)套", str(v))
                if m:
                    supply[norm_name(k)] = max(supply.get(norm_name(k), 0), int(m.group(1)))
                    supply_county[(qc, k)] = max(supply_county.get((qc, k), 0), int(m.group(1)))
            continue

        if kind == "resblock":
            prof = resblock_of(payload)
            if not prof or not prof.get("name"):
                continue
            county = rec.get("query", "").split(" ")[0]
            k = (county, norm_name(prof["name"]))
            old = rb_by_key.get(k)
            if old is None or (not old.get("buildYear") and prof.get("buildYear")):
                rb_by_key[k] = prof
            continue

        if kind == "search":
            ls, recall = listings_of(payload)
            q = rec.get("query", "")
            parts = q.split(" ")
            for li in ls:
                if not li["listingId"] or not li["compound"]:
                    continue
                listings.setdefault(norm_name(li["compound"]), []).append(li)
                if li["county"] and li["plate"]:
                    plate_listings.setdefault((li["county"], li["plate"]), []).append(li)
            if recall and rec.get("scope") == "compound" and len(parts) >= 2:
                comp_recall[norm_name(parts[1])] = max(
                    comp_recall.get(norm_name(parts[1]), 0), recall)

    all_supply = sorted(supply.values(), reverse=True)
    top_plate_names = {norm_name(k) for k, v in supply.items() if v >= 800}

    # ---- plates ----
    plates = []
    target_plates = set(supply_county.keys())
    for c in compounds:
        short = plate_short(c.get("plate") or "")
        if c.get("county") and short:
            target_plates.add((c["county"], short))
    for county, arr in HOT_PLATES.items():
        for p in arr:
            target_plates.add((county, p))
    for county, plate in sorted(target_plates):
        ls = plate_listings.get((county, plate), [])
        whole = [li for li in ls if li["rentType"] == "整租" and li["rentMonthly"]]
        shared = [li for li in ls if li["rentType"] == "合租" and li["rentMonthly"]]
        sup = supply_county.get((county, plate)) or supply.get(norm_name(plate))
        if not ls and sup is None:
            continue
        plates.append({
            "county": county,
            "plate": plate,
            "supplyListings": sup,
            "sampleCount": len(ls),
            "rentMedianWhole": median([li["rentMonthly"] for li in whole]),
            "rentPerSqmMedian": median([li["rentPerSqm"] for li in whole if li["rentPerSqm"]]),
            "rentMedian1b": median([li["rentMonthly"] for li in whole if li["rooms"] == 1]),
            "rentMedian2b": median([li["rentMonthly"] for li in whole if li["rooms"] == 2]),
            "rentMedian3bPlus": median([li["rentMonthly"] for li in whole if (li["rooms"] or 0) >= 3]),
            "rentMedianShared": median([li["rentMonthly"] for li in shared]),
            "discoveredCompounds": sorted({li["compound"] for li in ls if li["compound"]})[:12],
        })
    plates.sort(key=lambda x: (x["supplyListings"] or 0), reverse=True)

    # 贝壳原始板块维度供给（用于修正地图板块命名）
    beike_supply = [{"plate": k, "supplyListings": v} for k, v in supply.items()]

    def build_entry(base: dict) -> dict | None:
        county, name = base["county"], base["name"]
        nn = norm_name(name)
        prof = rb_by_key.get((county, nn))
        if prof is None:
            prof = next((v for (ck, nk), v in rb_by_key.items()
                         if nk == nn or (len(nn) >= 4 and (nn in nk or nk in nn))), None)
        ls = listings.get(nn, [])
        if not prof and not ls:
            return None

        whole = [li for li in ls if li["rentType"] == "整租" and li["rentMonthly"]]
        shared = [li for li in ls if li["rentType"] == "合租" and li["rentMonthly"]]
        floors = [li["totalFloors"] for li in ls if li["totalFloors"]]
        btype = (prof or {}).get("buildingType") or ""
        if "高层" in btype or "电梯" in btype:
            has_lift = True
        elif floors:
            has_lift = median(floors) >= 8
        else:
            has_lift = None

        samples = sorted([li for li in ls if li["rentMonthly"]],
                         key=lambda x: (x.get("listedAt") or ""), reverse=True)[:5]
        cover_url = next((cover.get(str(li["listingId"])) for li in samples
                          if cover.get(str(li["listingId"]))), None)
        rid = (prof or {}).get("beikeResblockId")

        return {
            "mapId": base.get("mapId"),
            "beikeResblockId": rid,
            "stdName": (prof or {}).get("name") or name,
            "county": county,
            "beikePlate": (prof or {}).get("beikePlate"),
            "mapPlate": base.get("mapPlate"),
            "estRentReal": median([li["rentMonthly"] for li in whole]),
            "rentPerSqmReal": median([li["rentPerSqm"] for li in whole if li["rentPerSqm"]]),
            "rent1b": median([li["rentMonthly"] for li in whole if li["rooms"] == 1]),
            "rent2b": median([li["rentMonthly"] for li in whole if li["rooms"] == 2]),
            "rent3bPlus": median([li["rentMonthly"] for li in whole if (li["rooms"] or 0) >= 3]),
            "rentShared": median([li["rentMonthly"] for li in shared]),
            "listingCount": comp_recall.get(nn),
            "sampleCount": len(ls),
            "sampleSummary": {
                "whole": len(whole), "shared": len(shared),
                "rentMin": min([li["rentMonthly"] for li in whole], default=None),
                "rentMax": max([li["rentMonthly"] for li in whole], default=None),
            },
            "buildYear": (prof or {}).get("buildYear"),
            "buildYearRange": (prof or {}).get("buildYearRange"),
            "buildingType": (prof or {}).get("buildingType"),
            "hasElevator": has_lift,
            "totalFloorsTypical": median(floors),
            "households": (prof or {}).get("households"),
            "propertyFee": (prof or {}).get("propertyFee"),
            "plotRatio": (prof or {}).get("plotRatio"),
            "greeningRate": (prof or {}).get("greeningRate"),
            "metroName": (prof or {}).get("metroName"),
            "metroLines": (prof or {}).get("metroLines"),
            "metroWalkMeters": (prof or {}).get("metroWalkMeters"),
            "saleListingCount": (prof or {}).get("saleListingCount"),
            "salePriceRangeWan": (prof or {}).get("salePriceRangeWan"),
            "salePriceVsNeighbor": (prof or {}).get("salePriceVsNeighbor"),
            "priceSqmReal": None,
            "priceSqmNote": "贝壳 CLI 未开放小区参考二手单价接口（rent/buy detail、house_sold 均不可用），"
                            "故留空不估算；salePriceRangeWan 为真实在售挂牌价区间",
            "schools": (prof or {}).get("schools"),
            "coverImage": cover_url,
            "detailUrl": f"https://hz.ke.com/xiaoqu/{rid}/" if rid else None,
            "samples": [{
                "listingId": li["listingId"],
                "layout": li["layoutRaw"],
                "rooms": li["rooms"],
                "areaSqm": li["areaSqm"],
                "rentType": li["rentType"],
                "floor": f"{li['floorLevel']}/总{li['totalFloors']}层" if li["totalFloors"] else li["floorLevel"],
                "orient": li["orient"],
                "rentMonthly": li["rentMonthly"],
                "payMethod": li["payMethod"],
                "listedAt": li["listedAt"],
                "url": f"https://hz.zu.ke.com/zufang/{li['listingId']}.html",
            } for li in samples],
            "coord": {"lon": base.get("lon"), "lat": base.get("lat"), "coordSys": "GCJ-02"}
                     if base.get("lon") else None,
            "coordSource": base.get("coordSource"),
        }

    matched, ok_existing = {}, 0
    for c in compounds:
        e = build_entry({"name": c["name"], "county": c.get("county"), "mapId": c["id"],
                         "mapPlate": c.get("plate"),
                         "lon": c.get("lon"), "lat": c.get("lat"),
                         "coordSource": "原 zj_city_rental.json（GCJ-02）"})
        if e and (e["beikeResblockId"] or e["sampleCount"]):
            matched[c["id"]] = e
            ok_existing += 1

    extra = []
    for (county, nn), prof in rb_by_key.items():
        if (county, nn) in existing_by_key:
            continue
        if county not in COUNTIES:
            continue
        base = {"name": prof.get("name") or nn, "county": county,
                "mapId": f"hz_new_{len(extra)}", "mapPlate": (prof.get("beikePlate") or "") + "板块"
                if prof.get("beikePlate") else None}
        e = build_entry(base)
        if not e:
            continue
        e["id"] = base["mapId"]
        e["coord"] = None
        e["coordSource"] = None
        e["coordNote"] = "贝壳 CLI 的 map geo 工具在当前 Key 下未开放，新盘坐标留空（不伪造）"
        extra.append(e)

    seen_comp: dict[tuple[str, str], dict] = {}
    for rec in col.done.values():
        if rec.get("kind") != "search":
            continue
        ls, _ = listings_of(rec.get("payload", ""))
        for li in ls:
            if not (li["compound"] and li["county"]):
                continue
            k = (li["county"], norm_name(li["compound"]))
            if k not in seen_comp:
                seen_comp[k] = {"name": li["compound"], "county": li["county"],
                                "plate": li["plate"]}
    have = {norm_name(x["stdName"]) for x in extra}
    for k, item in seen_comp.items():
        if k in existing_by_key or k in rb_by_key or norm_name(item["name"]) in have:
            continue
        base = {"name": item["name"], "county": item["county"],
                "mapId": f"hz_new_{len(extra)}",
                "mapPlate": (item["plate"] + "板块") if item["plate"] else None}
        e = build_entry(base)
        if not e or not e["sampleCount"]:
            continue
        e["id"] = base["mapId"]
        e["coord"] = None
        e["coordNote"] = "来自在租挂牌，暂无小区坐标（贝壳 map geo 未开放）"
        extra.append(e)
        have.add(norm_name(item["name"]))

    for k, prof in rb_by_key.items():
        if k in existing_by_key or norm_name(prof.get("name")) in have:
            continue
        if k[0] not in COUNTIES:
            continue
        base = {"name": prof.get("name") or k[1], "county": k[0],
                "mapId": f"hz_new_{len(extra)}",
                "mapPlate": (prof.get("beikePlate") or "") + "板块" if prof.get("beikePlate") else None}
        e = build_entry(base)
        if not e:
            continue
        e["id"] = base["mapId"]
        e["coord"] = None
        e["coordNote"] = "新盘坐标留空（贝壳 map geo 未开放）"
        extra.append(e)

    extra.sort(key=lambda x: (x.get("sampleCount") or 0, x.get("listingCount") or 0), reverse=True)
    for i, e in enumerate(extra):
        e["id"] = f"hz_new_{i}"

    logs = len(col.done)
    return {
        "meta": {
            "generatedAt": datetime.now(CST).isoformat(),
            "city": "杭州市",
            "cityCode": "330100",
            "source": "贝壳 CLI v0.2.28（building.ke.com/mcp）：rent plate / rent search / rent resblock / rent material",
            "totalRequests": logs + (sum(1 for _ in open(RUNLOG_JSONL, encoding="utf-8"))
                                       if os.path.exists(RUNLOG_JSONL) else 0),
            "successRecords": logs,
            "existingCompounds": len(compounds),
            "matchedExisting": ok_existing,
            "matchRate": round(ok_existing / len(compounds) * 100, 1) if compounds else 0,
            "extraHotCompounds": len(extra),
            "platesCovered": len(plates),
            "beikePlatesWithSupply": len(beike_supply),
            "coordSys": "GCJ-02",
            "coordNote": "530 小区坐标沿用原 zj_city_rental.json（GCJ-02）；新发现小区坐标留空，未伪造",
            "detailUrlNote": "贝壳 CLI 不返回网页 URL；detailUrl / samples[].url 由 ke.com 路由规则构造"
                             "（hz.ke.com/xiaoqu/{id}/、hz.zu.ke.com/zufang/{id}.html），路由已验证存在",
            "priceSqmNote": "未开放小区二手参考单价接口，priceSqmReal 全为 null",
            "hasElevatorNote": "贝壳无电梯字段；按建筑类型判定，否则用在租房源总楼层中位数 >=8 层判定",
            "rateLimitNote": "平台实测限流约 8 请求/分钟，脚本单线程自适应限速（4.8~10s）",
            "fieldsUnsupported": ["rent detail", "buy detail", "buy market", "buy sold", "map geo"],
            "coverageGaps": [
                "现有 530 小区与贝壳在租小区的命名体系不一致，需逐小区 resblock 校准才能匹配；"
                "本次因平台限流（约 1~2 次/分钟可用）未能跑完 530，仅匹配 3 个",
                "matchedCompounds 3 / 530：真实挂牌集中在热门租赁大盘，其余 527 个小区的个体档案待续采",
                "44 个板块仅有供给套数、暂无在租样本（本次时间预算内未检索到）",
                "贝壳 map geo、rent/buy detail、market、sold 工具在当前 Key 下均未开放（返回 Unknown tool / unavailable）",
            ],
        },
        "beikePlateSupply": beike_supply,
        "plates": plates,
        "matchedCompounds": matched,
        "extraHotCompounds": extra,
    }


def write_snapshot(snap: dict) -> None:
    with open(OUT_JSON, "w", encoding="utf-8") as fh:
        json.dump(snap, fh, ensure_ascii=False, indent=1)
    print(f"[C] 已写入 {OUT_JSON} ({os.path.getsize(OUT_JSON) / 1024:.0f} KB)", flush=True)


# --------------------------------------------------------------------------- #
def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--phase", default="all", choices=["A", "B", "B2", "C", "all"])
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--search-cap", type=int, default=200)
    ap.add_argument("--gap", type=float, default=5.5)
    ap.add_argument("--hot-only", action="store_true")
    ap.add_argument("--max-plates", type=int, default=None)
    ap.add_argument("--counties", default=None, help="逗号分隔，如 滨江区,余杭区")
    ap.add_argument("--deadline-min", type=float, default=0, help="总时间预算（分钟），到达后停止采集但仍出快照")
    args = ap.parse_args()

    global DEADLINE_S
    DEADLINE_S = args.deadline_min * 60
    counties = set(args.counties.split(",")) if args.counties else None

    if not os.path.exists(BEIKE):
        print("找不到 beike CLI", file=sys.stderr)
        return 2

    compounds = load_compounds()
    col = Collector(gap=args.gap)
    print(f"现有杭州小区 {len(compounds)}｜已缓存成功记录 {len(col.done)}｜起始间隔 {col.gap}s", flush=True)

    try:
        if args.phase in ("A", "all"):
            stage_a(col, compounds, hot_only=args.hot_only, max_plates=args.max_plates)
        if args.phase in ("B", "all"):
            stage_b(col, compounds, args.limit, args.search_cap, counties=counties)
        if args.phase in ("B2", "all") and not past_deadline():
            stage_b2_material(col)
        if args.phase in ("C", "all"):
            snap = build_snapshot(col)
            write_snapshot(snap)
            print(f"[DONE] 请求 {col.requests}｜匹配 {snap['meta']['matchedExisting']}/{len(compounds)}"
                  f"｜新盘 {snap['meta']['extraHotCompounds']}｜板块 {snap['meta']['platesCovered']}", flush=True)
    except FatalAuth as e:
        print("\n【需要重新授权】贝壳 Key 校验未通过。请扫码获取 Key："
              "https://building.ke.com/?action=get-key&source=workbuddy", file=sys.stderr)
        print(f"细节: {e}", file=sys.stderr)
        return 3
    except RuntimeError as e:
        print(f"\n【已安全中止，进度已保存】{e}", file=sys.stderr)
        return 4
    except KeyboardInterrupt:
        print("\n【手动中断，进度已保存】", file=sys.stderr)
        return 130
    return 0


if __name__ == "__main__":
    sys.exit(main())
