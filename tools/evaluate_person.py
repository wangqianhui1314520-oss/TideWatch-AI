"""Offline person-box / count regression on a validated dataset; no training or downloads."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from time import perf_counter

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from tools.dataset import check, pair
import detector


def match(predicted, reference, iou_threshold=0.5):
    """Confidence-ordered one-to-one matches, normalized xyxy coordinates."""
    remaining = list(reference)
    tp = 0
    for x1, y1, x2, y2, _ in sorted(predicted, key=lambda row: -row[4]):
        best, which = 0.0, None
        for j, (a, b, c, d) in enumerate(remaining):
            intersection = max(0, min(x2, c) - max(x1, a)) * max(0, min(y2, d) - max(y1, b))
            union = (x2 - x1) * (y2 - y1) + (c - a) * (d - b) - intersection
            iou = intersection / union if union else 0.0
            if iou > best:
                best, which = iou, j
        if which is not None and best >= iou_threshold:
            tp += 1
            remaining.pop(which)
    return tp, len(predicted) - tp, len(remaining)


def evaluate(root: Path, split: str, variant: str):
    if split not in ("val", "test"):
        raise ValueError("仅使用验证或测试划分。")
    manifest = json.loads((root / "manifest.json").read_bytes())
    records = [r for r in manifest["records"] if r["split"] == split]
    if not records or not any(r["boxes"] for r in records):
        raise ValueError(f"{split} 没有可评测的正样本。")
    if not detector.ready(variant):
        raise ValueError(f"YOLOX-{variant.upper()} 权重不可用。")

    tp = fp = fn = absolute_error = 0
    elapsed = []
    for rec in records:
        image, labels = pair(rec)
        bgr = cv2.imdecode(np.frombuffer((root / image).read_bytes(), np.uint8), cv2.IMREAD_COLOR)
        if bgr is None or bgr.shape[:2] != (rec["height"], rec["width"]):
            raise ValueError(f"解码失败或尺寸不一致：{image}")
        truth = []
        for row in (root / labels).read_text("utf8").splitlines():
            if row.strip():
                _, x, y, w, h = map(float, row.split())
                truth.append((x-w/2, y-h/2, x+w/2, y+h/2))
        start = perf_counter()
        preds = detector.detect(bgr, precise=True, variant=variant)
        elapsed.append(1000 * (perf_counter() - start))
        a, b, c = match(preds, truth)
        tp, fp, fn = tp+a, fp+b, fn+c
        absolute_error += abs(len(preds) - len(truth))
    return dict(split=split, model="YOLOX-" + variant.upper(), images=len(records),
                labels=tp+fn, tp=tp, fp=fp, fn=fn, iou=0.5, confidence=detector._CONFIDENCE,
                precision=round(tp/(tp+fp),4) if tp+fp else None,
                recall=round(tp/(tp+fn),4), count_mae=round(absolute_error/len(records),4),
                median_ms=round(float(np.median(elapsed)),1))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--split", choices=["val","test"], default="val")
    args = parser.parse_args()
    root = args.dataset.resolve()
    check(root, require_ready=True)
    for variant in ("s","m"):
        print(json.dumps(evaluate(root,args.split,variant),ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
