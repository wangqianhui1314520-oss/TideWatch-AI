export const colors = ['#38e2c2', '#fdcb58', '#ff904d', '#ff606a']
export const levels = ['未超线', '接近预警线', '橙色预警', '红色预警']
export const short = ['未超线','临界','预警','红色预警']
export const zoneCode = i => String.fromCharCode(65+i)
export function defaults(key,clip=null) {
  const z = (name,limit,points) => ({name,limit,points})
  if(key==='street') return [
    z('街角打卡点',40,[[.16,.31],[.556,.306],[.62,.58],[.218,.596]]),
    z('东侧步行街',40,[[.624,.289],[.903,.117],[.996,.527],[.695,.605]]),
    z('广场通道',45,[[.23,.635],[.775,.626],[.968,.978],[.05,.978]])]
  if(key==='walk') return [
    z('中央过街带',110,[[.32,.34],[.66,.34],[.82,.86],[.48,.86]]),
    z('西侧路口',85,[[.02,.3],[.29,.33],[.44,.9],[.025,.91]]),
    z('东侧路口',100,[[.696,.323],[.968,.265],[.987,.795],[.845,.85]])]
  if(clip?.videoUrl){
    const f=clip.frames[0], vertical=f.h>f.w
    return (vertical?['上方区域','中部区域','下方区域']:['左侧区域','中部区域','右侧区域']).map((name,i)=>{
      const a=i/3,b=(i+1)/3
      return z(name,40,vertical?[[0,a],[1,a],[1,b],[0,b]]:[[a,0],[b,0],[b,1],[a,1]])
    })
  }
  return [z('画面全域',100,[[0,0],[1,0],[1,1],[0,1]])]
}
export function inside(x,y,p) {
  let hit=false
  for(let i=0,j=p.length-1;i<p.length;j=i++){
    const [ax,ay]=p[i], [bx,by]=p[j]
    if((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) hit=!hit
  }
  return hit
}
export function validPoly(p) {
  const cross=([x,y],[u,v],[a,b])=>(u-x)*(b-y)-(v-y)*(a-x)
  let area=0
  for(let i=0;i<p.length;i++){
    const a=p[i],b=p[(i+1)%p.length]
    area+=a[0]*b[1]-a[1]*b[0]
    for(let j=i+2;j<p.length;j++){
      if(i===0 && j===p.length-1) continue
      const c=p[j],d=p[(j+1)%p.length]
      if(cross(a,b,c)*cross(a,b,d)<=0 && cross(c,d,a)*cross(c,d,b)<=0) return false
    }
  }
  return Math.abs(area)>.004
}
export function values(f,mode,zones) {
  let total=0,counts=zones.map(()=>0)
  function add(x,y,n){
    total+=n
    zones.forEach((z,i)=>{if(inside(x,y,z.points)) counts[i]+=n})
  }
  if(mode==='density'){
    const g=f.grid
    g.forEach((row,j)=>row.forEach((n,i)=>{if(n>0)add((i+.5)/row.length,(j+.5)/g.length,n)}))
  } else f.boxes.forEach(([a,b,c,d])=>add((a+c)/2,(b+d)/2,1))
  return {total:Math.round(total), counts:counts.map(Math.round),t:f.t}
}
export function series(frames,mode,zones) {
  const v=frames.map(f=>values(f,mode,zones))
  return v.map((f,i)=>{
    const rows=zones.map((z,k)=>{
      const n=f.counts[k], ratio=n/z.limit
      const seq=v.slice(Math.max(0,i-4),i+1).filter(x=>f.t-x.t<=60)
      let eta=null, delta=null
      if(seq.length>=3 && !frames.slice(i-seq.length+1,i+1).some(a=>a.q)) {
        const dt=f.t-seq[0].t
        delta=n-seq[0].counts[k]
        if(dt>0 && delta>=3 && ratio<1 && seq.every((x,j)=>j===0 || x.counts[k]>=seq[j-1].counts[k])){
          const sec=(z.limit-n)*dt/delta
          if(sec>0 && sec<=Math.min(dt*2,30)) eta=Math.max(1,Math.round(sec))
        }
      }
      const level=ratio>=1.3?3:ratio>=1?2:ratio>=.8||eta?1:0
      return {...z,n,k,ratio,level,eta,delta}
    })
    const top=rows.reduce((a,b)=>a.level>b.level || a.level===b.level && a.ratio>=b.ratio?a:b)
    return {...f,rows,top,alerts:rows.filter(x=>x.level>=2).length,quality:frames[i].q}
  })
}
