// End-to-end check of the bundled synthetic JPEGs. No precomputed boxes.
// Run from Sentinel: node tests/check_sequence.mjs
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {analyze} from '../public/metrics.js';

const root = new URL('../', import.meta.url);
const truth = JSON.parse(readFileSync(new URL('tests/synth_truth.json', root),'utf8'));
const tracks = Object.values(truth.tracks);
const n = tracks[0].length;
assert.ok(tracks.every(t=>t.length===n));
const detector = `
import sys, json, pathlib, vision
frames = []
for i in range(1, int(sys.argv[1]) + 1):
    p = pathlib.Path("public/samples") / f"seq{i:02d}.jpg"
    frames.append(vision.analyze(p.read_bytes()))
print(json.dumps(frames, allow_nan=False))
`;
const data = JSON.parse(execFileSync(fileURLToPath(new URL('runtime/python.exe',root)),
  ['-I','-B','-X','utf8','-c',detector,String(n)],
  {cwd:fileURLToPath(root),encoding:'utf8',windowsHide:true,timeout:180000}));
const regions = [{name:'入口内侧',poly:truth.roi,area:4}];
const evaluate = gate => analyze(data,regions,gate,truth.intervalSeconds,[.5,1,1.5]);
const result = evaluate(truth.line), reversed = evaluate([...truth.line].reverse());
const entries = result.frames.map(f=>f.inCount), exits = result.frames.map(f=>f.outCount);

console.log(JSON.stringify({
  total: result.frames.map(f=>f.total),
  zone: result.frames.map(f=>f.zones[0].count),
  density: result.frames.map(f=>f.zones[0].density),
  level: result.frames.map(f=>f.zones[0].level),
  inCount: entries, outCount: exits,
  observedSeconds: result.forecastInfo.spanSeconds,
  nextMinutes1to10: result.forecasts[0]
}));

// Independent reference: this fixture has a horizontal gate on the top of
// its rectangular ROI, with all six generated paths between its end points.
const [[left,top],[right],[,bottom]] = truth.roi;
assert.deepEqual(truth.line,[[left,top],[right,top]]);
assert.equal(truth.enter,'increasing-y');
assert.equal(truth.anchor,'bottom-center');
assert.ok(tracks.every(t=>t.every(([x,y])=>x>=left && x<=right && y<bottom)));
let ins=0, outs=0;
for (let i=0;i<n;i++) {
  const f=result.frames[i];
  const expected = tracks.filter(t=>t[i][1]>=top).length;
  assert.equal(data[i].width,truth.width);
  assert.equal(data[i].height,truth.height);
  assert.equal(f.total,tracks.length,'detection count on image '+(i+1));
  assert.equal(f.zones[0].count,expected,'zone occupancy on image '+(i+1));
  assert.equal(f.zones[0].density,expected/regions[0].area);
  if (i) {
    ins+=tracks.filter(t=>t[i-1][1]<top && t[i][1]>=top).length;
    outs+=tracks.filter(t=>t[i-1][1]>=top && t[i][1]<top).length;
  }
  assert.equal(f.inCount,i?ins:null,'entries on image '+(i+1));
  assert.equal(f.outCount,i?outs:null,'exits on image '+(i+1));
  assert.equal(reversed.frames[i].inCount,f.outCount);
  assert.equal(reversed.frames[i].outCount,f.inCount);
}
assert.equal(result.forecasts[0].length,10);
assert.ok(result.forecasts[0].every(v=>Number.isInteger(v) && v>=0));
console.log('PASS: '+n+' synthetic images, detector + ROI + bidirectional gate; forecast shape only');
