"""Run from the project root: python -m unittest discover -s tests -p test_density.py"""
import unittest
from pathlib import Path

import cv2
import numpy as np

import density


class DensityTests(unittest.TestCase):
    def test_bad_input(self):
        for image in (None, np.empty((0, 3, 3), np.uint8), np.zeros((5, 2), np.uint8),
                      np.zeros((4, 8, 3), np.float32)):
            with self.assertRaises(ValueError):
                density.estimate(image)

    def test_orientation_and_padding(self):
        img = np.zeros((160, 90, 3), np.uint8)
        img[:, :, 2] = 255
        x, crop = density._prepare(img)
        self.assertEqual(x.shape, (1, 3, 512, 512))
        self.assertEqual(np.empty((64, 64))[crop].shape, (64, 36))
        self.assertTrue((x[:, :, :, :112] == 0).all())
        np.testing.assert_allclose(x[0, :, 128, 256], [2.24891, -2.03571, -1.80444], atol=1e-4)

    def test_real_onnx(self):
        self.assertTrue(density.ready(), "DM-Count weights missing, corrupt, or unloadable")
        sample = Path(__file__).resolve().parents[1] / "samples" / "street.png"
        image = cv2.imdecode(np.frombuffer(sample.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
        prediction = density.estimate(image)
        self.assertEqual(prediction.dtype, np.float32)
        self.assertEqual(prediction.shape, (round(64*image.shape[0]/image.shape[1]), 64))
        self.assertTrue(np.isfinite(prediction).all())
        self.assertGreaterEqual(float(prediction.min()), 0.0)
        # Contrast check with real inference, not an accuracy claim for this image.
        blank = density.estimate(np.zeros_like(image))
        self.assertGreater(float(prediction.sum()), float(blank.sum()) + 1.0)


if __name__ == "__main__":
    unittest.main()
