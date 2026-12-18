# 潮汐 AI · 大客流风险识别与预警

**哪片区域人最多？第一次触线在什么时候？** 导入图片或视频后，潮汐 AI 在本机估算人数、生成热力图，并按自定义区域提示客流变化。通过语音或文字提问，即可回看对应画面，核对人数和预警线，导出复核报告。

[视频助手](#视频助手) · [后端实测](#后端实测) · [本地运行](#本地运行) · [五分钟演示](五分钟演示.txt)

![前端工作台：街角广场的分区、预警依据和人数](docs/frontend.png)

首图为 AI 合成示例。右侧显示风险等级和判断依据，下方分区卡片可查看局部画面。预警线用于演示，不代表核定场地容量。

## 视频助手

![潮汐助手：首次触线与对应证据帧](docs/assistant.png)

在内置的东京涩谷历史片段中，点「首次触线」可回到 **9.6 秒**，查看 A 区估算 **111 人**、演示线 **110 人** 的画面。再问「之前的情况呢？」对比上一个采样点，或选择「定位峰值」「切热力图」「生成报告」。这些是选定模型与默认分区的采样结果，不是现场人数真值。

- **视频处理**：FFmpeg 自动识别视频轨，支持手机竖屏、4K 和长视频；支持时间轴回放及指定时刻补充采样。
- **本机推理**：YOLOX-S 用于行人检测，DM-Count 用于密集人群估算。两种结果分别使用，不相加。热力图反映单帧相对分布。
- **问答与语音**：Zipformer 中文离线转写，工作台负责人数、时间点和预警等级计算。可选 DeepSeek V4.1 Flash 处理自然语言和追问。
- **人工复核**：可调整分区、查看原图与检测框、记录复核结论、导出 CSV 或打印 PDF。

## 后端实测

![FastAPI 后端：三个实际接口的状态、响应和样例曲线](docs/backend.png)

上图是 **FastAPI 接口实测报告**，不是管理后台。脚本在独立临时目录启动服务，请求健康检查、助手状态和内置视频分析结果。测试强制离线，因此 `configured: false`；曲线由样例中 30 个采样帧的密度网格计算。

## 本地运行

本仓库提供源码、演示素材和测试，**不包含个人密钥、用户上传记录、预训练权重或 Windows 运行时**。在 Windows 10/11 x64 使用 Python 3.12。预先安装 64 位静态版 FFmpeg，将实际包含 ffmpeg.exe 与 ffprobe.exe 的目录加入 PATH（不要使用命令行跳转程序）。

```powershell
git clone https://github.com/wangqianhui1314520-oss/TideWatch-AI.git
cd TideWatch-AI
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe tools/setup_assets.py --ffmpeg
.\.venv\Scripts\python.exe -X utf8 server.py --open
```

第一次准备资源需联网。脚本从上游下载模型并校验 SHA-256，从 PATH 复制两个 FFmpeg 工具到 bin。已有对应资源可执行 `python tools/setup_assets.py --check --ffmpeg` 进行只读检查。服务默认运行在 http://127.0.0.1:18191/ ，下次可双击「一键启动.bat」。演示入口为 `/?sample=walk&assistant=1`。

### 隐私与可选联网

- 内置样例与本机指令不需要密钥。导入结果和预览保存于本机 data 目录；分区和复核在当前浏览器本地存储。
- 需要联网问答时，运行「配置助手密钥.bat」，通过隐藏输入保存到当前 Windows 用户凭据管理器，也可使用环境变量 `DEEPSEEK_API_KEY`。密钥不提交到仓库。点击助手中的模型名可切回本地指令。
- 联网请求包括问题、最近最多三条联网问句和精简统计，不发送视频、图片或录音。设置 `$env:TIDE_OFFLINE='1'` 后启动服务，可禁用云端问答。
- 本项目是单机辅助研判原型。采样可能漏掉短时事件，遮挡、画质与机位均会影响估算。实际点位需独立标注、校准和人工复核。

### 测试与接口报告复现

在上述虚拟环境中，执行以下命令。前端规则测试另需 Node.js；报告截图另需 Chrome、Edge 或已安装的 Playwright Chromium。

```powershell
.\.venv\Scripts\python.exe -B -X utf8 -m unittest discover -s tests -v
node tests/rules.mjs
node tests/evidence.mjs
.\.venv\Scripts\python.exe -m pip install playwright
.\.venv\Scripts\python.exe tools/capture_backend.py .
```

复现图片写入 tools/backend.png。接口延迟随设备和当前负载变化。

### 素材与模型来源

[行人检测](licenses/detector-source.md) · [人群密度估算](licenses/density-sources.md) · [中文语音识别](licenses/speech/README.md) · [视频组件](licenses/video-codec-source.md) · [Lucide 图标](licenses/lucide.txt)

街景为 [AI 合成示例](licenses/image.txt)。过街影像原作：[Gst，Shibuya Scramble Crossing](https://commons.wikimedia.org/wiki/File:Shibuya_Scramble_Crossing.ogv)，2009 年。样例经裁切、防抖和转码，助手截图叠加了分区与统计，相关影像沿用 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)，详见[署名及修改说明](licenses/video.md)。
