"""End-to-end video import matrix: runtime/python.exe -B -X utf8 tests/test_videos.py -v

All media are generated from samples/walk.mp4, except for the invalid inputs.
No downloads and no connection to the user's running workbench.
"""
import http.client
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from urllib.parse import urlsplit

import cv2
import numpy as np

from tests import test_api


ROOT = Path(__file__).resolve().parents[1]
FFMPEG = ROOT / "bin" / "ffmpeg.exe"
if not FFMPEG.is_file():
    FFMPEG = shutil.which("ffmpeg")


def ffmpeg(*args):
    if not FFMPEG:
        raise RuntimeError("Missing bin/ffmpeg.exe")
    result = subprocess.run(
        [str(FFMPEG), "-nostdin", "-hide_banner", "-loglevel", "error", "-y", *args],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=90,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if result.returncode:
        raise RuntimeError(result.stderr.decode("utf-8", errors="replace"))


def generate(path, codec="libx264", *, portrait=False, uhd=False, long=False):
    """Use actual moving footage; the long case has four distinct frames 65 s apart."""
    geometry = "scale=640:360"
    if portrait:
        geometry = "crop=400:720,scale=180:324"
    if uhd:
        geometry = "scale=3840:2160"
    rate = 25 if codec == "mpeg2video" else 5
    filters = f"fps={rate},{geometry},setsar=1"
    extra = []
    if codec in ("libx264", "libx265"):
        extra += ["-preset", "ultrafast", "-bf", "0"]
    if codec == "libx265":
        extra += ["-tag:v", "hvc1", "-x265-params", "log-level=error:pools=2"]
    if codec == "libvpx-vp9":
        extra += ["-deadline", "realtime", "-cpu-used", "8"]
    if codec == "mpeg2video":
        extra += ["-muxdelay", "0"]
    if long:
        filters += ",setpts=N*65/TB"
        extra += ["-r", "1/65", "-g", "1"]
    ffmpeg("-i", str(ROOT / "samples" / "walk.mp4"), "-an", "-vf", filters,
           "-frames:v", str(20 if rate == 25 else 4), "-c:v", codec, "-threads", "2",
           "-pix_fmt", "yuv420p", *extra, str(path))


class VideoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Reuse the same isolated child process, random port and TIDE_DATA fixture
        # as test_api, without inheriting or repeating its five test methods.
        cls.api = test_api.ApiTests()
        cls.addClassCleanup(cls.api.doClassCleanups)
        cls.api.setUpClass()

    def setUp(self):
        directory = tempfile.TemporaryDirectory(dir=self.api.work)
        self.addCleanup(directory.cleanup)
        self.temp = Path(directory.name)
        self.api.assert_empty()

    def check_playback(self, url, portrait):
        parts = urlsplit(url)
        self.assertFalse(parts.scheme or parts.netloc)
        self.assertTrue(parts.path.startswith("/") and parts.path.endswith(".mp4"), url)
        conn = http.client.HTTPConnection("127.0.0.1", self.api.port, timeout=30)
        try:
            conn.request("GET", url, headers={"Range": "bytes=0-63"})
            response = conn.getresponse()
            head = response.read()
            self.assertEqual(response.status, 206)
            self.assertEqual(response.getheader("Content-Type"), "video/mp4")
            self.assertRegex(response.getheader("Content-Range", ""), r"^bytes 0-63/\d+$")
            self.assertEqual(len(head), 64)
            self.assertEqual(head[4:8], b"ftyp")
        finally:
            conn.close()
        status, mime, mp4 = self.api.request("GET", url)
        self.assertEqual((status, mime, mp4[:64]), (200, "video/mp4", head))
        preview = self.temp / "received.mp4"
        preview.write_bytes(mp4)
        cap = cv2.VideoCapture(str(preview), cv2.CAP_FFMPEG)
        try:
            ok, frame = cap.read()
            self.assertTrue(ok)
            self.assertEqual(frame.shape[0] > frame.shape[1], portrait)
        finally:
            cap.release()

    def check_video(self, filename, codec="libx264", **options):
        source = self.temp / (filename if "." in filename else "no-extension.mp4")
        generate(source, codec, **options)
        messages = self.api.upload([(filename, source.read_bytes())], name=filename, mode="box")
        self.assertIn("key", messages[-1], messages)
        key = messages[-1]["key"]
        self.assertRegex(key, r"^[a-f0-9]{24}$")
        result_url = f"/api/results/{key}"
        try:
            status, _, payload = self.api.request("GET", result_url)
            self.assertEqual(status, 200)
            result = json.loads(payload)
            self.assertEqual((result["kind"], result["key"]), ("video", key))
            frames = result["frames"]
            self.assertGreaterEqual(len(frames), 2)
            self.assertTrue(any("stage" in msg for msg in messages[:-1]))
            times = [f["t"] for f in frames]
            self.assertTrue(times[0] >= 0 and all(x < y for x, y in zip(times, times[1:])), times)
            if options.get("long"):
                self.assertGreater(times[-1], 180, times)
            portrait = options.get("portrait", False)
            for f in frames:
                self.assertEqual(f["h"] > f["w"], portrait)
                grid = np.asarray(f["grid"])
                self.assertEqual(grid.ndim, 2)
                self.assertTrue(np.isfinite(grid).all() and grid.min() >= 0)
            self.assertTrue(any(f["boxes"] for f in frames))
            self.assertTrue(any(sum(map(sum, f["grid"])) > 0 for f in frames))
            for f in (frames[0], frames[-1]):
                status, mime, jpg = self.api.request("GET", f["src"])
                self.assertEqual((status, mime), (200, "image/jpeg"))
                decoded = cv2.imdecode(np.frombuffer(jpg, np.uint8), cv2.IMREAD_COLOR)
                self.assertEqual(decoded.shape[:2], (f["h"], f["w"]))
            self.assertNotEqual(frames[0]["src"], frames[-1]["src"])
            self.check_playback(result["videoUrl"], portrait)
            print(f"{filename}: samples={len(frames)}, last={times[-1]}s, "
                  f"first_boxes={len(frames[0]['boxes'])}, range=206", flush=True)
        finally:
            deleted = self.api.request("DELETE", result_url, headers={"X-Tide-Local": "1"})
            self.assertEqual(deleted[0], 200)
        self.assertEqual(self.api.request("GET", result["videoUrl"])[0], 404)
        self.api.assert_empty()

    def test_mp4_h264(self):
        self.check_video("街口 01.mp4")

    def test_mov_hevc(self):
        self.check_video("手机.MOV", "libx265")

    def test_avi(self):
        self.check_video("street.avi", "mpeg4")

    def test_mkv(self):
        self.check_video("street.mkv")

    def test_webm(self):
        self.check_video("street.webm", "libvpx-vp9")

    def test_wmv(self):
        self.check_video("street.wmv", "wmv2")

    def test_flv(self):
        self.check_video("street.flv", "flv")

    def test_transport_stream(self):
        self.check_video("street.ts", "mpeg2video")

    def test_extensionless(self):
        self.check_video("无后缀视频")

    def test_portrait(self):
        self.check_video("portrait.mp4", portrait=True)

    def test_4k(self):
        self.check_video("uhd.mp4", uhd=True)

    def test_over_three_minutes(self):
        self.check_video("long.mp4", long=True)

    def check_rejected(self, filename, blob):
        body, mime = test_api.multipart([(filename, blob)], {})
        status, _, data = self.api.request("POST", "/api/analyze", body, {
            "X-Tide-Local": "1", "Content-Type": mime,
        })
        if status == 200:
            messages = [json.loads(row) for row in data.splitlines()]
            self.assertTrue(messages[-1].get("error"), messages)
            self.assertFalse(any("key" in msg for msg in messages))
        else:
            self.assertIn(status, (400, 415, 422))
            self.assertTrue(json.loads(data)["detail"])
        self.api.assert_empty()

    def test_damaged_video(self):
        # A real MP4 header but no complete media or sample tables.
        clip = self.temp / "bad.mp4"
        generate(clip)
        self.check_rejected(clip.name, clip.read_bytes()[:128])

    def test_audio_only(self):
        clip = self.temp / "audio.mp4"
        ffmpeg("-f", "lavfi", "-i", "sine=duration=0.5", "-vn", "-c:a", "aac", str(clip))
        self.check_rejected(clip.name, clip.read_bytes())


if __name__ == "__main__":
    unittest.main()
