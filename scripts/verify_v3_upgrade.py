#!/usr/bin/env python3
"""End-to-end API + Playwright Metal WebGL 6-scenario verification for 栖居浙里 v3."""

from __future__ import annotations

import json
import pathlib
import re
import shutil
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "docs" / "栖居浙里_v3高德实景与十倍选房工作台实测"
ARTIFACT_DIR = Path(__file__).resolve().parent.parent / "docs" / "verify_artifacts"
BASE_URL = "http://127.0.0.1:8088"
KEY_FILE = Path(__file__).resolve().parent.parent.parent / "api_keys.txt"
LEGACY_RE = re.compile(r"文明·浙里|ZhejiangCiv|奇观|城邦|定居者|战争迷雾")


def wait_for_health(timeout_s: float = 15.0) -> dict:
    deadline = time.time() + timeout_s
    last_err = None
    while time.time() < deadline:
        try:
            res = json.loads(urllib.request.urlopen(f"{BASE_URL}/api/health", timeout=4).read().decode("utf-8"))
            if res.get("ok"):
                return res
        except Exception as e:
            last_err = e
        time.sleep(0.5)
    raise RuntimeError(f"Server did not become healthy on {BASE_URL}: {last_err}")


def read_secrets() -> dict[str, str]:
    out = {}
    if KEY_FILE.exists():
        for line in KEY_FILE.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if s and not s.startswith("#") and "=" in s:
                k, v = s.split("=", 1)
                v = v.strip().strip('"').strip("'")
                if v and not k.strip().endswith("_BASE_URL"):
                    out[k.strip()] = v
    return out


def test_apis() -> None:
    health = wait_for_health()
    print("[API /api/health]", health)
    assert health["ok"] is True
    assert health["amapProxyReady"] is True
    assert health["mcpToolsCount"] == 4
    assert health["cities"] == 11
    assert health["counties"] == 90
    assert health["datasets"] == 40

    boot_js = urllib.request.urlopen(f"{BASE_URL}/api/amap/boot.js", timeout=6).read().decode("utf-8")
    assert "/_AMapService" in boot_js
    secrets = read_secrets()
    sec_code = secrets.get("AMAP_SECURITY_CODE", "")
    assert sec_code and sec_code not in boot_js, "AMAP_SECURITY_CODE must NEVER be sent in /api/amap/boot.js!"
    print("[API /api/amap/boot.js] OK (serviceHost=/_AMapService, securityCode scrubbed)")

    snap_res = json.loads(urllib.request.urlopen(f"{BASE_URL}/api/beike/hz-snapshot", timeout=6).read().decode("utf-8"))
    print("[API /api/beike/hz-snapshot]", {"ready": snap_res.get("ready")})
    assert "ready" in snap_res

    # Multi-turn advisor test
    req1 = urllib.request.Request(
        f"{BASE_URL}/api/advisor",
        data=json.dumps({
            "query": "我在滨江高新上班，想找地铁 30 分钟内、月租 3200 以内、吃喝逛街方便的小区",
            "scale": "city",
            "activeCityCode": "330100",
        }).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    res1 = json.loads(urllib.request.urlopen(req1, timeout=30).read().decode("utf-8"))
    print(
        "[API /api/advisor turn 1]",
        f"engine={res1['engine']} maxRent={res1['filters']['maxRent']} shortlist={len(res1['shortlistIds'])} followups={res1['suggestedFollowUps']}",
    )
    assert res1["success"] is True
    assert res1["filters"]["maxRent"] == 3200
    assert len(res1["shortlistIds"]) >= 5
    assert len(res1["suggestedFollowUps"]) >= 3
    assert not LEGACY_RE.search(res1["reply"])

    req2 = urllib.request.Request(
        f"{BASE_URL}/api/advisor",
        data=json.dumps({
            "query": "太贵了，预算降500",
            "scale": "city",
            "activeCityCode": "330100",
            "context": res1["resolvedContext"],
        }).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    res2 = json.loads(urllib.request.urlopen(req2, timeout=30).read().decode("utf-8"))
    print("[API /api/advisor turn 2 follow-up]", f"maxRent={res2['filters']['maxRent']}")
    assert res2["success"] is True
    assert res2["filters"]["maxRent"] == 2700

    # Native HTTP MCP JSON-RPC test
    mcp_list_req = urllib.request.Request(
        f"{BASE_URL}/api/mcp",
        data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    mcp_list = json.loads(urllib.request.urlopen(mcp_list_req, timeout=10).read().decode("utf-8"))
    tool_names = [t["name"] for t in mcp_list["result"]["tools"]]
    print("[API /api/mcp tools/list]", tool_names)
    assert len(tool_names) == 4

    mcp_call_req = urllib.request.Request(
        f"{BASE_URL}/api/mcp",
        data=json.dumps({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "plan_multimodal_commute",
                "arguments": {
                    "origin_compound_or_coords": "秋水苑",
                    "destination_name_or_coords": "西湖",
                    "city_name_or_code": "330100",
                },
            },
        }).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    mcp_call = json.loads(urllib.request.urlopen(mcp_call_req, timeout=10).read().decode("utf-8"))
    assert mcp_call["result"]["isError"] is False
    print("[API /api/mcp tools/call] OK")


def run_browser_checks() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(
                channel="chrome",
                headless=True,
                args=["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-gpu-rasterization"],
            )
            mode_tag = "Metal"
        except Exception:
            browser = p.chromium.launch(headless=True, args=["--enable-unsafe-swiftshader"])
            mode_tag = "SwiftShader"

        try:
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            page = ctx.new_page()
            console_errors = []
            page_errors = []
            amap_proxy_hits = []
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: page_errors.append(str(e)))
            page.on("response", lambda r: amap_proxy_hits.append((r.status, r.url)) if "/_AMapService/" in r.url else None)

            print(f"[Playwright:{mode_tag}] Opening {BASE_URL}...", flush=True)
            page.goto(BASE_URL, wait_until="domcontentloaded", timeout=45000)
            page.wait_for_selector("header", timeout=25000)
            page.wait_for_selector(".ol-marker", timeout=25000)
            page.wait_for_timeout(3000)

            # Shot 1: City view + Dual Heatmap + Price & Elevator Pills
            page.get_by_role("button", name="城市选房聚光灯").click()
            page.wait_for_timeout(2400)
            page.get_by_role("button", name="双热力").click()
            page.wait_for_timeout(1200)
            # Focus West Lake District for dense visible compounds + pills
            page.get_by_role("button", name="西湖区").click()
            page.wait_for_timeout(2600)
            price_pill_count = page.locator(".ol-price-pill").count()
            print(f"  [Shot 1] .ol-price-pill count in West Lake District viewport = {price_pill_count}", flush=True)
            assert price_pill_count >= 3, f"Expected >= 3 price pills on map, got {price_pill_count}"
            s1 = OUT_DIR / "01_v3城市价格与电梯胶囊直显_预算滑块与双热力联动.png"
            page.screenshot(path=str(s1))
            print(f"  [saved] {s1.name}", flush=True)

            # Shot 2: Click a compound -> Spotlight + Housing Profile + Switch to 2km Amap Dining Real Stores
            page.get_by_role("button", name="清爽").click()
            page.wait_for_timeout(400)
            page.get_by_role("button", name="🔥吃喝逛街旺").click()
            page.wait_for_timeout(500)
            # Click first compound row in LeftPanel
            page.locator("aside").first.get_by_text("1. ", exact=False).first.click()
            page.wait_for_timeout(3200)
            # Switch 2km real store explorer to 全部餐饮店
            page.get_by_role("button", name="🍽️全部餐饮店").click()
            page.wait_for_timeout(3800)
            store_pill_count = page.locator(".ol-store-pill").count()
            print(f"  [Shot 2] .ol-store-pill count inside 2km spotlight = {store_pill_count}", flush=True)
            assert store_pill_count >= 2, f"Expected real store pills from Amap, got {store_pill_count}"
            s2 = OUT_DIR / "02_v3聚光灯2km高德真实餐饮店点位切换与房屋楼龄画像.png"
            page.screenshot(path=str(s2))
            print(f"  [saved] {s2.name}", flush=True)

            # Shot 3: Click nearby metro station to highlight line + 800m golden walk ring
            # Switch back to overview first so station capsule/list button shows
            page.get_by_role("button", name="✨聚光灯总览").click()
            page.wait_for_timeout(600)
            page.locator("aside").nth(1).get_by_text("看站口房→").first.click()
            page.wait_for_timeout(2400)
            assert page.get_by_text("800m 步行圈命中").count() >= 1
            s3 = OUT_DIR / "03_v3地铁站点击亮线与800m黄金步程选房圈.png"
            page.screenshot(path=str(s3))
            print(f"  [saved] {s3.name}", flush=True)

            # Shot 4: Click first compound in 800m metro ring -> click West Lake Landmark route comparison!
            page.locator("aside").nth(1).locator(".cursor-pointer").first.click()
            page.wait_for_timeout(3000)
            page.get_by_role("button", name="🌊 西湖湖滨").click()
            page.wait_for_timeout(3600)
            assert page.get_by_text("电瓶车骑行").count() >= 1
            s4 = OUT_DIR / "04_v3西湖地标与上班点高德公交骑行驾车同屏轨迹对比.png"
            page.screenshot(path=str(s4))
            print(f"  [saved] {s4.name}", flush=True)

            # Shot 5: Favorite compound + Funnel Shortlist in LeftPanel
            page.locator("aside").nth(1).get_by_role("button", name="收藏").click()
            page.wait_for_timeout(400)
            page.get_by_role("button", name="退出聚光灯").click()
            page.wait_for_timeout(1200)
            page.get_by_role("button", name="买手·缩圈").click()
            page.wait_for_timeout(400)
            page.get_by_text("一键导入当前前", exact=False).click()
            page.wait_for_timeout(600)
            page.get_by_role("button", name="🛗只留电梯房").click()
            page.wait_for_timeout(900)
            assert page.get_by_text("心愿单 1").count() >= 1
            s5 = OUT_DIR / "05_v3零门槛智能选房工作台_漏斗缩圈池与心愿单收藏.png"
            page.screenshot(path=str(s5))
            print(f"  [saved] {s5.name}", flush=True)

            # Shot 6: Open Native MCP Service Modal & click live tools/list verification
            page.get_by_role("button", name="MCP服务").click()
            page.wait_for_timeout(500)
            page.get_by_role("button", name="在线自检 tools/list").click()
            page.wait_for_timeout(1200)
            assert page.get_by_text("HTTP /api/mcp 连通成功").count() >= 1
            s6 = OUT_DIR / "06_v3原生OpenLivability_MCP服务面板.png"
            page.screenshot(path=str(s6))
            print(f"  [saved] {s6.name}", flush=True)

            print(f"  [Amap Proxy Hits]: {len(amap_proxy_hits)} requests, statuses={sorted(set(s for s, _ in amap_proxy_hits))}")
            if page_errors:
                raise RuntimeError(f"Page JS errors: {page_errors}")
            if console_errors:
                print("  [console_errors]:", console_errors[:8], flush=True)
                if any("WebGL" in e or "TypeError" in e or "ReferenceError" in e for e in console_errors):
                    raise RuntimeError(f"Fatal console error: {console_errors}")

            for fp in [s1, s2, s3, s4, s5, s6]:
                shutil.copy2(fp, ARTIFACT_DIR / fp.name)
            print("✅ All 6 v3 Playwright screenshots captured & copied to Artifact dir!")
        finally:
            browser.close()


def scan_repo_secrets() -> None:
    secrets = read_secrets()
    leaks = []
    scan_dirs = [ROOT / "webapp" / "src", ROOT / "webapp" / "dist", ROOT / "server", ROOT / "scripts"]
    for d in scan_dirs:
        if not d.exists():
            continue
        for f in d.rglob("*"):
            if not f.is_file() or f.suffix in (".png", ".jpg", ".ico", ".mjs", ".pyc"):
                continue
            try:
                txt = f.read_text(encoding="utf-8", errors="ignore")
            except Exception:
                continue
            for k, v in secrets.items():
                if v in txt:
                    leaks.append((str(f.relative_to(ROOT)), k))
    print(f"[Secret Scan] checked {len(secrets)} secrets across src/dist/server/scripts -> LEAKS={leaks}")
    assert len(leaks) == 0, f"Plaintext secrets leaked: {leaks}"


if __name__ == "__main__":
    test_apis()
    run_browser_checks()
    scan_repo_secrets()
