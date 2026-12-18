# 本地视频转制组件

以下记录本地测试所用的版本。源码仓库不分发 FFmpeg 或 FFprobe 二进制，需另行安装。

测试工具为 Windows x64 静态版 FFmpeg / FFprobe 9.0.1-essentials_build-www.gyan.dev。分别以独立进程运行，两个可执行文件均未改动。版权归 FFmpeg 开发者及相关组件作者所有。

- 版本与分发：[Chocolatey ffmpeg 9.0.1](https://community.chocolatey.org/packages/ffmpeg/9.0.1)，取自本机该包中 tools/ffmpeg/bin 的原版可执行文件，而非命令行跳转程序。
- 构建者：[Gyan.dev Windows builds](https://www.gyan.dev/ffmpeg/builds/)。[原版随附说明、构建配置与依赖列表](video-codec-build.txt)；[FFmpeg 源码版本 bf1b838f2a](https://github.com/FFmpeg/FFmpeg/commit/bf1b838f2a)。
- 许可：[GNU GPL 版本 3 全文](video-codec-GPL-3.0.txt)。以上 FFmpeg 工具独立于 Python 应用运行。重新发布二进制时，请一并满足相应源码提供要求。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| bin/ffmpeg.exe | 102856192 | 72A489ECCD008C2EC2C0A5856C5C75BC3D8BBFA90166C4566865C246445E6AA3 |
| bin/ffprobe.exe | 102652416 | 19202B23C0043F15AD1B7BCE2344F406FD52BD6EFD8F995CE02E7392A1CEC52F |
