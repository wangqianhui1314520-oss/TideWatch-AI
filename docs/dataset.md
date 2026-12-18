# 本机行人检测数据集

目标是准备可追溯、可复核的单类 YOLO 检测数据。**构建数据不训练模型，不替换运行时权重。** 行人框、密度网格和现场核定人数是三种不同的数据；本工具只导出行人框。

在仓库根目录使用项目虚拟环境的 Python 3.12。下文以 `python` 代称，也可用 `.\runtime\python.exe`。输出指定为仓库外的**新目录**，每次构建保留旧版。基础整理只用 Pillow 和标准库；视频抽帧和本机检测使用完整项目依赖。

## 一、快速建立可检查的样本集

先阅读[上游数据说明](https://docs.ultralytics.com/datasets/detect/coco128/)与 [COCO 使用条款](https://cocodataset.org/#termsofuse)。仅第一条命令在 ZIP 不存在时联网，其他命令在本机运行。

```powershell
python -X utf8 tools/dataset.py fetch-coco128 ../TideWatch-Training/coco128.zip
python -X utf8 tools/dataset.py build --coco128 ../TideWatch-Training/coco128.zip --samples --out ../TideWatch-Training/person-v1
python -X utf8 tools/dataset.py check ../TideWatch-Training/person-v1 --require-ready
```

默认种子 42 的实测结果：

| 用途 | 图片 | person 框 | 无 person 标签的配对图片 |
|---|---:|---:|---:|
| train | 102 | 226 | 53 |
| val | 12 | 18 | 6 |
| test | 12 | 10 | 6 |
| review（隔离） | 31 | 1,415 个建议框 | — |

- **126 张公开标注图**包含 61 张正样本、65 张按上游标签过滤后的背景候选。压缩包虽有 128 张图和 128 份标签，但编号 250、508 缺标签，656、659 缺图。两类孤立项均排除，完整编号见 `manifest.json → notes`。用作流程测试，不代表本地客流分布。图源是 COCO train2017，预训练模型可能已见过这些图，**不能据此报告独立泛化效果**。
- **31 张待复核图**来自 [合成街景](../licenses/image.txt) 1 张、[Gst 涩谷片段](../licenses/video.md) 30 帧（按 CC BY-SA 3.0 署名及保留修改说明），分别有 117、1,298 个检测器建议框。只读取样例 JSON 的 `boxes`，不把网格总量或热斑当成框。无框的未复核图片也不作负样本。
- 只有 `train`、`val` 均有正样本时才生成 `person.yaml`，只列正式划分。该文件使用本机绝对路径；移动后建议重新构建。单用 `--samples` 只产生待复核数据，此时 `check` 可通过而 `check --require-ready` 会返回非零。

## 二、采集自己的机位

准备已获准处理的非敏感素材，覆盖高峰、空场、逆光、雨夜、小目标、遮挡和易误报的海报。对同一机位所有时段使用同一个组名，跨机位的同一连续事件也应并为一组。以下例子在每段视频均匀抽取最多 12 帧，使用项目已安装的 YOLOX-M 提议行人框：

```powershell
python -X utf8 tools/dataset.py build --camera north D:/clips/am.mp4 --camera north D:/clips/pm.mp4 --camera south D:/clips/gate.jpg --frames 12 --propose m --out ../TideWatch-Training/capture-v1
Copy-Item -Recurse ../TideWatch-Training/capture-v1/review ../TideWatch-Training/work
```

`--propose s` 可用较小模型；省略则只出图片和空白标注模板。输入使用本地 JPG、PNG、WebP、BMP，或可被 OpenCV 解码的常帧率 MP4、MOV、AVI、MKV。帧名保留来源文件名和采样毫秒，同组内请避免同名文件。采样沿用项目缩放与视频时间规则，每段上限 1–300 帧，适合整理而非逐人轨迹分析。

## 三、手标、复核和新版本

如果已有自有图片及手标，可直接组织为以下结构；也可在上一步复制出的 `work` 中修订。保留原始快照不动。第三方标注工具只需支持 YOLO 检测格式。

```text
work/
  images/north/001.jpg
  images/south/009.png
  labels/north/001.txt
  labels/south/009.txt
  reviewed.txt
```

1. 每行格式 `0 中心x 中心y 宽 高`，按图宽高分别归一化。例如 `0 0.50 0.50 0.25 0.50`。不带分数。每名可辨认行人一个紧贴可见身体的框，边缘截断框裁到图内。核对小目标、漏标、重复框、反光与海报；人群难以逐人区分时，整图保留待审，不用一个大框代替多人。
2. 确认没有人的图片保留同名空 TXT。**只有逐图核对完成后**，才将相对 `images/` 的路径按每行一项写进 UTF-8 的 `reviewed.txt`，例如 `north/001.jpg`。缺标签的已复核图会报错；未列入清单的框仍是 `proposed` 或 `unlabeled`，不参与训练和评估。
3. 在新目录生成版本。用同一份完整的工作目录持续修订，避免下一版漏掉已审样本。若需混入公开样本再加入 `--coco128`；已复制内置样例后不要同时添加 `--samples`。

```powershell
python -X utf8 tools/dataset.py build --local ../TideWatch-Training/work --out ../TideWatch-Training/site-v1
python -X utf8 tools/dataset.py check ../TideWatch-Training/site-v1 --require-ready
python -B -X utf8 -m unittest discover -s tests -p test_dataset.py -v
```

## 四、质检口径与出处

- 按来源组而非帧拆分。含人组和纯背景组分别按固定种子散列排序，按组数约 8:1:1 划分；每类只有一组时只分训练，两组时分训练和验证。至少准备三个独立的含人组才能三分。COCO 静态图按图片编号分组。新增组可能改变划分，正式对比应冻结同一版验证和测试清单，另留从未参与选型的实景机位。
- 解码 RGB 像素后去重；跨组、状态或标签冲突的重复图直接报错。近似帧、裁切和翻拍并非精确重复，需人工归并来源。检查类别、非有限数、宽高与角点；仅对最多 0.000001 的归一化舍入越界裁边。完全相同的框去重，保留不同人的重叠框。
- `manifest.json` 记录每图来源组、状态、尺寸、框数、文件与标签 SHA-256。正式图片按文件哈希命名；待审目录保留来源名。`check` 重读图片、标签、配置及统计，发现缺件、额外文件、跨组拆分、意外修改即退出非零。通过只表示结构和完整性符合预期，不代表人工标注正确。
- 来源：[Ultralytics 官方发布包](https://github.com/ultralytics/assets/releases/download/v0.0.0/coco128.zip)，6,983,030 字节，首次取得后固定 SHA-256 `61e5e3028863d8ffc3b81d6a514603954889f0edd5e4b44c4ce60b2da99aeb8e`，校验通过后只读指定成员，不运行包内代码。保留原包的 README 与 GPL-3.0 LICENSE。引用 Lin 等，*Microsoft COCO: Common Objects in Context*，ECCV 2014；COCO Consortium 原标注按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用，此处筛选 person、裁边、去重并重新划分。[原图版权和 Flickr 条款另计](https://github.com/cocodataset/cocodataset.github.io/blob/master/dataset/termsofuse.htm)，不随标注统一授权。数据、复核清单及归档均保留在本机，不提交仓库。

## 五、在已核验的标注上比较两个检测器

```powershell
python -B -X utf8 tools/evaluate_person.py ../TideWatch-Training/person-v1 --split val
```

先核验整份清单，再比较 S 与 M。按置信度由高到低对每张图做一对一匹配（置信度 ≥ 0.30，IoU ≥ 0.50）。precision / recall 按全体框计算，count_mae 是按图平均的绝对人数误差，median_ms 是含切片和去重的单图推理耗时中位数，不含文件解码和模型加载。这不是 COCO mAP。

本次 12 张验证图、18 个已标注人框的流程检查：S 命中 15 个、误检 3 个、漏检 3 个；M 命中 14 个、误检 2 个、漏检 4 个。两者每图平均绝对计数误差均为 0.3333 人。小样本不用于宣称哪个模型更准。固定模型和阈值后，才应在独立机位数据上运行 --split test；不要把测试集用于反复调参。
