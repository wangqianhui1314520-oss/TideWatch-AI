// From Sentinel: node tests/metrics.mjs (older Node: node --experimental-default-type=module tests/metrics.mjs)
import assert from 'node:assert/strict';
import {analyze, validPolygon} from '../public/metrics.js';

const full = [[0,0],[1,0],[1,1],[0,1]];
const ell = [[0,0],[.8,0],[.8,.4],[.4,.4],[.4,.9],[0,.9]];
const zone = {name:'测试区',poly:full,area:4};
const gate = [[.2,.5],[.8,.5]], levels = [.25,.5,.75];
const pointFrame = (pts,width=1200,height=600) => ({width,height,
  boxes:pts.map(([x,y])=>[(x-.025)*width,(y-.2)*height,(x+.025)*width,y*height,.88])});
const run = (frames, line=gate, regions=[zone], interval=60) => analyze(frames,regions,line,interval,levels);
const stream = (ys,x=.5) => ys.map(y=>pointFrame(y===null ? [] : [[x,y]]));
const counts = result => result.frames.map(f=>[f.inCount,f.outCount]);
const series = numbers => numbers.map(n=>pointFrame(Array.from({length:n}, (_,i)=>[(i+1)/(n+1),.65])));
let cases = 0;
function test(name,fn) {
  try { fn(); cases++; }
  catch(error){ console.error('FAIL:',name); throw error; }
}

test('simple, concave, closed, reversed and invalid polygons',()=>{
  for(const p of [full,ell,[...ell,ell[0]],ell.slice().reverse(),[[0,0],[.5,0],[1,0],[.5,1]]])
    assert.equal(validPolygon(p),true,JSON.stringify(p));
  for(const p of [null,[],[[]],full.slice(0,2),[[0,0],[0,1],[0,.4]],[[0,0],[1,1],[0,1],[1,0]],
    [[0,0],[1,0],[.8,0],[1,1],[0,1]],[[0,0],[1,0],[1,1],[.4,0],[0,.5]],
    [[0,0],[1,0],[0,0],[.2,.5]],[[0,0],[1,0],[0,2]],[[0,0],[1,0],[NaN,.5]]])
    assert.equal(validPolygon(p),false,JSON.stringify(p));
});

test('bottom centre in concave and overlapping zones, boundary included, input unchanged',()=>{
  const frame=pointFrame([[.35,.7],[.7,.5],[.8,.4],[.9,.9],[.4,.7]]);
  const before=structuredClone(frame);
  const result=run([frame],gate,[{...zone,poly:ell},zone]);
  assert.deepEqual(result.frames[0].zones[0],{indices:[0,2,4],count:3,density:.75,level:3});
  assert.equal(result.frames[0].zones[1].count,5);
  assert.equal(result.frames[0].total,5);
  assert.deepEqual(counts(result),[[null,null]]);
  assert.deepEqual(result.forecasts,[null,null]);
  assert.deepEqual(before,frame);
});

test('four levels include the exact threshold with no premature rounding',()=>{
  const fs=run(series([0,1,2,3,4])).frames;
  assert.deepEqual(fs.map(f=>f.zones[0].level),[0,1,2,3,3]);
  assert.equal(run(series([1]),null,[{...zone,area:4.00001}]).frames[0].zones[0].level,0);
});

test('oriented finite crossing, reversed gate, return and original pixel sizes',()=>{
  const frames=[pointFrame([[.5,.43]]),pointFrame([[.5,.57]],660,330),pointFrame([[.5,.44]])];
  const r=run(frames);
  assert.deepEqual(counts(r),[[null,null],[1,0],[1,1]]);
  assert.deepEqual(r.frames[1].crossings,[{from:[.5,.43],to:[.5,.57],dir:'in'}]);
  assert.equal(r.frames[2].crossings[0].dir,'out');
  assert.deepEqual(counts(run(frames,gate.slice().reverse())),[[null,null],[0,1],[1,1]]);
});

test('vertical and diagonal gates are oriented by cross product',()=>{
  const frames=[pointFrame([[.57,.5]]),pointFrame([[.43,.5]])];
  for(const g of [[[.5,.2],[.5,.8]],[[.25,.25],[.75,.75]]])
    assert.deepEqual(counts(run(frames,g)),[[null,null],[1,0]]);
});

test('gate ends inclusive but supporting line outside the segment excluded',()=>{
  assert.equal(run(stream([.43,.57],.2)).frames[1].inCount,1);
  assert.equal(run(stream([.43,.57],.801)).frames[1].inCount,0);
  const detour=[[.77,.46],[.84,.497],[.84,.503],[.77,.54]].map(p=>pointFrame([p]));
  assert.equal(run(detour).frames.at(-1).inCount,0);
});

test('hysteresis: touch, pause on line, jitter, re-arm after clearing line',()=>{
  assert.equal(run(stream([.46,.5,.5,.47])).frames.at(-1).inCount,0);
  assert.equal(run(stream([.46,.5,.5,.54])).frames.at(-1).inCount,1);
  assert.equal(run(stream([.5,.54])).frames.at(-1).inCount,0);
  assert.equal(run(stream([.47,.503,.494,.509,.497])).frames.at(-1).inCount,0);
  const result=run(stream([.46,.52,.48,.52,.47,.46,.56,.44]));
  assert.deepEqual(counts(result).slice(1),[[1,0],[1,0],[1,0],[1,0],[1,0],[2,0],[2,1]]);
});

test('no assumed crossing across dropped observations, long jump or ambiguous match',()=>{
  assert.equal(run(stream([.45,null,.55])).frames.at(-1).inCount,0);
  assert.equal(run(stream([.34,.66])).frames[1].inCount,0);
  const pair=[pointFrame([[.4,.42],[.6,.42]]),pointFrame([[.5,.58]])];
  assert.equal(run(pair).frames[1].inCount,0);
  const split=[pointFrame([[.45,.46]]),pointFrame([[.45,.54],[.54,.56]])];
  assert.equal(run(split).frames[1].inCount,1);
});

test('opposing flows, shuffled detection order',()=>{
  const frames=[pointFrame([[.35,.45],[.65,.54]]),pointFrame([[.65,.46],[.35,.55]])];
  assert.deepEqual(counts(run(frames)),[[null,null],[1,1]]);
});

test('no gate, no regions, no frames, missing or failed data',()=>{
  const r=run([],null);
  assert.deepEqual(r.frames,[]);
  assert.deepEqual(r.forecasts,[null]);
  for (const g of [[],null,undefined]) {
    const a=analyze(stream([.45,.55]),[],g,2,levels);
    assert.deepEqual(counts(a),[[null,null],[null,null]]);
    assert.deepEqual(a.forecasts,[]);
  }
  assert.throws(()=>run([{width:640,height:480,boxes:null}]),RangeError);
  assert.throws(()=>run([{width:640,height:480,boxes:[[10,10,5,25]]}]),RangeError);
  assert.throws(()=>run([],[[.5,.5],[.5,.5]]),RangeError);
  assert.throws(()=>run([],gate,[{...zone,area:0}]),RangeError);
  assert.throws(()=>run([],gate,[{...zone,poly:[[0,0]]}]),RangeError);
  assert.throws(()=>run([],gate,[],0),RangeError);
  assert.throws(()=>analyze([],[],null,1,[1,1,2]),RangeError);
});

test('forecast requires three frames and is one series per region',()=>{
  assert.deepEqual(run(series([1,2])).forecasts,[null]);
  const r=run(series([2,2,2]),null,[zone,{...zone,poly:[[0,0],[.2,0],[.2,1],[0,1]]}]);
  assert.deepEqual(r.forecasts,[Array(10).fill(2),Array(10).fill(0)]);
});

test('damped forecasts use real sampling interval, bounded window, no negatives',()=>{
  const trend=s=>run(series([1,2,3]),gate,[zone],s).forecasts[0];
  const up=trend(60);
  assert.equal(up.length,10);
  assert.ok(up[0]>3 && up.at(-1)>up[0]);
  assert.ok(trend(1).every(v=>Number.isInteger(v) && v<=5));
  assert.ok(trend(1)[0]>trend(600)[0]);
  assert.ok(run(series([5,3,1])).forecasts[0].every(v=>v>=0));
  const r=run(series([5,4,3,...Array(12).fill(1)]));
  assert.deepEqual(r.forecasts[0],Array(10).fill(1));
  assert.equal(r.forecastInfo.spanSeconds,660);
});

console.log('PASS: '+cases+' metrics cases');
