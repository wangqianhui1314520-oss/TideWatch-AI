import assert from 'node:assert/strict'
import fs from 'node:fs'
import {validPoly,inside,defaults,series,values} from '../web/logic.mjs'
const sample=id=>JSON.parse(fs.readFileSync(new URL('../samples/'+id+'.json',import.meta.url),'utf8'))
const polygon=[[0,0],[1,0],[1,1],[0,1]]
assert(validPoly(polygon))
assert(!validPoly([[0,0],[0,1],[1,0],[1,1]]))
assert(inside(.5,.5,polygon))
assert(!inside(1.1,.5,polygon))
const z=[{name:'zone',points:polygon,limit:100}]
const fake=(n,t)=>({t,grid:[[n]]})
assert.deepEqual([0,79,80,99,100,129,130,400].map(n=>series([fake(n,0)],'density',z)[0].top.level),[0,0,1,1,2,2,3,3])
assert.equal(series([fake(90,0)],'density',z)[0].top.eta,null)
assert.equal(series([fake(70,0),fake(80,1),fake(90,2)],'density',z)[2].top.eta,1)
assert.equal(series([fake(70,0),{...fake(80,1),q:'unclear'},fake(90,2)],'density',z)[2].top.eta,null)
const f=sample('street').frames[0]
assert.deepEqual(values(f,'box',defaults('street')).counts,[44,37,17])
assert.equal(values(f,'density',z).total,151)
const v=series(sample('walk').frames,'density',defaults('walk'))
assert.equal(v.find(f=>f.top.eta).t,6.2)
assert.equal(v.find(f=>f.alerts).t,9.6)
assert.equal(Math.max(...v.map(f=>f.total)),395)
console.log('PASS polygons / thresholds / trend guards / 2 model outputs / video 6.2s -> 9.6s')
