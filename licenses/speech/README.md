# 离线语音识别：Zipformer CTC Small 中文 INT8

权重作者：k2-fsa，发布者：csukuangfj。模型为
`sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16`，用于普通话短句识别。

- [GitHub 发布页](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models) · [下载原始压缩包](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16.tar.bz2)
- [发布者的同名模型卡](https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16) 标注 Apache-2.0，许可全文见 [Apache-2.0.txt](Apache-2.0.txt)。
- 本项目保留原始权重、词表和两段随模型发布的 16 kHz 测试音频，未改动文件内容。测试音频仅用于验证转写链路。
- `speech.py` 用项目已有的 NumPy 与 ONNX Runtime 在 CPU 上提取特征、推理和解码。字节映射参照 [sherpa-onnx 的 byte-BPE 表](https://github.com/k2-fsa/sherpa-onnx/blob/master/sherpa-onnx/csrc/bbpe.cc)（Copyright (c) 2024 Xiaomi Corporation；[Apache-2.0](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE)），只还原该模型中文字符所需的字节。未引入第二套推理库。

## SHA-256

原始 `.tar.bz2`：`6a71c0cc442ba85ac1455ca23e4561e2a1ef18e55269a184a649d54e9cd0524c`

相对于 `models/zipformer-zh/`：

| 文件 | SHA-256 |
| --- | --- |
| model.int8.onnx | `32e5f17cc9a77d480f8d94bda97b7cc7a40965b6651b35385813f561a74129c8` |
| tokens.txt | `6fed8c6c248516f38e7faa19404b57413e8ce259f1cbc1fa4aebc86eac32fdfd` |
| test_wavs/0.wav | `668bf8df51a10027b84d5d8816a1ce11ae93545538dc05cfe2aa6811d399c250` |
| test_wavs/1.wav | `30edbabea84ca4c076f5b43bb44495f436f6711319c32a200d3fc5c67c1fee1d` |

启动时首次加载会验证权重和词表。完整自检：在项目根目录运行 `runtime\python.exe -B tests\test_speech.py -v`。
