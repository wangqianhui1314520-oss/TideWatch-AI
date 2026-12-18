import {colors,levels,zoneCode} from './logic.mjs'
export const icon = name => '<svg aria-hidden="true" class="i"><use href="/web/icons.svg#'+name+'"/></svg>'
export const esc = s=>String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const pct = z=>Math.round(z.ratio*100)+'%'
export const sec = v=>String(Math.floor(v/60)).padStart(2,'0')+':'+String(Math.floor(v%60)).padStart(2,'0')

export function gauge(v){
  const z=v.top, warn=!!v.quality
  const pos=(a,r)=>[160+r*Math.cos(a*Math.PI/180),126+r*Math.sin(a*Math.PI/180)]
  const tick=(a,r,r2,color,w=1)=>{let [x,y]=pos(a,r),[x2,y2]=pos(a,r2);return '<line x1="'+x+'" y1="'+y+'" x2="'+x2+'" y2="'+y2+'" stroke="'+color+'" stroke-width="'+w+'" />'}
  const start=160, span=220
  const arc=(a,b,r)=>'M'+pos(a,r)+' A'+r+' '+r+' 0 '+(b-a>180?1:0)+' 1 '+pos(b,r)
  let s='<svg viewBox="0 0 320 176" fill="none"><defs><linearGradient id="spectrum"><stop stop-color="#28ddcb"/><stop offset=".32" stop-color="#64e8b2"/><stop offset=".53" stop-color="#ffda68"/><stop offset=".74" stop-color="#ff9848"/><stop offset="1" stop-color="#ff5b65"/></linearGradient><radialGradient id="shimmer"><stop stop-color="var(--risk)" stop-opacity=".09"/><stop offset="1" stop-color="var(--risk)" stop-opacity="0"/></radialGradient></defs>'
  s+='<ellipse cx="160" cy="115" rx="144" ry="100" fill="url(#shimmer)"/>'
  for(let i=0;i<=60;i++)s+=tick(start+span*i/60,114,i%5===0?123:119,i%5===0?'#778898':'#435164',1.35)
  s+='<path d="'+arc(start,start+span,104)+'" stroke="url(#spectrum)" stroke-width="10" stroke-dasharray="2.55 1.44" opacity="'+(warn?.24:1)+'"/>'
  s+='<path d="'+arc(start+3,start+span-3,91)+'" stroke="#4c5e6f" stroke-opacity=".5"/>'
  if(!warn){
    const a=start+span*Math.min(1,z.ratio/1.5), [x,y]=pos(a,104)
    s+='<circle class="pulse" cx="'+x+'" cy="'+y+'" r="14" fill="var(--risk)" opacity=".28"/><circle cx="'+x+'" cy="'+y+'" r="7" stroke="white" stroke-width="3" fill="var(--risk)"/>'
  }
  const text=warn?'需人工核查':z.level===1&&z.eta?'趋势提醒':levels[z.level]
  return s+'</svg><div class="dialtext"><strong>'+text+'</strong><small>'+(warn?'画面质量不足':'<span>最高预警线</span>占比 <b>'+pct(z)+'</b>')+'</small></div>'
}

export function polygon(ctx,p,colour,w,h,width=1.6,closed=true,hollow=false){
  ctx.save()
  ctx.beginPath()
  p.forEach(([x,y],i)=>i?ctx.lineTo(x*w,y*h):ctx.moveTo(x*w,y*h))
  if(closed)ctx.closePath()
  ctx.lineJoin='round'
  ctx.lineWidth=width
  ctx.strokeStyle=colour
  if(closed&&!hollow){ctx.fillStyle=colour+'1f';ctx.fill()}
  ctx.shadowColor='#07101899';ctx.shadowBlur=4;ctx.stroke()
  ctx.shadowBlur=0
  for(let [x,y] of p){
    ctx.beginPath();ctx.arc(x*w,y*h,Math.min(4,width+1.5),0,Math.PI*2)
    ctx.fillStyle=colour;ctx.fill();ctx.strokeStyle='#fbffffde';ctx.lineWidth=1.2;ctx.stroke()
  }
  ctx.restore()
}

export function ctxFor(c,w,h){
  const r=Math.min(2,window.devicePixelRatio||1)
  c.width=Math.round(w*r); c.height=Math.round(h*r)
  const ctx=c.getContext('2d')
  ctx.scale(r,r)
  return ctx
}

function heat(ctx,w,h,frame,mode){
  const ww=250,hh=Math.max(1,Math.round(ww*h/w))
  let map=new Float32Array(ww*hh)
  function spot(x,y,energy,r){
    const sx=x*ww,sy=y*hh,range=Math.ceil(2.4*r)
    for(let j=Math.max(0,Math.floor(sy)-range);j<Math.min(hh,sy+range);j++){
      for(let i=Math.max(0,Math.floor(sx)-range);i<Math.min(ww,sx+range);i++){
        map[j*ww+i]+=energy*Math.exp(-((i-sx)**2+(j-sy)**2)/(2*r*r))
      }
    }
  }
  const g=frame.grid
  const radius=Math.max(2.2,Math.min(ww,hh)*.047)
  if(mode==='box') frame.boxes.forEach(([a,b,c,d])=>spot((a+c)/2,(b+d)/2,1,radius))
  else g.forEach((row,j)=>row.forEach((v,i)=>{if(v>.0005)spot((i+.5)/row.length,(j+.5)/g.length,v,radius*.82)}))
  const tmp=document.createElement('canvas')
  tmp.width=ww;tmp.height=hh
  const c=tmp.getContext('2d'), image=c.createImageData(ww,hh)
  const peak=map.reduce((a,b)=>Math.max(a,b),.01)
  const palette=[[35,80,255],[24,138,255],[4,240,224],[115,251,92],[255,221,18],[255,109,18],[255,35,30]]
  map.forEach((m,i)=>{
    const q=Math.pow(m/peak,.65),t=q*6,k=Math.min(5,Math.floor(t))
    for(let j=0;j<3;j++)image.data[i*4+j]=palette[k][j]+(t-k)*(palette[k+1][j]-palette[k][j])
    image.data[i*4+3]=Math.min(197,q*510)
  })
  c.putImageData(image,0,0)
  ctx.fillStyle='#0315214f';ctx.fillRect(0,0,w,h)
  ctx.drawImage(tmp,0,0,w,h)
}

export function draw(c,labels,frame,v,layer,mode,focus){
  const w=c.clientWidth,h=c.clientHeight
  if(!w||!h)return
  const ctx=ctxFor(c,w,h)
  labels.replaceChildren()
  if(layer==='raw')return
  if(layer==='heat'||layer==='compare'){heat(ctx,w,h,frame,mode);return}
  if(layer==='boxes'){
    ctx.fillStyle='#040f203a';ctx.fillRect(0,0,w,h)
    for(const [a,b,x,y] of frame.boxes){
      ctx.strokeStyle='#55ffe4';ctx.lineWidth=1.35
      ctx.strokeRect(a*w,b*h,(x-a)*w,(y-b)*h)
      ctx.fillStyle='#4affda18';ctx.fillRect(a*w,b*h,(x-a)*w,(y-b)*h)
      ctx.beginPath();ctx.arc((a+x)*w/2,(b+y)*h/2,1.95,0,Math.PI*2);ctx.fillStyle='#e6fff8';ctx.fill()
    }
    return
  }
  ctx.fillStyle='#06193122';ctx.fillRect(0,0,w,h)
  const used=[]
  for(const z of v.rows) {
    const p=z.points,col=v.quality?'#afbdcc':colors[z.level],selected=focus===z.k
    if(focus!==null&&!selected)ctx.globalAlpha=.43
    polygon(ctx,p,col,w,h,selected?2.7:1.65)
    ctx.globalAlpha=1
    let x=p.reduce((a,b)=>a+b[0],0)/p.length*w
    let y=Math.min(...p.map(pt=>pt[1]))*h
    const button=document.createElement('button')
    button.className='tag'
    button.style.setProperty('--tone',col)
    button.dataset.area=z.k
    button.title=z.name+' · 点击查看区域详情'
    button.innerHTML='<b>'+zoneCode(z.k)+'</b>'+(w>=640?esc(z.name):'')+'<strong>'+z.n+' 人</strong>'
    labels.append(button)
    const dx=button.offsetWidth/2+7
    x=Math.max(dx,Math.min(w-dx,x))
    y=y>100?y-19:Math.max(87,y+31)
    if(z.k===2&&p.length===4&&h>300)y+=53
    if(z.k===1&&p.length===4&&h>300)y+=12
    for(const prev of used){
      if(Math.abs(x-prev.x)<dx+prev.dx&&Math.abs(y-prev.y)<40)y=prev.y+40
    }
    y=Math.max(15,Math.min(h-(h<210?20:63),y))
    used.push({x,y,dx})
    button.style.left=x+'px';button.style.top=y+'px'
    if(focus!==null&&!selected)button.style.opacity=.65
  }
}
