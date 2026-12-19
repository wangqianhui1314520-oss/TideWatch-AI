"""Build 8 static AI-derived JPEG samples via Chromium Canvas. No video or network."""
import base64
import hashlib
import json
from pathlib import Path

from playwright.sync_api import sync_playwright


def main():
    tests = Path(__file__).resolve().parent
    samples = tests.parent / "public" / "samples"
    source = samples / "street.png"
    truth = json.loads((tests / "synth_truth.json").read_text("utf-8"))
    if hashlib.sha256(source.read_bytes()).hexdigest() != truth["sourceSha256"]:
        raise ValueError("Use the original AI-generated TideWatch samples/street.png")
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page(offline=True)
        page.goto(source.as_uri())
        script = (tests / "synth_scene.js").read_text("utf-8")
        frames = page.evaluate("(" + script + ")", truth)
        browser.close()
    assert len(frames) == 8
    samples.mkdir(parents=True, exist_ok=True)
    for index, data in enumerate(frames, 1):
        (samples / f"seq{index:02}.jpg").write_bytes(base64.b64decode(data, validate=True))
    print("Rendered 8 stills from the verified AI illustration.")


if __name__ == "__main__":
    main()
