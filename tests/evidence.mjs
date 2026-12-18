import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {defaults,series} from '../web/logic.mjs'
import {events,snapshot,overview,detectorName} from '../web/evidence.mjs'

function sample(id){
  const doc=JSON.parse(readFileSync(new URL('../samples/'+id+'.json',import.meta.url),'utf8'))
  return series(doc.frames,doc.mode,defaults(doc.key,doc))
}
const street=sample('street'),walk=sample('walk')

// 全图事件与回放柱、报告一致。趋势到后续触线使用同一个分区。
const all=events(walk)
assert.equal(all.first,14)
assert.equal(all.peak,24)
assert.equal(all.trend,9)
assert.equal(all.hit,14)
assert.equal(all.gap,3.4)
assert.equal(all.count(walk[all.peak]),395)
assert.equal(all.area(walk[all.first]).n,111)
assert.equal(walk[all.first].t,9.6)
assert.equal(snapshot(walk,all.first-1,all).count,303)
const current=snapshot(walk,all.first,all)
assert.equal(current.status,'橙色预警')
assert.equal(current.count,325)
assert.equal(current.delta,22)
assert.equal(snapshot(walk,0,all).delta,null)
assert.equal(snapshot(walk,all.trend,all).status,'趋势提醒')
assert.match(overview(walk),/30 个采样点.*395 人.*16\.467 秒.*6\.2 秒.*3\.4 秒.*9\.6 秒.*A 区约 111 人.*110 人/)

// 切换范围后按对应分区统计增量和峰值，未触线时没有跳转点。
const a=events(walk,0),b=events(walk,1),c=events(walk,2)
assert.equal(snapshot(walk,14,a).delta,20)
assert.equal(b.first,18)
assert.equal(b.peak,19)
assert.equal(b.count(walk[b.peak]),100)
assert.equal(snapshot(walk,18,b).delta,3)
assert.equal(b.hit,18)
assert.equal(c.first,-1)
assert.equal(c.hit,-1)
assert.equal(c.gap,null)
assert.equal(snapshot(street,0,events(street)).count,117)
assert.deepEqual(street[0].rows.map((_,i)=>snapshot(street,0,events(street,i)).count),[44,37,17])
assert.match(overview(street),/仅一个采样点/)

// 异常画面保留峰值标注，不参与预警，异常点相邻不比较增减。
function fake(values,bad=[]){
  const frames=values.map((n,t)=>({t,q:bad.includes(t)?'过暗':'',grid:[[n]]}))
  return series(frames,'density',defaults('test'))
}
const poor=fake([150,90,100,100],[0]),f=events(poor)
assert.equal(f.peak,0)
assert.equal(f.first,2)
assert.equal(f.crossings,2)
assert.equal(f.bad,1)
assert.equal(snapshot(poor,0,f).status,'待核查')
assert.equal(snapshot(poor,1,f).delta,null)
assert.equal(snapshot(poor,2,f).delta,10)
assert.match(overview(poor),/150 人.*画质待核查.*2 秒首次触线/)
assert.equal(events(fake([90,95,95])).peak,1)
assert.equal(events(fake([0,0,0])).first,-1)
const dark=fake([100,125],[0,1])
assert.equal(events(dark).first,-1)
assert.match(overview(dark),/2 个采样点画质待核查/)
assert.doesNotMatch(overview(dark),/未见触线/)
assert.equal(detectorName(),'YOLOX-S')
assert.equal(detectorName('s'),'YOLOX-S')
assert.equal(detectorName('m'),'YOLOX-M')
console.log('PASS evidence: timeline / filters / snapshot / report / quality / detectors')
