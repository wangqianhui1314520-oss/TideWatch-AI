"""Build local, versioned one-class detection datasets. See docs/dataset.md."""
import argparse
from collections import Counter
from hashlib import sha256
from io import BytesIO
import json
from math import isfinite
from pathlib import Path
import re
import shutil
import sys
import tempfile
import urllib.request
import zipfile

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
URL = "https://github.com/ultralytics/assets/releases/download/v0.0.0/coco128.zip"
DIGEST = "61e5e3028863d8ffc3b81d6a514603954889f0edd5e4b44c4ce60b2da99aeb8e"
SPLITS = ("train", "val", "test")
EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
READY = {"coco128", "reviewed"}
PENDING = {"unlabeled", "proposed"}


def verify_archive(path):
    if path.stat().st_size != 6983030 or sha256(path.read_bytes()).hexdigest() != DIGEST:
        raise ValueError(f"COCO128 ZIP 大小或 SHA-256 不符：{path}")


def fetch(path):
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
            staged = Path(tmp) / "coco128.zip"
            with urllib.request.urlopen(URL, timeout=60) as response:
                if not response.geturl().startswith("https://"):
                    raise ValueError("下载重定向必须为 HTTPS")
                staged.write_bytes(response.read(6983031))
            verify_archive(staged)
            staged.rename(path)
    verify_archive(path)
    print(f"SHA-256 OK {DIGEST}  {path}")


def box(x1, y1, x2, y2):
    # Six-digit YOLO serialization can place an edge half a millionth outside.
    if not (0 < x2 - x1 <= 1 and 0 < y2 - y1 <= 1
            and min(x1, y1, 1 - x2, 1 - y2) >= -1e-6):
        raise ValueError("检测框越界或面积无效")
    x1, y1, x2, y2 = max(x1, 0), max(y1, 0), min(x2, 1), min(y2, 1)
    if min(x2 - x1, y2 - y1) < 1e-9:
        raise ValueError("检测框面积过小")
    return f"0 {(x1+x2)/2:.10f} {(y1+y2)/2:.10f} {x2-x1:.10f} {y2-y1:.10f}"


def labels(text, source, *, coco=False):
    rows = []
    for number, line in enumerate(text.splitlines(), 1):
        if not line.strip():
            continue
        try:
            cls, sx, sy, sw, sh = line.split()
            if coco and cls != "0":
                continue
            if cls != "0":
                raise ValueError("仅接受类别 0 person")
            x, y, w, h = map(float, (sx, sy, sw, sh))
            rows.append(box(x - w/2, y - h/2, x + w/2, y + h/2))
        except ValueError as exc:
            raise ValueError(f"{source}:{number}: {exc}") from exc
    return rows


def proposals(frame):
    rows = []
    # 'grid' is a density field, never a collection of individual people.
    for left, top, right, bottom, score in frame.get("boxes", []):
        if not isfinite(score) or not 0 <= score <= 1:
            raise ValueError("置信度无效")
        rows.append(box(left, top, right, bottom))
    return rows


def inspect_image(raw):
    with Image.open(BytesIO(raw), formats=("JPEG", "PNG", "WEBP", "BMP")) as im:
        if im.width * im.height > 28_000_000 or getattr(im, "n_frames", 1) != 1:
            raise ValueError("请使用不超过 2800 万像素的单帧图片")
        if im.getexif().get(274, 1) != 1:
            raise ValueError("请先将旋转信息应用至像素，再对正向图片标注")
        h = sha256(str(im.size).encode())
        h.update(im.convert("RGB").tobytes())
        return h.hexdigest(), im.size


def coco128(path, out, notes):
    verify_archive(path)
    notes["coco128"] = {"url": URL, "sha256": DIGEST}
    with zipfile.ZipFile(path) as z:
        for name in ("README.txt", "LICENSE"):
            (out / ("COCO128-" + name)).write_bytes(z.read("coco128/" + name))
        (out / "COCO128-source.txt").write_text(
            f"{URL}\nSHA-256 {DIGEST}\nLin et al., Microsoft COCO: Common Objects in Context.\n"
            "COCO Consortium annotations (CC BY 4.0): https://creativecommons.org/licenses/by/4.0/\n"
            "Ultralytics COCO128 subset; paired files only; filtered to person, rounded edges "
            "clipped, duplicate boxes removed and data split anew.\n"
            "Images have separate Flickr terms: https://cocodataset.org/#termsofuse\n", "utf8")
        images = {Path(n).stem: n for n in z.namelist()
                  if re.fullmatch(r"coco128/images/train2017/\d{12}\.jpg", n)}
        texts = {Path(n).stem: n for n in z.namelist()
                 if re.fullmatch(r"coco128/labels/train2017/\d{12}\.txt", n)}
        notes["coco128"]["missing_labels"] = sorted(images.keys() - texts.keys())
        notes["coco128"]["missing_images"] = sorted(texts.keys() - images.keys())
        for key in sorted(images.keys() & texts.keys()):
            rows = labels(z.read(texts[key]).decode("utf8"), texts[key], coco=True)
            yield "coco-" + key, key + ".jpg", z.read(images[key]), rows, "coco128"


def samples():
    for name in ("street", "walk"):
        frames = json.loads((ROOT / "samples" / f"{name}.json").read_bytes())["frames"]
        for idx, frame in enumerate(frames):
            filename = "street.png" if name == "street" else f"walk-{idx}.jpg"
            raw = (ROOT / "samples" / filename).read_bytes()
            with Image.open(BytesIO(raw)) as im:
                if frame["src"] != f"/samples/{filename}" or im.size != (frame["w"], frame["h"]):
                    raise ValueError(f"样例图片与记录不匹配：{filename}")
            rows = proposals(frame)
            yield "tw-" + name, filename, raw, rows, "proposed" if rows else "unlabeled"


def capture(group, path, limit, model):
    """Use TideWatch's local decoder and optionally the verified detector, not DM-Count."""
    if not group or group in {".", ".."} or Path(group).name != group:
        raise ValueError("机位组应为一个目录名")
    path = Path(path).resolve(strict=True)
    if not path.is_file():
        raise ValueError("请指定本机媒体文件")
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    import cv2
    from analysis_core import read_photo, video_frames
    from detector import detect

    if path.suffix.lower() in EXTENSIONS:
        frames = [(1, read_photo(path), 0., None, 0.)]
    elif path.suffix.lower() in {".mp4", ".mov", ".mkv", ".avi"}:
        frames = video_frames(path, max_samples=limit)
    else:
        raise ValueError(f"媒体格式不支持：{path.suffix}")
    for _, img, t, _, _ in frames:
        ok, jpg = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 95])
        if not ok:
            raise ValueError(f"图片编码失败：{path.name}")
        boxes = detect(img, precise=True, variant=model) if model else []
        rows = proposals({"boxes": boxes})
        name = f"{path.name}-{round(t*1000):010d}ms.jpg"
        yield group, name, jpg.tobytes(), rows, "proposed" if rows else "unlabeled"


def local(root):
    images, texts = root / "images", root / "labels"
    approvals = root / "reviewed.txt"
    reviewed = set()
    if approvals.is_file():
        reviewed = {s.strip() for s in approvals.read_text("utf-8-sig").splitlines() if s.strip()}
    paths = sorted(p for p in images.rglob("*") if p.is_file() and p.suffix.lower() in EXTENSIONS)
    if not paths:
        raise ValueError(f"没有找到图片：{images}")
    used = set()
    for path in paths:
        rel = path.relative_to(images)
        if len(rel.parts) != 2:
            raise ValueError(f"图片必须放在 images/机位组/文件名：{rel}")
        txt = texts / rel.with_suffix(".txt")
        if txt in used:
            raise ValueError(f"同名图片争用标签：{rel}")
        used.add(txt)
        rows = labels(txt.read_text("utf-8-sig"), txt) if txt.is_file() else []
        status = "proposed" if rows else "unlabeled"
        if rel.as_posix() in reviewed:
            if not txt.is_file():
                raise ValueError(f"已复核图片缺少标签；背景图也需空文件：{rel}")
            status = "reviewed"
            reviewed.remove(rel.as_posix())
        yield rel.parts[0], rel.name, path.read_bytes(), rows, status
    if reviewed:
        raise ValueError(f"复核清单找不到图片：{sorted(reviewed)[:3]}")
    orphaned = set(texts.rglob("*.txt")) - used
    if orphaned:
        raise ValueError(f"孤立标签：{sorted(orphaned)[0]}")


def splits(records, seed):
    """Stratify positive and background-only groups, never individual frames."""
    counts = Counter()
    for rec in records:
        if rec["status"] in READY:
            counts[rec["group"]] += rec["boxes"]
    result = {}
    for positive in (True, False):
        groups = [g for g in counts if bool(counts[g]) == positive]
        groups.sort(key=lambda g: sha256(f"{seed}:{g}".encode()).digest())
        n = len(groups)
        reserved = max(1, round(n * .1))
        for i, group in enumerate(groups):
            if n >= 2 and i < reserved:
                result[group] = "val"
            elif n >= 3 and i < 2 * reserved:
                result[group] = "test"
            else:
                result[group] = "train"
    return result


def stats(records):
    summary = {}
    for split in (*SPLITS, "review"):
        rows = [rec for rec in records if rec["split"] == split]
        summary[split] = {
            "images": len(rows), "boxes": sum(r["boxes"] for r in rows),
            "groups": len({r["group"] for r in rows}),
            "backgrounds": sum(not r["boxes"] and r["status"] in READY for r in rows),
        }
    summary["status"] = dict(Counter(r["status"] for r in records))
    summary["ready"] = all(summary[s]["boxes"] > 0 for s in ("train", "val"))
    return summary


def yaml(root, summary):
    lines = ["path: " + json.dumps(root.as_posix(), ensure_ascii=False)]
    lines += [f"{s}: images/{s}" for s in SPLITS if summary[s]["images"]]
    return "\n".join(lines + ["names:", "  0: person", ""])


def pair(rec):
    name = Path(rec["name"])
    if rec["split"] == "review":
        rel = Path("review") / "images" / rec["group"] / name
        txt = Path("review") / "labels" / rec["group"] / name.with_suffix(".txt")
    else:
        flat = rec["sha256"] + name.suffix.lower()
        rel = Path("images") / rec["split"] / flat
        txt = Path("labels") / rec["split"] / (rec["sha256"] + ".txt")
    return rel, txt


def build(out, archive=None, include_samples=False, source=None, seed=42, *,
          cameras=(), frames=12, propose=None):
    out = out.resolve()
    if out.exists() or out.is_relative_to(ROOT):
        raise ValueError("请指定仓库外的新版本目录，不覆盖历史标注")
    if not 1 <= frames <= 300 or (propose and not cameras):
        raise ValueError("--frames 范围为 1–300，--propose 仅适用于 --camera")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        folder = Path(tmp) / "snapshot"
        folder.mkdir()
        notes = {"duplicate_images": 0, "duplicate_boxes": 0}
        streams = []
        if archive:
            streams.append(coco128(archive, folder, notes))
        if include_samples:
            streams.append(samples())
        if source:
            streams.append(local(source))
        if cameras:
            notes["camera"] = {"max_frames_per_video": frames, "yolox": propose}
            streams.extend(capture(group, path, frames, propose) for group, path in cameras)
        seen = {}
        for stream in streams:
            for group, name, raw, rows, status in stream:
                digest, (w, h) = inspect_image(raw)
                unique = sorted(set(rows))
                notes["duplicate_boxes"] += len(rows) - len(unique)
                txt = "".join(r + "\n" for r in unique).encode()
                rec = dict(group=group, name=name, status=status, width=w, height=h,
                           sha256=sha256(raw).hexdigest(), labels_sha256=sha256(txt).hexdigest(),
                           boxes=len(unique))
                if digest in seen:
                    prev = seen[digest]
                    if group != prev["group"] or status != prev["status"] or (
                            rec["labels_sha256"] != prev["labels_sha256"]):
                        raise ValueError(f"重复画面的分组、状态或标注冲突：{prev['name']} / {name}")
                    notes["duplicate_images"] += 1
                    continue
                seen[digest] = rec
                (folder / digest).write_bytes(raw)
                (folder / (digest + ".txt")).write_bytes(txt)
        if not seen:
            raise ValueError("需提供 --samples、--coco128、--camera 或 --local")
        records = list(seen.values())
        groups = splits(records, seed)
        for digest, rec in seen.items():
            rec["split"] = groups[rec["group"]] if rec["status"] in READY else "review"
            image, label = pair(rec)
            for src, dst in ((digest, image), (digest + ".txt", label)):
                target = folder / dst
                target.parent.mkdir(parents=True, exist_ok=True)
                if target.exists():
                    raise ValueError(f"输出文件重名：{dst}")
                (folder / src).rename(target)
        if (folder / "review").exists():
            (folder / "review" / "reviewed.txt").touch()
        if any(r["group"] in {"tw-walk", "tw-street"} for r in records):
            for name in ("video.md", "image.txt"):
                shutil.copyfile(ROOT / "licenses" / name, folder / ("samples-" + name))
        summary = stats(records)
        manifest = dict(seed=seed, notes=notes, summary=summary, records=records)
        (folder / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), "utf8")
        if summary["ready"]:
            (folder / "person.yaml").write_text(yaml(out, summary), "utf8")
        folder.rename(out)
    return summary


def check(root, require_ready=False):
    root = root.resolve()
    manifest = json.loads((root / "manifest.json").read_bytes())
    records = manifest["records"]
    groups = splits(records, manifest["seed"])
    seen, files = set(), set()
    if not records:
        raise ValueError("空数据集")
    for rec in records:
        status, group, name = rec["status"], rec["group"], rec["name"]
        if (status not in READY | PENDING or Path(name).suffix.lower() not in EXTENSIONS
                or any(p in {"", ".", ".."} or Path(p).name != p for p in (group, name))
                or not re.fullmatch("[a-f0-9]{64}", rec["sha256"])):
            raise ValueError("清单字段无效")
        expected = groups[group] if status in READY else "review"
        if rec["split"] != expected:
            raise ValueError(f"分组或复核状态泄漏：{name}")
        image, label = pair(rec)
        files.update((image, label))
        raw, txt = (root / image).read_bytes(), (root / label).read_bytes()
        digest, size = inspect_image(raw)
        rows = labels(txt.decode("utf8"), label)
        if digest in seen or len(rows) != len(set(rows)):
            raise ValueError(f"重复图片或重复框：{name}")
        seen.add(digest)
        if (size != (rec["width"], rec["height"]) or rec["boxes"] != len(rows)
                or sha256(raw).hexdigest() != rec["sha256"]
                or sha256(txt).hexdigest() != rec["labels_sha256"]):
            raise ValueError(f"图片、标签或清单已变更：{name}")
    actual = {p.relative_to(root) for folder in ("images", "labels", "review/images", "review/labels")
              for p in (root / folder).rglob("*") if p.is_file() and p.suffix != ".cache"}
    if actual != files:
        raise ValueError("存在未登记图片、孤立标签或缺失文件")
    summary = stats(records)
    config = root / "person.yaml"
    if (summary != manifest["summary"] or summary["ready"] != config.exists()
            or config.exists() and config.read_text("utf8") != yaml(root, summary)):
        raise ValueError("统计或 person.yaml 与数据不符")
    if require_ready and not summary["ready"]:
        raise ValueError("训练和验证各需至少一个含人且已标注的独立来源组")
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmds = parser.add_subparsers(dest="cmd", required=True)
    cmds.add_parser("fetch-coco128").add_argument("archive", type=Path)
    new = cmds.add_parser("build")
    new.add_argument("--out", type=Path, required=True)
    new.add_argument("--samples", action="store_true")
    new.add_argument("--local", type=Path)
    new.add_argument("--coco128", type=Path)
    new.add_argument("--seed", type=int, default=42)
    new.add_argument("--camera", nargs=2, action="append", metavar=("GROUP", "FILE"), default=[])
    new.add_argument("--frames", type=int, default=12)
    new.add_argument("--propose", choices=("s", "m"))
    validate = cmds.add_parser("check")
    validate.add_argument("root", type=Path)
    validate.add_argument("--require-ready", action="store_true")
    args = parser.parse_args()
    if args.cmd == "fetch-coco128":
        fetch(args.archive)
        return
    if args.cmd == "build":
        summary = build(args.out, args.coco128, args.samples, args.local, args.seed,
                        cameras=args.camera, frames=args.frames, propose=args.propose)
    else:
        summary = check(args.root, args.require_ready)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, ImportError, RuntimeError,
            zipfile.BadZipFile, Image.DecompressionBombError) as exc:
        raise SystemExit(f"数据集处理失败：{exc}") from exc
