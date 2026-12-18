# DM-Count 密度模型

通过 setup_assets.py 准备的 `models/dmcount.onnx` 是预训练的 UCF-QNRF 版 DM-Count 的 ONNX 转换文件，未修改。运行仅使用本地 ONNX Runtime CPU，不发起网络请求，不依赖 OpenVINO、PyTorch 或 LiteRT。

- 模型论文：Wang 等，[Distribution Matching for Crowd Counting](https://papers.nips.cc/paper/2020/hash/118bd558033a1016fcc82560c65cca5f-Abstract.html)，NeurIPS 2020。
- 原始实现：[CVLab@StonyBrook / DM-Count](https://github.com/cvlab-stonybrook/DM-Count)，[MIT 许可](https://github.com/cvlab-stonybrook/DM-Count/blob/master/LICENSE)（[本地完整副本](density-DM-Count-MIT.txt)）。
- 上游转换：[LiteRT Community / DM-Count-Crowd-LiteRT](https://huggingface.co/litert-community/DM-Count-Crowd-LiteRT/tree/5934338595e4d963b9f73f1c5b903bce4abc5b7a)，模型卡标注 MIT，说明权重来自 DM-Count UCF-QNRF。
- 本地文件来源：[mlboydaisuke / DM-Count-Crowd-OpenVINO](https://huggingface.co/mlboydaisuke/DM-Count-Crowd-OpenVINO/tree/9a1d62c34612539efea53085f65144205908656d)，模型卡标注 MIT。仅使用其中的 ONNX 文件（tf2onnx 1.17.0，opset 17）。[版本固定下载链接](https://huggingface.co/mlboydaisuke/DM-Count-Crowd-OpenVINO/resolve/9a1d62c34612539efea53085f65144205908656d/dmcount.onnx)。
- 文件大小：86,040,413 字节；[发布方清单](https://huggingface.co/mlboydaisuke/DM-Count-Crowd-OpenVINO/blob/9a1d62c34612539efea53085f65144205908656d/manifest.json)与本地核验的 SHA-256：`3e5a6c65a35f68f3115b23483f07cd7f0c1e7ad3c87db39638f1184852d96197`。

## 使用与解释

输入为 RGB、ImageNet 归一化的 512 × 512 图。为使模型输出网格与原图对齐，缩放时将短边取整到 8 的倍数，并为剩余画布填入通道均值。模型产生 64 × 64 的非负网格，返回时去除填充部分。每个格子的数值代表该图像位置对估计人数的贡献，并非人/平方米；所有格子的和为单帧在场人数估计。分区统计应在未进行色彩映射或二次缩放的原始网格中求和。

本模型不输出人员框、身份、移动方向或速度。估算受视角、光照、远处目标尺寸、遮挡和背景纹理影响。不同帧的人数不能直接相加解释为客流通过量；未标定机位不能据此判断实际单位面积密度。正式采用点位阈值前，需用该点位独立标注样本核验误差。
