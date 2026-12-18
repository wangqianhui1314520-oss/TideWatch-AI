"""Browser-style raw video uploads. Run: runtime/python.exe -B -X utf8 tests/test_stream.py -v"""
import http.client
import json
import unittest
from urllib.parse import urlencode

import cv2
import numpy as np

from tests import test_api
from tests.test_videos import ffmpeg, generate


class StreamTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.api = test_api.ApiTests()
        cls.addClassCleanup(cls.api.doClassCleanups)
        cls.api.setUpClass()
        cls.local = {"X-Tide-Local": "1", "Origin": f"http://127.0.0.1:{cls.api.port}"}

    def get_json(self, url):
        code, mime, payload = self.api.request("GET", url)
        self.assertEqual(code, 200, payload[:200])
        self.assertIn("application/json", mime)
        return json.loads(payload)

    def upload(self, clip, detector='s'):
        self.api.assert_empty()
        length = clip.stat().st_size
        query = urlencode({"mode": "auto", "detector":detector, "budget": 16, "name": clip.name})
        headers = {**self.local, "Content-Type": "application/octet-stream",
                   "Content-Length": str(length)}
        # The HTTP client reads at most 1 MiB at a time, even for uncompressed AVI.
        conn = http.client.HTTPConnection("127.0.0.1", self.api.port, timeout=90, blocksize=1024**2)
        previews = []
        key = None
        try:
            with clip.open("rb") as stream:
                conn.request("POST", "/api/analyze?" + query, body=stream, headers=headers)
                self.assertEqual(stream.tell(), length)
            response = conn.getresponse()
            if response.status != 200:
                self.fail(f"{response.status}: {response.read(500)!r}")
            self.assertIn("application/x-ndjson", response.getheader("Content-Type", ""))
            for line in response:
                msg = json.loads(line)
                self.assertNotIn("error", msg)
                self.assertIsNone(key, "The record key should be the final event")
                key = msg.get("key")
                if "preview" in msg:
                    if not previews:
                        # Fetch the in-progress JPEG before consuming the final key.
                        code, mime, jpeg = self.api.request("GET", msg["preview"])
                        self.assertEqual((code, mime), (200, "image/jpeg"))
                        self.assertIsNotNone(cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR))
                    previews.append(msg)
        finally:
            conn.close()
        self.assertIsNotNone(key)
        self.assertRegex(key, r"^[a-f0-9]{24}$")
        url = f"/api/results/{key}"
        self.addCleanup(self.delete, url)
        doc = self.get_json(url)
        self.assertEqual((doc["name"], doc["key"], doc["kind"]), (clip.name, key, "video"))
        self.assertTrue(doc["autoMode"])
        self.assertEqual(doc["detector"],detector)
        self.assertIn(doc["mode"], ("box", "density"))
        self.assertTrue(2 <= len(doc["frames"]) <= 16)
        self.assertEqual([m["preview"] for m in previews], [f["src"] for f in doc["frames"]])
        print(f"{clip.name}: {length:,} bytes, {doc['inputMeta']['codec']}, "
              f"{len(previews)} samples, auto={doc['mode']}, live JPEG=200", flush=True)
        return url, doc

    def delete(self, url):
        doc = self.get_json(url)
        status, _, body = self.api.request("DELETE", url, headers=self.local)
        self.assertEqual((status, json.loads(body)), (200, {"ok": True}))
        for target in [url, doc["videoUrl"], *(f["src"] for f in doc["frames"])]:
            self.assertEqual(self.api.request("GET", target)[0], 404)
        self.api.assert_empty()

    def test_over_120_mib(self):
        clip = self.api.work / "未压缩 720p.avi"
        ffmpeg("-i", str(test_api.SAMPLES / "walk.mp4"), "-an", "-vf", "fps=30,scale=1280:720",
               "-frames:v", "50", "-c:v", "rawvideo", "-pix_fmt", "bgr24", str(clip))
        self.assertGreater(clip.stat().st_size, 120 * 1024**2)
        _, doc = self.upload(clip)
        meta = doc["inputMeta"]
        self.assertEqual((meta["width"], meta["height"], meta["codec"]), (1280, 720, "rawvideo"))
        self.assertGreater(len(doc["frames"][0]["boxes"]), 0)
        self.assertGreater(sum(map(sum, doc["frames"][0]["grid"])), 0)
        self.assertGreater(doc["frames"][-1]["t"], 1.5)

    def test_paused_sample(self):
        clip = self.api.work / "暂停 + 补帧.mp4"
        generate(clip)
        url, doc = self.upload(clip,detector="m")
        self.assertEqual(doc["fps"], 5)
        before = [f["t"] for f in doc["frames"]]
        self.assertEqual(before, [0, .6])

        def sample(at, expected=200):
            code, _, raw = self.api.request("POST", f"{url}/sample?at={at}", headers=self.local)
            self.assertEqual(code, expected, raw[:200])
            return json.loads(raw).get("frame")

        extra = sample(.24)
        self.assertEqual(extra["t"], .2)  # 5 fps: 0.24 s rounds to the second frame
        self.assertTrue(extra["extra"] and extra["boxes"])
        self.assertGreater(sum(map(sum, extra["grid"])), 0)
        status, mime, jpeg = self.api.request("GET", extra["src"])
        self.assertEqual((status, mime), (200, "image/jpeg"))
        # Decode the second frame independently and compare the JPEG, not just its label.
        cap = cv2.VideoCapture(str(self.api.data / doc["key"] / "preview.mp4"), cv2.CAP_FFMPEG)
        try:
            self.assertTrue(cap.grab())
            ok, image = cap.read()
            self.assertTrue(ok)
        finally:
            cap.release()
        encoded, reference = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 92])
        self.assertTrue(encoded)
        self.assertEqual(jpeg, reference.tobytes())
        import detector
        ref=detector.detect(image,precise=True,variant="m")
        np.testing.assert_allclose(extra["boxes"],ref,atol=1e-5)
        self.assertEqual(sample(.24), extra)
        self.assertEqual(sample(.21), extra)
        self.assertEqual(sample(0), doc["frames"][0])
        sample(-1, 400)
        sample(10, 400)
        saved = self.get_json(url)
        self.assertEqual([f["t"] for f in saved["frames"]], [0, .2, .6])
        self.assertEqual(saved["frames"][1], extra)
        self.assertEqual(self.get_json("/api/history")[0]["n"], 3)
        self.assertEqual(len(list((self.api.data / doc["key"]).glob("*.jpg"))), 3)
        print("sample: 0.24 -> 0.20 s, JPEG matches decoded frame; repeat 0.24/0.21 deduplicated; "
              "history=3; out-of-range=400", flush=True)

    def test_black_video(self):
        clip = self.api.work / "black.mp4"
        ffmpeg("-f", "lavfi", "-i", "color=c=black:s=640x360:r=5:d=0.8", "-an",
               "-c:v", "libx264", "-pix_fmt", "yuv420p", str(clip))
        _, doc = self.upload(clip)
        self.assertEqual(doc["mode"], "box")
        for frame in doc["frames"]:
            self.assertEqual(frame["boxes"], [])
            self.assertTrue(frame["q"])
        print("black video: zero boxes; quality flag on every sample", flush=True)


if __name__ == "__main__":
    unittest.main()
