
# 天枢 Sentinel · #01 江岸客流预警

> 同机位静态图序列 → 人数统计 / 进出方向 / 未来 10 分钟趋势，本机离线只提示、人工复核。

## 一、评委速览

| 检查项 | 状态 | 说明 |
| --- | --- | --- |
| 📱 手机适配 | ✅ 达标 | `public/crowd.css` 响应式布局，窄屏可用 |
| 🌗 白色 / 深色双主题 | ✅ 达标 | `public/theme.js` 控制浅色 / 深色切换 |
| 🐙 提交到 GitHub | ✅ 达标 | 即本仓库（公开） |
| 🧾 代码管理 | ✅ 达标 | Git 历史完整，有测试与说明 |
| 🤖 AI 模型声明 | ✅ 已写明 | YOLOX-S 官方 COCO 预训练 ONNX（Apache-2.0），仅本地 CPU 推理，未再训练、未微调；无云端模型 |
| 🖥️ 前后端分离 | ✅ 达标 | 前端 `public/` 静态页 + 后端 `server.py` JSON 接口 |
| 🗄️ 数据库 | ✅ 达标 | SQLite：`local/reviews.db`（`/api/reviews` 复核记录） |
| 🎬 演示视频 | ⚠️ 无独立视频 | 提供 `五分钟演示.txt` 讲稿 + `docs/t01/` 5 张实拍截图；`一键启动.bat` 可当场复现 |

## 二、项目亮点

- **一张图到一条趋势**：两张起估算进出方向，三张起逐分钟外推未来 10 分钟；分区 ROI + 双向过线。
- **硬件联动**：`hardware/SignalLamp/SignalLamp.ino` 驱动 USB 四级灯板，现场告警直观可见。
- **合规边界清晰**：只监听 127.0.0.1、不联网、不做人脸识别与身份比对，结论必须人工复核。
- **自带合成场景与回放测试**（`tests/synth_*`、`tests/check_sequence.mjs`）与 T01 五张实测截图。

## 三、文件清单与说明

| 文件 / 目录 | 说明 |
| --- | --- |
| `README.md` | 本文件 + 原使用说明 |
| `detector.py` | 检测器封装：加载 YOLOX-S ONNX，本机 CPU 推理 |
| `vision.py` | 视觉处理：ROI 分区、过线计数等 |
| `server.py` | 本机 HTTP 服务：静态页 + `/api/reviews` 等接口 |
| `requirements-vision.txt` | 视觉依赖清单（onnxruntime、opencv 等） |
| `start.cmd` / `一键启动.bat` | Windows 一键启动脚本 |
| `一页说明.pdf` | 交付一页说明 |
| `五分钟演示.txt` | 5 分钟演示讲稿 |
| `public/` | 前端页面：`crowd.html/css/js`、`flow.js`（客流）、`lamp.js`（灯板）、`map.js`（地图）、`metrics.js`（指标）、`theme.js`（主题）、`samples/` 8 张序列样张 + `street.png`、`vendor/` 字体与许可 |
| `docs/` | `brief.html`、`evaluation.md`（评估）、`roi_manual.md`（ROI 手绘说明）、`timings.json`（耗时）、`实测.md`、`t01/` 5 张截图 |
| `hardware/` | `SignalLamp/SignalLamp.ino` Arduino 灯板程序 + 说明 |
| `licenses/` | 检测模型（Apache-2.0）、运行库与样图许可 |
| `tests/` | `check_sequence.mjs` / `lamp.mjs` / `metrics.mjs` 前端检查、`regression.py` 回归、`synth_*` 合成场景与真值、`t01_ui.py` |

---

<!-- ===== 以下为原 README 正文 ===== -->

# 天枢 Sentinel · #01 江岸客流预警
Windows 10/11 x64，建议 4 核 CPU、8 GB 内存、1 GB 空间、Chrome / Edge。浏览器访问 http://127.0.0.1:19001/ 。
完整解压，双击一键启动.bat 或 start.cmd，保留命令行窗口；退出按 Ctrl+C。只在导师席使用合规静态图：授权公开图、合成图、本人同意的自摄图。禁止真实监控。仅提示，需人工复核；不识别人脸，不比对身份，不自动处置。仅由本机 19000 嵌入并手动点击发送时转交 JPEG 缩略图和摘要。原始图片不上传云端。

## 换图
单次导入 1–20 张静态 JPG/PNG/WebP，单张 ≤20MB、整组 ≤120MB。默认整图快检；密集小目标建议勾选分块精检，较慢。内置样图精检。框底中点归区，热力图仅示相对分布，区域面积须标定。黄橙红阈值为示例，保存在浏览器。可导出当前复核图。
同机位、同尺寸、等间隔静态图按文件名自然排序。两张起估算进出方向，三张起逐分钟外推未来 10 分钟。标记太疏、遮挡可能漏计。五张截图在 docs/t01。YOLOX-S 权重、运行库许可和样图来源在 licenses/；字体许可在 public/vendor/。灯板为可选串口预览，未做实物联调。

## 2026-12-19 计数调优

- 真实素材：COCO val2017 新抽 10 张街景/人群照片（排除上轮 53 张），逐张人工核对人数。
- 调整：`detector.py` 整图快检默认置信度 0.30 → 0.16，NMS IoU 0.48 → 0.55。
- 结果：精确命中 4/10 → 6/10；相对误差 ≤10% 4/10 → 7/10；平均绝对误差 1.0 人，单张约 125–253 ms（CPU）。剩余误差主要是密集小目标过计/漏计，试验过分块精检与更强检测器，未在本版默认启用。

## 模型与预训练说明
- 检测模型为 Megvii YOLOX 官方发布的 YOLOX-S **预训练** ONNX 权重（COCO 预训练，Apache-2.0），文件未改动；本工程**仅做本地 CPU 离线推理，未再训练、未微调**。详见 [licenses/detector-source.md](licenses/detector-source.md)。
- 界面支持浅色 / 深色主题切换；复核记录写入本机 SQLite `local/reviews.db`（`/api/reviews`）。
