"""Run: runtime/python.exe -B tests/test_speech.py -v"""
from pathlib import Path
import unittest
from unittest.mock import patch
import wave

import speech


_EXAMPLES = Path(__file__).resolve().parents[1] / "models" / "zipformer-zh" / "test_wavs"


def _read_pcm(name: str) -> bytes:
    with wave.open(str(_EXAMPLES / name), "rb") as wav:
        if wav.getparams()[:3] != (1, 2, 16000):
            raise ValueError("Expected mono, 16-bit, 16 kHz")
        return wav.readframes(wav.getnframes())


class SpeechTests(unittest.TestCase):
    def test_zipformer_examples(self):
        self.assertTrue(speech.ready())
        self.assertIn("大家如果对我的研究感兴趣", speech.transcribe(_read_pcm("0.wav")))
        self.assertIn("这一轮全球金融动荡", speech.transcribe(_read_pcm("1.wav")))

    def test_short_silent_and_invalid(self):
        for pcm in (b"", b"\x01\x01" * 10, bytes(480000)):
            self.assertEqual(speech.transcribe(pcm), "")
        for pcm in (None, b"\x01", bytes(480002)):
            with self.assertRaises(ValueError):
                speech.transcribe(pcm)

    def test_full_fifteen_seconds(self):
        pcm = (_read_pcm("0.wav") * 3)[:480000]
        self.assertGreaterEqual(speech.transcribe(pcm).count("对我做了介绍"), 2)

    def test_integrity_check(self):
        for name in ("_MODEL_SHA", "_TOKENS_SHA"):
            with patch.object(speech, "_engine", None), patch.object(speech, name, "0" * 64):
                self.assertFalse(speech.ready())
                with self.assertRaisesRegex(RuntimeError, "校验失败"):
                    speech.transcribe(_read_pcm("0.wav"))


if __name__ == "__main__":
    unittest.main()
