import {events,snapshot} from './evidence.mjs'
import {zoneCode,colors} from './logic.mjs'
import {icon,esc,pct} from './draw.mjs'

const $=selector=>document.querySelector(selector)
const code=z=>zoneCode(z.k)+' 区'
const tint=(v,z)=>v.quality?'#b6c5d5':colors[z.level]

export function setupInspector({context,locate,pause,showArea,clearFocus}){
  const panel=$('#inspect'),launch=$('#inspect-launch'),scope=$('#inspect-zone')
  const results=$('#inspect-results'),detail=$('#inspect-detail')
  let source,filter,k=-1

  function toggle(open=panel.hidden){
    pause()
    panel.hidden=!open
    $('#panel').hidden=open
    launch.setAttribute('aria-expanded',String(open))
    if(open){
      update()
      if(matchMedia('(max-width:940px)').matches)panel.scrollIntoView({block:'nearest'})
    }else{
      if(k!==-1)clearFocus()
      source=filter=null
      results.replaceChildren()
      launch.focus({preventScroll:true})
    }
  }

  function eventCard(type,title,color){
    const i=filter[type],v=source[i]
    if(!v){
      const hint=filter.bad===source.length?'全部采样点画质待核查':'有效采样点未见'+(type==='first'?'触线':'提醒')
      return `<button class="match" disabled data-event="${type}"><span class="empty-shot">${icon('scan-search')}</span>
        <span><b>${title}</b><small>${hint}</small></span></button>`
    }
    const z=filter.area(v)
    let text=`${code(z)} · ${z.n} 人，预警线 ${z.limit} 人`
    if(type==='trend')text=code(z)+' · '+(filter.gap===null?'后续有效采样未触线':filter.gap+' 秒后观测到触线')
    if(type==='peak')text=(k<0?'全图':code(z))+' · 约 '+filter.count(v)+' 人'+(v.quality?'（画质待核查）':'')
    return `<button class="match" data-event="${type}" data-jump="${i}" style="--tone:${color}">
      <img alt="" src="${esc(context().doc.frames[i].src)}">
      <span><b>${title}<time>${v.t} s</time></b><small>${text}</small></span>${icon('chevron-right')}</button>`
  }

  // 仅在采样序列或范围改变后重建命中列表，播放时复用缩略图与按钮焦点。
  function build(reuseAreas=false){
    filter=events(source,k)
    const single=source.length===1
    $('#inspect-before').hidden=single
    $('#inspect-area').hidden=!single
    if(single){
      if(reuseAreas)return
      results.innerHTML=source[0].rows.map(z=>`<button class="match area-match" data-scope="${z.k}" style="--tone:${tint(source[0],z)}">
        <span class="zonebadge">${zoneCode(z.k)}</span><span><b>${esc(z.name)}<time>${pct(z)}</time></b>
        <small>约 ${z.n} 人 · 预警线 ${z.limit} 人</small></span>${icon('chevron-right')}</button>`).join('')
    }else{
      results.innerHTML=eventCard('trend','趋势提醒',colors[1])+eventCard('first','首次触线',colors[2])+eventCard('peak','人数峰值',colors[0])
    }
  }

  function update(){
    if(panel.hidden)return
    const {rows,idx,model}=context()
    if(source!==rows){
      source=rows
      k=-1
      scope.innerHTML='<option value="-1">全图 · 所有分区</option>'+rows[0].rows.map(z=>
        `<option value="${z.k}">${code(z)} · ${esc(z.name)}</option>`).join('')
      $('#inspect-count').textContent=rows.length+' 个采样点 · '+model
      build()
    }
    const v=rows[idx],{z,status,count,delta}=snapshot(rows,idx,filter)
    for(const btn of results.children){
      const d=btn.dataset
      btn.setAttribute('aria-pressed',String(d.scope===undefined?Number(d.jump)===idx:Number(d.scope)===k))
    }
    $('#inspect-before').disabled=idx===0
    const title=(rows.length===1?'当前画面':v.t+' s')+' · '+(k===-1?'全图':code(z))+'约 '+count+' 人'
    const limit=code(z)+' '+esc(z.name)+' · '+z.n+' / '+z.limit+' 人'
    let change=rows.length===1?'单点采样，不判断变化趋势。':idx===0?'首个采样点':'相邻画质待核查，暂不比较。'
    if(delta!==null)change='较前一点'+(delta===0?'持平':(delta>0?'增加 ':'减少 ')+Math.abs(delta)+' 人')
    if(v.quality)change='画质待核查，请对照原图。'
    else if(z.eta)change+=' · 按近期增速约 '+z.eta+' 秒后触线'
    detail.style.setProperty('--tone',tint(v,z))
    detail.innerHTML=`<div class="row split"><strong>${title}</strong><span class="badge">${status}</span></div>
      <p>${limit}</p><small>${change}</small>`
  }

  function selectZone(value){
    k=value
    scope.value=String(k)
    build(true)
    locate(context().idx,k)
  }
  scope.onchange=()=>selectZone(Number(scope.value))
  results.onclick=e=>{
    const b=e.target.closest('button:not(:disabled)')
    if(!b)return
    if(b.dataset.scope!==undefined)selectZone(Number(b.dataset.scope))
    else locate(Number(b.dataset.jump),k)
  }
  $('#inspect-before').onclick=()=>locate(context().idx-1,k)
  $('#inspect-area').onclick=()=>showArea(filter.area(source[0]).k)
  return {toggle,update}
}
