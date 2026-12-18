"""Offline crowd density inference. Mass in a cell is an estimated count, not people/m²."""
from __future__ import annotations

import hashlib
import os
import threading
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort


ort.disable_telemetry_events()
MODEL_NAME = "DM-Count · UCF-QNRF"
_WEIGHTS = Path(__file__).resolve().parent / "models" / "dmcount.onnx"
_SHA256 = "3e5a6c65a35f68f3115b23483f07cd7f0c1e7ad3c87db39638f1184852d96197"
_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
_SIZE, _STRIDE = 512, 8
_GRID = _SIZE // _STRIDE
_session: ort.InferenceSession | None = None
_lock = threading.Lock()


def _load() -> ort.InferenceSession:
    """Called under _lock so concurrent requests cannot load multiple copies."""
    global _session
    if _session is None:
        digest = hashlib.sha256()
        with _WEIGHTS.open("rb") as f:
            for block in iter(lambda: f.read(1024 * 1024), b""):
                digest.update(block)
        if digest.hexdigest() != _SHA256:
            raise RuntimeError("DM-Count 模型校验失败，请恢复原版 dmcount.onnx。")
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = min(os.cpu_count() or 1, 8)
        opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
        _session = ort.InferenceSession(
            str(_WEIGHTS), sess_options=opts, providers=["CPUExecutionProvider"]
        )
    return _session


def ready() -> bool:
    """True only if the local model has passed integrity and runtime checks."""
    if _session is not None:
        return True
    try:
        with _lock:
            _load()
    except Exception:
        return False
    return True


def _prepare(img: np.ndarray) -> tuple[np.ndarray, tuple[slice, slice]]:
    if (not isinstance(img, np.ndarray) or img.ndim != 3 or
            img.shape[2] != 3 or img.dtype != np.uint8 or not img.size):
        raise ValueError("需要非空的 8 位 BGR 彩色图像。")
    h, w = img.shape[:2]
    # Round both edges to whole output cells so padding cannot enter ROI counts.
    scale = _GRID / max(h, w)
    rows, cols = max(1, round(h * scale)), max(1, round(w * scale))
    top, left = (_GRID - rows) // 2, (_GRID - cols) // 2
    interpolation = cv2.INTER_AREA if max(h, w) > _SIZE else cv2.INTER_LINEAR
    resized = cv2.resize(img, (cols * _STRIDE, rows * _STRIDE), interpolation=interpolation)
    rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32)
    rgb = (rgb / 255.0 - _MEAN) / _STD
    # Zero after normalization is a neutral (per-channel mean) border.
    x = np.zeros((1, 3, _SIZE, _SIZE), dtype=np.float32)
    x[0, :, top*_STRIDE:(top+rows)*_STRIDE, left*_STRIDE:(left+cols)*_STRIDE] = rgb.transpose(2, 0, 1)
    return x, (slice(top, top + rows), slice(left, left + cols))


def estimate(img: np.ndarray) -> np.ndarray:
    """BGR uint8 -> nonnegative float32 grid (long side 64), in source orientation.

    Sum the returned cells directly. For a polygon, project the polygon to the
    grid instead of summing a display heatmap or a resampled density image.
    """
    x, valid = _prepare(img)
    with _lock:
        session = _load()
        prediction = session.run(None, {session.get_inputs()[0].name: x})[0]
    if prediction.shape != (1, 1, _GRID, _GRID) or not np.isfinite(prediction).all():
        raise RuntimeError("密度模型输出异常，请人工核查。")
    return np.maximum(prediction[0, 0][valid], 0.0)
