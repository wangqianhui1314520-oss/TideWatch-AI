"""Real loopback HTTP and ONNX tests. Run: runtime/python.exe -B tests/test_api.py -v"""
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import uuid

import cv2
import numpy as np


ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "samples"


def multipart(files, fields):
    marker = uuid.uuid4().hex
    body = bytearray()
    for name, value in fields.items():
        body.extend(f'--{marker}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    for name, payload in files:
        body.extend(f'--{marker}\r\nContent-Disposition: form-data; name="files"; filename="{name}"\r\n'
                    'Content-Type: application/octet-stream\r\n\r\n'.encode())
        body.extend(payload)
        body.extend(b"\r\n")
    body.extend(f"--{marker}--\r\n".encode())
    return body, f"multipart/form-data; boundary={marker}"


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(prefix="tide-api-")
        cls.addClassCleanup(tmp.cleanup)
        cls.work = Path(tmp.name)
        cls.data = cls.work / "records"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        if cls.port in (18190, 18191):
            raise RuntimeError("Test port unexpectedly overlaps an application port")
        env = dict(os.environ, TIDE_DATA=str(cls.data), TIDE_PORT=str(cls.port))
        proc = subprocess.Popen(
            [sys.executable, "-B", "-X", "utf8", str(ROOT / "server.py")],
            cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )

        def stop():
            if proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=10)

        cls.addClassCleanup(stop)
        deadline = time.monotonic() + 40
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                raise RuntimeError(f"HTTP server exited: {proc.returncode}")
            try:
                status, _, data = cls.request("GET", "/api/health")
            except OSError:
                time.sleep(.1)
                continue
            info = json.loads(data)
            if status != 200 or info.get("app") != "tide-watch" or not (info["detector"] and info["density"]):
                raise RuntimeError(f"Models unavailable: {info}")
            return
        raise TimeoutError("Timed out starting the isolated service")

    @classmethod
    def request(cls, method, url, body=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=90)
        try:
            connection.request(method, url, body, headers or {})
            r = connection.getresponse()
            return r.status, r.getheader("Content-Type", ""), r.read()
        finally:
            connection.close()

    def upload(self, files, *, status=200, local=True, **fields):
        body, mime = multipart(files, fields)
        headers = {"Content-Type": mime}
        if local:
            headers["X-Tide-Local"] = "1"
        code, content_type, data = self.request("POST", "/api/analyze", body, headers)
        self.assertEqual(code, status, data[:300])
        if status != 200:
            self.assertTrue(json.loads(data)["detail"])
            return
        self.assertIn("application/x-ndjson", content_type)
        return [json.loads(item) for item in data.splitlines()]

    def assert_empty(self):
        self.assertEqual(self.request("GET", "/api/history")[2], b"[]")
        self.assertEqual(list(self.data.glob("*")), [])

    def roundtrip(self, files, kind, times, mode="box", interval=1):
        self.assert_empty()
        messages = self.upload(files, name="街口复测", mode=mode, interval=interval)
        self.assertIn("key", messages[-1], messages)
        key = messages[-1]["key"]
        self.assertRegex(key, r"^[a-f0-9]{24}$")
        self.assertEqual([(m["index"], m["total"]) for m in messages[:-1] if m.get('stage')=='分析中'],
                         [(i+1, len(times)) for i in range(len(times))])
        url = f"/api/results/{key}"
        status, _, data = self.request("GET", url)
        self.assertEqual(status, 200)
        doc = json.loads(data)
        self.assertEqual(doc, json.loads((self.data / key / "result.json").read_bytes()))
        self.assertEqual((doc["name"], doc["key"], doc["kind"], doc["mode"]), ("街口复测", key, kind, mode))
        frames = doc["frames"]
        self.assertEqual([f["t"] for f in frames], times)
        history = json.loads(self.request("GET", "/api/history")[2])
        self.assertEqual([(e["key"], e["n"], e["thumb"]) for e in history],
                         [(key, len(times), frames[0]["src"])])
        for index, f in enumerate(frames):
            self.assertEqual(f["src"], f"/frames/{key}/{index}.jpg")
            code, mime, payload = self.request("GET", f["src"])
            self.assertEqual((code, mime), (200, "image/jpeg"))
            thumb = cv2.imdecode(np.frombuffer(payload, np.uint8), cv2.IMREAD_COLOR)
            self.assertEqual(thumb.shape[:2], (f["h"], f["w"]))
            grid = np.asarray(f["grid"])
            self.assertEqual(grid.ndim, 2)
            self.assertTrue(np.isfinite(grid).all() and grid.min() >= 0 and grid.sum() > 0)
            self.assertGreater(len(f["boxes"]), 0)
            for x1, y1, x2, y2, score in f["boxes"]:
                self.assertTrue(0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1 and 0 < score <= 1)
            if kind != "video":
                self.assertIsNone(f["flow"])
        deleted = self.request("DELETE", url, headers={"X-Tide-Local": "1"})
        self.assertEqual(deleted[0], 200)
        self.assertEqual(json.loads(deleted[2]), {"ok": True})
        self.assertEqual(self.request("GET", url)[0], 404)
        self.assertEqual(self.request("GET", frames[0]["src"])[0], 404)
        self.assert_empty()
        return frames

    def test_offline_contract(self):
        health=json.loads(self.request("GET", "/api/health")[2])
        self.assertEqual(health, dict(app="tide-watch",version="3.0",offline=True,
                                      detector=True,detectorM=True,density=True))
        connection=http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            connection.request("GET", "/")
            response=connection.getresponse()
            self.assertIn("connect-src 'self'",response.getheader("Content-Security-Policy"))
            self.assertIn("microphone=()",response.getheader("Permissions-Policy"))
            self.assertIn('id="inspect-launch"',response.read().decode('utf-8'))
        finally:
            connection.close()
        for name in ("status","chat","listen","speak"):
            code,_,_=self.request("GET" if name=="status" else "POST",
                                  "/api/assistant/"+name,b"",{"X-Tide-Local":"1"})
            self.assertEqual(code,404)

    def test_precise_detector_and_exact_repeats(self):
        photo=("frame.jpg",(SAMPLES/"walk-0.jpg").read_bytes())
        self.upload([photo],status=400,detector="unknown")
        self.assert_empty()
        msgs=self.upload([photo,photo],detector="m")
        key=msgs[-1]["key"]
        route=f"/api/results/{key}"
        try:
            doc=json.loads(self.request("GET",route)[2])
            self.assertEqual((doc["detector"],doc["reusedFrames"]),("m",1))
            a,b=doc["frames"]
            self.assertTrue(a["boxes"])
            self.assertEqual(a["boxes"],b["boxes"])
            self.assertEqual(a["grid"],b["grid"])
            self.assertNotEqual(a["t"],b["t"])
            self.assertNotEqual(a["src"],b["src"])
            self.assertEqual(json.loads(self.request("GET","/api/history")[2])[0]["detector"],"m")
        finally:
            self.assertEqual(self.request("DELETE",route,headers={"X-Tide-Local":"1"})[0],200)
        self.assert_empty()

    def test_photo(self):
        (f,) = self.roundtrip([("街景.png", (SAMPLES / "street.png").read_bytes())], "photo", [0], "density")
        # Regression against the shipped example, not an accuracy claim.
        ref = json.loads((SAMPLES / "street.json").read_bytes())["frames"][0]
        self.assertAlmostEqual(sum(map(sum, f["grid"])), sum(map(sum, ref["grid"])), delta=.1)
        self.assertAlmostEqual(len(f["boxes"]), len(ref["boxes"]), delta=2)

    def test_series(self):
        files = [(f"{i}.jpg", (SAMPLES / f"walk-{i}.jpg").read_bytes()) for i in (0, 1)]
        self.roundtrip(files, "series", [0, .667], interval=.667)

    def test_video(self):
        # Transcode the first second locally so the test exercises a real video upload.
        clip = self.work / "short.avi"
        cap = cv2.VideoCapture(str(SAMPLES / "walk.mp4"))
        writer = cv2.VideoWriter(str(clip), cv2.VideoWriter_fourcc(*"MJPG"), 10, (640, 360))
        try:
            self.assertTrue(cap.isOpened() and writer.isOpened())
            for i in range(10):
                cap.set(cv2.CAP_PROP_POS_MSEC, i*100)
                ok, img = cap.read()
                self.assertTrue(ok)
                writer.write(cv2.resize(img, (640, 360), interpolation=cv2.INTER_AREA))
        finally:
            cap.release()
            writer.release()
        frames = self.roundtrip([(clip.name, clip.read_bytes())], "video", [0, .9])
        self.assertIsNone(frames[-1]["flow"])
        self.assertGreaterEqual(frames[0]["flow"]["n"], 4)

    def test_invalid_requests(self):
        photo = ("broken.png", b"not an image")
        self.upload([photo], status=403, local=False)
        self.upload([], status=400)
        self.upload([("bad.txt", b"text")], status=400)
        self.upload([("broken.mp4", b"not a movie")], status=400)
        self.upload([photo, ("clip.avi", b"")], status=400)
        for interval in ("NaN", "abc", "0", "3601"):
            self.upload([photo], status=400, interval=interval)
        self.assertIn("error", self.upload([photo])[-1])
        self.assert_empty()

    def test_mismatched_series(self):
        ok, blank = cv2.imencode(".png", np.zeros((120, 240, 3), np.uint8))
        self.assertTrue(ok)
        files = [("a.png", blank.tobytes()), ("b.jpg", (SAMPLES / "walk-0.jpg").read_bytes())]
        messages = self.upload(files)
        self.assertIn("error", messages[-1])
        self.assertNotIn("key", messages[-1])
        self.assert_empty()


if __name__ == "__main__":
    unittest.main()
