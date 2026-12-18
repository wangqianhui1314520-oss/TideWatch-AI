import {setupInspector} from './inspect.mjs'
import {events,overview,detectorName} from './evidence.mjs'
import {defaults,colors,levels,short,zoneCode,inside,validPoly,series} from './logic.mjs'
import {icon,esc,pct,gauge,draw,ctxFor,polygon} from './draw.mjs'
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)]
const modal=$('#modal'), media=$('#scene-img'), video=$('#video')
const types={photo:'单张图片',series:'时序图组',video:'视频分析'}
const views=[['zones','scan','风险分区'],['heat','flame','热力图'],['boxes','focus','检测框'],['raw','image','原图'],['compare','git-compare-arrows','对比']]
const models={box:'行人检测',density:'密度估算'}
let doc,config,rows,idx=0,view='zones',focus=null,health,loadNo=0,timer=null,playing=false,busy=false
let elapsedTimer,notifier,previewTime=null,playID=0
const modelName=(d=doc,mode=config.mode)=>mode==='density'?'DM-Count':detectorName(d.detector)
const current=()=>rows[idx],frame=()=>doc.frames[idx],sample=d=>['street','walk'].includes(d.key)
const read=(key,def)=>{try{return JSON.parse(localStorage.getItem('tide:v1:'+key))??def}catch{return def}}
const save=(key,value)=>localStorage.setItem('tide:v1:'+key,JSON.stringify(value))
const conf=d=>read(d.key,{mode:d.mode,zones:defaults(d.key,d),reviews:{}})
const reviewKey=(k=idx,c=config)=>c.mode+':'+(doc?.videoUrl&&c===config?doc.frames[k]?.t:k)
const verdict=()=>config.reviews[reviewKey()]
const date=n=>new Date(n).toLocaleString('zh-CN',{hour12:false})
const ratioMsg=z=>z.n>=z.limit?(z.n===z.limit?'达到预警线':`超出预警线 ${z.n-z.limit} 人`):`距预警线还差 ${z.limit-z.n} 人`
const label=(d=doc)=>d.kind==='photo'?types.photo:types[d.kind]+' · '+d.frames.length+' 帧'
const seriesOf=(d,c)=>series(d.frames,c.mode,c.zones)
const isWalk=()=>doc?.key==='walk'
const movie=()=>doc?.videoUrl||(isWalk()?'/samples/walk.mp4':'')
const fmt=s=>{const n=Math.round(s*10);return Math.floor(n/600)+':'+(n%600/10).toFixed(1).padStart(4,'0')}
const tone=v=>v.quality?'#b6c5d5':colors[v.top.level]


function notify(msg){
  clearTimeout(notifier)
  const target=modal.open?$('#notice'):$('#toast')
  target.textContent=msg;target.hidden=false
  notifier=setTimeout(()=>target.hidden=true,3300)
}
async function req(path,opt={}){
  const r=await fetch(path,opt)
  if(!r.ok)throw new Error((await r.json().catch(()=>null))?.detail||'请求失败，请检查本地服务。')
  return r
}
const json=async path=>(await req(path)).json()
const result=key=>json('/api/results/'+key)
function err(e){notify(e.message||'操作失败，请重试')}
function closeDialog(){if(busy)return;modal.close();modal.replaceChildren()}
function dialog(title,body,cls='',tail=''){
  pause()
  modal.className=cls
  modal.innerHTML=`<div class="modal-title row split"><h2 id="modalTitle">${title}</h2><button class="icon" aria-label="关闭" data-act="close">${icon('x')}</button></div>
    <div class="scroll">${body}</div><div id="notice" hidden role="status"></div>${tail?'<div class="dialog-actions row">'+tail+'</div>':''}`
  if(!modal.open)modal.showModal()
  $('.scroll').scrollTop=0
}
const btn=(name,a,i='',cls='')=>`<button type="button" class="btn ${cls}" data-act="${a}">${i?icon(i):''}${name}</button>`
const yes=(name,a,i='')=>btn(name,a,i,'primary')
const cancel=()=>btn('取消','close')
function populate(){
  $$('[data-i]').forEach(el=>el.outerHTML=icon(el.dataset.i))
  $('#modes').innerHTML=views.map(([v,i,l])=>`<button type="button" data-view="${v}">${icon(i)}${l}</button>`).join('')
}
async function load(key,point=0){
  $('#toast').hidden=true
  const ticket=++loadNo
  pause()
  const next=await result(key)
  if(ticket!==loadNo)return
  closeDialog()
  if(doc && doc.key!==key){video.removeAttribute('src');video.load()}
  doc=next;config=conf(doc);focus=null;view='zones'
  rows=seriesOf(doc,config);idx=Math.min(Math.max(point,0),rows.length-1)
  $('.demo').innerHTML=isWalk()?icon('image')+'街景样例':icon('circle-play')+'视频演示'
  $('#name').textContent=doc.name
  $('#source').textContent=doc.source
  $('#credit').textContent=isWalk()?'历史影像：Gst · 涩谷 / 2009 · 裁切防抖 · CC BY-SA 3.0':sample(doc)?'合成画面 · 非实地监测数据':date(doc.created)+' 分析 · 耗时 '+doc.elapsed+' s'
  $('#timeline').hidden=rows.length<2&&!doc.videoUrl
  $('#timeline').replaceChildren()
  if(rows.length>1||doc.videoUrl)timeline()
  const denseSamples=doc.videoUrl&&doc.duration/rows.length<=.9
  chooseView(denseSamples?(config.mode==='density'?'heat':'boxes'):'zones');render()
  await media.decode().catch(()=>{})
  $('#loading').hidden=true
  window.scrollTo({top:0,behavior:'instant'})
  updateDot()
}
function updateDot(){
  $('#alertdot').hidden=!rows.some((v,i)=>v.alerts && !config.reviews[reviewKey(i)])
}
function chooseView(name){
  view=name;focus=null
  $$('[data-view]').forEach(b=>{b.classList.toggle('active',b.dataset.view===view);b.setAttribute('aria-pressed',b.dataset.view===view)})
  $('#heat-scale').hidden=view!=='heat'
  $('#compare').hidden=view!=='compare'
  $('#layer').style.clipPath=view==='compare'?'inset(0 0 0 var(--wipe))':'none'
  drawFrame()
  if(doc)renderInfo()
}
function drawFrame(){
  if(!doc)return
  const stage=$('#stage')
  const width=Math.min(stage.clientWidth,stage.clientHeight*frame().w/frame().h)
  const box=$('#frame')
  box.style.width=width+'px';box.style.height=width*frame().h/frame().w+'px'
  draw($('#layer'),$('#floatlabels'),frame(),current(),view,config.mode,focus)
  if(playing&&doc.videoUrl)trackTime(video.currentTime)
}
function renderInfo(){
  const f=frame()
  $('#media-info').innerHTML=icon(doc.kind==='photo'?'image':doc.kind==='series'?'images':'video')+(view==='boxes'?`${detectorName(doc.detector)} · ${f.boxes.length} 个行人框`:view==='compare'?'原图  /  热力图':view==='heat'?'相对热度':(doc.kind==='photo'?`${f.w} × ${f.h}`:`${fmt(f.t)} · 第 ${idx+1} / ${rows.length} 帧`))
  $('#estimator').innerHTML=icon('scan-line')+models[config.mode]+' · '+modelName()+icon('chevron-down')
}
function reasoning(v) {
  if(v.quality)return `${esc(v.quality)}，人数估算可能失准，请先检查画面。`
  if(doc.videoUrl&&v.total===0)return '当前采样点未检出人群。可定位峰值、切换密度估算，或拖动时间条补充分析。'
  const z=v.top
  const rest=z.eta?`若近期增长持续，约 ${z.eta} 秒后触线。`:z.level>=2?'建议优先核查现场通行情况。':z.level===1?'接近预警线，建议持续关注。':'各分区暂未达到预警线。'
  return `<b>${zoneCode(z.k)} 区</b> ${esc(z.name)}约 <b>${z.n} 人</b>，${ratioMsg(z)}。${rest}`
}
function render(){
  const f=frame(),v=current(),z=v.top
  inspector.update()
  if(media.getAttribute('src')!==f.src)media.src=f.src
  if(!playing||!movie()){video.hidden=true;media.hidden=false}
  drawFrame();renderInfo()
  $('#panel').style.setProperty('--risk',tone(v))
  $('#reviewTag').innerHTML=verdict()?`<em>${icon('circle-check')} 已复核</em>`:`${icon('clock-3')} 待复核`
  $('#review').innerHTML=icon('clipboard-check')+(verdict()?'查看复核':'人工复核')
  $('#dial').innerHTML=gauge(v)
  $('#stats').innerHTML=[[v.total,'预估人数'],[v.rows.length,'监测分区'],[v.alerts,'触线分区']].map(([n,t],i)=>`<div class="stat"><b ${i===2&&n?'style="color:var(--risk)"':''}>${n}</b>${t}</div>`).join('')
  $('#basis').innerHTML=`<div class="row">${icon('sparkles')}研判依据<button id="inspect-link" data-act="inspect">证据检索 ${icon('arrow-up-right')}</button></div><p>${reasoning(v)}</p>`
  $('#cards').innerHTML=v.rows.map(a=>`<button class="card zone-card ${focus===a.k?'picked':''}" style="--tone:${v.quality?'#a2b6c7':colors[a.level]}" data-area="${a.k}">
    <div class="row split"><span class="zone-name"><span class="zonebadge">${zoneCode(a.k)}</span>${esc(a.name)}${icon('chevron-right')}</span><span class="badge">${v.quality?'待核查':a.eta?'趋势提醒':short[a.level]}</span></div>
    <div class="row numbers split"><span><b>${a.n}</b>人 &nbsp; / &nbsp; 预警线 ${a.limit} 人</span><strong>${pct(a)}</strong></div>
    <div class="bar"><span style="--w:${Math.min(100,a.ratio/1.3*100)}%"></span></div></button>`).join('')
  if(rows.length>1||doc.videoUrl)refreshTimeline()
}
function editConfig(next){
  config=next;save(doc.key,config)
  rows=seriesOf(doc,config)
  closeDialog();chooseView('zones')
  render()
  if(rows.length>1||doc.videoUrl){timeline();refreshTimeline()}
  updateDot()
}

function timeline(){
  const {peak,trend,first:crossing}=events(rows)
  const max=rows[peak].total||1
  const markers=[[trend,'趋势提醒',1],[crossing,'首次触线',2]].filter(([n])=>n>=0).map(([n,t,l])=>`<button class="mark" data-frame="${n}" style="--tone:${colors[l]}">${t} ${+rows[n].t.toFixed(2)}s</button>`).join('')
  const colorset=rows.map(v=>v.quality?'#93a5ba':colors[v.top.level])
  $('#timeline').innerHTML=`<div class="row split strip"><h2>${icon('chart-spline')}客流回放</h2><span class="caption">${isWalk()?'历史影像 · ':''}${rows.length} 个采样点 · 峰值约 ${rows[peak].total} 人</span>${markers}<button class="quiet" data-act="peak">定位峰值 ${icon('arrow-right')}</button></div>
     <div class="transport row">
     <button class="play" data-act="play" aria-label="播放或暂停">${icon('play')}</button>
     <button class="icon" data-act="prev" aria-label="上一帧">${icon('step-back')}</button>
     <div id="bars">${rows.map((v,i)=>`<button data-frame="${i}" aria-label="${v.t}秒 · ${v.total}人" title="${v.t} 秒 · ${v.total} 人" style="--tone:${colorset[i]};--high:${Math.max(7,v.total/max*100)}%"></button>`).join('')}</div>
     <button class="icon" data-act="next" aria-label="下一帧">${icon('step-forward')}</button>
     <span id="clock"></span></div>
     <div class="row split flow"><span id="delta"></span><button class="quiet" data-act="flow" id="flowtext"></button></div>`
  $('[data-act=peak]').onclick=()=>seek(peak)
  if(doc.videoUrl){
    $('#timeline').insertAdjacentHTML('beforeend',`<div class="movie-seek row">
       <span class="badge-video">${icon('video')} 静音回放</span>
       <input type="range" min="0" max="${doc.duration||rows.at(-1).t}" step="any" aria-label="选择视频时刻" id="scrub" value="${frame().t}">
       <span id="pos">${fmt(frame().t)}</span>
       <button id="pin" class="btn accent">${icon('scan-search')}分析此刻</button>
    </div><div class="video-notes">拖动滑杆可补分析任意时刻。${doc.autoMode&&doc.mode===config.mode?'已自动选择'+models[config.mode]+'，可手动切换。':''}分区与提示基于采样点，非逐帧识别。</div>`)
    $('#scrub').oninput=e=>previewAt(Number(e.target.value))
    $('#pin').onclick=sampleMoment
  }
}
function refreshTimeline(){
  $$('#bars button').forEach((b,i)=>b.classList.toggle('at',idx===i))
  $('#clock').textContent=doc.videoUrl?fmt(frame().t)+' / '+fmt(doc.duration):frame().t.toFixed(1)+' / '+rows.at(-1).t.toFixed(1)+' s'
  let q=frame().flow
  $('#flowtext').innerHTML=(q?`相对运动 ${q.speed}% 画宽/秒 · 方向离散 ${q.spread??'—'}`:'运动分析说明')+icon('info')
  const n=current().total-rows[Math.max(0,idx-1)].total
  $('#delta').textContent=idx?`较上一采样点 ${n>0?'+':''}${n} 人  ·  `+(doc.kind==='video'?'按视频时间采样':'按导入间隔播放'):'首帧 · '+(isWalk()?'公开历史样片，非事故记录':'当前为采样画面')
  $('[data-act=prev]').disabled=idx===0
  $('[data-act=next]').disabled=idx===rows.length-1
  if(doc.videoUrl)trackTime(playing?video.currentTime:frame().t)
}
function trackTime(t){
  const slider=$('#scrub')
  if(!slider)return
  if(previewTime===null)slider.value=t
  $('#pos').textContent=fmt(t)
  const gap=Math.abs(t-frame().t)
  const offSample=(playing&&gap>.88)||previewTime!==null
  const hidden=offSample&&(view!=='zones'||previewTime!==null)
  $('#frame').classList.toggle('between',hidden)
  if(previewTime!==null){
    $('#media-info').textContent='预览 '+fmt(t)+' · 等待补分析'
    $('#delta').textContent='当前为预览，点击「分析此刻」更新统计'
  }else if(playing){
    $('#media-info').textContent=`${fmt(t)} · ${hidden?'仅原画面 · ':''}采样 ${fmt(frame().t)}`
  }
}
function seek(i){pause();idx=Math.max(0,Math.min(rows.length-1,i));render()}
function pause(){
  playID++
  if(timer)clearTimeout(timer)
  playing=false;timer=null;previewTime=null
  if(!video.paused)video.pause()
  video.hidden=true;media.hidden=false
  $('#frame').classList.remove('between')
  $('.workspace').classList.remove('previewing')
  if($('.play'))$('.play').innerHTML=icon('play')
  if(doc?.videoUrl&&$('#scrub')){renderInfo();refreshTimeline()}
}
function previewAt(t){
  if(!doc?.videoUrl)return
  if(playing)pause()
  previewTime=t
  if(video.getAttribute('src')!==doc.videoUrl)video.src=doc.videoUrl
  video.hidden=false;media.hidden=true
  video.currentTime=Math.min(t,Math.max(0,doc.duration-.0001))
  $('#scrub').value=t
  $('.workspace').classList.add('previewing')
  trackTime(t)
}
async function sampleMoment(){
  if(!doc?.videoUrl||busy)return
  const key=doc.key
  const t=previewTime??(playing?video.currentTime:frame().t)
  const already=rows.findIndex(f=>Math.abs(f.t-t)<.0006)
  if(already>=0){seek(already);notify('该时刻已有分析结果');return}
  pause()
  dialog('补充采样',`<div id="inference">${icon('scan-line')}<h3>正在分析 ${fmt(t)} 画面</h3><progress></progress><small>完成后加入当前时间轴</small></div>`)
  busy=true;modal.querySelector('[data-act=close]').disabled=true
  try{
    const r=await req('/api/results/'+key+'/sample?at='+t,{method:'POST',headers:{'X-Tide-Local':'1'}})
    const {frame:f}=await r.json()
    const next=await result(key)
    doc=next;rows=seriesOf(doc,config)
    idx=Math.max(0,doc.frames.findIndex(a=>a.src===f.src))
    busy=false;closeDialog();timeline();render();updateDot()
    notify(`已定位 ${fmt(f.t)} · 该帧估计 ${current().total} 人`)
  }catch(error){busy=false;closeDialog();err(error)}
}
async function play(){
  if(playing){if(doc.videoUrl&&!video.hidden){previewAt(video.currentTime)}else pause();return}
  const from=previewTime
  if(from!==null){pause();idx=Math.max(0,rows.findLastIndex(a=>a.t<=from));render()}
  if(from===null&&idx>=rows.length-1){idx=0;render()}
  playing=true;$('.play').innerHTML=icon('pause')
  const run=++playID
  if(movie()){
    if(video.getAttribute('src')!==movie())video.src=movie()
    video.currentTime=from??frame().t
    try{
      await video.play()
      if(run!==playID||!playing)return
      media.hidden=true;video.hidden=false
      function sync(){
        if(!playing||run!==playID)return
        if(video.ended){seek(rows.length-1);return}
        const time=video.currentTime
        const nearest=Math.max(0,rows.findLastIndex(f=>f.t<=time+.002))
        if(nearest!==idx){idx=nearest;render()}
        if(doc.videoUrl)trackTime(time)
        timer=setTimeout(sync,70)
      }
      sync();return
    }catch{if(run!==playID||!playing)return;notify('浏览器解码失败，已切换为采样帧回放')}
  }
  function next(){
    if(idx===rows.length-1){pause();return}
    timer=setTimeout(()=>{idx++;render();next()},Math.max(260,Math.min(1900,(rows[idx+1].t-frame().t)*1000)))
  }
  next()
}

function openSamples(){
  dialog('切换分析样例',`<div class="sample-grid">${[['street','/samples/street.png','黎黄陂路 · 街角广场','图片','AI 合成 · 查看局部聚集'],['walk','/samples/walk-21.jpg','东京涩谷 · 过街人流','视频','20 秒历史影像 · 回放客流变化']].map(([k,img,name,type,cap])=>`<button class="sample ${k===doc.key?'selected':''}" data-sample="${k}"><img src="${img}" alt=""><span class="row split"><strong>${name}</strong><em>${type}</em></span><small>${cap}</small></button>`).join('')}</div>
    <p class="hint">样例使用本机双模型预先计算的结果。想验证现场表现，可导入自己的素材重新推理。</p>`,'medium',btn('分析记录','history','history')+yes('导入分析','import','upload'))
}
function openModel(){
  const count=frame().boxes.length, dens=Math.round(frame().grid.flat().reduce((a,b)=>a+b,0))
  dialog('切换人数估算方式',`<p class="desc">两种模型独立估算，不叠加人数。切换后，分区人数与预警会同步重算。</p>
  ${[['box','行人检测',detectorName(doc.detector),count,'可区分个体的街道、广场。按检测框中心计数，可逐框复查。'],['density','密度估算','DM-Count',dens,'密集、相互遮挡的客流。统计区域内密度网格，不输出个人位置。']].map(([k,t,m,n,desc])=>`<button data-model="${k}" class="option ${config.mode===k?'selected':''}"><div class="row split"><span><b>${t}</b> · ${m}</span><strong>约 ${n} 人</strong></div><small>${desc}</small></button>`).join('')}
  <p class="hint">模型差异可能来自遮挡、拍摄角度或背景纹理。请核对原图，检测框视图始终来自 ${detectorName(doc.detector)}。</p>`)
}

function showArea(i){
  pause()
  chooseView('zones');focus=i;drawFrame()
  const z=current().rows[i]
  const prev=rows.slice(0,idx+1).map(v=>v.rows[i].n)
  const above=prev.filter(n=>n>=z.limit).length
  dialog(`${zoneCode(i)} 区 · ${esc(z.name)}`,`
  <canvas id="crop"></canvas>
  <div class="facts"><span>分区估算<b>${z.n} 人</b></span><span>预警线<b>${z.limit} 人</b></span><span>占比<b style="color:${colors[z.level]}">${pct(z)}</b></span></div>
  <p class="desc">${current().quality||ratioMsg(z)}。${rows.length>1?'截至当前，'+prev.length+' 个采样点中有 '+above+' 次触线，峰值约 '+Math.max(...prev)+' 人。':'单张图片仅反映瞬时分布，无法确认是否停滞。'}</p>`, '',btn('调整区域','zones','settings-2')+yes('复核画面','review','clipboard-check'))
  const paint=()=>{
    const c=$('#crop')
    if(!c)return
    const x=z.points.map(p=>p[0]),y=z.points.map(p=>p[1])
    const l=Math.max(0,Math.min(...x)-.06),t=Math.max(0,Math.min(...y)-.08)
    const r=Math.min(1,Math.max(...x)+.06),b=Math.min(1,Math.max(...y)+.08)
    c.width=900;c.height=Math.max(1,Math.round(900*(b-t)*frame().h/((r-l)*frame().w)))
    const ctx=c.getContext('2d')
    ctx.drawImage(media,l*frame().w,t*frame().h,(r-l)*frame().w,(b-t)*frame().h,0,0,c.width,c.height)
    polygon(ctx,z.points.map(([x,y])=>[(x-l)/(r-l),(y-t)/(b-t)]),colors[z.level],c.width,c.height,3)
  }
  media.decode().then(paint).catch(()=>{})
}
function openEditor(){
  const edit=structuredClone(config.zones)
  let k=focus??0, p=[], drawing=false
  dialog('区域设置',`<div class="editor">
    <div><div class="editCanvas"><img src="${frame().src}" alt="绘制区域的底图"><canvas id="sketch"></canvas></div>
    <div class="editbar row">${btn('重画','redraw','pencil')}${btn('撤回','undo','undo-2')}${yes('闭合区域','finish','check')}</div>
    <p class="hint" id="instruction"></p></div>
    <div><div id="zone-list"></div>${btn('新增区域','addzone','plus')}
     <label>区域名称<input id="zname" maxlength="10"></label>
     <label>预警线（人）<input id="zlimit" type="number" min="1" max="99999" step="1"></label>
     <button class="quiet danger" data-act="remove">${icon('trash-2')}删除此区</button></div></div>
     <p class="hint">各区独立统计，重叠部分会在各区分别计入。阈值用于演示，非场地承载标准；变更设置后需重新复核。</p>`,'wide',btn('恢复初始设置','reset','rotate-ccw')+yes('保存并重算','apply','check'))
  const c=$('#sketch'),action=a=>modal.querySelector('[data-act="'+a+'"]')
  function paint(){
    const w=c.clientWidth,h=c.clientHeight,ctx=ctxFor(c,w,h)
    edit.forEach((z,i)=>{
      if(drawing&&i===k)return
      ctx.globalAlpha=i===k?1:.65
      polygon(ctx,z.points,i===k?'#38f7da':'#fff7da',w,h,2)
      ctx.fillStyle='#0a1928';ctx.fillRect(z.points[0][0]*w,z.points[0][1]*h,22,22)
      ctx.fillStyle='#fff';ctx.font='bold 14px Arial';ctx.fillText(zoneCode(i),z.points[0][0]*w+6,z.points[0][1]*h+16)
    })
    ctx.globalAlpha=1
    if(drawing&&p.length)polygon(ctx,p,'#4affdd',w,h,2,false)
    action('undo').disabled=!p.length
    action('finish').disabled=p.length<3
    $('#instruction').textContent=drawing?'单击画面添加顶点（至少 3 个），再点「闭合区域」。已选 '+p.length+' 个点。':'点击「重画」修改当前边界，或选择「新增区域」标记其他位置。'
  }
  function display(){
    $('#zone-list').innerHTML=edit.map((z,i)=>`<button data-edit="${i}" class="${i===k?'on':''}">${zoneCode(i)}</button>`).join('')
    $('#zname').value=edit[k].name;$('#zlimit').value=edit[k].limit
    action('remove').disabled=edit.length===1
    action('addzone').disabled=edit.length>=6
    paint()
  }
  function complete(){
    if(!drawing)return true
    if(!validPoly(p)||p.length<3){notify('请标出不交叉且面积足够的区域，至少三个点。');return false}
    edit[k].points=p;drawing=false;p=[];paint();return true
  }
  $('#zone-list').onclick=e=>{if(e.target.dataset.edit!==undefined&&complete()){k=+e.target.dataset.edit;display()}}
  $('#zname').oninput=e=>edit[k].name=e.target.value.trim()
  $('#zlimit').oninput=e=>edit[k].limit=Number(e.target.value)
  action('remove').onclick=()=>{if(edit.length<2)return;edit.splice(k,1);k=0;drawing=false;p=[];display()}
  action('reset').onclick=()=>{edit.splice(0,edit.length,...defaults(doc.key,doc));k=0;drawing=false;p=[];display()}
  action('redraw').onclick=()=>{drawing=true;p=[];paint()}
  action('undo').onclick=()=>{p.pop();paint()}
  action('finish').onclick=complete
  action('addzone').onclick=()=>{
    if(edit.length>=6||!complete())return
    k=edit.length;edit.push({name:'区域 '+zoneCode(k),limit:50,points:[]});drawing=true;p=[];display()
  }
  action('apply').onclick=()=>{
    if(!complete())return
    const invalid=edit.findIndex(z=>!z.name||!Number.isInteger(z.limit)||z.limit<=0||z.limit>99999)
    if(invalid>=0){k=invalid;display();notify('请填写区域名称和 1–99999 的整数预警线。');return}
    editConfig({...config,zones:edit,reviews:JSON.stringify(edit)===JSON.stringify(config.zones)?config.reviews:{}})
    notify('区域设置已保存，已重新计算全部画面。')
  }
  c.onclick=e=>{
    if(!drawing){notify('请先点「重画」或「新增区域」。');return}
    if(p.length>=25){notify('每区最多 25 个顶点。');return}
    const [x,y]=[e.offsetX/c.clientWidth,e.offsetY/c.clientHeight]
    if(p.length>=3&&Math.hypot(p[0][0]-x,p[0][1]-y)<.02){complete();return}
    p.push([x,y]);paint()
  }
  display()
  const resize=new ResizeObserver(()=>{if(c.isConnected)paint();else resize.disconnect()})
  resize.observe(c)
}

function review(){
  const r=verdict()
  const v=current()
  dialog('人工复核',`
   <div class="evidence"><img alt="当前原图" src="${frame().src}"><span>${esc(doc.name)}<small>${label()}${rows.length>1?' · '+frame().t+' 秒':''} · ${models[config.mode]} · ${modelName()}</small></span></div>
   <div class="desc" style="--risk:${tone(v)}">${reasoning(v)}</div>
   <label>复核结论<select id="result">${['确认提示','需现场核查','误报','已核查，未见异常'].map(op=>`<option ${r?.result===op?'selected':''}>${op}</option>`).join('')}</select></label>
   <label>复核备注（选填）<textarea id="memo" rows="3" maxlength="300" placeholder="记录画面情况、实际反馈或跟进措施">${esc(r?.memo)}</textarea></label>
   <p class="hint">${r?'上次保存：'+date(r.at)+' · ':''}仅保存本帧当前模型下的复核记录，不会向外发送。</p>`,'',cancel()+yes('保存复核','confirm','check'))
  $('[data-act=confirm]').onclick=()=>{
    config.reviews[reviewKey()]={result:$('#result').value,memo:$('#memo').value.trim(),at:Date.now()}
    save(doc.key,config);closeDialog();render();updateDot();notify('本帧复核已保存，可导出报告。')
  }
}
function showRules(){
  dialog('预警规则与口径',`<p class="desc">每个分区分别计算「估算人数 ÷ 预警线人数」。工作台以最高提示级别为准，同级按占比排序。各区预警线可单独设置。</p>
   <div class="rule-list">${['低于 80%','80% 至不足 100%','100% 至不足 130%','130% 及以上'].map((s,i)=>`<div class="row split"><span class="badge" style="--tone:${colors[i]}">${levels[i]}</span><span>${s}</span></div>`).join('')}</div>
   <p class="desc">仪表刻度上限为 150%，分区条上限为 130%，白线标记 100%。数字显示实际占比的四舍五入值，分级使用未舍入的比值。</p>
   <p class="desc">连续素材最近 3–5 个有效采样点人数不降、净增至少 3 人时，按平均增速估计触线时间。只在预计时间不超过观测跨度两倍且不超过 30 秒时提示趋势。单图不预测。</p>
   <div class="tip">本版阈值为演示设定，并非安全承载量。估算误差、遮挡、透视与机位变化都可能影响结果；未触线不代表安全。正式使用需逐点标定和人工验证。</div>`,'',btn('关闭','close')+yes('区域设置','zones'))
}
function help(){
  dialog('工作台使用指南',`
    <div class="guide"><b>01</b><div><strong>从一个路口开始</strong><p>点工作台左上方的地点名称切换样例。先看街角打卡点，再切换涩谷视频，点击播放或任意时间柱查看变化。</p></div></div>
    <div class="guide"><b>02</b><div><strong>看懂为什么预警</strong><p>分区颜色与下方卡片一一对应。点击标签查看局部原图。点「对比」拖动滑杆查看原图和热力图，右下角可对比两个模型。热度仅相对当前画面。</p></div></div>
    <div class="guide"><b>03</b><div><strong>导入自己的视频</strong><p>不限扩展名，按实际视频轨探测。导入后自动播放，可暂停看采样图。拖动下方时间滑杆再点「分析此刻」，把任意时刻加入分析。分区默认三等分、每区 40 人演示线，可自行调整。</p></div></div>
    <div class="guide"><b>04</b><div><strong>换素材，现场验证</strong><p>点「导入分析」或将图片、视频拖入工作台。自定义区域和人数线后，系统重算所有帧。点「人工复核」记录结论，报告可打印为 PDF。</p></div></div>
    <div class="guide"><b>05</b><div><strong>检索证据</strong><p>点击「证据检索」或按 Alt + J，按全图或分区查找趋势提醒、首次触线与人数峰值。点击缩略图定位采样点，用「查看之前」对照上一帧，再生成报告。单图可切换分区查看局部。</p></div></div>
    <p class="hint">本地处理 · 样例为模型预计算结果。导入素材的采样图、静音回放视频及结果保存在本机 data 文件夹，可从分析记录删除。分区和复核保存在当前浏览器与端口下。</p>
    <p class="hint">视频为 Gst 原作《Shibuya Scramble Crossing》裁切防抖片段，许可 CC BY-SA 3.0。素材与模型来源见包内 licenses。</p>`, '',btn('切换样例','samples','images')+yes('开始导入','import','upload'))
}
function flow(){
  dialog('运动分析说明',`<p class="desc">视频在采样时刻附近，通过检测框中心的局部光流测量画面运动，并排除往返追踪偏差过大的点。相对运动指位移中位数占画面宽度的百分比/秒，不是实际步速。</p><p class="desc">方向离散为单位方向向量均值长度与 1 的差的绝对值，越接近 1，说明局部运动方向越不一致。点数不足时显示「—」。镜头晃动也能造成变化，不能据此判定对冲。图组不计算光流。</p><p class="hint">运动仅作参考，不参与当前分级。播放时画面和数据可能有采样时间差；暂停可核对当前采样图。</p>`,'',yes('知道了','close'))
}

let files=[]
function importFiles(initial=[]){
  if(!health?.density||!health?.detector){notify('推理引擎未就绪，请确认模型文件完整并刷新。');return}
  files=[]
  dialog('导入分析',`<input type="file" id="file" multiple hidden>
    <button id="drop">${icon('folder-open')}<b>拖放视频或图片，或点击选择</b><small>自动识别视频格式 · 支持手机竖屏、4K、长视频</small><small>也可导入单张图片或同机位图组（最多 20 张）</small></button>
    <label>分析名称<input type="text" id="task-name" maxlength="40" placeholder="可选，默认使用文件名"></label>
    <label id="intervalBox" hidden>等间隔拍摄时间（秒）<input type="number" min="0.1" max="3600" step="0.1" id="interval" value="1"><small>按文件名自然排序，须为同尺寸、同机位、等间隔图片。</small></label>
    <label>行人检测器<select id="detector"><option value="s">YOLOX-S · 均衡</option><option value="m" ${health.detectorM?'':'disabled'}>YOLOX-M · 精细${health.detectorM?'':'（未安装）'}</option></select></label>
    <label>初始计数方式<select id="method"><option value="auto">自动判断 · 按整段客流选择模型</option><option value="box">行人检测 · 个体清晰</option><option value="density">密度估算 · 人群密集</option></select></label>
    <label id="budgetBox" hidden>全片采样<select id="budget"><option value="16">快速浏览 · 最多 16 个采样点</option><option value="48" selected>均衡分析 · 最多 48 个采样点</option><option value="120">细致分析 · 最多 120 个采样点</option></select></label>
    <p id="importHint" class="hint">MP4、MOV、MKV、AVI、WebM、WMV、FLV、TS 等按实际视频轨读取。每次导入一段，本地转制静音回放，需预留磁盘空间。</p>`,'',cancel()+yes('开始分析','run','scan-line'))
  const picker=$('#file'),drop=$('#drop'), run=$('[data-act=run]')
  run.disabled=true
  let movieFile=false
  function picked(list){
    if(!list.length)return
    const arr=[...list].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}))
    const movie=arr.some(f=>!/\.(png|jpe?g|bmp|webp)$/i.test(f.name))
    if(arr.length>20||movie&&arr.length!==1){notify('请单独选择一段视频，或选择 1–20 张 JPG、PNG、BMP、WebP 图片。');return}
    if(arr.some(f=>!f.size)){notify('发现空文件，请检查后重新选择。');return}
    const size=arr.reduce((a,f)=>a+f.size,0)
    if(!movie&&size>120*1024*1024){notify('图片合计最多 120 MB。');return}
    movieFile=movie;files=arr;run.disabled=false
    $('#intervalBox').hidden=files.length<2
    $('#budgetBox').hidden=!movie
    $('#method').value=movie?'auto':'box'
    $('#method option[value=auto]').hidden=!movie
    $('#task-name').value=files[0].name.replace(/\.[^.]+$/,'').slice(0,40)
    $('#importHint').textContent=movie?'本地自动转制静音视频，按全片时长均匀采样，播放时可补分析任意时刻。长视频处理较久，请预留磁盘空间。':'双模型离线推理。仅保留本机预览和结果，可在分析记录中删除。'
    drop.innerHTML=icon(movie?'video':'images')+`<b>${esc(files[0].name)}${files.length>1?' … '+esc(files.at(-1).name):''}</b><small>${movie?'本地视频':files.length+' 张图片'} · ${(size/1048576).toFixed(2)} MB · 点击重新选择</small>`
  }
  drop.onclick=()=>{picker.value='';picker.click()}
  picker.onchange=()=>picked(picker.files)
  if(initial?.length)picked(initial)
  run.onclick=async()=>{
    const n=files.length>1?+$('#interval').value:1
    if(n<.1||n>3600){notify('请输入 0.1–3600 秒内的间隔');return}
    let data=new FormData(), url='/api/analyze', headers={'X-Tide-Local':'1'}
    const name=$('#task-name').value||files[0].name.slice(0,40)
    const detector=$('#detector').value
    if(movieFile){
      url+='?'+new URLSearchParams({mode:$('#method').value,detector,name,budget:$('#budget').value})
      headers['Content-Type']='application/octet-stream'
      data=files[0]
    }else{
      files.forEach(f=>data.append('files',f))
      data.set('detector',detector);data.set('interval',String(n));data.set('name',name);data.set('mode',$('#method').value)
    }
    dialog('本地模型分析中',`<div id="inference"><div class="progress-view" hidden><img alt="采样点预览"><svg viewBox="0 0 1000 1000" preserveAspectRatio="none"></svg><span></span></div><div id="scanlogo">${icon('scan-line')}</div>
      <h3>正在读取本地素材…</h3><p class="hint" id="detail"></p><progress max="100"></progress><small>${detectorName(detector)} + DM-Count · 已用时 0 秒</small></div>`,movieFile?'medium':'',btn('取消分析','abort'))
    busy=true;modal.querySelector('[data-act=close]').disabled=true
    const start=Date.now(), controller=new AbortController()
    const job=crypto.randomUUID()
    headers['X-Tide-Job']=job
    $('[data-act=abort]').onclick=async e=>{
      e.currentTarget.disabled=true
      $('#inference h3').textContent='正在取消…'
      try{
        const response=await req('/api/cancel/'+job,{method:'POST',headers:{'X-Tide-Local':'1'}})
        if(!(await response.json()).cancelled)controller.abort()
      }catch{controller.abort()}
    }
    elapsedTimer=setInterval(()=>{if($('#inference small'))$('#inference small').textContent=detectorName(detector)+' + DM-Count · 已用时 '+Math.floor((Date.now()-start)/1000)+' 秒'},1000)
    try{
      const res=await req(url,{method:'POST',body:data,headers,signal:controller.signal})
      const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
      let text='',key=''
      while(true){
        const {value,done}=await reader.read()
        if(done)break
        text+=value
        const parts=text.split('\n');text=parts.pop()
        for(const l of parts){
          if(!l.trim())continue
          const r=JSON.parse(l)
          if(r.error)throw new Error(r.error)
          if(r.key){key=r.key;break}
          if(r.codec){
            $('#detail').textContent=`${r.codec.toUpperCase()} · ${r.width} × ${r.height}`+(r.duration?' · '+fmt(r.duration):'')
            continue
          }
          if(r.stage==='转制视频'){
            $('#inference h3').textContent='正在生成本地回放'+(r.percent==null?'…':' · '+r.percent+'%')
            if(r.percent!=null)$('progress').value=r.percent*.3
            continue
          }
          if(r.preview){
            const pane=$('.progress-view'),im=$('.progress-view img')
            im.onload=()=>{
              pane.hidden=false
              if($('#scanlogo'))$('#scanlogo').hidden=true
              pane.style.aspectRatio=im.naturalWidth+' / '+im.naturalHeight
              pane.querySelector('svg').innerHTML=r.boxes.map(([a,b,x,y])=>`<rect x="${a*1000}" y="${b*1000}" width="${(x-a)*1000}" height="${(y-b)*1000}" />`).join('')
              pane.querySelector('span').textContent=`${fmt(r.t)} · ${r.boxes.length} 个行人框`
            }
            im.src=r.preview
            continue
          }
          $('#inference h3').textContent='双模型推理 · '+r.index+' / '+r.total+' 帧'
          $('progress').value=(movieFile?30:0)+(r.index-.5)/r.total*(movieFile?70:100)
        }
      }
      if(!key)throw new Error('任务中断，请重试。')
      busy=false
      await load(key)
      files=[]
      if(movieFile){
        if(rows.length>1)play()
        notify('分析完成 · 已按画面三等分，每区 40 人为演示线，可在区域设置调整。')
      }else notify('分析完成 · 初始为全图 100 人演示线，可在区域设置中调整。')
    }catch(e){
      busy=false;importFiles(files);$('#detector').value=detector;notify(e.name==='AbortError'?'已取消，正在清理临时文件。':e.message)
    }finally{clearInterval(elapsedTimer);busy=false}
  }
}

async function showReport(){
  pause()
  const v=current()
  if(!media.complete)await media.decode()
  if(v!==current()||modal.open)return
  if(!media.naturalWidth)throw new Error('证据图未能载入，请检查本地素材。')
  const table=v.rows.map(z=>`<tr><td>${zoneCode(z.k)} · ${esc(z.name)}</td><td>${z.n}</td><td>${z.limit}</td><td>${pct(z)}</td><td>${v.quality?'待核查':z.eta?'趋势提醒':levels[z.level]}</td></tr>`).join('')
  const r=verdict()
  const points=rows.length>1?`<h3>客流简报 · 采样概览</h3><p>${esc(overview(rows))}</p>`:''
  const canvas=document.createElement('canvas')
  canvas.width=1024;canvas.height=1024*frame().h/frame().w
  const ctx=canvas.getContext('2d')
  ctx.drawImage(media,0,0,canvas.width,canvas.height)
  v.rows.forEach(z=>{
    polygon(ctx,z.points,colors[z.level],canvas.width,canvas.height,2)
    const [x,y]=z.points[0]
    ctx.fillStyle=colors[z.level];ctx.fillRect(x*canvas.width,y*canvas.height,28,28)
    ctx.fillStyle='#000';ctx.font='bold 20px Arial';ctx.fillText(zoneCode(z.k),x*canvas.width+6,y*canvas.height+21)
  })
  dialog('分析报告',`<article id="report">
    <small>潮汐 AI　 /　大客流风险识别与预警　 /　${esc(date(Date.now()))}</small>
    <h2>${esc(doc.name)} · 客流研判</h2>
    <p>${esc(doc.source)} · ${label()}${rows.length>1?' · 当前 '+frame().t+' 秒':''} · ${models[config.mode]} ${modelName()} · 全图估算 ${v.total} 人</p>
    <img src="${canvas.toDataURL('image/jpeg',.9)}" alt="分区证据">
    <p><b>${v.quality?'待核查':v.top.eta?'趋势提醒':levels[v.top.level]}</b>　${reasoning(v)}</p>
    <table><thead><tr><th>区域</th><th>估算人数</th><th>预警线</th><th>占比</th><th>提示</th></tr></thead><tbody>${table}</tbody></table>
    ${points}<h3>本帧人工复核</h3><p>${r?esc(r.result)+' · '+esc(date(r.at))+'　'+esc(r.memo):'待复核'}</p>
    <small>估计值仅供人工复核；分区可能重叠。${config.mode==='box'?detectorName(doc.detector)+'：按检测框中心计数。':'DM-Count：按原始网格积分估算。'}阈值为工作台配置，非实际安全容量。${isWalk()?'素材：Gst · Shibuya Scramble Crossing · CC BY-SA 3.0 · 裁切防抖片段。':''}</small></article>`,'medium',btn('导出数据','csv','download')+yes('打印 / 存为 PDF','print','printer'))
}
function csv(){
  const safe=x=>{let s=String(x);if(/^[\s=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
  let data=[['素材','类型','时间（秒）','模型','估算总人数','分区','区域人数','预警线','提示','复核结论','备注']]
  rows.forEach((v,i)=>v.rows.forEach(z=>{
    const r=config.reviews[reviewKey(i)]
    data.push([doc.name,doc.source,v.t,modelName(),v.total,z.name,z.n,z.limit,v.quality|| (z.eta?'趋势提醒':levels[z.level]),r?.result||'待复核',r?.memo||''])
  }))
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff'+data.map(r=>r.map(safe).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'}))
  a.download='客流研判-'+doc.key+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
async function records(alerts=false){
  dialog(alerts?'预警中心':'分析记录','<p class="hint">读取本地记录…</p>','medium')
  const log=await json('/api/history')
  const items=[]
  for(const key of [...log.map(f=>f.key),'street','walk']){
    let d
    try{d=await result(key)}catch{continue}
    const c=conf(d),vv=seriesOf(d,c)
    if(alerts){
      let prev=''
      vv.forEach((v,i)=>{
        const id=v.alerts&&!v.quality?v.top.k+':'+v.top.level:''
        if(id&&id!==prev)items.push({d,c,v,i})
        prev=id
      })
    }else items.push({d,c,v:vv.reduce((a,b)=>a.total>b.total?a:b),i:0})
  }
  if(!modal.open||!['预警中心','分析记录'].includes($('#modalTitle').textContent))return
  const html=items.map(({d,c,v,i})=>{
    const r=c.reviews[c.mode+':'+(d.videoUrl?d.frames[i].t:i)],t=alerts?`${zoneCode(v.top.k)} 区 ${esc(v.top.name)} · ${v.top.n} / ${v.top.limit} 人`:`${label(d)} · ${d.kind==='photo'?'全图':'峰值'}约 ${v.total} 人`
    return `<div class="logrow row"><button class="logitem" data-key="${d.key}" data-point="${i}">
      <img src="${d.frames[i].src}" alt=""><div><strong>${esc(d.name)}</strong><small>${t}</small><small>${sample(d)?d.source:date(d.created)}${alerts&&d.kind!=='photo'?' · '+v.t+' 秒':''}</small></div>
      ${alerts?`<span><span class="badge" style="--tone:${tone(v)}">${levels[v.top.level]}</span><small>${r?'已复核':'待复核'}</small></span>`:`<span class="quiet">${modelName(d,c.mode)}</span>`}
      ${icon('chevron-right')}</button>${!sample(d)&&!alerts?`<button class="icon danger" data-delete="${d.key}" title="删除记录">${icon('trash-2')}</button>`:''}</div>`
  }).join('')
  $('.scroll').innerHTML=(html||'<p class="desc">暂无触线记录。</p>')+`<p class="hint">${alerts?'连续采样中相同最高分区、相同级别仅列首次触线帧。点击回到证据帧复核。':'预置样例位于末尾。删除会移除本地预览、分析结果与本浏览器的复核信息。'}</p>`
}
function removeRecord(key){
  dialog('删除分析记录','<p class="desc">确认永久删除这条记录、抽帧预览及复核结果？原始素材不受影响。</p>','',cancel()+yes('确认删除','deleteNow','trash-2'))
  $('[data-act=deleteNow]').onclick=async()=>{
    try{
      await req('/api/results/'+key,{method:'DELETE',headers:{'X-Tide-Local':'1'}})
      localStorage.removeItem('tide:v1:'+key)
      if(doc.key===key)await load('street')
      await records()
    }catch(e){err(e)}
  }
}
const routes={inspect:()=>inspector.toggle(),demo:async()=>{if(isWalk())await load("street");else{await load("walk");play()}},
  home:()=>{closeDialog();window.scrollTo({top:0,behavior:'smooth'})},
  samples:openSamples, zones:openEditor, model:openModel, help, flow, rules:showRules, review,
  import:()=>importFiles(), close:closeDialog, alerts:()=>records(true),history:()=>records(),
  report:showReport,print:()=>window.print(),csv,play,prev:()=>seek(idx-1),next:()=>seek(idx+1),
  zoom:()=>{$('#visual').classList.toggle('big');if($('#visual').classList.contains('big'))pause()},
  fullscreen:()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('button')
  if(!b||busy||!doc)return
  const d=b.dataset
  try{
    if(d.act&&Object.hasOwn(routes,d.act))await routes[d.act]()
    if(d.view){if(previewTime!==null)pause();chooseView(d.view)}
    if(d.area!==undefined)showArea(+d.area)
    if(d.sample)await load(d.sample)
    if(d.key)await load(d.key,+d.point)
    if(d.model)editConfig({...config,mode:d.model})
    if(d.frame!==undefined)seek(+d.frame)
    if(d.delete)removeRecord(d.delete)
  }catch(error){err(error)}
})
modal.addEventListener('cancel',e=>{e.preventDefault();closeDialog()})
modal.addEventListener('close',()=>{if(focus!==null){focus=null;drawFrame()}})
document.addEventListener('keydown',e=>{
  if(!doc||modal.open)return
  if(e.altKey&&e.code==='KeyJ'){e.preventDefault();inspector.toggle();return}
  if(e.key==='Escape'&&!$('#inspect').hidden&&!$('#visual').classList.contains('big')){inspector.toggle(false);return}
  if(e.target.closest('input,textarea,select'))return
  if(e.key==='Escape')$('#visual').classList.remove('big')
  if(rows.length>1&&!$('#visual').classList.contains('big')){
    if(e.key==='ArrowRight')seek(idx+1)
    if(e.key==='ArrowLeft')seek(idx-1)
    if(e.code==='Space'&&!e.target.closest('button')){e.preventDefault();play()}
  }
})
$('#layer').addEventListener('click',e=>{
  if(view!=='zones')return
  const zone=config.zones.findIndex(z=>inside(e.offsetX/e.target.clientWidth,e.offsetY/e.target.clientHeight,z.points))
  if(zone>=0)showArea(zone)
})
document.addEventListener('dragover',e=>e.preventDefault())
document.addEventListener('drop',e=>{e.preventDefault();if(!busy&&doc&&e.dataTransfer?.files?.length)importFiles(e.dataTransfer.files)})
document.addEventListener('fullscreenchange',()=>{$('[data-act=fullscreen]').innerHTML=icon(document.fullscreenElement?'minimize':'maximize')})
$('#wipe').oninput=e=>$('#frame').style.setProperty('--wipe',e.target.value+'%')
$('#cards').addEventListener('pointerover',e=>{
  const b=e.target.closest('[data-area]')
  if(view==='zones'&&b&&!modal.open&&focus!==+b.dataset.area){focus=+b.dataset.area;drawFrame()}
})
$('#cards').addEventListener('pointerleave',()=>{if(!modal.open){focus=null;drawFrame()}})
new ResizeObserver(drawFrame).observe($('#stage'))
populate()
json('/api/health').then(data=>{
  health=data
  if(data.detector&&data.density)$('#status').textContent='本地引擎就绪'
  else throw new Error()
}).catch(()=>{$('#status').textContent='引擎未就绪';$('.light').style.background='#ff9a60'})
const inspector=setupInspector({
  context:()=>({doc,rows,idx,model:modelName()}),
  pause,showArea,
  clearFocus(){focus=null;drawFrame()},
  locate(point,zone){
    pause()
    idx=point
    chooseView('zones')
    focus=zone<0?null:zone
    render()
  }
})
const initQuery=new URLSearchParams(location.search)
load(initQuery.get('sample')==='walk'?'walk':'street').then(()=>{
  if(initQuery.get('inspect')==='1')inspector.toggle(true)
}).catch(()=>{$('#loading').innerHTML='请从「一键启动」打开工作台，或检查样例文件是否完整。'})
