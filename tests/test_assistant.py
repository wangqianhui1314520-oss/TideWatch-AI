"""Offline contract tests: runtime/python.exe -B tests/test_assistant.py -v"""
import asyncio
import io
import json
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
import urllib.error

from fastapi import HTTPException, Request

import assistant_api as api
import keyring_local as keys


FAKE = "sk-" + "x" * 32
SNAPSHOT = {"模型": "行人检测 YOLOX-S", "类型": "视频采样",
            "当前": {"秒": 0.5, "全图人数": 10, "画质待核查": False, "各区人数": {"A": 6}},
            "前一点": None, "当前分区": {"A": {"人数": 6, "预警线": 10, "级别": "未超线"}}}


def question(**changes):
    data = {"question": " 现在有多少人？ ", "prior": ["先看 A 区"], "snapshot": SNAPSHOT}
    return json.dumps({**data, **changes}, ensure_ascii=False).encode()


def request(data, mime="application/json", size=None):
    headers = [(b"content-type", mime.encode()),
               (b"content-length", str(len(data) if size is None else size).encode())]
    receive = AsyncMock(return_value={"type": "http.request", "body": data})
    return Request({"type": "http", "headers": headers}, receive)


class AssistantTests(unittest.TestCase):
    def setUp(self):
        # Simulate the environment and OS credential store, never inspect either.
        self.env = {"TIDE_OFFLINE": "1", "DEEPSEEK_API_KEY": FAKE}
        self.enterContext(patch.object(keys, "os", SimpleNamespace(
            environ=self.env, getenv=self.env.get, name="nt")))
        self.store = self.enterContext(patch.object(keys, "access"))
        self.build = self.enterContext(patch.object(api.urllib.request, "build_opener"))
        self.open = self.build.return_value.open
        self.enterContext(patch.object(api.speech, "ready", return_value=True))

    def error(self, code, fn, *args):
        with self.assertRaises(HTTPException) as caught:
            fn(*args)
        self.assertEqual(caught.exception.status_code, code)
        self.assertNotIn(FAKE, str(caught.exception.detail))
        return caught.exception.detail

    def reply(self, item, model="deepseek-flash"):
        result = {"model": model, "choices": [{"message": {"content": json.dumps(item)}}]}
        self.open.return_value = io.BytesIO(json.dumps(result).encode())

    def test_offline_ignores_key_and_missing_key_never_connects(self):
        self.assertFalse(api.status()["configured"])
        self.error(503, api.complete, {})
        self.store.assert_not_called()
        self.env.clear()
        self.store.return_value.CredReadW.return_value = False
        self.error(503, api.complete, {})
        self.store.return_value.CredReadW.assert_called_once()
        self.build.assert_not_called()

    def test_credential_validation_and_status_redaction(self):
        for value in ("", "bad", "sk-" + "x" * 15, "sk-" + "x" * 197, FAKE + "\n"):
            with self.assertRaises(ValueError):
                keys.write(value)
        for n in (16, 196):
            self.assertTrue(keys.valid("sk-" + "0" * n))
        self.env.pop("TIDE_OFFLINE")
        status = api.status()
        self.assertTrue(status["configured"] and status["speech"])
        self.assertEqual(status["model"], "deepseek-flash")
        self.assertNotIn(FAKE, json.dumps(status))
        self.store.assert_not_called()

    def test_chat_sends_only_sanitized_statistics_to_fixed_endpoint(self):
        self.env.pop("TIDE_OFFLINE")
        self.reply({"intent": "current", "zone": "A", "answer": " 请核对检测框。 ", "extra": FAKE})
        body = question(filename="private.jpg", url="https://invalid.example", frames=[1, 2])
        result = asyncio.run(api.chat(request(body, "application/json; charset=utf-8")))
        self.assertEqual(result, dict(intent="current", zone="A", answer="请核对检测框。", model="deepseek-flash"))
        req, = self.open.call_args.args
        self.assertEqual(req.full_url, "https://api.deepseek.com/chat/completions")
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(req.get_header("Authorization"), "Bearer " + FAKE)
        self.assertNotIn(FAKE.encode(), req.data)
        self.assertLessEqual(self.open.call_args.kwargs["timeout"], 20)
        self.assertIsNone(self.build.call_args.args[0].redirect_request(None))
        wire = json.loads(req.data)
        self.assertEqual(wire["model"], "deepseek-flash")
        self.assertEqual([m["role"] for m in wire["messages"]], ["system", "user"])
        self.assertEqual(json.loads(wire["messages"][1]["content"]),
                         {"问题": "现在有多少人？", "历史问句": ["先看 A 区"], "工作台": SNAPSHOT})
        self.store.assert_not_called()

    def test_rejects_unapproved_snapshot_fields_values_and_depth(self):
        for bad in (None, [], {}, {"当前": {"路径": "private.jpg"}},
                    {"当前": {"各区人数": {"G": 3}}}, {"当前": "data:image/png"},
                    {"当前": -1}, {"当前": 1e11}, {"当前": float("nan")},
                    {"当前": {"A": {"A": {"A": {"A": {"A": 1}}}}}},
                    {"当前": {x: {y: {z: 10000000000 for z in "ABCDEF"} for y in "ABCDEF"}
                            for x in "ABCDEF"}}):
            self.error(400, api.read_payload, question(snapshot=bad))
        self.build.assert_not_called()

    def test_question_history_and_secret_limits(self):
        limit = "问" * 450
        self.assertEqual(api.read_payload(question(question=limit, prior=[limit] * 3))["问题"], limit)
        for bad in (b"null", b"{", b"{}", question(question=123), question(question=" "),
                    question(question=limit + "？"), question(prior=[1]), question(prior="A"),
                    question(prior=["A"] * 4), question(prior=[limit + "？"]),
                    question(question="我的" + FAKE), question(prior=[FAKE])):
            self.error(400, api.read_payload, bad)
        self.build.assert_not_called()

    def test_provider_failures_do_not_expose_credentials_or_hold_chat_slots(self):
        self.env.pop("TIDE_OFFLINE")
        for status, label in ((401, "密钥"), (402, "余额"), (429, "限流"), (500, "服务")):
            self.open.side_effect = urllib.error.HTTPError(api.URL, status, FAKE, {}, None)
            self.assertIn(label, self.error(502, asyncio.run, api.chat(request(question()))))
        for fault in (TimeoutError(FAKE), urllib.error.URLError("proxy: " + FAKE)):
            self.open.side_effect = fault
            self.assertIn("网络", self.error(503, asyncio.run, api.chat(request(question()))))

    def test_provider_response_schema_and_bounds(self):
        self.env.pop("TIDE_OFFLINE")
        self.reply({"answer": "答复"})
        oversized = b" " * 80001 + self.open.return_value.getvalue()
        for raw in (b"not JSON", b"{}", b'{"choices":[]}', oversized):
            self.open.return_value = io.BytesIO(raw)
            self.error(502, api.complete, {})
        self.reply({"answer": "答复"}, model="wrong-model")
        self.error(502, api.complete, {})
        for bad in (None, "", "  ", "返回" + FAKE, ["not text"]):
            self.reply({"answer": bad})
            self.error(502, api.complete, {})
        self.reply({"answer": "答" * 900, "intent": "unknown", "zone": "G"})
        self.assertEqual(api.complete({}), dict(intent="other", zone="", answer="答" * 480,
                                               model="deepseek-flash"))

    def test_transport_rejects_wrong_mime_size_and_partial_body(self):
        for req, code in ((request(b"x", "text/plain"), 415), (request(b""), 413),
                          (request(b"x", size="abc"), 413), (request(b"x", size=24001), 413),
                          (request(b"x", size=2), 400)):
            self.error(code, asyncio.run, api.chat(req))
            if code != 400:
                req.receive.assert_not_awaited()
        self.build.assert_not_called()

    def test_full_queues_return_429_without_starting_work(self):
        for gate, endpoint, req in (
            ("CLOUD", api.chat, request(question())),
            ("AUDIO", api.listen, request(bytes(3200), "application/octet-stream")),
            ("TTS", api.speak, request(b"test", "text/plain")),
        ):
            with patch.object(api, gate, threading.BoundedSemaphore(0)):
                self.error(429, asyncio.run, endpoint(req))
        self.build.assert_not_called()

    def test_listen_pcm_and_speak_text_limits(self):
        with patch.object(api.speech, "transcribe", return_value=" 录音 ") as transcribe:
            mime = "application/octet-stream"
            for size, code in ((3198, 400), (3201, 400), (api.speech.MAX_BYTES + 2, 413)):
                self.error(code, asyncio.run, api.listen(request(bytes(size), mime)))
            transcribe.assert_not_called()
            self.assertEqual(asyncio.run(api.listen(request(bytes(3200), mime))), {"text": "录音"})
        with patch.object(api, "synthesize", return_value=b"RIFF") as synth:
            for text in (" ", "读" * 601, FAKE):
                self.error(400, asyncio.run, api.speak(request(text.encode(), "text/plain")))
            synth.assert_not_called()
            response = asyncio.run(api.speak(request("读".encode(), "text/plain")))
            self.assertEqual((response.media_type, response.body), ("audio/wav", b"RIFF"))
        self.build.assert_not_called()


if __name__ == "__main__":
    unittest.main()
