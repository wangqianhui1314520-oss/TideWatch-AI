"""离线本地媒体探测和转制。输入由内容识别；不使用 PATH 或网络协议。"""
from __future__ import annotations

import ctypes
import json
import math
import os
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path


_BIN = Path(__file__).resolve().parent / "bin"
_HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
# 仅开放实际封装及视频码流。排除 hls、concat、dash、image2、脚本等输入。
_FORMATS = (
    "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,asf,flv,live_flv,mpeg,mpegts,"
    "mpegvideo,mpegtsraw,mxf,ogg,rm,dv,ivf,vob,nut,gxf,wtv,swf,yuv4mpegpipe,"
    "h264,h263,hevc,m4v,av1,obu,vc1,dirac"
)
_INPUT = ["-protocol_whitelist", "file", "-format_whitelist", _FORMATS]
_ENTRIES = (
    "format=format_name,duration:format_tags=major_brand:"
    "stream=index,codec_name,width,height,avg_frame_rate,r_frame_rate,duration,nb_frames:"
    "stream_disposition=attached_pic,still_image,timed_thumbnails,default:"
    "stream_side_data=rotation"
)
_INVALID = "未找到可读取的视频轨。请导入完整的本地视频文件，而非图片、音频、链接或播放列表。"


def _local(path: Path) -> Path:
    path = Path(path)
    if path.drive.startswith("\\\\") or "://" in str(path):
        raise ValueError("只支持本地磁盘上的视频文件。")
    path = path.absolute()
    if os.name == "nt" and ctypes.windll.kernel32.GetDriveTypeW(path.anchor) == 4:
        raise ValueError("请先把视频复制到本地磁盘。")
    path = path.resolve()
    if path.drive.startswith("\\\\"):
        raise ValueError("请先把视频复制到本地磁盘。")
    return path


def _positive(value) -> float:
    try:
        n = float(Fraction(str(value)))
        return n if math.isfinite(n) and n > 0 else 0.0
    except (ValueError, ZeroDivisionError, OverflowError):
        return 0.0


def probe(path: Path) -> dict:
    """读取实际视频流，宽高按显示方向返回；未知时长用 0，不推测片长。"""
    path = _local(path)
    if not path.is_file() or path.stat().st_size == 0:
        raise ValueError("视频文件为空或不存在，请重新选择。")
    command = [
        str(_BIN / "ffprobe.exe"), "-v", "error", *_INPUT, "-select_streams", "V",
        "-show_entries", _ENTRIES, "-of", "json", "-i", str(path),
    ]
    try:
        run = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, shell=False,
                             creationflags=_HIDDEN, timeout=45)
        if run.returncode:
            raise ValueError(_INVALID)
        info = json.loads(run.stdout)
    except subprocess.TimeoutExpired as exc:
        raise ValueError("视频头读取超时，请检查文件是否完整或复制到本地高速磁盘。") from exc
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise ValueError(_INVALID) from exc
    except OSError as exc:
        raise ValueError("无法启动离线探测工具，请检查 bin/ffprobe.exe。") from exc
    fmt = info.get("format", {})
    brand = fmt.get("tags", {}).get("major_brand", "").lower()
    if brand in {"avif", "heic", "heix", "hevc", "hevx", "mif1"}:
        raise ValueError(_INVALID)
    streams = [
        s for s in info.get("streams", [])
        if s.get("width", 0) > 0 and s.get("height", 0) > 0
        and s.get("codec_name") not in {None, "unknown", "none"}
        and not any(s.get("disposition", {}).get(key)
                    for key in ("attached_pic", "timed_thumbnails", "still_image"))
    ]
    if not streams:
        raise ValueError(_INVALID)
    # 优先默认主轨，其次取分辨率最高的一路；不把封面当成视频。
    stream = max(streams, key=lambda s: (
        s.get("disposition", {}).get("default", 0), s["width"] * s["height"]))
    rotation = next((int(d["rotation"]) for d in stream.get("side_data_list", [])
                     if "rotation" in d), 0) % 360
    width, height = stream["width"], stream["height"]
    if rotation in (90, 270):
        width, height = height, width
    return {
        "duration": _positive(stream.get("duration")) or _positive(fmt.get("duration")),
        "codec": stream["codec_name"], "width": width, "height": height,
        "format": fmt.get("format_name", ""), "index": int(stream["index"]),
        "rotation": rotation, "fps": _positive(stream.get("avg_frame_rate"))
        or _positive(stream.get("r_frame_rate")), "frames": int(_positive(stream.get("nb_frames"))),
    }


def _progress(percent):
    return {"stage": "转制视频", "percent": percent}


def _encode(command, duration):
    """读同一管道的进度和报错，避免多管道互锁；取消迭代时回收子进程。"""
    try:
        process = subprocess.Popen(
            command, shell=False, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, creationflags=_HIDDEN, text=True, encoding="utf-8",
            errors="replace",
        )
    except OSError as exc:
        raise ValueError("无法启动离线转制工具，请检查 bin/ffmpeg.exe。") from exc
    percent = 0 if duration else None
    disk_full = False
    try:
        for line in process.stdout:
            key, _, value = line.strip().partition("=")
            if "no space left" in line.lower():
                disk_full = True
            if key == "out_time_us" and duration:
                seconds = _positive(value) / 1_000_000
                percent = max(percent, min(99, int(seconds / duration * 100)))
            elif key == "progress":
                yield _progress(percent)
        if process.wait() != 0:
            if disk_full:
                raise ValueError("本地磁盘剩余空间不足，清理空间后再试。")
            raise ValueError("视频解码或转制失败，请检查源文件是否损坏、加密，或磁盘空间是否充足。")
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        process.stdout.close()


def transcode(src: Path, dst: Path, meta: dict):
    """产出进度字典；完整转制成功并校验后才发布静音 H.264 MP4。"""
    src, dst = _local(src), _local(dst)
    if src == dst:
        raise ValueError("转制文件请另存，不能覆盖原视频。")
    duration = _positive(meta.get("duration"))
    # 只降低长视频分辨率和采样频率，不限制或裁剪时长。
    size, cap = (854, 15) if duration >= 14400 else (960, 20) if duration >= 3600 else (1280, 30)
    rate = _positive(meta.get("fps")) or 24.0
    # 延时摄影可低至数分钟一帧，保留低帧率的有理数，避免大量重复帧。
    fps = Fraction(min(cap, max(1 / 60000, rate))).limit_denominator(60000 if rate < 1 else 1001)
    # ffmpeg 按显示矩阵自动旋转后再缩放；重置像素宽高比以兼容旧制式片源。
    filters = (
        f"setpts=PTS-STARTPTS,fps=fps={fps}:eof_action=pass,"
        f"scale=w='min(iw,{size})':h='min(ih,{size})':"
        "force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1:flags=bicubic"
    )
    yield _progress(0 if duration else None)
    try:
        with tempfile.NamedTemporaryFile(prefix=".tide-", suffix=".mp4", dir=dst.parent,
                                         delete=False) as handle:
            temp = Path(handle.name)
    except OSError as exc:
        raise ValueError("无法写入本地转制目录，请检查目录权限和磁盘空间。") from exc
    try:
        cmd = [
            str(_BIN / "ffmpeg.exe"), "-hide_banner", "-nostdin", "-v", "error", "-nostats",
            "-progress", "pipe:1", "-stats_period", "0.5", "-y",
            *_INPUT, "-threads", "4", "-fflags", "+genpts", "-i", str(src),
            "-map", f"0:{int(meta['index'])}", "-an", "-sn", "-dn", "-map_chapters", "-1",
            "-map_metadata", "-1", "-vf", filters, "-fps_mode", "cfr", "-r", str(fps),
            "-c:v", "libx264", "-threads", "4", "-preset", "veryfast", "-crf", "22",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-f", "mp4", str(temp),
        ]
        yield from _encode(cmd, duration)
        result = probe(temp)
        if result["codec"] != "h264" or not result["frames"]:
            raise ValueError("没有解码出有效视频帧，请重新导出源视频。")
        temp.replace(dst)
    except OSError as exc:
        raise ValueError("转制文件读写失败，请检查本地磁盘空间和文件占用。") from exc
    finally:
        temp.unlink(missing_ok=True)
    yield _progress(100)
