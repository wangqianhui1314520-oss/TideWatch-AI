"""TideWatch 的本机行人检测器：YOLOX-S、M / ONNX Runtime CPU，完全离线。"""

import hashlib
from functools import lru_cache
import math
import os
import threading
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

ort.disable_telemetry_events()
MODEL_NAME = "YOLOX-S / M · COCO · ONNX CPU"
_MODELS = {
    "s": "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063",
    "m": "21ff6cfdeb53b013bac2249599e55f00bff3cfdfdab37ed7a4620818c1d15b3f",
}
_SIZE = 640
_CONFIDENCE = 0.30
_NMS_IOU = 0.48
_sessions = {}
_lock = threading.Lock()


def _path(variant):
    if variant not in _MODELS:
        raise ValueError("未知的行人检测器。")
    return Path(__file__).resolve().parent / "models" / f"yolox_{variant}.onnx"


@lru_cache(maxsize=4)
def _verified(path, digest, size, modified):
    # Cache only the integrity verdict, not the weights. Recheck on size/time changes.
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


def available(variant):
    try:
        path = _path(variant)
        stat = path.stat()
        return _verified(path, _MODELS[variant], stat.st_size, stat.st_mtime_ns)
    except (OSError, ValueError):
        return False


def _model(variant="s"):
    with _lock:
        if variant not in _sessions:
            path = _path(variant)
            if not available(variant):
                raise RuntimeError(f"YOLOX-{variant.upper()} 模型校验失败，请恢复原始模型文件。")
            options = ort.SessionOptions()
            options.intra_op_num_threads = min(os.cpu_count() or 1, 4)
            options.inter_op_num_threads = 1
            options.add_session_config_entry("session.intra_op.allow_spinning", "0")
            _sessions[variant] = ort.InferenceSession(
                str(path), sess_options=options, providers=["CPUExecutionProvider"]
            )
        return _sessions[variant]


def ready(variant="s") -> bool:
    """Validate and initialize once; never treat inference errors as an empty frame."""
    try:
        _model(variant)
        return True
    except Exception:
        return False


def _anchors():
    # YOLOX-S/M 的三个输出层按 8、16、32 像素步长依次展平。
    layers = []
    for stride in (8, 16, 32):
        side = _SIZE // stride
        y, x = np.indices((side, side), dtype=np.float32)
        layers.append(np.stack((x, y, np.full_like(x, stride)), axis=-1).reshape(-1, 3))
    return np.vstack(layers)


_GRID = _anchors()


def _windows(length):
    """约 20% 重叠，相邻分块共同覆盖接缝，每个维度至多 4 块。"""
    if length <= 800:
        return [(0, length)]
    count = min(4, 1 + math.ceil((length - 800) / 640))
    size = math.ceil(length / (1 + 0.8 * (count - 1)))
    starts = np.linspace(0, length - size, count, dtype=int)
    return [(int(x), int(x) + size) for x in starts]


def _proposals(model, image, left, top, right, bottom):
    """一次前向计算。返回原图像素坐标下的候选行人框及分数。"""
    width, height = right - left, bottom - top
    scale = _SIZE / max(width, height)
    w, h = max(1, int(width * scale)), max(1, int(height * scale))
    # 官方导出的模型使用 BGR 0..255 和右、下填充，而非居中填充或 RGB / 255。
    padded = np.full((_SIZE, _SIZE, 3), 114, dtype=np.uint8)
    cv2.resize(image[top:bottom, left:right], (w, h), dst=padded[:h, :w])
    tensor = np.ascontiguousarray(padded.transpose(2, 0, 1)[None], dtype=np.float32)
    pred = model.run(None, {"images": tensor})[0][0]
    scores = pred[:, 4] * pred[:, 5]  # objectness × COCO person
    selected = scores >= _CONFIDENCE
    if not selected.any():
        return np.empty((0, 5), dtype=np.float32)
    rows, grid = pred[selected], _GRID[selected]
    step = grid[:, 2:] * np.array([width / w, height / h], dtype=np.float32)
    centers = (rows[:, :2] + grid[:, :2]) * step
    radii = np.exp(rows[:, 2:4]) * step / 2
    boxes = np.column_stack((centers - radii, centers + radii, scores[selected]))
    # 内部切片边缘的半身框容易重复计数，交给相邻切片和整图判断。
    margin = 4 / scale
    x1, y1, x2, y2 = boxes[:, :4].T
    valid = ((left == 0) | (x1 > margin)) & ((top == 0) | (y1 > margin))
    valid &= (right == image.shape[1]) | (x2 < width - margin)
    valid &= (bottom == image.shape[0]) | (y2 < height - margin)
    boxes = boxes[valid]
    boxes[:, :4] += (left, top, left, top)
    return boxes


def _merge(boxes, width, height):
    if len(boxes) == 0:
        return []
    bounds = np.array([width, height, width, height], dtype=np.float32)
    np.clip(boxes[:, :4], 0, bounds, out=boxes[:, :4])
    wh = boxes[:, 2:4] - boxes[:, :2]
    valid = (wh > 1).all(axis=1) & np.isfinite(boxes).all(axis=1)
    if not valid.any():
        return []
    boxes = boxes[valid]
    xywh = np.column_stack((boxes[:, :2], wh[valid]))
    indices = cv2.dnn.NMSBoxes(xywh.tolist(), boxes[:, 4].tolist(), 0.0, _NMS_IOU)
    kept = boxes[np.asarray(indices, dtype=int).ravel()]
    kept[:, :4] /= bounds
    return kept.tolist()


def detect(img, precise=False, *, variant="s") -> list[list[float]]:
    """BGR uint8 单帧 → [左, 上, 右, 下, 分数] 列表，坐标与分数均为 0..1。"""
    if img is None or img.size == 0:
        return []
    if img.ndim != 3 or img.shape[2] != 3 or img.dtype != np.uint8:
        raise ValueError("需要三通道 BGR uint8 图像")
    model = _model(variant)
    height, width = img.shape[:2]
    candidates = [_proposals(model, img, 0, 0, width, height)]
    if precise and max(width, height) > 800:
        for top, bottom in _windows(height):
            for left, right in _windows(width):
                candidates.append(_proposals(model, img, left, top, right, bottom))
    return _merge(np.vstack(candidates), width, height)
