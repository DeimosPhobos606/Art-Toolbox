import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const strip=s=>s.replace(/^(import |export \{).*;\s*$/gm,'').replace(/^export /gm,'');
const load=(p,args,names,vals)=>new Function(...args,strip(read(p))+'\nreturn {'+names+'};')(...vals);
const {MAP_SLOTS,MeshMapRegistry}=load('mesh-map-registry.js',[],'MAP_SLOTS,MeshMapRegistry',[]);
let reg=new MeshMapRegistry(),c={width:512,height:512},d={width:1024,height:1024};reg.set('ao',c);assert.equal(reg.usable().ao,c);reg.set('ao',d);assert.equal(reg.usable().ao,d);reg.replaceGeometry();assert.equal(reg.usable().ao,undefined);assert.equal(reg.slots.ao.stale,true);reg.accept('ao');assert.equal(reg.usable().ao,d);reg.remove('ao');assert.equal(reg.usable().ao,undefined);assert.equal(Object.keys(MAP_SLOTS).length,9);assert.equal(MAP_SLOTS.uvIsland,undefined);
let {tileCopies}=load('uv-islands.js',[],'tileCopies',[]),{rasterFill}=load('fill-raster.js',['tileCopies'],'rasterFill',[tileCopies]);
let uv=[[.1,.1],[.9,.1],[.1,.9]],mask=rasterFill([uv],32);
for(let dx of [-3,-1,0,1,2,4])for(let dy of [-2,0,1])assert.deepEqual(rasterFill([uv.map(p=>[p[0]+dx,p[1]+dy])],32),mask);
let seam=rasterFill([[[.95,.1],[1.05,.1],[1.05,.9]]],32);assert.ok(seam.some((v,i)=>v&&i%32===0));assert.ok(seam.some((v,i)=>v&&i%32===31));
let bake=read('bake-room.html'),worker=bake.slice(bake.indexOf('function workerMain('),bake.indexOf('const maps=')),fn=new Function(worker+'\nreturn workerMain;')();
const tri=(out,ps,uv,n=[0,0,1])=>{for(let i=0;i<3;i++)out.push(...ps[i],...n,...uv[i])};
let ps=[[-1,-1,0],[1,-1,0],[-1,1,0]],data=[];tri(data,ps,uv);tri(data,ps.map(p=>[p[0],p[1],p[2]+.2]),uv.map(p=>[p[0]+1,p[1]]),[0,0,-1]);
async function run(mesh,selected,groups=[0,1]){let result;let scope={postMessage(d){if(d.done||d.error)result=d}};fn(scope,false);await scope.onmessage({data:{mesh:new Float32Array(mesh),meshGroups:groups,R:16,pad:0,aa:1,backend:'cpu',selected,samples:8,curvSamples:8,bentSamples:8,radius:.4,thicknessRadius:2,contactStrength:0}});if(result?.error)throw Error(result.error);assert.ok(result.done);return result;}
let out=await run(data,['normal','curv','ao','light','position','id','thickness','bent']);assert.equal(out.outUV,1);assert.ok(out.covered>0);for(let key of ['normal','curv','ao','position','id','thickness','bent'])assert.equal(out[key].length,16*16*4);
let primary=await run(data.slice(0,24),['normal','id'],[0]);assert.deepEqual(out.normal,primary.normal);assert.deepEqual(out.id,primary.id);
let covered=Array.from({length:256},(_,i)=>i*4).filter(i=>out.normal[i+3]);assert.ok(covered.every(i=>out.normal[i+2]===255));assert.ok(covered.some(i=>out.position[i]!==out.position[i+1]));assert.ok(covered.every(i=>Math.abs(Math.hypot(...[0,1,2].map(j=>out.bent[i+j]/127.5-1))-1)<.02));await assert.rejects(()=>run(data.slice(24),['normal'],[0]),/0–1/);
let {encodeProject,decodeProject}=load('project-io.js',[],'encodeProject,decodeProject',[]);for(let version of [1,2,3,4]){let blob=await encodeProject({version,resolution:512,nodes:[{id:'n1',kind:'paint'}],mapSlots:{ao:{width:1024,height:1024}}},[{name:'map:ao',blob:new Blob(['map data'])}]);let decoded=await decodeProject(blob);assert.equal(decoded.meta.version,version);assert.equal(await decoded.blobs.get('map:ao').text(),'map data');}
for(let p of ['paint.js','gpu-engine9.js','gpu-engine8.js','gpu-resident.js','mesh-map-registry.js','project-io.js','sw.js'])new Function(strip(read(p)));new Function(strip(bake.match(/<script type="module">([\s\S]*?)<\/script>/)[1]));
console.log('Registry, UV periodic raster, CPU bake and file format tests passed. WebGL and device QA separate.');
