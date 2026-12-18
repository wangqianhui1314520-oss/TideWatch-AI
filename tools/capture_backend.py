"""Capture a local API test report, not an admin page.

Usage: python capture_backend.py PATH_TO_TIDEWATCH [--python PATH_TO_PYTHON]
Requires Playwright and Chrome, Edge, or Playwright Chromium.
The server uses its bundled runtime by default. No input recordings are needed.
"""

import argparse
import html
import http.client
import json
import math
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright


HOST = "127.0.0.1"
ROUTES = ("/api/health", "/api/assistant/status", "/api/results/walk")
OUTPUT = Path(__file__).resolve().with_name("backend.png")


def request(port, route):
    client = http.client.HTTPConnection(HOST, port, timeout=12)
    try:
        start = time.perf_counter()
        client.request("GET", route)
        response = client.getresponse()
        raw = response.read()
        latency = 1000 * (time.perf_counter() - start)
        assert response.status == 200 and response.reason == "OK"
        assert response.getheader("Content-Type").split(";")[0] == "application/json"
        assert response.version == 11
        print(f"GET {route} HTTP/1.1 {response.status} {response.reason} "
              f"{len(raw):,} B {latency:.1f} ms")
        return json.loads(raw), len(raw), latency
    finally:
        client.close()


def probe(root, runtime):
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        port = sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix="tide-report-") as scratch:
        data = Path(scratch) / "data"
        data.mkdir()
        env = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "PATH", "SystemDrive")
               if k in os.environ}
        env.update(TIDE_OFFLINE="1", TIDE_PORT=str(port), TIDE_DATA=str(data),
                   TEMP=scratch, TMP=scratch, PYTHONNOUSERSITE="1")
        proc = subprocess.Popen([str(runtime), "-B", "server.py"], cwd=root, env=env,
                                stdout=subprocess.DEVNULL)
        try:
            deadline = time.monotonic() + 45
            while True:
                if proc.poll() is not None:
                    raise RuntimeError("Local server exited before responding.")
                try:
                    health = request(port, ROUTES[0])
                    break
                except ConnectionRefusedError:
                    if time.monotonic() >= deadline:
                        raise TimeoutError("Server not ready.")
                    time.sleep(.1)
            status, sample = [request(port, path) for path in ROUTES[1:]]
            assert health[0]["app"] == "tide-watch"
            assert status[0]["configured"] is False
            assert sample[0]["key"] == "walk" and sample[0]["mode"] == "density"
            return health, status, sample
        finally:
            proc.terminate()
            proc.wait(timeout=10)


def code(obj, fields):
    def token(value):
        css = "str" if isinstance(value, str) else "bool"
        text = html.escape(json.dumps(value, ensure_ascii=False))
        return f'<span class="{css}">{text}</span>'

    lines = [f'  <span class="key">"{field}"</span>: {token(obj[field])}'
             for field in fields]
    body = "{\n" + ",\n".join(lines) + "\n}"
    return "<pre>" + "".join(f"<div>{line}</div>" for line in body.splitlines()) + "</pre>"


def chart(frames):
    # Same estimator and rounding as web/logic.mjs values() in density mode.
    points = [(f["t"], math.floor(sum(v for row in f["grid"] for v in row if v > 0) + .5))
              for f in frames]
    t0, end = points[0][0], points[-1][0]
    peak_t, peak = max(points, key=lambda p: p[1])
    low = math.floor(min(n for _, n in points) / 100) * 100
    high = math.ceil(peak / 100) * 100
    x = lambda t: 48 + (t - t0) * 634 / (end - t0)
    y = lambda n: 150 - (n - low) * 127 / (high - low)
    path = "M" + " L".join(f"{x(t):.2f} {y(n):.2f}" for t, n in points)
    grid = "".join(f'<path d="M48 {y(n)}H682" stroke="#29394a" stroke-dasharray="4 5"/>'
                   f'<text x="0" y="{y(n)+5}">{n}</text>'
                   for n in range(low, high+1, 100))
    ticks = "".join(f'<text x="{x(t)}" y="177" text-anchor="middle">{t:g}s</text>'
                    for t in range(math.ceil(t0), math.ceil(end)-1, 5))
    dots = "".join(f'<circle cx="{x(t)}" cy="{y(n)}" r="2.8" fill="#53e9cf"/>'
                   for t, n in points)
    print(f"walk: {len(frames)} frames; density peak {peak} at {peak_t:g} s")
    return f"""
      <div class="caption">全图人数估计 <small>· {len(frames)} 个采样帧</small>
          <strong>峰值 {peak} 人</strong></div>
      <svg viewBox="0 0 716 185" aria-label="Estimated counts from sample density grids">
        <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
          <stop stop-color="#2ddcc0" stop-opacity=".35"/>
          <stop offset="1" stop-color="#2ddcc0" stop-opacity=".01"/>
        </linearGradient></defs>
        {grid}{ticks}<text x="682" y="177" text-anchor="middle">{end:.2f}s</text>
        <path d="{path} V150 H48 Z" fill="url(#area)"/>
        <path d="{path}" stroke="#42dfc5" stroke-width="2.6" fill="none"/>
        {dots}
        <circle cx="{x(peak_t)}" cy="{y(peak)}" r="9" fill="#3ddcc3" opacity=".25"/>
        <circle cx="{x(peak_t)}" cy="{y(peak)}" r="4.8" fill="#b0ffef"/>
      </svg>"""


CSS = """
* {box-sizing:border-box}
body {margin:0; padding:0 48px; color:#e9f1fc; background:#090f18;
      font:16px "Segoe UI","Microsoft YaHei UI",sans-serif}
header, .head, footer, .caption, .check {display:flex; align-items:center}
header {height:116px; gap:15px}
header svg {width:47px}
header b {font-size:31px}
header b span, strong, .check {color:#53e6cf}
h1 {font-weight:500; font-size:25px; margin:0 0 0 7px; border-left:1px solid #334357;
    line-height:30px; padding-left:22px}
header small {margin-left:auto; color:#9aaec5; font-size:17px}
.check {gap:9px; font-weight:600; padding-left:10px; font-size:18px}
.check svg {width:22px; height:22px}
main {display:grid; grid-template-columns:1fr 1.2fr; gap:22px}
section {border:1px solid #29384a; background:#101a27; border-radius:16px; overflow:hidden}
.head, pre, footer span, svg text {font-family:Consolas,"Courier New",monospace}
.head {height:68px; padding:0 26px; background:#152232; border-bottom:1px solid #28374a;
       font-size:21px; gap:14px}
.head b {color:#4ce2c8; font-size:18px}
.head em {font:600 17px Consolas,monospace; color:#66ebc3; margin-left:auto}
pre {font-size:19px; line-height:31px; margin:0; padding:19px 24px; color:#bccde1;
     counter-reset:line}
pre div::before {counter-increment:line; content:counter(line); color:#60738c;
                 display:inline-block; width:36px; user-select:none}
.key {color:#93c7ff}
.str {color:#ffcf94}
.bool {color:#ceacff}
footer {border-top:1px solid #263548; height:49px; padding:0 26px; color:#9cb0c8;
        font-size:16px; gap:22px}
footer span:first-of-type {margin-left:auto}
footer span {font-size:16px}
.wide {grid-column:1/-1}
.details {display:grid; grid-template-columns:43% 57%; align-items:center; height:254px}
.plot {padding:0 28px 0 35px; border-left:1px solid #2a3a4b}
.caption {font-size:17px; font-weight:600; gap:10px; line-height:30px}
.caption small {font-weight:400; color:#a1b6cb; font-size:16px}
.caption strong {margin-left:auto; padding-right:17px; font-size:17px}
.plot svg {display:block; width:100%}
svg text {font-size:15px; fill:#95aac3}
"""


def report(results, mark):
    fields = (("app", "version", "detector", "density"),
              ("configured", "model", "speech", "voiceModel"),
              ("key", "name", "kind", "source", "mode"))
    notes = ("服务健康检查", "助手状态 · 离线模式", "内置样例 · 字段节选与密度网格统计")
    cards = []
    for i, (obj, size, ms) in enumerate(results):
        body = code(obj, fields[i])
        if i == 2:
            body = f'<div class="details">{body}<div class="plot">{chart(obj["frames"])}</div></div>'
        cards.append(f"""
          <section class="{'wide' if i == 2 else ''}">
            <div class="head"><b>GET</b>{ROUTES[i]}<em>HTTP/1.1 200 OK</em></div>
            {body}
            <footer>{notes[i]}<span>application/json</span><span>{size:,} B</span>
              <span>{ms:.1f} ms</span></footer>
          </section>""")
    return f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <style>{CSS}</style><body>
      <header>{mark}<b>潮汐 <span>AI</span></b><h1>后端接口实测报告</h1>
        <small>本地离线测试 · 独立临时数据目录</small>
        <div class="check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"/><path d="m7.5 12 3 3 6-6"/></svg>
          {len(results)} / {len(ROUTES)} 请求成功</div>
      </header><main>{''.join(cards)}</main></body></html>"""


def capture(document):
    with sync_playwright() as pw:
        channel = next((name for name, path in [
            ("chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe"),
            ("msedge", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")
        ] if Path(path).is_file()), None)
        browser = pw.chromium.launch(channel=channel, headless=True,
                                     args=["--disable-background-networking",
                                           "--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            ctx = browser.new_context(offline=True, viewport={"width":1440, "height":900})
            page = ctx.new_page()
            page.set_content(document)
            page.evaluate("document.fonts.ready")
            assert page.locator("section").count() == len(ROUTES)
            assert page.evaluate("""() => document.body.scrollHeight <= 900 &&
                [...document.querySelectorAll('.head,pre,footer')].every(
                node => node.scrollWidth <= node.clientWidth)""")
            page.screenshot(path=str(OUTPUT))
        finally:
            browser.close()
    assert OUTPUT.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
    print("Saved backend.png (1440 x 900)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="Folder containing server.py")
    parser.add_argument("--python", type=Path, help="Python with server dependencies")
    args = parser.parse_args()
    root = args.root.resolve()
    bundled = root / "runtime" / "python.exe"
    runtime = args.python or (bundled if bundled.exists() else Path(sys.executable))
    results = probe(root, runtime.resolve())
    capture(report(results, (root / "web" / "mark.svg").read_text(encoding="utf-8")))
