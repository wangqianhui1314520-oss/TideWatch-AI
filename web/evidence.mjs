import {levels,zoneCode} from './logic.mjs'

const views={heat:'热力图',boxes:'检测框',raw:'原图',zones:'风险分区',compare:'原图与热力图对比'}
const evidence=['current','peak','first','trend','before','summary']
const intents=[...evidence,...Object.keys(views),'report','help','other']
const code=s=>typeof s==='string'&&/^[A-F]$/.test(s)?s:''
const status=(v,z)=>v.quality?'待核查':z.eta?'趋势提醒':levels[z.level]
const change=n=>n===0?'持平':(n>0?'增加 ':'减少 ')+Math.abs(n)+' 人'
const timed=v=>v.t+'s'

// 峰值与回放柱一致（并列取最早）；触线与趋势标记排除画质异常点。
function events(rows,k){
  const area=v=>k<0?v.top:v.rows[k]
  const count=v=>k<0?v.total:area(v).n
  const crossed=v=>!v.quality&&area(v).level>=2
  const peak=rows.reduce((p,v,i)=>count(v)>count(rows[p])?i:p,0)
  const first=rows.findIndex(crossed)
  const trend=rows.findIndex(v=>!v.quality&&area(v).eta)
  return {area,count,crossed,peak,first,trend}
}

// 白名单重建摘要，不复制素材、帧、分区对象或自由文本（含画质提示）。
export function snapshot({doc,config,rows,idx,view}){
  const v=rows[idx], {peak,first,trend,crossed}=events(rows,-1)
  const num=n=>Number.isFinite(n)?n:null
  const brief=i=>{
    const a=rows[i]
    if(!a)return null
    return {秒:num(a.t),全图人数:num(a.total),画质待核查:!!a.quality,
      重点区:zoneCode(a.top.k),各区人数:Object.fromEntries(a.rows.map(z=>[zoneCode(z.k),num(z.n)]))}
  }
  return {
    模型:config.mode==='density'?'密度估算 DM-Count':'行人检测 YOLOX-S',
    类型:doc.kind==='photo'?'单图':doc.kind==='series'?'时序图组':'视频采样',
    视图:Object.hasOwn(views,view)?views[view]:'',采样点数:rows.length,
    画质待核查点数:rows.filter(a=>a.quality).length,有效触线点数:rows.filter(crossed).length,
    当前:brief(idx),前一点:brief(idx-1),
    当前分区:Object.fromEntries(v.rows.map(z=>[zoneCode(z.k),{
      人数:num(z.n),预警线:num(z.limit),级别:status(v,z),预计触线剩余秒:num(z.eta)
    }])),
    全图峰值:rows.length>1?brief(peak):null,首次触线:rows.length>1?brief(first):null,
    首次趋势提醒:trend<0?null:{...brief(trend),预计触线剩余秒:num(rows[trend].top.eta)}
  }
}

const normalize=s=>String(s??'').normalize('NFKC').toUpperCase().replace(/[\s，,。？?!！]/g,'')
function requestedZone(q,zones){
  const id=q.match(/(?:^|[^A-Z])([A-F])(?=$|[^A-Z0-9])/)
  if(id)return id[1]
  const ordinal=q.match(/第([一二三四五六1-6])个?(?:分区|区)/)
  if(ordinal)return zoneCode((Number(ordinal[1])||' 一二三四五六'.indexOf(ordinal[1]))-1)
  const match=zones.map(z=>({k:z.k,name:normalize(z.name)}))
    .filter(z=>z.name.length>=2&&q.includes(z.name)).sort((a,b)=>b.name.length-a.name.length)[0]
  return match?zoneCode(match.k):''
}

const peakWords=/峰值|高峰|峰顶|顶峰|人(?:数|流量?|群)?最[多高大]|最[大高](?:人数|客流)|客流(?:量)?最[高大多]|最[高多](?:有|是)?多少人|最(?:拥挤|挤|密集)/
const firstWords=/触线|超线|越线|过线|超标|超限|超出|超员|超载|警报|告警|报警|预警|达到阈值/
const mostPeople=/哪(?:个|一|些)?(?:分?区|地方|里|儿|一块)|哪个位置|最(?:拥挤|挤|密集)的(?:是哪个)?区/
const recent=/当前|现在|此刻|目前|最近|这一帧|这会|眼下|还[有需]多久|多久后/
const previousPoint=/上(?:一|个|一个)?(?:帧|张|点|采样|时刻|画面)|前一(?:个)?(?:采样)?(?:帧|张|点|时刻|画面)|之前|此前|再往前|往前一|那以前|触线前|峰值前/
const switchWords=/热力|热图|热度图|密度图|检测框|行人框|识别框|原图|对比|报告|报表/

function localIntent(q,zone,previous){
  if(/(?:如何|怎么)(?:设置|调整|配置|改|导入|使用|算|计算|判断|划分)|原理|不等于|加起来|总和|真的|什么意思|什么模型|不要|别切|取消/.test(q))return ''
  if(switchWords.test(q)&&/为什么|为何|怎么|如何|什么|区别|是否|代表|说明|解读|解释|包含|哪些|能打印吗/.test(q))return ''
  if(/帮助|能做什么|能干什么|可以问|功能介绍|怎么用|^HELP$/.test(q))return 'help'
  if(/报告|报表/.test(q))return 'report'
  if(previousPoint.test(q))return 'before'
  if(/趋势|变化|走势|增长|上升|下降|涨了|降了|预测|提前|还[有需]多久|多久后|预计/.test(q))return 'trend'
  if(firstWords.test(q)&&/首|最早|第一次|什么时候|何时|几秒|哪(?:个|一)?(?:帧|秒|时|采样)|时间|时刻|在哪|开始|定位|跳到|有过|过吗|整段/.test(q))return 'first'
  if(peakWords.test(q))return mostPeople.test(q)&&!/(峰值|何时|什么时候|哪一?帧|几秒)/.test(q)?'current':'peak'
  if(/^(?:首次|第一次|最早)(?:呢|在哪|是什么时候)?$/.test(q))return 'first'
  if(/总结|概览|概况|综述|摘要|复盘|回顾|小结|汇总|整体情况|整段|分析.*(?:视频|图组|素材|片段)/.test(q))return 'summary'
  if(/对比(?:视图|模式|图)|原图.*热|热.*原图|^(?:帮我|请)?(?:切换?[到回]?|打开|看看?|显示)?对比(?:一下)?$/.test(q))return 'compare'
  if(/热力|热图|热度图|密度图/.test(q))return 'heat'
  if(/检测框|行人框|识别框|人框|框选/.test(q))return 'boxes'
  if(/原图|原画面|原始(?:画面|图像)|去掉叠加/.test(q))return 'raw'
  if(/^(?:帮我|请)?(?:切换?[到回]?|回到|打开|显示|查看|看看?)?(?:风险|预警)?分区(?:视图|图|模式)?$/.test(q))return 'zones'
  if(zone&&/^(?:那|那么|换成)?[A-F](?:分?区|区域)?(?:呢|怎么样)?$/.test(q))
    return evidence.includes(previous?.intent)?previous.intent:'current'
  if(zone&&/看看?|情况|如何|怎么样|呢$/.test(q))return 'current'
  if(/多少人|几个人|有几人|人数|人多吗|客流量|人流量|挤吗|拥挤|哪个区|哪一区|各区|各分区|什么情况|风险|触线|超线|超标|预警|报警|告警|阈值|警戒线|重点关注|最危险|研判依据|画质|(?:还差|超出)多少/.test(q))return 'current'
  if(/(?:现在|当前|此刻|这一帧|这张图|客流|人流)(?:情况|人流|客流)?(?:如何|怎么样|呢)?$/.test(q))return 'current'
  if(previous&&/^(为什么|为何|依据呢|原因呢|怎么看出来的)$/.test(q))return 'current'
  return ''
}

function describe(v,z){
  const area=zoneCode(z.k)+' 区约 '+z.n+' 人，预警线 '+z.limit+' 人'
  if(v.quality)return area+'，画质待核查，请先核对原图。'
  const gap=z.n-z.limit
  const distance=gap===0?'刚好触线':gap>0?'超出 '+gap+' 人':'还差 '+(-gap)+' 人'
  const estimate=z.eta?'；若近期增速持续，预计约 '+z.eta+' 秒后触线':''
  return area+'（约 '+Math.round(100*z.ratio)+'%），'+distance+'，'+status(v,z)+estimate+'。'
}

export function analyze(ctx,question,plan=null,previous=null){
  const {doc,rows,idx}=ctx, current=rows[idx], q=normalize(question)
  const selected=requestedZone(q,current.rows)
  const local=localIntent(q,selected,previous)
  const intent=local||(intents.includes(plan?.intent)?plan.intent:'other')
  const follow=intent==='before'||/它|该区|这个区|那[个一]?区|^(那|为什么|为何|还有|还差|超出|首次呢|第一次呢)/.test(q)
  const zone=selected||(!local&&code(plan?.zone))||(follow&&!/全图|全场|总人/.test(q)&&code(previous?.zone))||''
  const k=zone?zone.charCodeAt(0)-65:-1, links=[]
  const result=(answer,view='')=>({intent,zone,answer,links,view})
  if(intent==='other')return result('')
  if(intent==='help')return result('可以问“哪个区域最拥挤”“B 区什么时候触线”，或说“定位峰值”“看上一帧”“切热力图”“打开报告”。')
  if(intent==='report')return result('打开当前采样画面的分析报告预览，供你核对。')
  if(Object.hasOwn(views,intent)){
    const note=intent==='heat'||intent==='compare'?'热度仅表示这张画面内的相对分布。':
      intent==='boxes'&&ctx.config.mode==='density'?'当前人数仍按密度估算，不是检测框数。':''
    return result('切换到'+views[intent]+'。'+note,intent)
  }
  if(k>=current.rows.length)return result('当前没有 '+zone+' 区。可查看 '+current.rows.map(z=>zoneCode(z.k)).join('、')+' 区。')

  const {area,count,peak,first,trend,crossed}=events(rows,k)
  const single=rows.length===1, scope=zone?zone+' 区':'全图'
  const link=(i,label)=>{
    if(!single&&rows[i]&&!links.some(x=>x.idx===i))links.push({idx:i,label:label+' · '+timed(rows[i])})
  }
  const sample=single?(doc.kind==='photo'?'单图':'仅一个采样点'):timed(current)
  const detail=v=>describe(v,area(v))
  const bad=rows.filter(v=>v.quality).length
  const omitted=bad?'有 '+bad+' 个画质待核查点未参与触线和趋势判断。':''
  const headline=sample+'，'+(zone?'':'全图约 '+current.total+' 人。')+detail(current)
  if(intent==='current'||single){
    if(single&&['first','peak','trend','before'].includes(intent))
      return result(headline+'只有一个采样点，时序变化、首次触线时间和峰值均需多个采样点判断。')
    if(!zone&&mostPeople.test(q)&&peakWords.test(q)){
      const most=current.rows.reduce((a,b)=>a.n>=b.n?a:b)
      return result('按分区估算人数比较，'+describe(current,most)+
        (most.k===current.top.k||current.quality?'':'按预警级别及占比，优先关注 '+zoneCode(current.top.k)+' 区。'))
    }
    if(!zone&&/各|每个|分别|哪些|全部/.test(q))
      return result(sample+'，全图约 '+current.total+' 人。'+current.rows.map(z=>describe(current,z)).join(''))
    return result(headline+(!current.quality&&current.total===0?'零估算值不代表现场无人。':''))
  }
  const noFirst=bad===rows.length?'全部采样点画质待核查，暂不判断是否触线。':
    (zone?scope:'各区')+'在有效采样点中未见触线。'+omitted
  if(intent==='before'){
    const base=/峰值|高峰/.test(q)?peak:/趋势提醒/.test(q)?trend:
      /(?:首次|第一次|最早).*(?:触线|超线|预警|报警)|(?:触线|预警|报警)(?:之)?前/.test(q)?first:idx
    if(base<0)return result(/趋势/.test(q)?'没有可定位的趋势提醒。'+omitted:noFirst)
    if(!base)return result('已是首个采样点（'+timed(rows[0])+'），没有更早的采样画面。')
    const a=rows[base-1], b=rows[base]
    link(base-1,'前一采样点');link(base,'对照点')
    const delta=a.quality||b.quality?'两点中有画质待核查的画面，暂不比较增减。':
      '到 '+timed(b)+'，'+scope+'人数'+change(count(b)-count(a))+'。'
    return result('前一采样点 '+timed(a)+'，'+(zone?'':'全图约 '+a.total+' 人。')+detail(a)+delta)
  }
  const p=rows[peak], f=rows[first], t=rows[trend]
  const maxText=scope+'采样峰值约 '+count(p)+' 人，出现在 '+timed(p)+'。'
  if(intent==='peak'){
    link(peak,'峰值')
    return result(maxText+detail(p))
  }
  if(intent==='first'){
    if(!f)return result(noFirst)
    link(first,'首次触线');link(first-1,'触线前')
    return result('首次观测到触线是在 '+timed(f)+'。'+detail(f)+omitted)
  }
  if(intent==='trend'){
    if(recent.test(q)){
      const a=rows[idx-1]
      if(!a||a.quality||current.quality)return result(headline+'缺少相邻的有效采样点，暂不判断增减。')
      return result(headline+'较前一采样点（'+timed(a)+'），'+scope+'人数'+change(count(current)-count(a))+'。')
    }
    const valid=rows.filter(v=>!v.quality)
    if(valid.length<2)return result('有效采样点不足两个，暂不判断变化趋势。'+omitted)
    const a=valid[0], b=valid.at(-1)
    const span=scope+'从 '+timed(a)+' 的约 '+count(a)+' 人变为 '+timed(b)+' 的约 '+count(b)+' 人。'
    if(!t)return result(span+'未出现符合条件的趋势提醒。'+omitted)
    link(trend,'趋势提醒')
    const z=area(t)
    const hit=rows.findIndex((v,i)=>i>trend&&!v.quality&&v.rows[z.k].level>=2)
    link(hit,'后续触线')
    return result(span+'首次趋势提醒在 '+timed(t)+'。'+detail(t)+
      (hit<0?'该区后续有效采样未见触线。':'该区随后在 '+timed(rows[hit])+' 观测到触线，相隔 '+Number((rows[hit].t-t.t).toFixed(3))+' 秒。'))
  }
  link(peak,'峰值');link(first,'首次触线');link(trend,'趋势提醒')
  return result('共 '+rows.length+' 个采样点，'+maxText+(p.quality?'峰值画质待核查。':'')+
    (t?timed(t)+' 首次出现趋势提醒。':'')+
    (f?timed(f)+' 首次触线，'+detail(f)+'共 '+rows.filter(crossed).length+' 个有效采样点触线。'+omitted:noFirst))
}
