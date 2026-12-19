# 静态街景：两处区域的目视复核

本次只核对 [AI 合成街景](../public/samples/street.png) 的两个矩形，**先目视标点，再运行本地检测**。参考点由视觉模型读取原图后估计，未经人工复核，不是人工金标。两个区域的计数都与参考一致，定位则有约 2 像素的平均差异。

| 区域 | 原图矩形（左、上、右、下） | 目视人数 | 检测人数 | 检测减目视 | 匹配点对 | 平均距离 / 最大距离（像素） |
|---|---|---:|---:|---:|---:|---:|
| A 左下近景 | 0, 705, 760, 941 | 9 | 9 | 0 | 9 | 1.96 / 4.33 |
| B 右侧中景 | 1110, 460, 1650, 700 | 13 | 13 | 0 | 13 | 2.04 / 4.48 |

**口径。** 原图 1672 × 941，原点在左上角。以整幅图内可见人框的底边中点归区，包含边界；不把矩形当作裁图边界。A 区有两人被画面底边截断，取可见部分的底中点（y = 941），不推测真实脚部。B 区包含头部被树叶部分遮挡的行人。

**核查。** [标注文件](../tests/roi_manual.json) 在首次运行该图检测之前已固定，SHA-256 为 `efe91302d6b2e7482f329b4c8c9543c38b7499d6b23a31b2e6d19546af07ca4b`。使用 `vision.analyze` 默认精细检测（YOLOX-S，置信度阈值 0.30，NMS IoU 0.48），按 `metrics.js` 分区计数。为检查漏检和多检是否碰巧抵消，各区另按两组点的欧氏距离从小到大进行一次性配对，距离上限预设为 24 像素。两区各自未匹配的参考点和检测点均为 0。

**局限。** 两区事先选择较清晰的前景和中景，非随机样本。未评估画面中心的人群密集处、远景、全图总数或其他场景。像素偏差不是现实空间的测量误差；单张合成图也不能检验跨线、预测或真实场景准确率。

## 复现

从项目根目录在 PowerShell 执行。脚本用原图重新检测，不读取缓存框。传入的面积、阈值和间隔仅用于满足分析接口，本测试不评价密度与预警等级。输出列依次为区域、目视人数、检测人数、人数差、匹配数、平均距离、最大距离。

```powershell
@'
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {analyze} from './public/metrics.js';
const ref = JSON.parse(readFileSync('tests/roi_manual.json', 'utf8'));
const raw = readFileSync(ref.image);
if (createHash('sha256').update(raw).digest('hex') !== ref.sha256) throw Error('image mismatch');
const frame = JSON.parse(execFileSync('runtime/python.exe', ['-I','-B','-X','utf8','vision.py'],
  {input:raw, windowsHide:true, encoding:'utf8'}));
const regions = ref.regions.map(({rect:[x,y,u,v]}) => ({
  area:1, poly:[[x,y],[u,y],[u,v],[x,v]].map(([i,j]) => [i/ref.width,j/ref.height])
}));
const result = analyze([frame],regions,null,10,[.5,1,1.5]).frames[0];
for (const [i,zone] of result.zones.entries()) {
  const {name,points} = ref.regions[i];
  const feet = zone.indices.map(k => {
    const [x1,,x2,y2] = frame.boxes[k];
    return [(x1+x2)/2,y2];
  });
  const pairs = points.flatMap(([x,y],a) => feet.map(([u,v],b) => [Math.hypot(x-u,y-v),a,b]));
  const seenA = new Set(), seenB = new Set(), dist = [];
  for (const [d,a,b] of pairs.sort((a,b) => a[0]-b[0])) {
    if (d>24 || seenA.has(a) || seenB.has(b)) continue;
    seenA.add(a); seenB.add(b); dist.push(d);
  }
  const mean = dist.length ? (dist.reduce((a,b)=>a+b,0)/dist.length).toFixed(2) : '-';
  const max = dist.length ? Math.max(...dist).toFixed(2) : '-';
  console.log(name, points.length, zone.count, zone.count-points.length, dist.length, mean, max);
}
'@ | node --input-type=module
```
