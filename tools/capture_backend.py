"""Probe the offline TideWatch 3.0 API using the two bundled sample results.

python tools/capture_backend.py . --html-only   # tools/backend.html
python tools/capture_backend.py .               # tools/backend.png

Only PNG export needs Playwright and Chrome, Edge or Playwright Chromium.
The server uses its bundled runtime when present. No inference is timed.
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

HOST = "127.0.0.1"
ROUTES = ("/api/health", "/api/results/street", "/api/results/walk")
HEALTH_FIELDS = ("app", "version", "detector", "detectorM", "density", "offline")
SAMPLE_FIELDS = ("key", "name", "kind", "source", "mode")
OUTPUT = Path(__file__).resolve().with_name("backend.png")


def request(port, route):
    client = http.client.HTTPConnection(HOST, port, timeout=12)
    try:
        start = time.perf_counter()
        client.request("GET", route)
        response = client.getresponse()
        raw = response.read()
        latency = 1000 * (time.perf_counter() - start)
        if (response.version, response.status, response.reason) != (11, 200, "OK"):
            raise RuntimeError(f"GET {route}: {response.status} {response.reason}")
        if response.getheader("Content-Type", "").split(";")[0] != "application/json":
            raise RuntimeError(f"GET {route}: expected JSON.")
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
        env.update(TIDE_PORT=str(port), TIDE_DATA=str(data),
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
            info = health[0]
            if (info.get("app") != "tide-watch" or info.get("version") != "3.0"
                    or info.get("offline") is not True
                    or not all(isinstance(info.get(k), bool) for k in HEALTH_FIELDS[2:])):
                raise ValueError("Expected TideWatch 3.0 offline health response.")
            street, walk = [request(port, path) for path in ROUTES[1:]]
            for (obj, _, _), key, mode in ((street, "street", "box"), (walk, "walk", "density")):
                if obj["key"] != key or obj["mode"] != mode or not obj["frames"]:
                    raise ValueError(f"Invalid bundled sample: {key}.")
            return health, street, walk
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


def street_plot(frames):
    # Use the same normalized box centers as web/logic.mjs values() in box mode.
    (frame,) = frames
    boxes = frame["boxes"]
    height = 360 * frame["h"] / frame["w"]
    dots = "".join(
        f'<circle cx="{(a+c)*180:.2f}" cy="{(b+d)*height/2:.2f}" r="2.8"/>'
        for a, b, c, d, *_ in boxes
    )
    print(f"street: {len(boxes)} detection boxes")
    return f"""
      <div class="caption">检测框中心分布<strong>{len(boxes)} 个框</strong></div>
      <svg viewBox="0 0 360 {height}" role="img" aria-label="街角广场检测框中心，每点代表一个框">
        <defs><pattern id="grid" width="45" height="{height/5}" patternUnits="userSpaceOnUse">
          <path d="M45 0H0V{height/5}" stroke="#344a61" fill="none"/>
        </pattern></defs>
        <rect width="100%" height="100%" fill="#0c1622" rx="6"/>
        <rect width="100%" height="100%" fill="url(#grid)" stroke="#344a61" rx="6"/>
        <g fill="#80c7ff" stroke="#60baff" stroke-opacity=".18" stroke-width="4">{dots}</g>
      </svg>"""


def walk_plot(frames):
    # Same estimator and rounding as web/logic.mjs values() in density mode.
    points = [(f["t"], math.floor(sum(v for row in f["grid"] for v in row if v > 0) + .5))
              for f in frames]
    t0, end = points[0][0], points[-1][0]
    peak_t, peak = max(points, key=lambda p: p[1])
    low = math.floor(min(n for _, n in points) / 100) * 100
    high = max(low + 100, math.ceil(peak / 100) * 100)
    if end <= t0:
        raise ValueError("Expected a video sample with increasing frame times.")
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
          <strong>峰值 {peak} 人 · {peak_t:.2f} s</strong></div>
      <svg viewBox="0 0 716 185" role="img" aria-label="过街人流密度网格逐帧估算人数">
        <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
          <stop stop-color="#2ddcc0" stop-opacity=".35"/>
          <stop offset="1" stop-color="#2ddcc0" stop-opacity=".01"/>
        </linearGradient></defs>
        {grid}{ticks}<text x="682" y="177" text-anchor="middle">{end:.2f}s</text>
        <path d="{path} V150 H48 Z" fill="url(#area)"/>
        <path d="M{x(peak_t)} {y(peak)} V150" stroke="#54d6c0" stroke-dasharray="4 4"/>
        <path d="{path}" stroke="#42dfc5" stroke-width="2.6" fill="none"/>
        {dots}
        <circle cx="{x(peak_t)}" cy="{y(peak)}" r="9" fill="#3ddcc3" opacity=".25"/>
        <circle cx="{x(peak_t)}" cy="{y(peak)}" r="4.8" fill="#b0ffef"/>
      </svg>"""


CSS = """
* {box-sizing:border-box}
html {font-size:min(1.11111vw,1.77777vh); background:#090f18}
body {margin:0 auto; width:90rem; padding:0 3rem; color:#e9f1fc;
      font-family:"Segoe UI","Microsoft YaHei UI",sans-serif}
header, .head, footer, .caption, .check {display:flex; align-items:center}
header {height:6.25rem; gap:1rem}
header svg {width:2.9rem}
header b {font-size:1.95rem}
header b span, strong, .check {color:#53e6cf}
h1 {font-size:1.56rem; font-weight:500; margin:0 0 0 .4rem; border-left:1px solid #334357;
    padding-left:1.4rem; line-height:1.9rem}
header small {margin-left:auto; color:#a3b7ce; font-size:1.06rem}
.check {gap:.55rem; font-weight:600; font-size:1.125rem}
.check svg {width:1.4rem}
main {display:grid; grid-template-columns:3fr 5fr; gap:1.25rem}
section {border:1px solid #29384a; background:#101a27; border-radius:1rem; overflow:hidden}
.head, pre, footer span, svg text {font-family:Consolas,"Courier New",monospace}
.head {height:4rem; padding:0 1.5rem; background:#152232; border-bottom:1px solid #28374a;
       font-size:1.31rem; gap:.875rem}
.head b {color:#4ce2c8; font-size:1.125rem}
.head em {font:600 1.06rem Consolas,monospace; color:#66ebc3; margin-left:auto}
.details {display:grid; grid-template-columns:26.25rem 1fr; align-items:center; height:16rem}
pre {font-size:1.1875rem; line-height:1.81rem; margin:0; padding:0 1.5rem; color:#bccde1;
     counter-reset:line}
pre div::before {counter-increment:line; content:counter(line); color:#7287a0;
                 display:inline-block; width:2.25rem; user-select:none}
.key {color:#93c7ff}
.str {color:#ffcf94}
.bool {color:#ceacff}
footer {border-top:1px solid #263548; height:3rem; padding:0 1.5rem; color:#9cb0c8;
        font-size:1rem; gap:1.25rem}
footer span:first-of-type {margin-left:auto}
.wide {grid-column:1/-1}
.wide .details {grid-template-columns:37.5% 1fr}
.plot {padding:0 1.5rem; border-left:1px solid #2a3a4b}
.caption {font-size:1.125rem; font-weight:600; gap:.6rem; line-height:1.875rem; margin-bottom:.25rem}
.caption small {font-weight:400; color:#a1b6cb; font-size:1rem}
.caption strong {margin-left:auto}
.street strong {color:#80c7ff}
.plot svg {display:block; width:100%}
svg text {font-size:15px; fill:#a2b6cd}
aside {display:flex; justify-content:space-between; align-items:center;
       height:calc(2.75rem - 4px); color:#99aec6;
       font-size:.95rem; padding:0 .25rem}
"""


def report(results, mark):
    notes = ("服务健康检查", "内置图片 · 响应节选", "内置视频 · 响应节选")
    plots = (None, street_plot, walk_plot)
    classes = ("health", "street", "wide")
    cards = []
    for i, (obj, size, ms) in enumerate(results):
        body = code(obj, HEALTH_FIELDS if i == 0 else SAMPLE_FIELDS)
        if plots[i]:
            body += f'<div class="plot">{plots[i](obj["frames"])}</div>'
        cards.append(f"""
          <section class="{classes[i]}">
            <div class="head"><b>GET</b>{ROUTES[i]}<em>HTTP/1.1 200 OK</em></div>
            <div class="details">{body}</div>
            <footer>{notes[i]}<span>application/json</span><span>{size:,} B</span>
              <span>{ms:.1f} ms</span></footer>
          </section>""")
    version = html.escape(results[0][0]["version"])
    return f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <title>潮汐 AI · 后端接口实测报告</title>
      <style>{CSS}</style><body>
      <header>{mark}<b>潮汐 <span>AI</span></b><h1>后端接口实测报告</h1>
        <small>离线视觉版 {version} · {HOST}</small>
        <div class="check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"/><path d="m7.5 12 3 3 6-6"/></svg>
          {len(results)} / {len(ROUTES)} 请求成功</div>
      </header><main>{''.join(cards)}</main>
      <aside>本机测试使用独立临时数据目录，图表取自内置样例的分析结果。
        <span>响应耗时包含数据读取，不代表模型推理速度。</span></aside>
      </body></html>"""


def capture(document):
    from playwright.sync_api import sync_playwright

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
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("root", type=Path, help="Folder containing server.py")
    parser.add_argument("--python", type=Path, help="Python with server dependencies")
    parser.add_argument("--html-only", action="store_true",
                        help="Save tools/backend.html without opening a browser")
    args = parser.parse_args()
    root = args.root.resolve()
    bundled = root / "runtime" / "python.exe"
    runtime = args.python or (bundled if bundled.exists() else Path(sys.executable))
    results = probe(root, runtime.resolve())
    document = report(results, (root / "web" / "mark.svg").read_text(encoding="utf-8"))
    if args.html_only:
        output = OUTPUT.with_suffix(".html")
        output.write_text(document, encoding="utf-8")
        print(f"Saved {output}")
    else:
        capture(document)
