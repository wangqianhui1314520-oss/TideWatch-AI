"""Offline checks. All images and labels are generated under a temporary directory."""
import json
from pathlib import Path
import tempfile
import unittest

from PIL import Image

from tools import dataset


PERSON = "0 0.5 0.5 0.25 0.5\n"


class DatasetTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.source = self.base / "source"
        self.out = self.base / "v1"

    def frame(self, group, number, text=PERSON, *, reviewed=True, color=None):
        rel = f"{group}/frame-{number}.png"
        image = self.source / "images" / rel
        label = (self.source / "labels" / rel).with_suffix(".txt")
        image.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (64, 64), (number if color is None else color, 20, 30)).save(image)
        if text is not None:
            label.parent.mkdir(parents=True, exist_ok=True)
            label.write_text(text, encoding="utf8")
        if reviewed:
            with (self.source / "reviewed.txt").open("a", encoding="utf8") as stream:
                stream.write(rel + "\n")
        return image

    def test_strict_geometry_and_class(self):
        for text in ("1 .5 .5 .2 .1", "0 .5 .5 0 .1", "0 .8 .5 .6 .5",
                     "0 nan .5 .1 .1", "0 .3 inf .6 .5", "0 .5 .5 .2 .3 .95"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                dataset.labels(text, "test")
        rounded = dataset.labels("0 0.662641 0.494385 0.674719 0.988771", "test")
        self.assertEqual(rounded, dataset.labels(rounded[0], "test"))
        self.assertEqual(dataset.labels(PERSON + "1 .5 .5 .5 .5", "coco", coco=True),
                         dataset.labels(PERSON, "test"))

    def test_density_never_creates_people(self):
        frame = {"grid": [[1, 40], [2, 1]]}
        self.assertEqual(dataset.proposals(frame), [])
        frame["boxes"] = [[.375, .25, .625, .75, .8]]
        self.assertEqual(dataset.proposals(frame), dataset.labels(PERSON, "test"))

    def test_separate_review_from_training(self):
        self.frame("入口", 1, reviewed=False)
        self.frame("路口", 2, None, reviewed=False)
        summary = dataset.build(self.out, source=self.source)
        self.assertEqual(summary["status"], {"proposed": 1, "unlabeled": 1})
        self.assertFalse((self.out / "person.yaml").exists())
        self.assertEqual(dataset.check(self.out), summary)
        with self.assertRaises(ValueError):
            dataset.check(self.out, require_ready=True)
        with self.assertRaises(ValueError):
            dataset.build(self.out, source=self.source)
        review = self.out / "review"
        (review / "reviewed.txt").write_text("入口/frame-1.png\n路口/frame-2.png\n", "utf8")
        (review / "labels/路口/frame-2.txt").write_text(PERSON, "utf8")
        next_out = self.base / "v2"
        dataset.build(next_out, source=review)
        self.assertEqual(dataset.check(next_out, True)["status"], {"reviewed": 2})

    def test_missing_label_is_not_background(self):
        self.frame("north", 1, None)
        with self.assertRaisesRegex(ValueError, "缺少标签"):
            dataset.build(self.out, source=self.source)
        self.assertFalse(self.out.exists())

    def test_deduplication_and_manual_negatives(self):
        self.frame("north", 1, PERSON * 2)
        self.frame("north", 2, color=1)
        self.frame("south", 3, "")
        stats = dataset.build(self.out, source=self.source)
        self.assertEqual(stats["train"], {"images": 2, "boxes": 1, "groups": 2, "backgrounds": 1})
        manifest = json.loads((self.out / "manifest.json").read_bytes())
        self.assertEqual(manifest["notes"], {"duplicate_boxes": 1, "duplicate_images": 1})
        self.frame("west", 4, color=1)
        with self.assertRaisesRegex(ValueError, "重复画面"):
            dataset.build(self.base / "v2", source=self.source)

    def test_groups_stay_together_and_tampering_is_detected(self):
        for idx, group in enumerate(("south", "south", "west", "north", "north", "north")):
            self.frame(group, idx)
        dataset.build(self.out, source=self.source)
        self.assertTrue(dataset.check(self.out, True)["ready"])
        path = self.out / "manifest.json"
        original = json.loads(path.read_bytes())
        for split in dataset.SPLITS:
            rows = [r for r in original["records"] if r["split"] == split]
            self.assertEqual(len({r["group"] for r in rows}), 1)
        broken = json.loads(path.read_bytes())
        broken["records"][0]["split"] = "review"
        path.write_text(json.dumps(broken))
        with self.assertRaisesRegex(ValueError, "泄漏"):
            dataset.check(self.out)
        path.write_text(json.dumps(original))
        extra = self.out / "images/val/extra.png"
        Image.new("RGB", (64, 64)).save(extra)
        with self.assertRaisesRegex(ValueError, "未登记"):
            dataset.check(self.out)
        extra.unlink()
        next((self.out / "labels/train").glob("*.txt")).write_text("")
        with self.assertRaisesRegex(ValueError, "已变更"):
            dataset.check(self.out)

    def test_reject_unverified_zip_before_opening(self):
        archive = self.base / "other.zip"
        archive.write_bytes(b"not an archive")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            dataset.build(self.out, archive=archive)
        self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()
