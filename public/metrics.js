/**
 * Same fixed camera, same field of view, ordered frames at a known interval.
 * These are estimates from detections, not an identification or a turnstile.
 * A missed detection breaks a link. Occlusion, sparse sampling and crossings
 * inside dense groups can all cause under- or over-counting.
 */
const EPS = 1e-9;
const pointOK = p => Array.isArray(p) && p.length === 2 &&
  p.every(v => Number.isFinite(v) && v >= 0 && v <= 1);
const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= EPS;
const cross = (a, b, p) =>
  (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const sign = n => Math.abs(n) <= EPS ? 0 : Math.sign(n);
const between = (v, a, b) => v >= Math.min(a, b) - EPS && v <= Math.max(a, b) + EPS;
const onSegment = (a, b, p) => !sign(cross(a, b, p)) &&
  between(p[0], a[0], b[0]) && between(p[1], a[1], b[1]);
const openRing = poly => same(poly[0], poly.at(-1)) ? poly.slice(0, -1) : poly;

function intersect(a, b, c, d) {
  return onSegment(a,b,c) || onSegment(a,b,d) || onSegment(c,d,a) || onSegment(c,d,b) ||
    (sign(cross(a,b,c)) * sign(cross(a,b,d)) < 0 &&
     sign(cross(c,d,a)) * sign(cross(c,d,b)) < 0);
}

/** A simple normalized ring, clockwise or counterclockwise; closing point optional. */
export function validPolygon(poly) {
  if (!Array.isArray(poly) || poly.length < 3 || !poly.every(pointOK)) return false;
  const ring = openRing(poly), n = ring.length;
  if (n < 3) return false;
  let twiceArea = 0;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], c = ring[(i + 2) % n];
    // A straight run is fine; backtracking along the same edge is not.
    if (same(a,b) || onSegment(a,b,c) || onSegment(b,c,a)) return false;
    twiceArea += a[0] * b[1] - a[1] * b[0];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (intersect(a,b,ring[j],ring[(j + 1) % n])) return false;
    }
  }
  return Math.abs(twiceArea) > EPS;
}

function inside(poly, p) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i];
    if (onSegment(a,b,p)) return true;
    if ((a[1] > p[1]) !== (b[1] > p[1]) &&
        p[0] < a[0] + (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1])) hit = !hit;
  }
  return hit;
}

function samples(frame, index) {
  const {width, height, boxes} = frame ?? {};
  if (![width, height].every(n => Number.isFinite(n) && n > 0) || !Array.isArray(boxes))
    throw new RangeError('第 ' + (index + 1) + ' 张图缺少有效尺寸或检测结果。');
  return boxes.map((box, i) => {
    if (!Array.isArray(box) || box.length < 4 || !box.slice(0,4).every(Number.isFinite) ||
        box[0] < 0 || box[1] < 0 || box[2] > width || box[3] > height ||
        box[0] >= box[2] || box[1] >= box[3])
      throw new RangeError('第 ' + (index + 1) + ' 张图的第 ' + (i + 1) + ' 个框坐标无效。');
    const [x1,y1,x2,y2] = box;
    // Bounding box bottom centre approximates the point touching the ground.
    return {p: [(x1 + x2) / (2 * width), y2 / height],
      width: (x2-x1) / width, height: (y2-y1) / height};
  });
}

// Anonymous, one-to-one adjacent matches. A size gate and a short reach limit
// chance matches. A one-step velocity helps separate opposing flows. Ignore
// near-ties instead of guessing at correspondence in a crowded patch.
function pair(previous, current) {
  const best = [], reverse = [];
  function offer(list, i, j, cost) {
    const item = list[i];
    if (!item || cost < item.cost) list[i] = {j, cost, runnerUp: item?.cost ?? Infinity};
    else if (cost < item.runnerUp) item.runnerUp = cost;
  }
  for (let i = 0; i < previous.length; i++) {
    const a = previous[i];
    for (let j = 0; j < current.length; j++) {
      const b = current[j], dx = b.p[0]-a.p[0], dy = b.p[1]-a.p[1];
      const reach = Math.min(.22, Math.max(.09, .625*(a.height+b.height), .8*(a.width+b.width)));
      if (dx*dx + dy*dy > reach*reach + EPS) continue;
      const rh = b.height/a.height, rw = b.width/a.width;
      if (rh < .5 || rh > 2 || rw < .4 || rw > 2.5) continue;
      const error = Math.hypot(dx - .8*(a.vx ?? 0), dy - .8*(a.vy ?? 0));
      const cost = .7*error + .3*Math.hypot(dx,dy) +
        .15*reach*(Math.abs(Math.log(rh)) + Math.abs(Math.log(rw)));
      offer(best,i,j,cost); offer(reverse,j,i,cost);
    }
  }
  const clear = x => x.runnerUp - x.cost > Math.max(EPS, x.cost * .075);
  return current.map((_, j) => {
    const candidate = reverse[j];
    if (!candidate || !clear(candidate)) return null;
    const other = best[candidate.j];
    return other.j === j && clear(other) ? previous[candidate.j] : null;
  });
}

// The sign is in image coordinates (+y down): A→B left to right means
// top to bottom is "in". Swapping endpoints swaps the two directions.
function countCrossing(a, b, gate, length, crossings) {
  const [start,end] = gate;
  b.distance = cross(start,end,b.p) / length;
  const side = sign(b.distance), distance = Math.abs(b.distance);
  const band = Math.min(.018, Math.max(.008, b.height*.06));
  if (a) {
    b.vx = b.p[0] - a.p[0]; b.vy = b.p[1] - a.p[1];
    b.stable = a.stable; b.anchor = a.anchor; b.armed = a.armed;
    b.passage = a.passage;
    // Test the real sampled segments, not a chord between distant stable
    // positions. A detour around a gate endpoint must never count.
    if (side === a.stable) b.passage = null;
    else if (a.stable && sign(a.distance) !== side) {
      const finite = intersect(a.p,b.p,start,end);
      b.passage = finite && (sign(a.distance) || a.passage) ? {from:a.p, to:b.p} : null;
    }
  }
  if (distance <= band) return;
  if (b.stable && b.stable !== side) {
    if (b.armed && b.passage) {
      const edge = intersect(b.anchor,b.p,start,end) ? {from:b.anchor, to:b.p} : b.passage;
      crossings.push({...edge, dir:side > 0 ? 'in' : 'out'});
    }
    b.armed = false;
  }
  // First stable observation arms the link. After a crossing, a wider
  // release band suppresses small back-and-forth jitter at the boundary.
  if (!b.stable || distance >= 2.5*band) b.armed = true;
  b.stable = side; b.anchor = b.p; b.passage = null;
}

const WINDOW = 12;
// Median pairwise slope (Theil–Sen), damped toward a plateau. Even for a
// one-second sampling interval we never extrapolate more than one observed
// span or one observed range. A scenario trend, not a calibrated forecast.
function forecast(values, seconds) {
  const n = values.length;
  if (n < 3) return null;
  const slopes = [];
  for (let j=1; j<n; j++) for (let i=0; i<j; i++)
    slopes.push((values[j]-values[i]) / (j-i));
  slopes.sort((a,b) => a-b);
  const mid = slopes.length >> 1;
  const slope = (slopes[mid] + slopes[(slopes.length-1) >> 1]) / 2;
  const range = Math.max(...values) - Math.min(...values);
  const span = (n-1)*seconds;
  return Array.from({length:10}, (_, i) => {
    const change = slope * (n-1) * -Math.expm1(-60*(i+1)/span);
    return Math.max(0, Math.round(values.at(-1) + Math.min(range, Math.max(-range, change))));
  });
}

/**
 * Input: detector boxes in ORIGINAL PIXELS, polygons and gate in [0,1].
 * Regions are independent (overlaps and shared edges count in each).
 * Output: indices into original boxes; per-step crossings; cumulative in/out
 * from frame two; one 10-minute series per region, null until three frames.
 */
export function analyze(frames, zones, gate, seconds, thresholds) {
  if (!Array.isArray(frames) || !Array.isArray(zones)) throw new TypeError('需要图片和区域列表。');
  if (!(Number.isFinite(seconds) && seconds > 0)) throw new RangeError('拍摄间隔必须大于 0 秒。');
  if (!Array.isArray(thresholds) || thresholds.length !== 3 ||
      !thresholds.every((v,i) => Number.isFinite(v) && v > (i ? thresholds[i-1] : 0)))
    throw new RangeError('密度阈值须满足 0 < 黄线 < 橙线 < 红线。');
  const regions = zones.map((z,i) => {
    if (!validPolygon(z?.poly)) throw new RangeError('区域 ' + (i+1) + ' 的多边形无效或存在交叉。');
    if (!(Number.isFinite(z.area) && z.area > 0)) throw new RangeError('区域 ' + (i+1) + ' 的实际面积必须大于 0。');
    return {poly:openRing(z.poly), area:z.area};
  });
  const enabled = gate != null && !(Array.isArray(gate) && gate.length === 0);
  if (enabled && (!Array.isArray(gate) || gate.length !== 2 ||
      !gate.every(pointOK) || same(gate[0],gate[1]))) throw new RangeError('请设置两个不同的出入口端点。');
  const length = enabled && Math.hypot(gate[1][0]-gate[0][0],gate[1][1]-gate[0][1]);
  let previous = [], incoming = 0, outgoing = 0;
  const results = frames.map((frame, i) => {
    const current = samples(frame,i);
    const counts = regions.map(({poly,area}) => {
      const indices = [];
      current.forEach(({p},j) => { if (inside(poly,p)) indices.push(j); });
      const count = indices.length, density = count / area;
      const level = thresholds.filter(t => density >= t).length;
      return {count,density,level,indices};
    });
    const crossings = [];
    if (enabled) {
      const mates = pair(previous,current);
      current.forEach((b,j) => countCrossing(mates[j],b,gate,length,crossings));
      for (const c of crossings) if (c.dir === 'in') incoming++; else outgoing++;
      previous = current;
    }
    return {total:current.length, zones:counts, crossings,
      inCount:enabled && i > 0 ? incoming : null, outCount:enabled && i > 0 ? outgoing : null};
  });
  const recent = results.slice(-WINDOW);
  const forecasts = regions.map((_, i) => forecast(recent.map(f => f.zones[i].count),seconds));
  return {frames:results, forecasts, forecastInfo:{
    samples:recent.length, spanSeconds:Math.max(0,recent.length-1)*seconds,
    note:'至少 3 张同机位等间隔图片，取最近 12 张计数的中位斜率，按观测时长衰减；长时预测仅供趋势参考。'
  }};
}
