"""Python 3.12 标准库；在项目根目录运行：

    python tools/setup_assets.py             # 下载并校验三组模型
    python tools/setup_assets.py --ffmpeg    # 另从 PATH 复制 Windows 静态版工具
    python tools/setup_assets.py --check --ffmpeg  # 只读检查模型和 bin，不联网

来源及校验值见 licenses/。FFmpeg 由用户自行安装，请把静态版所在目录
放在 PATH 中的启动器目录之前。本脚本不下载、不运行任何可执行文件。
"""

import argparse
import hashlib
import os
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile
import urllib.request


MODELS = {
    "yolox_s.onnx": (
        "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_s.onnx",
        "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063",
    ),
    "dmcount.onnx": (
        "https://huggingface.co/mlboydaisuke/DM-Count-Crowd-OpenVINO/resolve/"
        "9a1d62c34612539efea53085f65144205908656d/dmcount.onnx",
        "3e5a6c65a35f68f3115b23483f07cd7f0c1e7ad3c87db39638f1184852d96197",
    ),
}
PACKAGE = "sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16"
ARCHIVE_URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{PACKAGE}.tar.bz2"
ARCHIVE_SHA = "6a71c0cc442ba85ac1455ca23e4561e2a1ef18e55269a184a649d54e9cd0524c"
SPEECH = {
    "model.int8.onnx": "32e5f17cc9a77d480f8d94bda97b7cc7a40965b6651b35385813f561a74129c8",
    "tokens.txt": "6fed8c6c248516f38e7faa19404b57413e8ce259f1cbc1fa4aebc86eac32fdfd",
    "test_wavs/0.wav": "668bf8df51a10027b84d5d8816a1ce11ae93545538dc05cfe2aa6811d399c250",
    "test_wavs/1.wav": "30edbabea84ca4c076f5b43bb44495f436f6711319c32a200d3fc5c67c1fee1d",
}


def sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify(path: Path, expected: str) -> None:
    if sha256(path) != expected:
        raise ValueError(f"SHA-256 校验失败：{path.name}")


def download(url: str, path: Path, digest: str) -> None:
    print(f"下载 {path.name} ...", flush=True)
    with urllib.request.urlopen(url, timeout=90) as response, path.open("xb") as output:
        if not response.geturl().startswith("https://"):
            raise ValueError("下载重定向目标必须使用 HTTPS")
        while chunk := response.read(1024 * 1024):
            if output.tell() + len(chunk) > 128 * 1024 * 1024:
                raise ValueError(f"下载超过预期大小：{path.name}")
            output.write(chunk)
    verify(path, digest)


def unpack_speech(stage: Path) -> None:
    archive = stage / f"{PACKAGE}.tar.bz2"
    download(ARCHIVE_URL, archive, ARCHIVE_SHA)
    # 仅使用白名单中的本地文件名；四项全部通过校验后再安装。
    wanted = {f"{PACKAGE}/{name}": name for name in SPEECH}
    seen = set()
    with tarfile.open(archive, "r:bz2") as tar:
        for member in tar:
            name = wanted.get(member.name.removeprefix("./"))
            if name is None:
                continue
            if not member.isfile() or name in seen:
                raise ValueError(f"语音包条目类型错误或重复：{name}")
            target = stage / "zipformer-zh" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as src, target.open("xb") as dst:
                shutil.copyfileobj(src, dst)
            verify(target, SPEECH[name])
            seen.add(name)
    if seen != SPEECH.keys():
        raise ValueError(f"语音包缺少：{', '.join(sorted(SPEECH.keys() - seen))}")


def models(root: Path, check: bool) -> bool:
    expected = {name: digest for name, (_, digest) in MODELS.items()}
    expected.update({f"zipformer-zh/{name}": digest for name, digest in SPEECH.items()})
    missing = []
    for name, digest in expected.items():
        path = root / "models" / name
        if path.is_file() and sha256(path) == digest:
            print(f"SHA-256 OK  {name}")
        else:
            missing.append(name)
            print(f"缺失或校验不符  {name}")
    if check or not missing:
        return not missing

    with tempfile.TemporaryDirectory(dir=root) as work:
        stage = Path(work)
        if any(name.startswith("zipformer-zh/") for name in missing):
            unpack_speech(stage)
        for name in missing:
            if name in MODELS:
                url, digest = MODELS[name]
                download(url, stage / name, digest)
        for name in missing:
            target = root / "models" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            (stage / name).replace(target)
            print(f"已校验并安装  {name}")
    return True


def ffmpeg(root: Path, check: bool) -> bool:
    # 用户自选版本，无固定发布哈希；复制时逐字节校验来源与副本的 SHA-256。
    ok = True
    for name in ("ffmpeg.exe", "ffprobe.exe"):
        target = root / "bin" / name
        if target.is_file() and target.stat().st_size:
            print(f"已存在  {name}  SHA-256 {sha256(target)}")
            continue
        if check:
            print(f"缺失或为空  {name}")
            ok = False
            continue
        candidates = (Path(d.strip('"')) / name for d in os.get_exec_path())
        source = next((p for p in candidates if p.is_absolute() and p.is_file()
                       and p.stat().st_size), None)
        if source is None:
            raise ValueError(f"请先将包含 {name} 的静态版 FFmpeg 目录加入 PATH")
        digest = sha256(source)
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=target.parent) as work:
            staged = Path(work) / name
            shutil.copyfile(source, staged)
            verify(staged, digest)
            staged.replace(target)
        print(f"已复制  {name}  SHA-256 {digest}")
    return ok


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1],
                        help="项目根目录，默认取脚本所在目录的上一级")
    parser.add_argument("--check", action="store_true", help="只读检查，不联网、不写入")
    parser.add_argument("--ffmpeg", action="store_true", help="同时处理 ffmpeg.exe 和 ffprobe.exe")
    args = parser.parse_args()
    root = args.root.resolve()
    if not root.is_dir():
        parser.error("项目根目录不存在")
    ok = models(root, args.check)
    if args.ffmpeg:
        ok = ffmpeg(root, args.check) and ok
    return 0 if ok else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, tarfile.TarError, EOFError) as exc:
        sys.exit(f"资源准备失败：{exc}")
