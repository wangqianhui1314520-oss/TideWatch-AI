import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {defaults,series} from '../web/logic.mjs'
import {analyze,snapshot} from '../web/evidence.mjs'

function context(doc,zones=defaults(doc.key,doc),idx=0){
  const config={mode:doc.mode,zones,reviews:{private:{memo:'保密复核记录'}}}
  return {doc,config,idx,view:'zones',rows:series(doc.frames,config.mode,zones)}
}
const sample=id=>context(JSON.parse(readFileSync(new URL('../samples/'+id+'.json',import.meta.url),'utf8')))
const street=sample('street'), walk=sample('walk')
const ask=(q,idx=0,previous=null)=>analyze({...walk,idx},q,null,previous)
const indices=r=>r.links.map(x=>x.idx)

// 样例与工作台的时间轴、模型及分区口径一致。
const first=ask('第一次触线在哪？')
assert.equal(first.intent,'first')
assert.deepEqual(indices(first),[14,13])
assert.match(first.answer,/9\.6s.*A 区.*111.*110.*橙色预警/)
assert.match(ask('为什么会报警？',14).answer,/超出 1 人/)
assert.match(ask('现在有多少人？',14).answer,/全图约 325 人/)
assert.deepEqual(indices(ask('什么时候人最多？')),[24])
assert.match(ask('带我去高峰').answer,/395.*16\.467s/)
assert.deepEqual(indices(ask('帮我分析这段视频')),[24,14,9])
assert.deepEqual(indices(ask('趋势提醒在哪？')),[9,14])
assert.match(ask('A区的趋势如何').answer,/6\.2s.*3\.4 秒/)
assert.match(ask('现在人数有什么变化？',14).answer,/增加 22 人/)
assert.match(ask('看一下之前的情况',14,first).answer,/8\.933s.*303/)
assert.deepEqual(indices(ask('峰值前一帧')),[23,24])
assert.deepEqual(indices(ask('首次触线前一帧')),[13,14])
assert.deepEqual(indices(ask('前一个采样点？')),[])
const b=ask('那ｂ区呢？',14,first)
assert.equal(b.zone,'B')
assert.equal(b.links[0].idx,18)
assert.match(ask('上一帧呢？',18,b).answer,/B 区约 82 人.*增加 3 人/)
assert.equal(ask('西侧路口的峰值').links[0].idx,19)
assert.equal(ask('第二个区域首次预警').links[0].idx,18)
assert.match(ask('C 区首次超线').answer,/未见触线/)
assert.deepEqual(indices(ask('C 区首次超线')),[])
assert.match(ask('F区多少人').answer,/没有 F 区/)
assert.match(analyze(street,'哪个区域最拥挤').answer,/A 区约 44 人/)
assert.match(analyze(street,'各区人数').answer,/117.*44.*37.*17/)
for(const q of ['首次触线','峰值','趋势','上一个采样点']){
  const r=analyze(street,q)
  assert.match(r.answer,/单图.*只有一个采样点/)
  assert.deepEqual(r.links,[])
}

// 只有识别白名单中的显示动作；本地明确意图优先于提交的计划。
for(const [q,view] of [['切热力图','heat'],['打开行人框','boxes'],['看原图','raw'],
  ['切换回风险分区','zones'],['对比原图和热力图','compare']]){
  const r=ask(q)
  assert.equal(r.view,view)
  assert.deepEqual(r.links,[])
}
const prior=JSON.stringify(street)
assert.match(analyze(street,'导出报告').answer,/预览/)
assert.equal(JSON.stringify(street),prior)
assert.equal(ask('你能做什么').intent,'help')
for(const q of ['这是真的吗','为什么不等于总和','如何设置预警线','你好','删除记录'])
  assert.equal(ask(q).intent,'other')
assert.equal(analyze(walk,'几点人最多',{intent:'heat',zone:'B'}).links[0].idx,24)
assert.equal(analyze(walk,'换个说法',{intent:'peak',zone:'B'}).links[0].idx,19)
assert.equal(analyze(walk,'换个说法',{intent:'delete',zone:'A'}).intent,'other')
assert.equal(analyze(walk,'换个说法',{intent:'__proto__',zone:'XX'}).zone,'')

// 用模拟图组覆盖画质排除、并列峰值、零值、单点与摘要脱敏。
const zones=Array.from({length:6},(_,k)=>({name:'保密分区'+k,limit:100,points:[[0,0],[1,0],[1,1],[0,1]]}))
const fake=(values,bad=[])=>context({name:'保密文件.jpg',source:'保密来源',key:'保密ID',kind:'series',
  mode:'density',frames:values.map((n,t)=>({t,q:bad.includes(t)?'保密备注':'',src:'保密路径',grid:[[n]]}))},zones)
const poor=fake([150,90,100,100],[0])
assert.match(analyze(poor,'当前人数').answer,/画质待核查/)
assert.doesNotMatch(analyze(poor,'当前人数').answer,/红色预警/)
assert.match(analyze(poor,'峰值').answer,/150.*画质待核查/)
assert.equal(analyze(poor,'第一帧触线时间').links[0].idx,2)
assert.match(analyze(poor,'趋势如何').answer,/未出现/)
assert.equal(analyze(fake([90,95,95]),'峰值').links[0].idx,1)
assert.deepEqual(analyze(fake([0,0,0]),'首次触线').links,[])
assert.match(analyze(fake([100,100],[0,1]),'首次触线').answer,/全部采样点画质待核查/)
assert.match(analyze(fake([90]),'趋势').answer,/只有一个采样点/)
const digest=snapshot({...walk,idx:14})
assert.equal(digest.前一点.全图人数,303)
assert.equal(digest.当前分区.A.级别,'橙色预警')
assert.equal(digest.首次趋势提醒.秒,6.2)
assert.equal(digest.首次触线.秒,9.6)
assert.equal(digest.全图峰值.全图人数,395)
assert.equal(snapshot(street).首次触线,null)
assert.equal(snapshot(poor).当前分区.F.级别,'待核查')
for(const ctx of [street,walk,poor,{...fake([70,80,90,100,110]),idx:2,view:'保密视图'}]){
  const payload=JSON.stringify(snapshot(ctx))
  assert.ok(payload.length<=2500)
  assert.doesNotMatch(payload,/保密|街角打卡点|中央过街带|涩谷|黎黄陂|\.jpg|\.png|points|grid|boxes|src|reviews/)
}
console.log('PASS evidence: samples / zones / follow-ups / controls / quality / minimal snapshot')
