// Signals converge on the left rim. An alert is routed to its own queue entry.
const {cos,sin,min,max,PI}=Math, $=id=>document.getElementById(id)
const colours=['#71eeff','#ff555a','#ffbd5c','#64dfff']
const slow=matchMedia('(prefers-reduced-motion: reduce)')
const icons=new Map()
function ember(col){
  if(icons.has(col))return icons.get(col)
  const s=document.createElement('canvas');s.width=s.height=48
  const c=s.getContext('2d'),g=c.createRadialGradient(24,24,0,24,24,24)
  for(const [p,cc] of [[0,'#fff'],[.10,'#efffff'],[.18,col],[.34,col+'7a'],[.6,col+'26'],[1,col+'00']])g.addColorStop(p,cc)
  c.fillStyle=g;c.fillRect(0,0,48,48);icons.set(col,s)
  return s
}
export function createFlow(){
 const host=$('flows'),ctx=host.getContext('2d'),sources=[...document.querySelectorAll('.source')]
 const waves=sources.map(el=>el.querySelector('.wave polyline'))
 let width=0,height=0,scale=1,t=0,routes=[],last=0,lastSignal=0,lastWave=0,armed=0,hot=0
 let hero=false,overview=true,enabled=true
 const field=Array.from({length:146},(_,i)=>[Math.random(),Math.random(),Math.random(),Math.random()*6.28])
 function layout(){
   routes=[]
   if(!overview)return
   const box=host.getBoundingClientRect(),dpr=min(1.5,devicePixelRatio||1)
   width=box.width;height=box.height;if(!width||!height)return
   host.width=Math.round(dpr*width);host.height=Math.round(dpr*height);ctx.setTransform(dpr,0,0,dpr,0,0)
   scale=min(height*.99,width*.87)/700
   if(hero||innerWidth<=940)return
   const half=width/2,mid=height/2
   const path=(from,to,index,isOut,col)=>{
     const a=from[0], b=from[1], d=to[0]-a, e=to[1]-b
     const pts=new Float32Array(202)
     for(let i=0;i<=100;i++){
       const z=i/100,j=z*z*(3-2*z)
       pts[2*i]=a+d*z;pts[2*i+1]=b+e*j+sin(z*PI)*(isOut?-9:6)
     }
     routes.push({pts,col,index,isOut,sp:1.7+index*.13})
   }
   sources.forEach((s,i)=>{
     const marker=s.querySelector('.dot').getBoundingClientRect(),a=PI+.66-i*.31
     path([marker.left+marker.width/2-box.left,marker.top+marker.height/2-box.top],[half+273*cos(a)*scale,mid+273*sin(a)*scale],i,false,colours[0])
   })
   const active=document.querySelector('.alert.selected')
   if(active){
     const dst=active.getBoundingClientRect()
     path([half+292*cos(-.71)*scale,mid+292*sin(-.71)*scale],[dst.x-box.left+2,dst.top+min(43,dst.height*.22)-box.top],0,true, getComputedStyle(active).getPropertyValue('--c').trim())
   }
 }
 function burst(src=0){if(slow.matches||!enabled)return;hot=src;armed=t;lastSignal=t}
 function spark(x,y,r,c,a){
    ctx.globalAlpha=min(1,max(0,a));ctx.drawImage(ember(c),x-r,y-r,r*2,r*2)
 }
 function strand(route){
   const {isOut,index,col,pts:p,sp}=route
   const age=t-armed,boost=age>0&&age<2.1&&(isOut||index===hot)
   const z=boost?min(1,max(0,(age-(isOut?.78:0))*1.22)):((t/sp+index*.36)%1.44)
   ctx.globalAlpha=1
   for(let lane=-2;lane<=2;lane++){
     ctx.beginPath()
     for(let i=0;i<=100;i+=2){
       const w=sin(i*PI*.01),v=lane*2.3+sin(i*.074+lane*.6-t*3.1+index)*3.4
       ctx.lineTo(p[i*2],p[i*2+1]+v*w)
     }
     ctx.globalAlpha=(isOut?.48:.28)*(lane===0?1:.34)
     ctx.lineWidth=lane===0?1.1:.7;ctx.strokeStyle=col;ctx.stroke()
   }
   for(let i=0;i<54;i++){
     let a=(t*(.46+(i%8)*.038)+i*.381+index*.31)%1, j=Math.floor(100*a)*2
     let k=sin(PI*a),spread=k*(3+5*sin(i*13-t*1.7))
     let y=p[j+1]+spread*sin(i*4.72+t*2)+sin(j*.037-t*3.1+index)*3.4*k
     ctx.fillStyle=col;ctx.globalAlpha=.16+.56*k;ctx.fillRect(p[j],y,1.3,1)
   }
   if(z<1.22&&z>0){
     const end=min(100,Math.floor(100*z))
     for(let j=max(0,end-27);j<=end;j++){
       const f=max(0,1-(100*z-j)/27),w=sin(j*.01*PI)
       const y=p[j*2+1]+sin(j*.074-t*3.1+index)*3.4*w
       spark(p[j*2],y,(boost?9:6)*f,col,f*f*.68)
     }
     spark(p[end*2],p[end*2+1],boost?17:9,col,(z>1?1-(z-1)*5:1)*.86)
   }
 }
 function waveform(){
   waves.forEach((w,k)=>{
    const delta=t*12+k*27
    let points=''
    for(let i=0;i<=56;i++){
      const u=i+delta, phase=(u%22)-13, amp=k===hot&&t-armed<1.9?1.3:1
      const y=(1.2*sin(u*.64)+1.1*cos(u*1.32)+sin(u*2.14)*1.55 + Math.exp(-phase*phase*.145)*sin(phase*1.53)*10)*amp
      points+=(i/56*100).toFixed(1)+','+(14-y).toFixed(1)+' '
    }
    w.setAttribute('points',points)
   })
 }
 function frame(now){
   requestAnimationFrame(frame)
   if(!enabled||slow.matches||document.hidden||now-last<28)return
   t+=min(.12,(now-last)/1000);last=now
   if(!hero&&now-lastWave>63){waveform();lastWave=now}
   if(!overview||!width)return
   if(t-lastSignal>5.6)burst((hot+1)%4)
   ctx.clearRect(0,0,width,height);ctx.globalCompositeOperation='lighter'
   for(const route of routes)strand(route)
   // Ember dust on the outside of the instrument, not over the readout.
   for(const [u,x,v,p] of field){
     const a=u*PI*2+t*(.04+.16*v),k=(x+t*.12)%1,dist=(219+210*k)*scale
     const b=sin(PI*k),r=1.5+3.6*v
     spark(width/2+cos(a)*dist,height/2+sin(a)*dist,r,p<1.1?'#ffab59':'#70e4ff',b*(.38+.3*cos(3*t+p)))
   }
   ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over'
 }
 const ob=new ResizeObserver(layout);ob.observe(host);ob.observe($('right'))
 new MutationObserver(layout).observe($('queue'),{childList:true})
 window.addEventListener('resize',layout)
 requestAnimationFrame(frame)
 return {burst,layout,setPage(page){hero=document.body.classList.contains('hero');enabled=page!=='events';overview=page==='overview';host.hidden=!overview;layout()}}
}
