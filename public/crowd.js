import {analyze,validPolygon} from './metrics.js'
import {renderMap,tones,names,code} from './map.js'
import {createLamp} from './lamp.js'
const $=id=>document.getElementById(id),put=(id,s)=>$(id).textContent=s, pad=i=>('0'+i).slice(-2)
const paths={
 back:'M20 12H4m7-7-7 7 7 7', left:'m15 5-7 7 7 7',right:'m9 5 7 7-7 7',
 close:'M5 5l14 14M5 19 19 5',full:'M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15',
 chip:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3',
 pen:'M6 4h-2v2h2ZM4 18h2v2h-2zM18 18h2v2h-2zM5 6v12M6 19h12M6 5l10 2 3 11M15 6h3v3h-3z',
 upload:'M12 16V3m-6 6 6-6 6 6M4 15v5h16v-5',flame:'M13 2C14 8 6 8 6 14L4 11C1 27 26 24 19 10c-2-4-4-6-6-8ZM12 13q-6 7 0 8 6-1 0-8Z',
 scan:'M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15 M3 12H21 M10 8h4M10 16h4',
 sliders:'M3 7h4m4 0h10M3 17h9m4 0h5M7 5h4v4H7ZM12 15h4v4h-4Z',
 trash:'M3 6h18M9 3h6M5 6l1 15h12l1-15M10 10v7m4-7v7'
}
document.querySelectorAll('[data-i]').forEach(b=>{
 b.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+paths[b.dataset.i]+'"/></svg>')
 if(b.title)b.setAttribute('aria-label',b.title)
})
let toastTimer
function say(s){
 put('snack',s);$('snack').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('snack').hidden=true,4700)
}
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const defaults=[.5,1,1.5]
let levels=defaults
try{
 const saved=JSON.parse(localStorage.getItem('sentinel-t01-limits'))
 if(saved?.length===3&&saved.every((n,i)=>Number.isFinite(n)&&n<=999&&n>(saved[i-1]||0)))levels=saved
}catch{}
let state=null,result=null,pick=0,loading=null,pending=[],paused=false,edit=null,draw=null
const view={heat:true,boxes:false}
const lamp=createLamp(({connected,busy,message})=>{
 $('hardware').classList.toggle('connected',connected);$('connect').disabled=busy
 put('lampTip',message);put('connect',connected?'断开灯板':'连接灯板')
})
function signal(){
 const level=paused||!result||loading||edit?null:Math.max(...result.frames.at(-1).zones.map(z=>z.level))
 lamp.update(level)
 $('lamps').innerHTML=names.map((name,i)=>`<span style="--tone:${tones[i]}" class="${level===i?'lit':''}">${name}灯</span>`).join('')
}
$('hardware').onclick=()=>{signal();$('device').showModal()}
$('connect').onclick=()=>lamp.connected?lamp.disconnect():lamp.connect()
$('lightOff').onclick=()=>{paused=!paused;put('lightOff',paused?'恢复输出':'暂停输出');signal()}
$('full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{say('请使用浏览器全屏快捷键')}}
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close())
const rect=(x,y,r,b)=>[[x,y],[r,y],[r,b],[x,b]]
function preset(type,n=100){
 if(type==='street')return {title:'黎黄陂路 · 街口',zones:[
  {name:'转角广场',area:32,poly:[[.12,.41],[.22,.25],[.56,.38],[.62,.58],[.36,.68],[.14,.57]]},
  {name:'东侧步道',area:45,poly:[[.65,.45],[.87,.14],[.98,.20],[.98,.74],[.78,.72]]},
  {name:'南侧街口',area:50,poly:[[.18,.69],[.63,.63],[.79,.96],[.09,.96]]}
 ],gate:null}
 if(type==='seq')return {title:'街区入口 · 过线测试',zones:[{name:'入口内侧',area:4,poly:rect(.06,.65,.94,.98)}],gate:[[.06,.65],[.94,.65]]}
 return {title:$('place').value.trim()||'本地图片',zones:[{name:'全图',area:n,poly:rect(0,0,1,1)}],gate:null}
}
function dispose(s){s?.frames.forEach(f=>URL.revokeObjectURL(f.url))}
const collator=new Intl.Collator('zh-CN',{numeric:true})
function offer(files){
 if(edit||loading){say('请先完成编辑或等待当前分析结束');return}
 if(!files.length)return
 if(files.length>20||files.some(f=>!(/\.(jpe?g|png|webp)$/i).test(f.name)||f.size>20*1024*1024)||files.reduce((a,b)=>a+b.size,0)>120*1024*1024){
  say('每组 1–20 张 JPG / PNG / 静态 WebP，每张 ≤20 MB，合计 ≤120 MB');return
 }
 pending=[...files].sort((a,b)=>collator.compare(a.name,b.name))
 put('importSummary',files.length===1?'单张图片 · '+files[0].name:files.length+' 张 · 按文件名自然排序：'+pending[0].name+' → '+pending.at(-1).name+'。请确认同机位、同尺寸、等间隔。')
 $('intervalBox').hidden=files.length===1;$('spacing').disabled=files.length===1
 $('allowed').checked=false;$('upload').showModal()
}
$('upload').onclose=()=>{pending=[]}
$('uploadForm').onsubmit=e=>{
 e.preventDefault()
 const files=pending
 $('upload').close()
 load('local',files)
}
$('file').onchange=e=>{offer(Array.from(e.target.files));e.target.value=''}
$('import').onclick=$('local').onclick=()=>{if(!loading&&!edit)$('file').click()}
for(const type of ['street','seq'])$(type).onclick=()=>load(type)
$('clear').onclick=()=>{if(loading||edit)return;dispose(state);state=null;result=null;$('photo').removeAttribute('src');$('overlay').width=1;load('street')}
document.ondragover=e=>{e.preventDefault();$('stage').classList.add('drag')}
document.ondragleave=e=>{if(!e.relatedTarget)$('stage').classList.remove('drag')}
document.ondrop=e=>{e.preventDefault();$('stage').classList.remove('drag');if(!document.querySelector('dialog[open]'))offer([...e.dataTransfer.files])}
function controls(){
 for(const id of ['street','seq','local','import','edit','seconds','clear','threshold','heat','boxes'])$(id).disabled=!!loading||!!edit||(!state&&!['street','seq','local','import'].includes(id))
 $('loading').hidden=!loading
 $('stage').classList.toggle('partial',!!loading&&!!state)
 signal()
}
async function load(type,files){
 if(loading||edit)return
 const old=state,oldPick=pick,group=files||Array.from({length:type==='seq'?8:1},(_,i)=>type==='seq'?'seq'+pad(i+1)+'.jpg':'street.png')
 const next={type,...preset(type,+$('square').value),frames:[],index:0,seconds:files?.length>1?+$('spacing').value:10}
 if(type==='local'&&group.length>1)next.gate=[[.05,.58],[.95,.58]]
 loading=new AbortController()
 const {signal}=loading
 controls()
 try{
  for(const [i,f] of group.entries()){
   put('progress','本机检测　'+pad(i+1)+' / '+pad(group.length))
   const blob=files?f:await fetch('/samples/'+f,{signal}).then(r=>{if(!r.ok)throw Error('样图未找到');return r.blob()})
   const r=await fetch('/api/vision',{method:'POST',headers:{'X-Sentinel':'1','X-Precision':(!files||$('tile').checked)?'tile':'fast'},body:blob,signal})
   const data=await r.json()
   if(!r.ok)throw Error('第 '+(i+1)+' 张：'+(data.error||'本地识别服务不可用'))
   const first=next.frames[0]
   if(first&&(first.width!==data.width||first.height!==data.height))throw Error('同组图片的方向或分辨率不一致，请分开导入。')
   const item={...data,url:URL.createObjectURL(blob),name:files?f.name:f}
   next.frames.push(item)
   const check=new Image();check.src=item.url;await check.decode()
   if(signal.aborted)throw Error('已取消')
   if(check.naturalWidth!==item.width||check.naturalHeight!==item.height)throw Error('浏览器与模型解码尺寸不一致，请转存为 PNG。')
   state=next;state.index=i;pick=0;view.heat=type!=='seq';view.boxes=type==='seq'
   refresh()
  }
  dispose(old)
 }catch(e){
  dispose(next);state=old;pick=oldPick
  if(state)refresh()
  else{$('photo').removeAttribute('src');$('overlay').width=1;result=null;for(const id of ['total','in','out','proof','zoneList','chart','bands','explain','estimate','filename','markers','title'])put(id,'—')}
  say(signal.aborted?'分析已取消':e.message)
 }finally{loading=null;controls()}
}
$('cancelLoad').onclick=()=>loading?.abort()
function map(){
 if(!state||!result)return
 renderMap($('overlay'),state.frames[state.index],edit||state,result.frames.at(-1),edit?edit.index:pick,
   {...view,edit:!!edit,paint:draw?.key,points:draw?.points,hover:draw?.hover})
 $('scale').hidden=!view.heat||!!edit
}
new ResizeObserver(map).observe($('stage'))
for(const id of ['heat','boxes'])$(id).onclick=()=>{view[id]=!view[id];$(id).setAttribute('aria-pressed',view[id]);map()}
function go(i){
 if(!state||loading||edit||i<0||i>=state.frames.length)return
 state.index=i;refresh()
}
$('prev').onclick=()=>go(state.index-1);$('next').onclick=()=>go(state.index+1)
$('seconds').onchange=()=>{
 if(!$('seconds').checkValidity()||!+$('seconds').value){$('seconds').value=state.seconds;say('拍摄间隔范围为 0.1–600 秒');return}
 state.seconds=+$('seconds').value;refresh()
}
document.onkeydown=e=>{
 if(document.querySelector('dialog[open]')||e.target.tagName==='INPUT'||!state)return
 if(e.key==='ArrowLeft')go(state.index-1)
 if(e.key==='ArrowRight')go(state.index+1)
 if(e.key==='Escape'&&edit)$('discard').click()
}
function refresh(){
 const {frames,index:i,zones,seconds,gate,type}=state,f=frames[i]
 result=analyze(frames.slice(0,i+1),zones,gate,seconds,levels)
 const data=result.frames.at(-1)
 for(const id of ['street','seq','local'])$(id).classList.toggle('active',id===type)
 for(const id of ['heat','boxes'])$(id).setAttribute('aria-pressed',view[id])
 $('photo').src=f.url
 put('title',state.title);put('source',type==='local'?'本地静态图':'AI 合成')
 put('total',data.total);put('in',data.inCount??'—');put('out',data.outCount??'—')
 put('index',pad(i+1)+' / '+pad(frames.length));put('filename',f.name)
 put('proof',(f.precise?'精检 · ':'快检 · ')+f.width+' × '+f.height+'　'+Math.round(f.ms)+' ms')
 $('hint').hidden=frames.length>1;$('steps').hidden=frames.length===1;$('seconds').value=seconds
 $('clear').hidden=type!=='local'
 $('markers').innerHTML=frames.map((_,n)=>`<button class="${i===n?'active':''}" data-frame="${n}" title="第 ${n+1} 张 · ${+(n*seconds).toFixed(2)} 秒">${n+1}</button>`).join('')
 $('prev').disabled=i===0;$('next').disabled=i===frames.length-1
 $('zoneList').innerHTML=zones.map((z,n)=>{
  const {count,level,density}=data.zones[n]
  return `<button data-zone="${n}" class="${n===pick?'picked':''}" style="--tone:${tones[level]};--fill:${Math.min(100,density/levels[2]*100)}%">
   <div class="zoneTop"><span class="code">${code(n)}</span><b>${esc(z.name)}</b><strong>${count}</strong> 人 <span class="badge">${names[level]}</span></div>
   <div class="zoneBottom"><span>${z.area} m²</span><i></i><span>${density.toFixed(2)} 人/m²</span></div></button>`
 }).join('')
 $('bands').innerHTML=names.map((n,j)=>`<span style="--tone:${tones[j]}">${n[0]} ${j?'≥ '+levels[j-1]:'&lt; '+levels[0]}</span>`).join('')
 trend();map();signal()
}
$('markers').onclick=e=>{if(e.target.dataset.frame!=null)go(+e.target.dataset.frame)}
$('zoneList').onclick=e=>{const b=e.target.closest('[data-zone]');if(b&&!loading){pick=+b.dataset.zone;refresh()}}
function trend(){
 const forecast=result.forecasts[pick],info=result.forecastInfo
 put('forecastTitle',code(pick)+' 区 · 未来 10 分钟')
 if(!forecast){
  put('estimate','等待序列')
  $('chart').innerHTML='<span>至少需要 3 张同机位等间隔图片</span><button id="tryMore">'+(state.frames.length>2?'查看最后一张 →':'试用进出序列 →')+'</button>'
  $('tryMore').onclick=()=>state.frames.length>2?go(state.frames.length-1):load('seq')
  put('explain','单张图片无法判断进出方向或未来人数。');return
 }
 const observed=result.frames.map(f=>f.zones[pick].count)
 const now=observed.at(-1),end=forecast.at(-1),amounts=[now,...forecast]
 put('estimate','+10 min  '+end+' 人')
 const ceiling=Math.max(2,Math.ceil(Math.max(...amounts,...observed)*1.12)),y=n=>88-n/ceiling*74
 const x=i=>118+20*i,old=observed.map((v,j)=>[26+92*j/(observed.length-1),y(v)])
 const est=amounts.map((v,j)=>[x(j),y(v)])
 const lines=points=>points.map(p=>p.join(',')).join(' ')
 $('chart').innerHTML=`<svg viewBox="0 0 344 114" aria-label="已观测 ${observed.join('、')}，未来每分钟预测 ${forecast.join('、')} 人" style="font:11px digits, sans-serif">
 <defs><linearGradient id="shade" x2="0" y2="1"><stop stop-color="#55d9ec" stop-opacity=".27"/><stop offset="1" stop-color="#55d9ec" stop-opacity=".01"/></linearGradient></defs>
 ${[0,Math.round(ceiling/2),ceiling].map(n=>`<path d="M26 ${y(n)}H320" stroke="#233d4c" stroke-dasharray="3 3"/><text x="20" y="${y(n)+4}" fill="#89a6bc" text-anchor="end">${n}</text>`).join('')}
 <path d="M118 8v81" stroke="#567189" stroke-dasharray="2 3"/><polygon points="26,88 ${lines(old)} ${lines(est)} 318,88" fill="url(#shade)"/>
 <polyline points="${lines(old)}" fill="none" stroke="#60e9f6" stroke-width="2.2"/>
 <polyline points="${lines(est)}" fill="none" stroke="#ffc17d" stroke-width="2" stroke-dasharray="4 3"/>
 ${est.map(([a,b],n)=>`<circle cx="${a}" cy="${b}" r="${n%5===0?3.4:2.2}" fill="${n?'#ffc17d':'#60e9f6'}"><title>${n?'+'+n+' 分钟':'当前'}：${amounts[n]} 人</title></circle>`).join('')}
 <g fill="#9fb7c8"><text x="26" y="106">-${+info.spanSeconds.toFixed(1)}s</text><text x="105" y="106">现在</text><text x="203" y="106">+5m</text><text x="296" y="106">+10m</text></g></svg>`
 put('explain','青线为观测，橙线为衰减外推。基于最近 '+info.samples+' 张，仅供趋势参考。')
}
function thresholdInputs(t){
 $('thresholdInputs').innerHTML=names.map((n,i)=>`<label style="--tone:${tones[i]}">${n}${i?'下限':'区间'}${i?`<input id="density${i}" value="${t[i-1]}" type="number" min="0.01" max="999" step=".01" required>`:'<span>低于黄色下限</span>'}</label>`).join('')
}
$('threshold').onclick=()=>{thresholdInputs(levels);$('limits').showModal()}
$('defaults').onclick=()=>thresholdInputs(defaults)
$('limform').onsubmit=e=>{
 e.preventDefault()
 const t=[1,2,3].map(n=>+$('density'+n).value)
 if(!(t[0]<t[1]&&t[1]<t[2])){
  const el=$('density2');el.setCustomValidity('阈值必须满足：黄 < 橙 < 红');el.reportValidity();el.setCustomValidity('');return
 }
 levels=t;try{localStorage.setItem('sentinel-t01-limits',JSON.stringify(t))}catch{}
 $('limits').close();refresh();say('分区预警已按新阈值重算')
}
function editor(){
 for(const key of ['zones','forecast'])$(key).hidden=!!edit
 $('editor').hidden=!edit
 $('paintTools').hidden=!draw
 controls()
 if(!edit){map();return}
 const gate=edit.index==='gate'
 $('gateEdit').hidden=!gate;$('regionEdit').hidden=gate
 $('pills').innerHTML=[...edit.zones.map((_,n)=>`<button data-key="${n}" class="${edit.index===n?'active':''}">${code(n)}</button>`),
 edit.zones.length<5?'<button data-key="add">＋ 区域</button>':'',`<button data-key="gate" class="${gate?'active':''}">进出线</button>`].join('')
 if(!gate){
  const z=edit.zones[edit.index]
  $('regionName').value=z.name;$('area').value=z.area||'';$('removeZone').disabled=edit.zones.length===1
 }
 $('flip').disabled=!edit.gate;$('noGate').disabled=!edit.gate
 if(draw){
  put('paintText',gate?'依次点选闸线两端':'点击画面添加顶点 · 已选 '+draw.points.length+' 点')
  $('closePoly').hidden=gate;$('undo').disabled=!draw.points.length
 }
 map()
}
$('edit').onclick=()=>{edit={zones:structuredClone(state.zones),gate:structuredClone(state.gate),index:pick};editor()}
function startPaint(){draw={key:edit.index,points:[]};$('overlay').classList.add('drawing');editor()}
function stopPaint(){draw=null;$('overlay').classList.remove('drawing');$('paintTools').hidden=true}
$('redraw').onclick=$('redrawGate').onclick=startPaint
$('regionName').oninput=e=>{edit.zones[edit.index].name=e.target.value;map()}
$('area').oninput=e=>edit.zones[edit.index].area=+e.target.value
$('pills').onclick=e=>{
 const k=e.target.dataset.key;if(k==null)return
 if(draw?.points.length){say('请先完成绘制或撤销全部点');return}
 stopPaint()
 if(k==='add'){
  edit.index=edit.zones.length;edit.zones.push({name:'区域 '+code(edit.index),area:10,poly:[]});startPaint()
 }else{edit.index=k==='gate'?'gate':+k;if(k==='gate'&&!edit.gate)startPaint();else editor()}
}
$('removeZone').onclick=()=>{stopPaint();edit.zones.splice(edit.index,1);edit.index=0;editor()}
$('noGate').onclick=()=>{stopPaint();edit.gate=null;editor()}
$('flip').onclick=()=>{stopPaint();edit.gate.reverse();editor()}
$('undo').onclick=()=>{draw.points.pop();editor()}
$('closePoly').onclick=()=>{
 if(draw.points.length<3||!validPolygon(draw.points)){say('需要至少 3 个不同顶点，请避免自交或重合');return}
 edit.zones[edit.index].poly=draw.points;stopPaint();editor()
}
function point(e){
 const r=$('overlay').getBoundingClientRect()
 return [(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height].map(n=>Math.max(0,Math.min(n,1)))
}
$('overlay').onpointermove=e=>{if(draw){draw.hover=point(e);map()}}
$('overlay').onclick=e=>{
 if(!draw)return
 const p=point(e)
 if(draw.points.length>=20){say('最多 20 个点');return}
 if(draw.key==='gate'&&draw.points.length){
  if(Math.hypot(p[0]-draw.points[0][0],p[1]-draw.points[0][1])<.03){say('线段太短，请重新选择终点');return}
  edit.gate=[draw.points[0],p];stopPaint()
 }else draw.points.push(p)
 editor()
}
$('discard').onclick=()=>{stopPaint();edit=null;editor()}
$('save').onclick=()=>{
 if(draw?.points.length){say('请先完成绘制');return}
 const bad=edit.zones.findIndex(z=>!z.name.trim()||!(z.area>=.1&&z.area<=1000000)||!validPolygon(z.poly))
 if(bad>=0){say('请检查 '+code(bad)+' 区名称、面积或图形');return}
 try{analyze(state.frames,edit.zones,edit.gate,state.seconds,levels)}catch(e){say(e.message);return}
 state.zones=edit.zones;state.gate=edit.gate;pick=edit.index==='gate'?0:edit.index
 edit=null;stopPaint();refresh();editor();say('区域、进出线和统计已更新')
}
load('street')

const embedded=window.parent!==window
$('sendReview').hidden=!embedded
$('saveProof').hidden=embedded
function evidence(send){
 if(!state||!result||loading||edit||!$('photo').complete||!$('photo').naturalWidth)return say('请等待当前画面就绪并结束编辑')
 const {zones,total}=result.frames.at(-1), z=zones[pick],name=state.zones[pick].name,f=state.frames[state.index]
 const c=document.createElement('canvas'),w=c.width=send?760:1440,h=Math.max(1,Math.round(w*f.height/f.width))
 if(h>4800)return say('长图请先裁切为常规比例')
 c.height=h+(send?56:94)
 const ctx=c.getContext('2d')
 ctx.fillStyle='#071627';ctx.fillRect(0,0,c.width,c.height)
 ctx.drawImage($('photo'),0,0,w,h);ctx.drawImage($('overlay'),0,0,w,h)
 const text=state.title+' · '+name+'  '+z.count+' 人  /  '+z.density.toFixed(2)+' 人/m² · '+names[z.level]+'提示'
 const note=(state.type==='local'?'本地静态图':'AI 合成')+' · 第 '+(state.index+1)+' 张 · 全图 '+total+' 人 · '+text
 ctx.fillStyle=tones[z.level];ctx.font=(send?'bold 17px':'bold 28px')+' "Microsoft YaHei",sans-serif'
 ctx.fillText(text,18,h+(send?23:37),w-36)
 ctx.fillStyle='#d3e5eb';ctx.font=(send?'14px':'22px')+' "Microsoft YaHei",sans-serif'
 ctx.fillText((state.type==='local'?'本地静态图':'AI 合成')+' · 全图 '+total+' 人 · 黄 / 橙 / 红下限 '+levels.join(' / ')+'　仅供人工复核',18,h+(send?45:74),w-36)
 if(send&&embedded){
   parent.postMessage({type:'sentinel-event',module:'01',camera:'A',title:'客流复核 · '+names[z.level],note,image:c.toDataURL('image/jpeg',.74)},'http://127.0.0.1:19000')
   say('已发送所选分区，请在综合端确认')
 }else{
   const link=document.createElement('a');link.href=c.toDataURL('image/jpeg',.93);link.download='客流复核-'+code(pick)+'-'+(state.index+1)+'.jpg';link.click()
   try{fetch('/api/reviews',{method:'POST',headers:{'Content-Type':'application/json','X-Sentinel':'1'},body:JSON.stringify({zone:name,value:z.count,level:z.level,total,source:state.type})}).then(r=>r.ok?r.json():null).then(d=>{if(d&&d.total)say('已导出复核图，并写入本机 SQLite 复核库（累计 '+d.total+' 条）')}).catch(()=>{})}catch(e){}
 }
}
$('sendReview').onclick=()=>evidence(true)
$('saveProof').onclick=()=>evidence(false)
