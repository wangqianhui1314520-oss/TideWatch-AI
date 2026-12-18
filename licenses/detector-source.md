# 行人检测模型与许可

- 文件：`models/yolox_s.onnx`，35,858,002 字节，未改动。
- 发布者：Megvii-BaseDetection / YOLOX，Copyright (c) 2021-2022 Megvii Inc.
- 官方 [ONNX 模型表](https://github.com/Megvii-BaseDetection/YOLOX/blob/main/demo/ONNXRuntime/README.md) 的 YOLOX-S，输入 640×640；[Release 0.1.1rc0 原件](https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_s.onnx)，GitHub 资产编号 42724906。
- 本地校验 SHA-256：`c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063`。
- 上游项目 [Apache License 2.0](https://github.com/Megvii-BaseDetection/YOLOX/blob/main/LICENSE) 全文见 [detector-apache-2.0.txt](detector-apache-2.0.txt)，分发时随附。

本项目自行实现单类候选框解码、重叠切片及全图去重，只使用 COCO 第 0 类 person。该权重用于常规人形检测，并非专用人头密度模型。遮挡、远处小目标、海报和反射均可能带来计数误差；分数是候选框置信度，并不是风险概率。

## YOLOX-M · 可选行人检测器

- 未改动的 [GitHub 官方 0.1.1rc0 Release](https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_m.onnx)，models/yolox_m.onnx，101,259,744 字节。SHA-256：`21ff6cfdeb53b013bac2249599e55f00bff3cfdfdab37ed7a4620818c1d15b3f`。
- 和 S 同源，许可见上方 Apache-2.0。输入 images，1×3×640×640；输出 1×8400×85。只解码 person；使用与 S 相同的 BGR、切片、过滤和全图去重流程。网络较大不保证每个机位误差都更低。
