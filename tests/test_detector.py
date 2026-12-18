"""离线行人检测烟测与边界条件；示例图只用于验证链路，不作人数真值。"""

from pathlib import Path
import unittest

import cv2
import numpy as np

import detector


class DetectorTests(unittest.TestCase):
    def test_empty_input_and_blank_frame(self):
        self.assertTrue(detector.ready())
        for image in (None, np.empty((0, 8, 3), np.uint8), np.zeros((240, 320, 3), np.uint8)):
            self.assertEqual(detector.detect(image), [])
        with self.assertRaises(ValueError):
            detector.detect(np.zeros((240, 320), np.uint8))

    def test_detector_profiles(self):
        self.assertFalse(detector.available("other"))
        with self.assertRaises(ValueError):
            detector.detect(np.zeros((60,90,3),np.uint8),variant="other")
        self.assertTrue(detector.ready("m"))
        self.assertIsNot(detector._model("m"),detector._model("s"))
        self.assertEqual(detector._model("m").get_providers(), ["CPUExecutionProvider"])
        self.assertEqual(detector.detect(np.zeros((160,240,3),np.uint8),variant="m"),[])

    def test_overlapping_tiles_cover_image(self):
        for length in (200, 800, 801, 1280, 1920, 3800, 9000):
            windows = detector._windows(length)
            self.assertEqual(windows[0][0], 0)
            self.assertEqual(windows[-1][1], length)
            self.assertLessEqual(len(windows), 4)
            for (_, end), (start, _) in zip(windows, windows[1:]):
                self.assertLess(start, end)

    def test_nms_clips_and_merges(self):
        proposals = np.array([
            [-1, 0, 20, 60, .90], [1, 1, 21, 61, .88],
            [50, 40, 120, 55, .76], [120, 0, 140, 20, .95]
        ], dtype=np.float32)
        np.testing.assert_allclose(detector._merge(proposals, 100, 100), [
            [0, 0, .2, .6, .90], [.5, .4, 1, .55, .76]
        ])

    def test_street_image(self):
        sample = Path(__file__).resolve().parents[1] / "samples" / "street.png"
        if not sample.exists():
            self.skipTest("未打包街景示例")
        image = cv2.imdecode(np.frombuffer(sample.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
        self.assertIsNotNone(image)
        original = image.copy()
        for precise in (False, True):
            rows = detector.detect(image, precise=precise)
            self.assertTrue(rows)
            for x1, y1, x2, y2, score in rows:
                self.assertTrue(0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1)
                self.assertTrue(0 < score <= 1)
        np.testing.assert_array_equal(image, original)


if __name__ == "__main__":
    unittest.main()
