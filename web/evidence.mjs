import {levels,zoneCode} from './logic.mjs'

export const detectorName=variant=>variant==='m'?'YOLOX-M':'YOLOX-S'

// -1 表示全图。峰值与时间轴一致，并列取最早；画质异常点不参与触线和趋势判断。
export function events(rows,k=-1){
  const area=v=>k<0?v.top:v.rows[k]
  const count=v=>k<0?v.total:area(v).n
  const crossed=v=>!v.quality&&area(v).level>=2
  const peak=rows.reduce((p,v,i)=>count(v)>count(rows[p])?i:p,0)
  const first=rows.findIndex(crossed)
  const trend=rows.findIndex(v=>!v.quality&&area(v).eta)
  const hit=trend<0?-1:rows.findIndex((v,i)=>i>trend&&!v.quality&&v.rows[area(rows[trend]).k].level>=2)
  const gap=hit<0?null:Number((rows[hit].t-rows[trend].t).toFixed(3))
  const bad=rows.filter(v=>v.quality).length
  return {area,count,peak,first,trend,hit,gap,bad,crossings:rows.filter(crossed).length}
}

// 对照前一采样点，始终使用同一个计数范围，不跨分区比较。
export function snapshot(rows,idx,filter){
  const v=rows[idx],z=filter.area(v),prev=rows[idx-1]
  const count=filter.count(v)
  const status=v.quality?'待核查':z.eta?'趋势提醒':levels[z.level]
  const delta=!prev||prev.quality||v.quality?null:count-filter.count(prev)
  return {z,status,count,delta}
}

export function overview(rows){
  if(rows.length<2)return '仅一个采样点，不判断时序变化。'
  const {peak,first,trend,gap,bad,crossings}=events(rows)
  const p=rows[peak],f=rows[first],t=rows[trend]
  let text=`共 ${rows.length} 个采样点，全图采样峰值约 ${p.total} 人，出现在 ${p.t} 秒${p.quality?'（画质待核查）':''}。`
  if(t)text+=`${t.t} 秒首次出现趋势提醒，${zoneCode(t.top.k)} 区${gap===null?'后续有效采样未见触线':gap+' 秒后观测到触线'}。`
  if(f)text+=`${f.t} 秒首次触线，${zoneCode(f.top.k)} 区约 ${f.top.n} 人，预警线 ${f.top.limit} 人。共 ${crossings} 个有效采样点触线。`
  else if(rows.length!==bad)text+='各区在有效采样点中未见触线。'
  if(bad)text+=`${bad} 个采样点画质待核查，未参与触线和趋势判断。`
  return text
}
