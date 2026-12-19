"""Offline headcount and bidirectional crossing regression on eight AI-derived stills."""
import argparse
import json
from math import dist
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import cv2
import numpy as np
import detector


def match(previous, current):
    """Independent sparse-scene baseline. Match detections to detections, never to labels."""
    pairs = sorted((dist(a, b), i, j) for i, a in enumerate(previous)
                   for j, b in enumerate(current) if dist(a, b) <= .12)
    old, new = set(), set()
    for _, i, j in pairs:
        if i not in old and j not in new:
            old.add(i)
            new.add(j)
            yield previous[i], current[j]


def evaluate(precise):
    spec = json.loads((ROOT / "tests" / "synth_truth.json").read_text("utf-8"))
    (left, top), _, (right, bottom), _ = spec["roi"]
    assert spec["line"] == [[left, top], [right, top]]
    assert spec["anchor"] == "bottom-center" and spec["enter"] == "increasing-y"
    tracks = list(spec["tracks"].values())
    assert len(tracks) == 6 and all(len(track) == 8 for track in tracks)

    def measure(points, pairs):
        count = sum(left <= x <= right and top <= y <= bottom for x, y in points)
        entered = exited = 0
        for (x0, y0), (x1, y1) in pairs:
            if left <= x0 <= right and left <= x1 <= right:
                entered += y0 < top <= y1
                exited += y1 < top <= y0
        return len(points), count, entered, exited

    # Truth is the drawing plan, evaluated independently and before model inference.
    truth = list(zip(*tracks))
    expected = [measure(frame, zip(truth[i - 1], frame) if i else [])
                for i, frame in enumerate(truth)]
    assert [r[1] for r in expected] == [1, 2, 3, 4, 3, 4, 4, 5]
    assert [sum(r[k] for r in expected) for k in (2, 3)] == [5, 1]
    actual = []
    previous = []
    for i in range(len(truth)):
        path = ROOT / "public" / "samples" / f"seq{i + 1:02}.jpg"
        bgr = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
        assert bgr.shape == (spec["height"], spec["width"], 3)
        boxes = detector.detect(bgr, precise=precise)
        current = [((x1 + x2) / 2, y2) for x1, _, x2, y2, _ in boxes]
        actual.append(measure(current, match(previous, current)))
        previous = current

    errors = np.array(actual) - np.array(expected)
    print(json.dumps({
        "model": detector.MODEL_NAME, "precise": precise,
        "fields": ["all", "roi", "in", "out"],
        "truth": expected, "detected": actual,
        "all_mae": float(np.abs(errors[:, 0]).mean()),
        "roi_mae": float(np.abs(errors[:, 1]).mean()),
        "in_error": int(errors[:, 2].sum()), "out_error": int(errors[:, 3].sum()),
        "per_step_crossing_absolute_error": int(np.abs(errors[:, 2:]).sum())
    }, ensure_ascii=False))
    return int(np.any(errors))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--precise", action="store_true")
    raise SystemExit(evaluate(parser.parse_args().precise))
