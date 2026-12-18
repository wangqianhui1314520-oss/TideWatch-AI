# 潮汐 AI 3.0 · 大客流风险识别与预警

**在哪儿聚集？什么时候达到预警线？** 导入图片或视频，查看分区人数和热力图；点一次「首次触线」，就能回到对应画面，核对区域、人数和预警线。

**纯本地视觉版** · Windows x64 · ONNX Runtime CPU · 只监听 127.0.0.1。工作台不需要账号、API 密钥、麦克风或互联网连接。

[本地运行](#本地运行) · [三分钟上手](#三分钟上手) · [标注与评估](docs/dataset.md) · [后端实测](#后端实测) · [五分钟演示](五分钟演示.txt)

![分区预警工作台：街角广场的三个区域与研判依据](docs/frontend.png)

首图是合成样例，预警线仅用于演示。工作台提供估计值和复核线索，不代替现场判断。

## 三分钟上手

1. 点击「视频演示」，打开「证据检索」（Alt + J）。内置过街样例共有 30 个采样点；全图模式会列出趋势提醒、首次触线和人数峰值。
2. 点击 **首次触线**：画面定位至 **9.6 秒**，A 区约 **111 人**，演示线 **110 人**。点「查看之前」对照 8.933 秒。选择 B 区，首次触线变为 12.4 秒。切换计数方式或重画分区会重新生成检索结果。
3. 点击「导入分析」选择本机素材。按需要选择行人检测器和初始计数方式。视频支持连续回放、暂停补算和历史回看；图组须同尺寸、同机位、按时间排序。
4. 「区域设置」可修改监测范围和阈值。核对原图、热度与检测框后，点击「人工复核」，再导出 CSV 或打印 PDF。

![证据检索：6.2 秒趋势提醒、9.6 秒首次触线、16.467 秒人数峰值](docs/inspect.png)

这段样例中，A 区在 6.2 秒出现趋势提醒，3.4 秒后首次观测到触线。该间隔是回放样例中的采样差，不是对其他视频的提前量承诺。内置素材使用预计算结果，导入新素材才执行新的本机推理。

## 本地运行

**已有 Windows 离线整包**：完整解压到可写目录，双击「一键启动.bat」。保留启动窗口，访问 [本地工作台](http://127.0.0.1:18191/) 或 [直接演示证据检索](http://127.0.0.1:18191/?sample=walk&inspect=1)。旧版本应先停止，再从新目录启动。

**从 GitHub 源码安装**：使用 Windows 10/11 x64、Python 3.12，准备好静态版 FFmpeg，确保 ffmpeg.exe、ffprobe.exe 所在目录在 PATH 中。仓库不含运行时、大型权重、训练集原图或用户数据。

```powershell
git clone https://github.com/wangqianhui1314520-oss/TideWatch-AI.git
cd TideWatch-AI
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe tools/setup_assets.py --ffmpeg
.\.venv\Scripts\python.exe tools/setup_assets.py --check --ffmpeg
.\.venv\Scripts\python.exe -X utf8 server.py --open
```

只有准备依赖、下载缺失权重或主动获取公开数据包时需要网络。也可在其他电脑准备后拷贝 models/、bin/ 和完整运行时。启动时不会下载补件；校验模式只读。导入记录和静音预览保留在本机 data/，可在「分析记录」删除。分区及复核结论保存在当前浏览器对应端口的本地存储。换机前请导出报告。

## 本机推理与训练数据

| 模型 | 用途 | 如何选择 |
| --- | --- | --- |
| YOLOX-S | 常规场景下的行人框 | 默认检测器，适合优先考虑响应速度的场合 |
| YOLOX-M | 使用更大的行人检测网络 | 在导入时选择，对照同一画面检查差异，CPU 耗时较高 |
| DM-Count | 根据密度网格估计密集人群 | 可在分析后切换，适用于个体遮挡较多的画面 |

一条记录使用一个行人检测器和一个密度模型，**不相加**。行人框以中心点归区，密度按网格中心归区，全图人数单独计算。相邻采样画面像素完全相同时复用推理结果，时间点和运动信息仍单独保留。暂停补算沿用导入时选择的检测器。大模型首次使用时才创建推理会话。

- 采用 [YOLOX 官方发布的 ONNX](https://github.com/Megvii-BaseDetection/YOLOX/blob/main/demo/ONNXRuntime/README.md) 和 [DM-Count 的 UCF-QNRF 转换版](licenses/density-sources.md)，使用已训练权重，没有用演示图片重新训练模型。
- [数据集构建、复核与评估](docs/dataset.md)：支持导入已有 YOLO 单类标签，按机位分组拆分、检测重复与越界框、生成 SHA-256 清单。未复核的建议框不会进入训练、验证或测试集。可以只用自有素材离线构建。
- 热力图表示单帧相对分布，不是每平方米人数。遮挡、镜头移动、画面质量及采样间隔均会影响估计。落地前需要同类机位的独立标注、误差评估和现场容量校准。

## 后端实测

![本机 HTTP 接口：引擎状态、街景行人框中心与视频密度曲线](docs/backend.png)

图中是隔离环境对三个 FastAPI 接口的实际请求，并非管理后台。/api/health 的 detectorM 表示权重完整性，推理另有 CPU 烟测。两份样例图表取自预计算结果，响应耗时不代表推理耗时。

### 复现测试

在上述环境中执行；前端规则测试另需 Node.js，接口报告 PNG 另需 Playwright 与本机浏览器。只导出静态网页时用 `--html-only`，无需 Playwright。

```powershell
.\.venv\Scripts\python.exe -B -X utf8 -m unittest discover -s tests -v
node tests/rules.mjs
node tests/evidence.mjs
.\.venv\Scripts\python.exe -B -X utf8 tools/capture_backend.py . --html-only
```

[检测器及许可](licenses/detector-source.md) · [密度模型](licenses/density-sources.md) · [视频组件](licenses/video-codec-source.md) · [图标](licenses/lucide.txt)

街景为 [AI 合成示例](licenses/image.txt)。历史片段及检索截图使用 Gst 的 [Shibuya Scramble Crossing](https://commons.wikimedia.org/wiki/File:Shibuya_Scramble_Crossing.ogv)（2009），视频经裁切、防抖、静音转码，截图叠加分区统计。相关影像沿用 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)，见[署名及修改说明](licenses/video.md)。
