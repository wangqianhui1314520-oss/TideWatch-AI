// 图层坐标：检测框以原图像素保存，区域和闸线使用归一化坐标。
export const tones=['#58b6ff','#ffe061','#ff9946','#ff575d']
export const names=['蓝色','黄色','橙色','红色']
export const code=i=>String.fromCharCode(65+i)
const cache=new WeakMap()
function heatmap(frame){
 if(cache.has(frame))return cache.get(frame)
 const {width:w,height:h,boxes}=frame, scale=560/Math.max(w,h)
 const mask=document.createElement('canvas')
 const W=mask.width=Math.max(1,Math.round(w*scale)),H=mask.height=Math.max(1,Math.round(h*scale))
 const c=mask.getContext('2d'),pixels=c.createImageData(W,H),arr=new Float32Array(W*H)
 const sigma=Math.max(4,Math.min(W,H)*.051),radius=Math.ceil(3*sigma)
 let peak=.01
 for(const [l,,r,b] of boxes){
  const x=Math.round((l+r)*scale/2),y=Math.round(b*scale)
  for(let j=Math.max(0,y-radius);j<Math.min(H,y+radius+1);j++){
   for(let i=Math.max(0,x-radius);i<Math.min(W,x+radius+1);i++){
    const idx=j*W+i
    arr[idx]+=Math.exp(-((i-x)**2+(j-y)**2)/(2*sigma*sigma))
    peak=Math.max(peak,arr[idx])
   }
  }
 }
 const stops=[[35,70,240],[14,184,255],[19,247,229],[81,248,110],[255,231,46],[255,126,19],[255,26,28]]
 for(let i=0;i<arr.length;i++){
  const v=Math.sqrt(arr[i]/peak),p=v*(stops.length-1),n=Math.min(stops.length-2,Math.floor(p))
  for(let ch=0;ch<3;ch++)pixels.data[i*4+ch]=stops[n][ch]*(1-(p-n))+stops[n+1][ch]*(p-n)
  pixels.data[i*4+3]=Math.min(188,v*390)
 }
 c.putImageData(pixels,0,0);cache.set(frame,mask);return mask
}
export function renderMap(canvas,frame,config,result,selected,options){
 const {width:w,height:h}=frame
 const stage=canvas.parentElement.parentElement,k=Math.min(stage.clientWidth/w,stage.clientHeight/h)
 const W=w*k,H=h*k,r=Math.min(2,window.devicePixelRatio||1)
 if(!W||!H)return
 Object.assign(canvas.parentElement.style,{width:W+'px',height:H+'px'})
 canvas.width=Math.round(W*r);canvas.height=Math.round(H*r)
 const c=canvas.getContext('2d');c.scale(r,r);c.lineJoin='round';c.lineCap='round'
 const size=Math.max(11,Math.min(Math.round(W*.016),22)), px=([x,y])=>[x*W,y*H]
 function path(pts,closed=false){
  c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));if(closed)c.closePath()
 }
 function dot([x,y],s,color){
  c.fillStyle=color;c.beginPath();c.arc(x,y,s,0,Math.PI*2);c.fill()
 }
 function tag(x,y,text,color){
  c.font='bold '+size+'px "Microsoft YaHei",sans-serif'
  const width=c.measureText(text).width+size*1.4,height=size*2.1
  x=Math.max(3,Math.min(W-width-3,x));y=Math.max(3,Math.min(H-height-3,y))
  c.beginPath();c.roundRect(x,y,width,height,4);c.fillStyle='#041320ed';c.fill();c.strokeStyle=color;c.lineWidth=1;c.stroke()
  c.fillStyle=color;c.fillRect(x,y+3,3,height-6)
  c.fillStyle='#fff';c.textBaseline='middle';c.fillText(text,x+.72*size,y+height/2)
 }
 function arrow([x,y],[a,b],color){
  const angle=Math.atan2(b-y,a-x)
  c.strokeStyle=color;c.lineWidth=3;path([[x,y],[a,b]]);c.stroke()
  path([[a-10*Math.cos(angle-.55),b-10*Math.sin(angle-.55)],[a,b],[a-10*Math.cos(angle+.55),b-10*Math.sin(angle+.55)]]);c.stroke()
 }
 if(options.heat&&!options.edit)c.drawImage(heatmap(frame),0,0,W,H)
 const tags=[]
 config.zones.forEach((z,i)=>{
  if(!z.poly?.length||options.paint===i)return
  const pts=z.poly.map(px),tone=options.edit?'#80f4ff':tones[result.zones[i].level],focus=i===selected
  path(pts,true);c.fillStyle=tone+(focus?'18':'0b');c.fill()
  c.lineWidth=focus?2.4:1.5;c.strokeStyle=tone;c.stroke()
  pts.forEach(p=>dot(p,focus?3:2,tone))
  const [x,y]=pts[0]
  tags.push([x+1,y-size*2.45,code(i)+'  '+z.name+(options.edit?'':'   '+result.zones[i].count+' 人'),tone])
 })
 if(options.boxes||options.edit){
  c.lineWidth=1.15
  frame.boxes.forEach(([l,t,r,b])=>{
   c.strokeStyle='#73f6ffdf';c.strokeRect(l*k,t*k,(r-l)*k,(b-t)*k);dot([(l+r)*k/2,b*k],2.35,'#eaffff')
  })
 }
 if(config.gate?.length===2&&options.paint!=='gate'){
  const [a,b]=config.gate.map(px),dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy)
  const mid=[a[0]+dx*.52,a[1]+dy*.52],to=[mid[0]-dy/len*34,mid[1]+dx/len*34]
  path([a,b]);c.lineWidth=4;c.strokeStyle='#03101ea8';c.stroke()
  c.setLineDash([10,5]);c.lineWidth=2.4;c.strokeStyle='#83ffff';c.stroke();c.setLineDash([])
  dot(a,5,'#b5ffff');dot(b,5,'#b5ffff')
  arrow(mid,to,'#8affff')
  tag(to[0]+8,to[1]-size,'进','#8affff')
  if(!options.edit)for(const step of result.crossings)arrow(px(step.from),px(step.to),step.dir==='in'?'#4bffbc':'#ffca59')
 }
 for(const t of tags)tag(...t)
 if(options.points?.length){
  const pts=options.points.map(px)
  c.strokeStyle='#aaffff';c.lineWidth=2;path(pts);c.stroke()
  if(options.hover){c.setLineDash([4,4]);path([pts.at(-1),px(options.hover)]);c.stroke();c.setLineDash([])}
  pts.forEach((p,i)=>dot(p,i===0?6:4,'#aaffff'))
 }
}
