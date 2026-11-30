import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const strip=x=>x.replace(/^(import |export \{).*;\s*$/gm,'').replace(/^export /gm,'');
const b=read('bake-room.html'),worker=b.slice(b.indexOf('function workerMain('),b.indexOf('const maps=')),fn=new Function(worker+'\nreturn workerMain;')();
const tri=(out,ps,uv,n)=>{for(let i=0;i<3;i++)out.push(...ps[i],...n,...uv[i]);};
let ps1=[[0,0,0],[1,0,0],[0,1,0]],ps2=[[1,0,0],[0,0,0],[0,0,1]],uv1=[[.2,.5],[.8,.5],[.2,.85]],uv2=[[.8,.5],[.2,.5],[.2,.15]],sharp=[],smooth=[];
tri(sharp,ps1,uv1,[0,0,1]);tri(sharp,ps2,uv2,[0,1,0]);tri(smooth,ps1,uv1,[0,Math.SQRT1_2,Math.SQRT1_2]);tri(smooth,ps2,uv2,[0,Math.SQRT1_2,Math.SQRT1_2]);
async function run(mesh){let result;let scope={postMessage(d){if(d.done||d.error)result=d}};fn(scope,false);await scope.onmessage({data:{mesh:new Float32Array(mesh),meshGroups:[0,0],R:32,pad:4,aa:4,backend:'cpu',selected:['normal','curv','ao','light','position','id','thickness','bent'],samples:8,curvSamples:8,bentSamples:8,radius:.4,thicknessRadius:2,contactStrength:0}});assert.ok(result?.done,result?.error);return result;}
let d=await run(sharp),q=await run(smooth);for(let k of d.valid)for(let i=0;i<4;i++){let p=d.neighbors[k*4+i];assert.ok(p<0||Math.abs(d.normal[k*4+1]-d.normal[p*4+1])<=80);}
assert.ok(q.valid.some(k=>Array.from(q.neighbors.slice(k*4,k*4+4)).some(p=>p>=0&&Math.floor(k/32)<16&&Math.floor(p/32)>=16)));
assert.ok(d.valid.every(k=>d.paddingSource[k]===k));let set=new Set(d.valid);assert.ok(d.paddingSource.every(x=>x<0||set.has(x)));
let shifted=[];tri(shifted,ps1,uv1,[0,0,1]);tri(shifted,ps2,uv2.map(p=>[p[0]+1,p[1]]),[0,1,0]);let out=await run(shifted);assert.equal(out.outUV,1);assert.ok(out.valid.every(k=>out.normal[k*4+2]===255));
let compute=new Function('clamp',b.slice(b.indexOf('function surfaceBlur'),b.indexOf('function renderPixels'))+'\nreturn computePixels;')((v,a=0,b=1)=>Math.max(a,Math.min(b,v)));
let settings={black:0,white:255,gamma:1,contrast:0,blur:10,blurMode:'gaussian',denoise:0,convex:100,concave:100,invert:false,az:135,el:45,ambient:20,strength:100},filtered=compute('normal',d,settings,d.normal);assert.ok(d.valid.every(k=>Math.abs(filtered[k*4+1]-d.normal[k*4+1])<=1&&Math.abs(filtered[k*4+2]-d.normal[k*4+2])<=1));assert.ok(d.valid.every(k=>Math.abs(Math.hypot(...[0,1,2].map(j=>filtered[k*4+j]/127.5-1))-1)<.02));
const c=read('workspace-controls.js'),l=new Function(strip(c)+'\nreturn {relativeRangeValue,orbitAngles,navScale};')();assert.equal(l.relativeRangeValue(37,0,180,0,100,1),37);assert.equal(l.relativeRangeValue(37,999,180,0,100,1),100);assert.equal(l.relativeRangeValue(37,-999,180,0,100,1),0);assert.equal(l.relativeRangeValue(.01,10,100,.001,.2,.001),.03);assert.equal(l.orbitAngles(0,1,20,10000)[1],.04);assert.equal(l.navScale('3',3.6,2),1.8);
for(let f of ['paint.js','workspace-controls.js','bake-viewport.js','sw.js'])new Function(strip(read(f)));new Function(strip(b.match(/<script type="module">([\s\S]*?)<\/script>/)[1]));
assert.ok(b.includes('m.revision>=(displayedVersions[m.k]||0)'));
console.log('Hard-edge, padding, UV, slider and syntax regressions passed.');
