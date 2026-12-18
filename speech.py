"""Mandarin speech recognition with the bundled Zipformer CTC ONNX model."""
from __future__ import annotations

import hashlib
from itertools import groupby
from pathlib import Path
import threading

import numpy as np
import onnxruntime as ort


MODEL_NAME = "Zipformer CTC Small · 中文 INT8"
SAMPLE_RATE = 16_000
MAX_BYTES = 15 * SAMPLE_RATE * 2
_DIR = Path(__file__).resolve().parent / "models" / "zipformer-zh"
_WEIGHTS = _DIR / "model.int8.onnx"
_TOKENS = _DIR / "tokens.txt"
_MODEL_SHA = "32e5f17cc9a77d480f8d94bda97b7cc7a40965b6651b35385813f561a74129c8"
_TOKENS_SHA = "6fed8c6c248516f38e7faa19404b57413e8ce259f1cbc1fa4aebc86eac32fdfd"
_lock = threading.Lock()
_engine: tuple[ort.InferenceSession, list[bytes]] | None = None


def _vocabulary() -> list[bytes]:
    """Decode this model's byte-BPE alphabet once, without a second tokenizer."""
    raw = _TOKENS.read_bytes()
    if hashlib.sha256(raw).hexdigest() != _TOKENS_SHA:
        raise RuntimeError("Zipformer 词表校验失败，请恢复原版 tokens.txt。")
    pieces = [line.split()[0].replace("▁", "") for line in raw.decode().splitlines()[3:]]
    # This Chinese-only vocabulary contains exactly the 64 UTF-8 continuation
    # bytes and the six CJK leading bytes, in order under icefall's byte map.
    alphabet = sorted(set("".join(pieces)))
    byte_ids = [*range(0x80, 0xC0), *range(0xE4, 0xEA)]
    lookup = dict(zip(alphabet, byte_ids, strict=True))
    # IDs 0..2 are blank, sentence boundary and unknown respectively.
    return [b"", b"", b""] + [bytes(lookup[c] for c in piece) for piece in pieces]


def _load() -> tuple[ort.InferenceSession, list[bytes]]:
    """Called under _lock; never mix multiple runtimes or download weights."""
    global _engine
    if _engine is None:
        vocabulary = _vocabulary()
        with _WEIGHTS.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != _MODEL_SHA:
                raise RuntimeError("Zipformer 模型校验失败，请恢复原版 model.int8.onnx。")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.log_severity_level = 3
        # Favor startup latency over minor gains on short command recordings.
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        session = ort.InferenceSession(
            str(_WEIGHTS), sess_options=options, providers=["CPUExecutionProvider"]
        )
        _engine = session, vocabulary
    return _engine


def ready() -> bool:
    """Return whether the local weights, tokenizer and CPU session loaded."""
    if _engine is not None:
        return True
    try:
        with _lock:
            _load()
        return True
    except Exception:
        return False


def _mel_filters() -> np.ndarray:
    """80 triangular bands from 20 to 7600 Hz on the Kaldi mel scale."""
    freqs = np.fft.rfftfreq(512, 1 / SAMPLE_RATE)
    bins = np.log1p(freqs[:, None] / 700)
    edges = np.linspace(np.log1p(20 / 700), np.log1p(7600 / 700), 82)
    slopes = 1 - np.abs(bins - edges[1:-1]) / (edges[1] - edges[0])
    return np.maximum(0, slopes).astype(np.float32)


_FILTERS = _mel_filters()
_WINDOW = (np.hanning(400) ** 0.85).astype(np.float32)


def _features(samples: np.ndarray) -> np.ndarray:
    """25 ms Povey windows, every 10 ms; mirror both edges as in icefall."""
    padded = np.pad(samples, (120, 200), mode="symmetric")
    frames = np.lib.stride_tricks.sliding_window_view(padded, 400)[::160].copy()
    frames -= frames.mean(axis=1, keepdims=True)
    frames[:, 1:] -= 0.97 * frames[:, :-1]
    frames[:, 0] *= 0.03
    power = np.abs(np.fft.rfft(frames * _WINDOW, n=512)) ** 2
    return np.log(np.maximum(power @ _FILTERS, np.finfo(np.float32).eps)).astype(np.float32)


def transcribe(pcm: bytes) -> str:
    """Transcribe up to 15 s of 16 kHz, mono, little-endian signed PCM16."""
    if not isinstance(pcm, bytes) or len(pcm) % 2 or len(pcm) > MAX_BYTES:
        raise ValueError("请传入不超过 15 秒的 16 kHz 单声道 PCM16 小端音频。")
    samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
    if samples.size < SAMPLE_RATE // 5 or samples.std() < 0.0003:
        return ""
    with _lock:
        session, vocabulary = _load()
        features = _features(samples)
        scores, lengths = session.run(
            ["log_probs", "log_probs_len"],
            {"x": features[None], "x_lens": np.array([len(features)], dtype=np.int64)},
        )
    # Greedy CTC: collapse repeats before removing blanks. A single Hanzi
    # can span several pieces, so only decode UTF-8 after joining bytes.
    ids = scores[0, :lengths[0]].argmax(axis=-1)
    return b"".join(vocabulary[i] for i, _ in groupby(ids)).decode("utf-8", errors="ignore")
