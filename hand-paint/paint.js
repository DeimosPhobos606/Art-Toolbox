import * as THREE from 'three';
import {ResidentGPU} from './gpu-resident.js?v=070';
import {rasterFill,sphereFaces} from './fill-raster.js?v=060';
import {loadLibrary,saveLibrary,encodeBrushes,decodeBrushes} from './brush-library.js?v=060';
import {encodeProject,decodeProject,pngBlob} from './project-io.js?v=050';
import {GPUBrush} from './gpu-brush.js?v=061';
import {wrap,buildIslands,islandPath,tileCopies} from './uv-islands.js?v=042';
import {OBJLoader} from 'three/addons/loaders/OBJLoader.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';
const $=id=>document.getElementById(id), status=s=>$('status').textContent=s;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
let N=1024,layers=[],active=null,serial=0,mode='3',tool='brush',model=null,meshes=[],tris=0,undo=[],redo=[],historyBytes=0,stroke=null,dirty=true,viewDirty=true,frame=0;
let undoLimit=12,debugEnabled=false;const HISTORY_CAP=48*1024*1024;try{let v=+localStorage.getItem('handpaint.undoLimit');if([5,12,25,50,100].includes(v))undoLimit=v;debugEnabled=localStorage.getItem('handpaint.debug')==='1';}catch{}
const canvas=(n=N)=>Object.assign(document.createElement('canvas'),{width:n,height:n});
const BLENDS={normal:'source-over',multiply:'multiply',screen:'screen',overlay:'overlay','soft-light':'soft-light','hard-light':'hard-light','color-dodge':'color-dodge','color-burn':'color-burn',darken:'darken',lighten:'lighten',difference:'difference',exclusion:'exclusion',hue:'hue',saturation:'saturation',color:'color',luminosity:'luminosity',add:'lighter'};
let groups=[],nextId=1,projectVersion=0,cleanVersion=0,projectName='Untitled',sourceFile=null,projectBusy=false,lastPrompt=Date.now(),initialized=false;
let autosave=30;try{let v=localStorage.getItem('handpaint.saveInterval');if(v!==null&&[0,30,60,120,300,600].includes(+v))autosave=+v;}catch{}
const perf={input:0,brush:0,projection:0,read:0,composition:0,history:0,frame:0,last:0,fps:0,queued:0,strokes:0,lastUI:0};
function perfText(){return (resident?'GPU Resident · ':'Classic · ')+(engine==='gpu'?'Camera':'UV')+' · '+N+'² · '+quality+'\nActive redraw '+perf.fps.toFixed(0)+' fps / '+perf.frame.toFixed(1)+' ms\nBrush '+perf.brush.toFixed(1)+' ms · project '+perf.projection.toFixed(1)+' ms\nGPU readback '+(resident?'explicit only':perf.read.toFixed(1)+' ms')+' · composite '+perf.composition.toFixed(1)+' ms'+(resident?' · explicit reads '+resident.readbacks:'')+'\nUndo '+undo.length+'/'+undoLimit+' · '+(historyBytes/1048576).toFixed(1)+' MiB · history '+perf.history.toFixed(1)+' ms\nQueue '+perf.queued+' · strokes '+perf.strokes;}
function perfUI(force=false){if(!debugEnabled)return;let now=performance.now();if(!force&&now-perf.lastUI<250)return;perf.lastUI=now;$('debugOverlay').textContent=perfText();}
function setDebug(v){debugEnabled=!!v;$('debugMode').checked=debugEnabled;$('debugOverlay').hidden=!debugEnabled;try{localStorage.setItem('handpaint.debug',debugEnabled?'1':'0');}catch{}perfUI(true);}

function changed(){if(initialized)projectVersion++;}
function nodeId(){return 'n'+nextId++;}
function allNodes(){return [...layers,...groups];}
function children(parent=null){return allNodes().filter(n=>n.parent===parent).sort((a,b)=>a.order-b.order);}
function normalize(parent){children(parent).forEach((n,i)=>n.order=i);}
function layerVisible(n){for(let p=n;p;p=p.parent?groups.find(g=>g.id===p.parent):null)if(!p.visible||p.locked)return false;return true;}
function invalidateGroupCaches(){for(let g of groups)g.cacheDirty=true;}
function invalidateAncestors(l){for(let id=l?.parent;id;){let g=groups.find(n=>n.id===id);if(!g)break;g.cacheDirty=true;id=g.parent;}}
function renderTree(ctx,parent=null){for(const n of children(parent)){if(!n.visible)continue;if(n.kind==='group'){
 if(n.blend==='pass'&&n.opacity===1){renderTree(ctx,n.id);continue;}
 let cache=n.cache;if(!cache||cache.width!==N){if(cache)cache.width=cache.height=1;cache=n.cache=canvas();n.cacheDirty=true;}
 if(n.cacheDirty!==false){let c=cache.getContext('2d');c.clearRect(0,0,N,N);renderTree(c,n.id);n.cacheDirty=false;}
 ctx.save();ctx.globalAlpha=n.opacity;ctx.globalCompositeOperation=BLENDS[n.blend]||'source-over';ctx.drawImage(cache,0,0);ctx.restore();
 }else{ctx.save();ctx.globalAlpha=n.opacity;ctx.globalCompositeOperation=BLENDS[n.blend]||'source-over';ctx.drawImage(n.c,0,0);ctx.restore();}}}

const composite=canvas(), comp=composite.getContext('2d'), wire=canvas(), wc=wire.getContext('2d');
const uv=$('uv'), uc=uv.getContext('2d'), pane=$('modelPane');
const qualityModes={fast:{aa:false,ratio:1},balanced:{aa:true,ratio:1},high:{aa:true,ratio:Math.min(2,window.devicePixelRatio||1)}};
let renderer,quality='balanced',gpuBrush=null,engine='cpu',gpuError=false,resident=null;
// CPU is default on iPad; GPU remains opt-in.
try{if(localStorage.getItem('handpaint.engine')==='gpu')engine='gpu';}catch{}
try{const q=localStorage.getItem('handpaint.quality');if(qualityModes[q])quality=q;}catch{}
function createRenderer(q){
 const config=qualityModes[q],r=new THREE.WebGLRenderer({antialias:config.aa,alpha:false,powerPreference:'high-performance'});
 r.setPixelRatio(config.ratio);r.outputColorSpace=THREE.SRGBColorSpace;r.setClearColor(0x252932);
 r.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();if(renderer===r){if(resident){resident.invalid=true;status('GPU context lost: данные GPU недоступны. Не сохраняй поверх проекта.');}else status('WebGL context lost. Экспортируй PNG, если возможно.');}});
 r.domElement.addEventListener('webglcontextrestored',()=>{if(renderer===r){if(resident?.invalid){status('GPU context lost: восстанови последнюю сохранённую копию проекта после перезапуска.');return;}texture.needsUpdate=true;invalidate(true);status('WebGL восстановлен');}});
 return r;
}
try{renderer=createRenderer(quality);}catch(e){try{quality='fast';renderer=createRenderer(quality);}catch(err){status('WebGL недоступен: '+err.message);throw err;}}
pane.prepend(renderer.domElement);
const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(43,1,.01,100), target=new THREE.Vector3(), ray=new THREE.Raycaster(), ndc=new THREE.Vector2();
const texture=new THREE.CanvasTexture(composite);texture.colorSpace=THREE.SRGBColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter;texture.magFilter=THREE.LinearFilter;
const mat=new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide});
const litMat=new THREE.MeshLambertMaterial({map:texture,side:THREE.DoubleSide});
const gpuDecode={value:false};
for(let m of [mat,litMat]){m.onBeforeCompile=sh=>{sh.uniforms.residentColor=gpuDecode;sh.fragmentShader='uniform bool residentColor;\n'+sh.fragmentShader;sh.fragmentShader=sh.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\nif(residentColor){vec3 c=diffuseColor.rgb;diffuseColor.rgb=mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(vec3(.04045),c));}');};m.customProgramCacheKey=()=> 'resident-color-v1';}
const flatScene=new THREE.Scene(),flatCam=new THREE.Camera(),flatMat=new THREE.ShaderMaterial({uniforms:{tex:{value:null},scale:{value:new THREE.Vector2()},offset:{value:new THREE.Vector2()},n:{value:1024}},vertexShader:'varying vec2 q;uniform vec2 scale,offset;void main(){q=uv;gl_Position=vec4(position.xy*scale+offset,0.,1.);}',fragmentShader:'precision highp float;varying vec2 q;uniform sampler2D tex;uniform float n;void main(){vec4 c=texture2D(tex,q);float k=mod(floor(q.x*n/16.)+floor(q.y*n/16.),2.);gl_FragColor=vec4(mix(vec3(.59)+k*.06,c.rgb,c.a),1.);}',depthTest:false,depthWrite:false});const flatMesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),flatMat);flatMesh.frustumCulled=false;flatScene.add(flatMesh);
function setMap(t){if(mat.map!==t){let typeChanged=mat.map?.isRenderTargetTexture!==t?.isRenderTargetTexture;mat.map=litMat.map=t;if(typeChanged)mat.needsUpdate=litMat.needsUpdate=true;}flatMat.uniforms.tex.value=t;}
function backendUI(){let on=!!resident;$('gpuMode').textContent=on?'GPU':'CPU';$('gpuMode').setAttribute('aria-pressed',String(on));$('textureBackend').value=on?'gpu':'cpu';$('backendInfo').textContent=on?'GPU: слои и проекция на GPU; Smudge/Blur пока CPU. История сбрасывается при смене.':'CPU Classic: исходный движок. GPU доступен как экспериментальный backend.';$('gpuThumbRefresh').hidden=!on;showAlignment();}
function layoutBackend(){let el=renderer.domElement,views=$('views');gpuDecode.value=!!resident;views.classList.toggle('gpuActive',!!resident);el.classList.toggle('residentCanvas',!!resident);if(resident)views.prepend(el);else pane.prepend(el);setMap(resident?resident.output.texture:texture);invalidate(true);}
function isolatedDepth(parent=null,depth=0){let max=depth;for(let n of children(parent))if(n.kind==='group')max=Math.max(max,isolatedDepth(n.id,depth+(n.blend==='pass'&&n.opacity===1?0:1)));return max;}
function keepCanvases(){let a=new Set(layers.map(l=>l.c));for(let e of [...undo,...redo]){if(e.kind==='gpu')a.add(e.c);if(e.kind==='tree')for(let t of [e.before,e.after])for(let n of t.nodes)if(n.c)a.add(n.c);}return a;}
function freeHistory(e){if(e?.kind==='gpu'){if(resident&&!resident.invalid)resident.recycle(e.rt);else e.rt.dispose();}}
function syncLayers(){if(resident?.invalid)throw Error('GPU context lost: сохранение заблокировано');if(resident)resident.syncAll(layers.map(l=>l.c));}
function switchBackend(v,ask=true){if(projectBusy)return false;if(resident?.invalid){status('GPU context lost. Перезапусти приложение; GPU-изменения после последнего сохранения могут быть потеряны.');backendUI();return false;}let on=v==='gpu';if(on===!!resident)return true;commitStroke();drawingId=null;if(ask&&(undo.length||redo.length)&&!confirm('Переключить движок? Модель и слои останутся, история Undo/Redo будет очищена.')){backendUI();return false;}
 if(on){let next=null,oldShaderError=renderer.debug.onShaderError;try{renderer.debug.onShaderError=(gl,p,v,f)=>{throw Error([gl.getProgramInfoLog(p),gl.getShaderInfoLog(v),gl.getShaderInfoLog(f)].filter(Boolean).join(' | ')||'GPU shader error');};if(layers.length>12)throw Error('GPU alpha: максимум 12 paint layers');if(isolatedDepth()>6)throw Error('GPU alpha: максимум 6 вложенных изолированных папок');next=new ResidentGPU(renderer,N);next.sync(meshes);for(let l of layers)next.get(l.c);let testMask=canvas(1);let testOpts={color:'#ffffff',opacity:0,erase:false,alpha:false};next.paint(layers[0].c,testMask,testOpts);next.cancel();if(meshes.length){let testCam=camera.clone();testCam.updateMatrixWorld();next.paint(layers[0].c,testMask,testOpts,{camera:testCam,w:1,h:1});next.cancel();}next.compose(children);clearHistory();resident=next;gpuBrush?.dispose();gpuBrush=null;}catch(e){next?.dispose();status('GPU не запущен: '+e.message);backendUI();return false;}finally{renderer.debug.onShaderError=oldShaderError;}}
 else{try{syncLayers();}catch(e){status('Нельзя переключить: '+e.message);backendUI();return false;}clearHistory();resident.dispose();resident=null;}
 perf.read=perf.projection=perf.brush=0;layoutBackend();backendUI();refreshLayers();status(on?'GPU Resident · тот же проект':'CPU Classic · проект сохранён в памяти');return true;}
function drawResident(){let views=$('views'),r=renderer,w=views.clientWidth,h=views.clientHeight;if(!w||!h)return;let base=views.getBoundingClientRect(),size=r.getSize(new THREE.Vector2());if(size.x!==w||size.y!==h)r.setSize(w,h,false);let auto=r.autoClear;r.autoClear=false;r.setRenderTarget(null);r.setScissorTest(false);r.setViewport(0,0,w,h);r.setClearColor(0x252932,1);r.clear(true,true,false);
 function area(el){let a=el.getBoundingClientRect();return {x:Math.round(a.left-base.left),y:Math.round(base.bottom-a.bottom),w:Math.round(a.width),h:Math.round(a.height)};}
 function viewport(a){r.setViewport(a.x,a.y,a.w,a.h);r.setScissor(a.x,a.y,a.w,a.h);r.setScissorTest(true);}
 if(!pane.hidden&&pane.clientWidth&&pane.clientHeight){let a=area(pane);camera.aspect=a.w/a.h;camera.updateProjectionMatrix();viewport(a);scene.background=null;r.render(scene,camera);}
 if(!$('uvPane').hidden){let a=area($('uvPane')),b=bounds();if(a.w&&a.h&&b.s){viewport(a);flatMat.uniforms.scale.value.set(b.s/b.w,b.s/b.h);flatMat.uniforms.offset.value.set((2*b.x+b.s)/b.w-1,1-(2*b.y+b.s)/b.h);flatMat.uniforms.n.value=N;r.render(flatScene,flatCam);}}
 r.setScissorTest(false);r.setViewport(0,0,w,h);r.autoClear=auto;}
function gpuPaintPreview(s){if(s.gpuFailed)return;let project=s.cameraMode&&s.screen?{camera:s.camera,w:s.screen.width,h:s.screen.height}:null;try{resident.paint(s.l.c,project?s.screen:s.mask,{color:s.color,opacity:s.opacity,erase:s.erase,alpha:s.l.alpha},project);}catch(e){resident.cancel();s.gpuFailed=true;s.changed=false;s.previewDirty=s.projectDirty=false;dirty=true;viewDirty=true;status('GPU brush: '+e.message);return;}s.previewDirty=false;s.projectDirty=false;s.region=null;s.changed=true;dirty=true;viewDirty=true;}
function pushGpuHistory(l,old){pushHistory({kind:'gpu',id:l.id,c:l.c,rt:old,bytes:N*N*4});}
function gpuThumb(l,el,explicit=false){if(!resident){el.getContext('2d').drawImage(l.c,0,0,32,32);return;}let rec=resident.records.get(l.c);if(rec?.stale&&!explicit){el.getContext('2d').drawImage(l.c,0,0,32,32);el.classList.add('thumbStale');el.title='GPU: нажми Обновить миниатюры';return;}resident.thumbnail(l.c,el);el.classList.remove('thumbStale');}

scene.add(new THREE.HemisphereLight(0xffffff,0x555563,1.5));const keyLight=new THREE.DirectionalLight(0xffffff,2);keyLight.position.set(3,5,4);scene.add(keyLight);
let lit=false,wireOn=false,wireGroup=new THREE.Group(),originalEdges=null;
let islandData=new WeakMap(),pathCache=new WeakMap();scene.add(wireGroup);
function ensureGPU(){if(gpuBrush)return gpuBrush;gpuBrush=new GPUBrush(renderer);gpuBrush.sync(meshes);return gpuBrush;}
function updateDisplay(){for(const m of meshes)m.material=lit?litMat:mat;wireGroup.visible=wireOn;showAlignment();$('lighting').setAttribute('aria-pressed',String(lit));$('wireToggle').setAttribute('aria-pressed',String(wireOn));invalidate();}
const backdrop=canvas();backdrop.width=backdrop.height=32;let bc=backdrop.getContext('2d');bc.fillStyle='#a6a8ac';bc.fillRect(0,0,32,32);bc.fillStyle='#96999e';bc.fillRect(0,0,16,16);bc.fillRect(16,16,16,16);
let theta=.55,phi=1.15,dist=3.6,zoom=1,px=0,py=0;
function cam(){camera.position.set(target.x+dist*Math.sin(phi)*Math.sin(theta),target.y+dist*Math.cos(phi),target.z+dist*Math.sin(phi)*Math.cos(theta));camera.lookAt(target);camera.updateMatrixWorld();viewDirty=true;}
function invalidate(paint=false){if(resident?.invalid)return;if(paint){dirty=true;invalidateGroupCaches();}viewDirty=true;if(!frame)frame=requestAnimationFrame(draw);}
function bounds(){const w=uv.clientWidth,h=uv.clientHeight,s=Math.min(w,h)*.92*zoom;return {w,h,s,x:(w-s)/2+px,y:(h-s)/2+py};}
function draw(){let started=performance.now();frame=0;if(resident?.invalid)return;flushCPU();flushBrush();if(stroke?.previewDirty)previewStroke(stroke);if(dirty){let t=performance.now();if(resident){if(stroke?.effect&&stroke.changed)resident.update(stroke.l.c);setMap(resident.compose(children));}else{comp.clearRect(0,0,N,N);renderTree(comp);comp.globalAlpha=1;texture.needsUpdate=true;}dirty=false;viewDirty=true;perf.composition=performance.now()-t;}if(!viewDirty){perfUI();return;}viewDirty=false;if(resident)drawResident();
if(!resident&&!$('modelPane').hidden&&pane.clientWidth&&pane.clientHeight){let w=pane.clientWidth,h=pane.clientHeight;if(renderer.getSize(new THREE.Vector2()).x!==w||renderer.getSize(new THREE.Vector2()).y!==h){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}scene.background=new THREE.Color(0x252932);renderer.render(scene,camera);}
if(!$('uvPane').hidden){const b=bounds();if(b.w&&b.h){if(uv.width!==b.w||uv.height!==b.h){uv.width=b.w;uv.height=b.h;}uc.clearRect(0,0,b.w,b.h);uc.save();uc.translate(b.x,b.y);uc.scale(b.s/N,b.s/N);if(!resident){uc.fillStyle=uc.createPattern(backdrop,'repeat');uc.fillRect(0,0,N,N);uc.drawImage(composite,0,0);}if($('uvLines').checked)uc.drawImage(wire,0,0);uc.restore();}}
$('stats').textContent=N+'² · '+layers.length+' layers · '+(resident?'GPU · ':'CPU · ')+(engine==='gpu'?'Camera':'UV')+' · '+tris.toLocaleString()+' tris · history '+Math.round(historyBytes/1048576)+' MiB';let now=performance.now(),delta=now-perf.last;perf.frame=now-started;perf.fps=delta>0&&delta<500?1000/delta:0;perf.last=now;perfUI();}
let layerDrag=null,dragRAF=0;
function clearDrop(){for(let el of $('layers').querySelectorAll('.dropAbove,.dropBelow,.dropInside'))el.classList.remove('dropAbove','dropBelow','dropInside');}
function dragTarget(x,y){clearDrop();let list=$('layers'),r=list.getBoundingClientRect(),source=allNodes().find(n=>n.id===layerDrag?.id);if(!source||x<r.left-24||x>r.right+24||y<r.top-28||y>r.bottom+28)return null;
 const top=$('rootTop'),bottom=$('rootDrop'),roots=children(null).filter(n=>n!==source);let tr=top.getBoundingClientRect(),br=bottom.getBoundingClientRect();
 if(list.scrollTop<=1&&y<=tr.bottom){top.classList.add('dropInside');return {parent:null,index:roots.length};}
 if(list.scrollTop+list.clientHeight>=list.scrollHeight-2&&y>=br.top){bottom.classList.add('dropInside');return {parent:null,index:0};}
 let el=[...list.querySelectorAll('[data-layer-id]')].find(e=>{let b=e.getBoundingClientRect();return y>=b.top-2&&y<=b.bottom+2;});if(!el)return null;
 let t=allNodes().find(n=>n.id===el.dataset.layerId);if(!t||t===source)return null;let b=el.getBoundingClientRect(),f=clamp((y-b.top)/b.height,0,1),inside=t.kind==='group'&&f>.18&&f<.82,parent=inside?t.id:t.parent;
 for(let id=parent;id;){if(id===source.id)return null;id=groups.find(n=>n.id===id)?.parent||null;}
 let sib=children(parent).filter(n=>n!==source),index=inside?sib.length:sib.indexOf(t)+(f<.5?1:0);if(index<0)return null;el.classList.add(inside?'dropInside':f<.5?'dropAbove':'dropBelow');return {parent,index};}
function dragScroll(){dragRAF=0;if(!layerDrag?.moved)return;let d=layerDrag,b=$('layers'),r=b.getBoundingClientRect(),old=b.scrollTop;if(d.y<r.top+28)b.scrollTop-=7;else if(d.y>r.bottom-28)b.scrollTop+=7;if(b.scrollTop!==old)d.target=dragTarget(d.x,d.y);dragRAF=requestAnimationFrame(dragScroll);}
function attachDrag(handle,row,n){handle.onpointerdown=e=>{if(e.button!==0||projectBusy||layerDrag)return;e.preventDefault();e.stopPropagation();try{handle.setPointerCapture(e.pointerId);}catch{}layerDrag={id:n.id,pointer:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,row,target:null,moved:false};};
 handle.onpointermove=e=>{if(layerDrag?.pointer!==e.pointerId)return;e.preventDefault();let d=layerDrag;d.x=e.clientX;d.y=e.clientY;if(!d.moved&&Math.hypot(d.x-d.sx,d.y-d.sy)>4){d.moved=true;row.classList.add('dragSource');d.ghost=document.createElement('div');d.ghost.className='dragGhost';d.ghost.textContent=(n.kind==='group'?'▰ ':'')+n.name;document.body.append(d.ghost);dragScroll();}if(d.moved){d.ghost.style.left=clamp(d.x+12,0,Math.max(0,innerWidth-150))+'px';d.ghost.style.top=clamp(d.y-44,0,Math.max(0,innerHeight-40))+'px';d.target=dragTarget(d.x,d.y);}};
 function end(e,cancel){if(layerDrag?.pointer!==e.pointerId)return;let d=layerDrag;if(d.moved&&!cancel)d.target=dragTarget(e.clientX,e.clientY);layerDrag=null;cancelAnimationFrame(dragRAF);dragRAF=0;d.ghost?.remove();clearDrop();row.classList.remove('dragSource');if(cancel||!d.moved||!d.target)return;let node=allNodes().find(n=>n.id===d.id),dest=d.target;if(!node)return;let prev=children(node.parent).indexOf(node);if(node.parent===dest.parent&&prev===dest.index)return;editTree(()=>{let old=node.parent,items=children(dest.parent).filter(x=>x!==node);node.parent=dest.parent;items.splice(dest.index,0,node);if(old!==dest.parent)normalize(old);items.forEach((x,i)=>x.order=i);if(dest.parent){let p=groups.find(x=>x.id===dest.parent);if(p)p.closed=false;}active=node;});}
 handle.onpointerup=e=>end(e,false);handle.onpointercancel=handle.onlostpointercapture=e=>end(e,true);
}
let layersNeedRefresh=true;
function refreshThumb(l){layersNeedRefresh=layersNeedRefresh||$('side').hidden;if($('side').hidden)return;let el=[...$('layers').querySelectorAll('[data-layer-id]')].find(e=>e.dataset.layerId===l.id)?.querySelector('.thumb');if(!el)return;let ctx=el.getContext('2d');ctx.clearRect(0,0,32,32);gpuThumb(l,el);}
function refreshLayers(){
 layersNeedRefresh=true;if($('side').hidden)return;layersNeedRefresh=false;const box=$('layers'),scroll=box.scrollTop;box.replaceChildren();let top=document.createElement('div');top.id='rootTop';top.className='dropZone';top.textContent='↑ Root · верх';box.append(top);
 function walk(parent,depth){for(const l of children(parent).reverse()){
 let row=document.createElement('div');row.className='layer';row.dataset.layerId=l.id;row.style.paddingLeft=(depth*12)+'px';let grip=document.createElement('button');grip.className='dragHandle';grip.textContent='⠿';grip.setAttribute('aria-label','Перетащить '+l.name);attachDrag(grip,row,l);row.append(grip);
 if(l.kind==='group'){let fold=document.createElement('button');fold.className='fold';fold.textContent=l.closed?'▸':'▾';fold.onclick=()=>{l.closed=!l.closed;refreshLayers();};row.append(fold);}
 else{let thumb=document.createElement('canvas');thumb.width=thumb.height=32;thumb.className='thumb';gpuThumb(l,thumb);row.append(thumb);}
 let b=document.createElement('button');b.className='name';b.textContent=(l.kind==='group'?'▰ ':'')+l.name+(l.locked?' 🔒':'');b.classList.toggle('active',l===active);b.onclick=()=>{active=l;refreshLayers();};row.append(b);
 let eye=document.createElement('button');eye.textContent=l.visible?'◉':'○';eye.setAttribute('aria-label','Видимость '+l.name);eye.onclick=()=>{editTree(()=>l.visible=!l.visible);};row.append(eye);box.append(row);
 if(l.kind==='group'&&!l.closed)walk(l.id,depth+1);
 }}
 walk(null,0);let rootDrop=document.createElement('div');rootDrop.id='rootDrop';rootDrop.className='dropZone';rootDrop.textContent='↓ Root · низ / из папки';box.append(rootDrop);box.scrollTop=scroll;$('layerOpacity').value=active?Math.round(active.opacity*100):100;
 const sel=$('blendMode');sel.replaceChildren();for(const k of [...(active?.kind==='group'?['pass']:[]),...Object.keys(BLENDS)]){let o=document.createElement('option');o.value=k;o.textContent=k==='pass'?'Pass Through':k==='normal'?'Normal':k.replace(/(^|-)([a-z])/g,(_,a,b)=>(a?' ':'')+b.toUpperCase());sel.append(o);}sel.value=active?.blend||'normal';
 $('del').disabled=!active;$('up').disabled=!active||children(active.parent).at(-1)===active;$('down').disabled=!active||children(active.parent)[0]===active;
 $('layerLock').setAttribute('aria-pressed',String(!!active?.locked));$('alphaLock').setAttribute('aria-pressed',String(!!active?.alpha));$('alphaLock').disabled=active?.kind!=='paint';
}
function treeState(){return {nodes:allNodes().map(n=>({...n,cache:null})),active:active?.id};}
function restoreTree(t){layers=t.nodes.filter(n=>n.kind==='paint').map(n=>({...n}));groups=t.nodes.filter(n=>n.kind==='group').map(n=>({...n}));active=allNodes().find(n=>n.id===t.active)||layers.at(-1);refreshLayers();}
function estimateHistory(){let bytes=0,live=new Set(layers.map(l=>l.c)),extra=new Set();for(let e of [...undo,...redo]){bytes+=e.bytes||0;if(e.kind==='tree')for(let state of [e.before,e.after])for(let n of state.nodes)if(n.c&&!live.has(n.c))extra.add(n.c);}for(let c of extra)bytes+=c.width*c.height*4;return bytes;}
function trimHistory(){historyBytes=estimateHistory();while((undo.length+redo.length>undoLimit||historyBytes>HISTORY_CAP)&&(undo.length||redo.length)){freeHistory(undo.length?undo.shift():redo.shift());historyBytes=estimateHistory();}if(resident)resident.trimRecords(keepCanvases());historyUI();}
function pushHistory(e){for(let x of redo)freeHistory(x);redo=[];undo.push(e);trimHistory();changed();}
function setUndoLimit(v){undoLimit=[5,12,25,50,100].includes(+v)?+v:12;$('undoLimit').value=undoLimit;try{localStorage.setItem('handpaint.undoLimit',String(undoLimit));}catch{}trimHistory();perfUI(true);}
function mergeRect(a,b){if(!b)return a;if(!a)return {...b};let x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);return {x,y,w:Math.max(a.x+a.w,b.x+b.w)-x,h:Math.max(a.y+a.h,b.y+b.h)-y};}
function recordPixels(l,base,b){if(!b||b.w<=0||b.h<=0)return;let t=performance.now(),before=base.getImageData(b.x,b.y,b.w,b.h),after=l.ctx.getImageData(b.x,b.y,b.w,b.h);pushHistory({kind:'paint',id:l.id,x:b.x,y:b.y,before,after,bytes:before.data.byteLength+after.data.byteLength});perf.history=performance.now()-t;}
function editTree(fn){if(resident?.invalid)return;commitStroke();const before=treeState();fn();if(resident&&isolatedDepth()>6){restoreTree(before);status('GPU alpha: максимум 6 вложенных изолированных папок');return;}const after=treeState();pushHistory({kind:'tree',before,after,bytes:0});refreshLayers();invalidate(true);}
function historyUI(){$('undo').disabled=!undo.length;$('redo').disabled=!redo.length;$('undoInfo').textContent='История '+undo.length+' Undo / '+redo.length+' Redo · '+(historyBytes/1048576).toFixed(1)+' / 48 МиБ. Ограничение по памяти может уменьшать число действий.';}
function clearHistory(){for(let e of [...undo,...redo])freeHistory(e);undo=[];redo=[];historyBytes=0;if(resident)resident.trimRecords(keepCanvases());historyUI();}
function addLayer(name,record=true){if(layers.length>=(resident?12:50)){status('Лимит: '+(resident?12:50)+' слоёв');return;}let op=()=>{let parent=active?.kind==='group'?active.id:active?.parent||null,c=canvas();active={id:nodeId(),kind:'paint',parent,order:children(parent).length,c,ctx:c.getContext('2d'),name:name||'Layer '+(++serial),visible:true,opacity:1,blend:'normal',locked:false,alpha:false};layers.push(active);};if(record)editTree(op);else{op();refreshLayers();invalidate(true);}}
function resetLayers(){layers=[];groups=[];active=null;serial=0;clearHistory();addLayer('Base',false);active.ctx.fillStyle='#a9a8a5';active.ctx.fillRect(0,0,N,N);addLayer('Paint',false);invalidate(true);}
function addFolder(){if(groups.length>=24)return;editTree(()=>{let parent=active?.kind==='group'?active.id:active?.parent||null;active={id:nodeId(),kind:'group',parent,order:children(parent).length,name:'Folder '+nextId,visible:true,opacity:1,blend:'pass',locked:false,closed:false};groups.push(active);});}
function removeLayer(){if(!active)return;let n=active;if(n.kind==='group'&&children(n.id).length&&!confirm('Удалить папку вместе со слоями?'))return;let ids=new Set([n.id]);let visit=id=>{for(let a of children(id)){ids.add(a.id);if(a.kind==='group')visit(a.id);}};visit(n.id);if(layers.every(l=>ids.has(l.id))){status('Нужен хотя бы один слой');return;}editTree(()=>{layers=layers.filter(l=>!ids.has(l.id));groups=groups.filter(g=>!ids.has(g.id));normalize(n.parent);active=layers.at(-1);});}
function moveLayer(dir){if(!active)return;let siblings=children(active.parent),i=siblings.indexOf(active),j=i+dir;if(j<0||j>=siblings.length)return;editTree(()=>{let b=siblings[j],o=active.order;active.order=b.order;b.order=o;});}
function duplicateLayer(){if(active?.kind!=='paint'||layers.length>=(resident?12:50))return;editTree(()=>{let n=active,c=canvas();resident?.syncCanvas(n.c);c.getContext('2d').drawImage(n.c,0,0);active={...n,id:nodeId(),name:n.name+' copy',order:children(n.parent).length,c,ctx:c.getContext('2d')};layers.push(active);});}
function moveToFolder(){if(!active)return;const n=active;let allowed=groups.filter(g=>{for(let p=g;p;p=p.parent?groups.find(x=>x.id===p.parent):null)if(p.id===n.id)return false;return true;});let options=[null,...allowed];let v=prompt('Папка: 0 — Root\n'+allowed.map((g,i)=>(i+1)+' — '+g.name).join('\n'),'0');if(v===null||!/^\d+$/.test(v)||+v>=options.length)return;let dest=options[+v]?.id||null;editTree(()=>{let old=n.parent;n.parent=dest;n.order=children(dest).filter(x=>x!==n).length;normalize(old);normalize(dest);});}
function mergeDown(){if(active?.kind!=='paint')return;let a=active,sib=children(a.parent),b=sib[sib.indexOf(a)-1];if(b?.kind!=='paint'||a.locked||b.locked)return;if(a.blend!=='normal'||b.blend!=='normal'||!a.visible||!b.visible){status('Merge доступен для двух видимых Normal-слоёв');return;}editTree(()=>{resident?.syncCanvas(a.c);resident?.syncCanvas(b.c);let c=canvas(),ctx=c.getContext('2d');ctx.globalAlpha=b.opacity;ctx.drawImage(b.c,0,0);ctx.globalAlpha=a.opacity;ctx.drawImage(a.c,0,0);ctx.globalAlpha=1;let merged={...b,c,ctx,opacity:1};layers=layers.filter(x=>x!==a&&x!==b);layers.push(merged);active=merged;normalize(a.parent);});}
function commitStroke(){if(!stroke)return;if(resident?.invalid){if(stroke.clipKey)stroke.maskCtx.restore();stroke=null;drawingId=null;return;}flushCPU(true);flushBrush(true);if(stroke.previewDirty)previewStroke(stroke);let s=stroke;stroke=null;if(s.clipKey)s.maskCtx.restore();for(let c of [s.effectPatch,s.effectSmall,s.effectMask])if(c)c.width=c.height=1;if(s.changed&&!s.gpuFailed){if(resident&&!s.effect){if(resident.previewCanvas===s.l.c)pushGpuHistory(s.l,resident.finish(s.l.c));}else{resident?.update(s.l.c);recordPixels(s.l,s.base.getContext('2d'),s.historyRect||{x:0,y:0,w:N,h:N});}refreshThumb(s.l);perf.strokes++;dirty=true;invalidate();}resident?.cancel();perf.queued=0;perfUI(true);}
function applySnapshot(l,img){if(img.width===N&&img.height===N){l.ctx.putImageData(img,0,0);return;}let temp=canvas(img.width);temp.getContext('2d').putImageData(img,0,0);l.ctx.clearRect(0,0,N,N);l.ctx.imageSmoothingEnabled=true;l.ctx.imageSmoothingQuality='high';l.ctx.drawImage(temp,0,0,N,N);temp.width=temp.height=1;}
function stepHistory(reverse=false){if(resident?.invalid)return;commitStroke();let from=reverse?redo:undo,to=reverse?undo:redo,e=from.pop();if(!e)return;if(e.kind==='tree')restoreTree(reverse?e.after:e.before);else{let l=layers.find(x=>x.id===e.id);if(l){if(e.kind==='gpu'&&resident){if(l.c!==e.c){from.push(e);status('GPU history: слой не совпадает');return;}e.rt=resident.swap(l.c,e.rt);}else{resident?.syncCanvas(l.c);l.ctx.putImageData(reverse?e.after:e.before,e.x||0,e.y||0);resident?.update(l.c);}active=l;refreshLayers();}}to.push(e);trimHistory();changed();invalidate(true);}
const PRESETS={hard:{soft:0,flow:100,spacing:11},soft:{soft:85,flow:45,spacing:8},flat:{soft:5,flow:90,spacing:12},taper:{soft:15,flow:100,spacing:9},dry:{soft:0,flow:55,spacing:18},texture:{soft:10,flow:65,spacing:16},custom:{soft:0,flow:100,spacing:12}};
let customGrain=null,customGrainBlob=null,customAlpha=null,customAlphaBlob=null,userPresets=[],selectedPreset=null,libraryReady=false,libraryWrites=Promise.resolve();
const brushFields=['soft','flow','spacing','rotation','direction','scatter','sizeJitter','rotationJitter','pressureOpacity','pressureCurve','stabilize','grainStrength','grainScale','grainRotation','grainInvert'];
function brushSettings(){let o={preset:$('preset').value};for(let k of brushFields){let el=$(k);o[k]=el.type==='checkbox'?el.checked:+el.value;}return o;}
function applyBrush(o){if(!o)return;if(PRESETS[o.preset])$('preset').value=o.preset;for(let k of brushFields){if(o[k]===undefined)continue;let el=$(k);if(el.type==='checkbox')el.checked=!!o[k];else el.value=clamp(+o[k]||0,+el.min,+el.max);}}
function selectBrush(k){if(!PRESETS[k])return;selectedPreset=null;applyBrush({preset:k,rotation:0,direction:k==='flat'||k==='taper',scatter:0,sizeJitter:0,rotationJitter:0,pressureOpacity:false,pressureCurve:100,stabilize:0,grainStrength:0,grainScale:100,grainRotation:0,grainInvert:false,...PRESETS[k]});studioUpdate();highlightPresets();}
function defaults(k){return {preset:k,rotation:0,direction:k==='flat'||k==='taper',scatter:0,sizeJitter:0,rotationJitter:0,pressureOpacity:false,pressureCurve:100,stabilize:0,grainStrength:0,grainScale:100,grainRotation:0,grainInvert:false,...PRESETS[k]};}
function safeBrush(settings){let k=Object.hasOwn(PRESETS,settings?.preset)?settings.preset:'hard',o=defaults(k);for(let id of brushFields){let el=$(id),v=settings?.[id];if(el.type==='checkbox'){if(typeof v==='boolean')o[id]=v;}else if(Number.isFinite(v))o[id]=clamp(v,+el.min,+el.max);}return o;}
function currentRecord(){return {name:selectedPreset?.name||$('preset').selectedOptions[0].textContent,settings:safeBrush(brushSettings()),alpha:$('preset').value==='custom'?customAlphaBlob:null,grain:customGrainBlob};}
function highlightPresets(){for(let b of $('brushPresets').children)b.setAttribute('aria-pressed',String(selectedPreset?b.dataset.user===String(userPresets.indexOf(selectedPreset)):b.dataset.key===$('preset').value));$('deletePreset').disabled=!selectedPreset;}
function brushThumbnail(settings,alpha,grain=null){const c=canvas(1);c.width=208;c.height=72;const ctx=c.getContext('2d');const s={brush:settings,soft:settings.soft/100,color:'#ececf0',diameter:31,pressureSize:true,stampCache:new Map(),random:seeded(1937),carry:0,angle:0,alphaSource:alpha,grainSource:grain};let prev=null,filter=null,a=settings.stabilize/100;for(let p of samplePath()){let x=p.x*c.width,y=p.y*c.height,h={x:filter?filter.x*a+x*(1-a):x,y:filter?filter.y*a+y*(1-a):y,p:p.p};filter=h;if(!prev)drawStamp(ctx,stampDynamics(s,h.x,h.y,h.p));else spacedSegment(s,prev,h,h.p,(x,y,p)=>drawStamp(ctx,stampDynamics(s,x,y,p)));prev=h;}for(let t of s.stampCache.values())t.width=t.height=1;return c;}
function renderPresets(){let p=$('brushPresets');p.replaceChildren();function item(name,settings,alpha,action,key,user,grain=null){let b=document.createElement('button'),t=document.createElement('span');t.textContent=name;b.append(brushThumbnail(settings,alpha,grain),t);if(key)b.dataset.key=key;if(user!==undefined)b.dataset.user=String(user);b.onclick=action;p.append(b);}
 for(let [k,n] of Object.entries({hard:'Hard Round',soft:'Soft Round',flat:'Flat Brush',taper:'Tapered',dry:'Dry Brush',texture:'Textured',custom:'Custom Alpha'}))item(n,defaults(k),k==='custom'?customAlpha:null,()=>selectBrush(k),k);
 userPresets.forEach((u,i)=>item(u.name,u.settings,u.decoded,()=>{selectedPreset=u;customAlpha=u.decoded||null;customAlphaBlob=u.alpha||null;customGrain=u.grainDecoded||null;customGrainBlob=u.grain||null;applyBrush(u.settings);studioUpdate();highlightPresets();},null,i,u.grainDecoded));highlightPresets();}
function persistBrushes(){let data=userPresets.map(u=>({name:u.name,settings:u.settings,alpha:u.alpha||null,grain:u.grain||null}));let draft=customAlphaBlob,grainDraft=customGrainBlob;libraryWrites=libraryWrites.catch(()=>{}).then(()=>saveLibrary({records:data,draft,grainDraft})).then(()=>{$('libraryStatus').textContent='Library saved on device';},e=>{$('libraryStatus').textContent='Library not saved: '+e.message;status('Ошибка библиотеки кистей: '+e.message);});return libraryWrites;}
async function stageBrush(r){let settings=safeBrush(r.settings),alpha=r.alpha||null,decoded=null;if(alpha){if(alpha.size>5*1024*1024)throw Error('Alpha too large');decoded=await decodeAlpha(alpha);}if(settings.preset==='custom'&&!decoded)throw Error('Custom Alpha missing');let grain=r.grain||null,grainDecoded=null;if(grain){if(grain.size>5*1024*1024)throw Error('Grain too large');grainDecoded=await decodeAlpha(grain);}return {name:String(r.name||'Brush').slice(0,80),settings,alpha,decoded,grain,grainDecoded};}
async function initLibrary(){try{let data=await loadLibrary();for(let r of (data?.records||[]).slice(0,30)){try{userPresets.push(await stageBrush(r));}catch(e){console.warn('Brush skipped',e);}}if(data?.draft){customAlpha=await decodeAlpha(data.draft);customAlphaBlob=data.draft;}if(data?.grainDraft){customGrain=await decodeAlpha(data.grainDraft);customGrainBlob=data.grainDraft;}$('libraryStatus').textContent='Global library · '+userPresets.length+' custom';}catch(e){$('libraryStatus').textContent='Local library unavailable; export backups';}finally{libraryReady=true;if($('brushDialog').open)renderPresets();}}
let defaultGrain=null;
function grainImage(){if(defaultGrain)return defaultGrain;let c=canvas(64),ctx=c.getContext('2d'),im=ctx.createImageData(64,64),rnd=seeded(431);for(let i=0;i<im.data.length;i+=4){im.data[i]=im.data[i+1]=im.data[i+2]=255;im.data[i+3]=Math.round(50+rnd()*205);}ctx.putImageData(im,0,0);return defaultGrain=c;}
function applyGrain(stamp,s){let b=s.brush,strength=b.grainStrength/100;if(!(strength>0))return stamp;let src=s.grainSource===undefined?customGrain:s.grainSource;src=src||grainImage();let g=canvas(stamp.width),ctx=g.getContext('2d');ctx.fillStyle='white';ctx.globalAlpha=1-strength;ctx.fillRect(0,0,g.width,g.height);ctx.globalAlpha=1;let tile=canvas(1);tile.width=src.width;tile.height=src.height;let tc=tile.getContext('2d');if(b.grainInvert){tc.fillStyle='white';tc.fillRect(0,0,tile.width,tile.height);tc.globalCompositeOperation='destination-out';}tc.drawImage(src,0,0);let pat=ctx.createPattern(tile,'repeat');if(pat){ctx.save();ctx.translate(g.width/2,g.height/2);ctx.rotate(b.grainRotation*Math.PI/180);let scale=Math.max(.1,b.grainScale/100)*64/Math.max(src.width,src.height);ctx.scale(scale,scale);ctx.globalAlpha=strength;ctx.globalCompositeOperation='lighter';ctx.fillStyle=pat;let lim=g.width/scale*2;ctx.fillRect(-lim,-lim,lim*2,lim*2);ctx.restore();}let dest=stamp.getContext('2d');dest.save();dest.globalCompositeOperation='destination-in';dest.globalAlpha=1;dest.drawImage(g,0,0);dest.restore();g.width=g.height=tile.width=tile.height=1;return stamp;}
$('grainImport').onclick=()=>$('grainFile').click();$('grainFile').onchange=async()=>{let f=$('grainFile').files[0];if(!f)return;try{if(f.size>5*1024*1024)throw Error('Grain max 5 MB');customGrain=await decodeAlpha(f);customGrainBlob=f;if(+$('grainStrength').value===0)$('grainStrength').value=70;studioUpdate();await persistBrushes();}catch(e){status(e.message);}finally{$('grainFile').value='';}};
$('grainReset').onclick=()=>{customGrain=customGrainBlob=null;studioUpdate();persistBrushes();};

function makeStamp(s,rr){
 let d=Math.ceil(rr*2)+4,stamp=canvas(d),ctx=stamp.getContext('2d'),m=d/2,k=s.brush.preset,c=s.color,soft=s.soft;
 let alpha=s.alphaSource===undefined?customAlpha:s.alphaSource;if(k==='custom'&&alpha){ctx.drawImage(alpha,2,2,d-4,d-4);ctx.globalCompositeOperation='source-in';ctx.fillStyle=c;ctx.fillRect(0,0,d,d);return applyGrain(stamp,s);}
 ctx.save();ctx.translate(m,m);
 if(k==='flat'||k==='taper')ctx.scale(1,k==='flat'?.32:.52);
 if(soft>.01){let g=ctx.createRadialGradient(0,0,rr*(1-soft),0,0,rr);g.addColorStop(0,c);g.addColorStop(1,c+'00');ctx.fillStyle=g;}else ctx.fillStyle=c;
 if(k==='dry'||k==='texture'){for(let i=0;i<90;i++){let a=i*2.399963,r=rr*Math.sqrt((i+.5)/90),x=Math.cos(a)*r,y=Math.sin(a)*r;ctx.globalAlpha=.25+(i%7)/10;ctx.beginPath();ctx.ellipse(x,y,Math.max(.45,rr*(k==='dry'?.13:.09)),Math.max(.45,rr*(k==='dry'?.035:.09)),0,0,Math.PI*2);ctx.fill();}}else{ctx.beginPath();ctx.arc(0,0,rr,0,Math.PI*2);ctx.fill();}
 ctx.restore();return applyGrain(stamp,s);
}
$('brushPanel').onclick=()=>{previewInteractive=false;renderPresets();$('studioSize').value=$('size').value;$('studioOpacity').value=$('opacity').value;$('studioPressure').checked=$('pressure').checked;$('brushDialog').showModal();studioUpdate();};$('closeBrush').onclick=()=>{previewFinish();$('brushDialog').close();};$('preset').onchange=()=>selectBrush($('preset').value);

$('savePreset').onclick=async()=>{if(!libraryReady)return;let rec=currentRecord(),name=prompt('Название кисти',selectedPreset?.name||rec.name);if(!name?.trim())return;try{let u=await stageBrush({...rec,name:name.trim()});if(selectedPreset&&name.trim()===selectedPreset.name){let i=userPresets.indexOf(selectedPreset);userPresets[i]=u;}else{if(userPresets.length>=30)throw Error('Лимит 30 кистей');userPresets.push(u);}selectedPreset=u;renderPresets();await persistBrushes();}catch(e){status(e.message);}};
$('alphaImport').onclick=()=>$('alphaFile').click();
async function decodeAlpha(blob){let im=await createImageBitmap(blob);try{if(im.width>1024||im.height>1024)throw Error('Alpha максимум 1024²');let c=canvas(1);c.width=im.width;c.height=im.height;let ctx=c.getContext('2d');ctx.drawImage(im,0,0);let data=ctx.getImageData(0,0,c.width,c.height),p=data.data;for(let i=0;i<p.length;i+=4){p[i+3]=Math.round(p[i+3]*(p[i]*.2126+p[i+1]*.7152+p[i+2]*.0722)/255);p[i]=p[i+1]=p[i+2]=255;}ctx.putImageData(data,0,0);return c;}finally{im.close();}}
$('alphaFile').onchange=async()=>{let f=$('alphaFile').files[0];if(!f)return;try{if(f.size>5*1024*1024)throw Error('Alpha максимум 5 MB');customAlpha=await decodeAlpha(f);customAlphaBlob=f;selectBrush('custom');renderPresets();await persistBrushes();}catch(e){status(e.message);}finally{$('alphaFile').value='';}};

$('deletePreset').onclick=async()=>{if(!selectedPreset||!confirm('Удалить кисть из библиотеки?'))return;userPresets=userPresets.filter(x=>x!==selectedPreset);selectedPreset=null;renderPresets();await persistBrushes();};
function offerBrushFile(blob,name){let file=new File([blob],name,{type:'application/octet-stream'});if(navigator.canShare?.({files:[file]}))return navigator.share({files:[file],title:name});let a=document.createElement('a'),url=URL.createObjectURL(file);a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}
$('exportBrush').onclick=async()=>{try{let r=currentRecord();if(r.settings.preset==='custom'&&!r.alpha)throw Error('Добавь Alpha PNG');await offerBrushFile(encodeBrushes([r]),r.name.replace(/[^\p{L}\p{N}_. -]/gu,'_')+'.hbrush');}catch(e){if(e.name!=='AbortError')status(e.message);}};
$('exportBrushSet').onclick=async()=>{try{await offerBrushFile(encodeBrushes(userPresets),'Hand Paint Library.hbrushset');}catch(e){if(e.name!=='AbortError')status(e.message);}};
$('importBrush').onclick=()=>$('brushFile').click();$('brushFile').onchange=async()=>{let f=$('brushFile').files[0];if(!f||!libraryReady)return;try{let data=await decodeBrushes(f);if(userPresets.length+data.length>30)throw Error('Лимит 30 кистей');let staged=[];for(let r of data)staged.push(await stageBrush(r));userPresets.push(...staged);renderPresets();await persistBrushes();status('Кистей импортировано: '+staged.length);}catch(e){status(e.message);}finally{$('brushFile').value='';}};
const previewCanvas=$('brushPreview'),tipCanvas=$('brushTip');
let previewPaths=[],previewActive=null,previewFrame=0,previewLight=false,previewAuto=true;
function seeded(seed){return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};}
function samplePath(){let p=[];for(let i=0;i<=160;i++){let t=i/160;p.push({x:.12+.76*t,y:.5+.17*Math.sin(t*Math.PI*3.1),p:.12+.88*Math.sin(Math.PI*t)});}return p;}
let previewInteractive=false,previewTimer=0,previewLast=0;
function requestPreview(){if(!$('brushDialog').open||previewFrame||previewTimer)return;let wait=previewInteractive?Math.max(0,75-(performance.now()-previewLast)):0;if(wait)previewTimer=setTimeout(()=>{previewTimer=0;requestPreview();},wait);else previewFrame=requestAnimationFrame(renderPreview);}
function previewFinish(){previewInteractive=false;if(previewTimer){clearTimeout(previewTimer);previewTimer=0;}requestPreview();}
function previewState(color){return {brush:brushSettings(),soft:+$('soft').value/100,color,diameter:+$('studioSize').value,pressureSize:$('studioPressure').checked,stampCache:new Map(),random:seeded(1937),carry:0,angle:0};}
function renderPreview(){
 previewFrame=0;previewLast=performance.now();if(!$('brushDialog').open)return;
 const r=previewCanvas.getBoundingClientRect();if(r.width<1||r.height<1)return;
 const ratio=previewInteractive?Math.min(.5,400/Math.max(r.width,r.height)):Math.min(1,960/r.width,720/r.height),W=Math.max(1,Math.round(r.width*ratio)),H=Math.max(1,Math.round(r.height*ratio));
 if(previewCanvas.width!==W||previewCanvas.height!==H){previewCanvas.width=W;previewCanvas.height=H;}
 const ctx=previewCanvas.getContext('2d'),bg=previewLight?'#e7e7e9':'#17181b',color=$('previewColor').checked?$('color').value:previewLight?'#202126':'#ececf0';
 ctx.fillStyle=bg;ctx.fillRect(0,0,W,H);
 const mask=canvas(1);mask.width=W;mask.height=H;const mc=mask.getContext('2d'),s=previewState(color),paths=previewAuto?[samplePath()]:previewPaths;s.diameter*=ratio;
 for(const path of paths){if(!path.length)continue;mc.clearRect(0,0,W,H);let prev=null,filter=null;s.carry=0;s.angle=0;let a=s.brush.stabilize/100;
  for(let ri=0;ri<path.length;ri+=(previewInteractive?2:1)){const raw=path[ri];let x=raw.x*W,y=raw.y*H;let h={x:filter?filter.x*a+x*(1-a):x,y:filter?filter.y*a+y*(1-a):y,p:raw.p};filter=h;
   if(!prev)drawStamp(mc,stampDynamics(s,h.x,h.y,h.p));else spacedSegment(s,prev,h,h.p,(x,y,p)=>drawStamp(mc,stampDynamics(s,x,y,p)));
   prev=h;
  }
  ctx.globalAlpha=+$('studioOpacity').value/100;ctx.drawImage(mask,0,0);ctx.globalAlpha=1;
 }
 const tc=tipCanvas.getContext('2d');tc.fillStyle=bg;tc.fillRect(0,0,96,96);const tip={...s,stampCache:new Map(),diameter:72,pressureSize:false,random:seeded(1937)};
 let d=stampDynamics(tip,48,48,1);drawStamp(tc,{...d,alpha:1,x:48,y:48});tc.globalAlpha=1;
 $('previewInfo').textContent='CPU · '+Math.round(s.diameter)+' px · '+$('studioOpacity').value+'% opacity';
 for(const c of s.stampCache.values())c.width=c.height=1;for(const c of tip.stampCache.values())c.width=c.height=1;mask.width=mask.height=1;
}
function previewPoint(e){const r=previewCanvas.getBoundingClientRect();return {x:clamp((e.clientX-r.left)/r.width,0,1),y:clamp((e.clientY-r.top)/r.height,0,1),p:e.pointerType==='pen'?pressure(e):1};}
previewCanvas.addEventListener('pointerdown',e=>{if(previewActive||e.button!==0)return;e.preventDefault();previewCanvas.setPointerCapture(e.pointerId);if(previewAuto){previewAuto=false;previewPaths=[];}if(previewPaths.length>=24)previewPaths.shift();let path=[previewPoint(e)];previewPaths.push(path);previewActive={id:e.pointerId,path};requestPreview();});
previewCanvas.addEventListener('pointermove',e=>{if(previewActive?.id!==e.pointerId)return;e.preventDefault();const a=e.getCoalescedEvents?.()||[];for(let p of a.length?a:[e]){if(previewActive.path.length<2500)previewActive.path.push(previewPoint(p));}requestPreview();});
for(let type of ['pointerup','pointercancel','lostpointercapture'])previewCanvas.addEventListener(type,e=>{if(previewActive?.id===e.pointerId){previewActive=null;requestPreview();}});
$('previewSample').onclick=$('previewReset').onclick=()=>{previewActive=null;previewAuto=true;previewPaths=[];requestPreview();};
$('previewClear').onclick=()=>{previewActive=null;previewAuto=false;previewPaths=[];requestPreview();};
$('previewBg').onclick=()=>{previewLight=!previewLight;$('previewBg').setAttribute('aria-pressed',String(previewLight));requestPreview();};$('previewColor').onchange=requestPreview;
function studioValues(){for(let k of [...brushFields,'studioSize','studioOpacity']){let el=$(k);if(el.type!=='range')continue;let out=el.parentNode.querySelector('output');if(!out){out=document.createElement('output');out.className='brushNumber';el.parentNode.append(out);}out.value=el.value+(k==='rotation'||k==='rotationJitter'||k==='grainRotation'?'°':k==='studioSize'?' px':'%');}}
function studioUpdate(){studioValues();requestPreview();}
for(let k of brushFields){$(k).oninput=()=>{previewInteractive=$(k).type==='range';studioUpdate();};$(k).onchange=()=>{previewFinish();studioUpdate();};}for(let k of ['studioSize','studioOpacity'])$(k).onchange=previewFinish;
$('studioSize').oninput=()=>{previewInteractive=true;$('size').value=$('studioSize').value;$('size').oninput();studioUpdate();};
$('studioOpacity').oninput=()=>{previewInteractive=true;$('opacity').value=$('studioOpacity').value;$('opacity').oninput();studioUpdate();};
$('studioPressure').onchange=()=>{$('pressure').checked=$('studioPressure').checked;changed();studioUpdate();};
for(let b of document.querySelectorAll('[data-brush-tab]'))b.onclick=()=>{for(let t of document.querySelectorAll('[data-brush-tab]'))t.setAttribute('aria-pressed',String(t===b));for(let p of document.querySelectorAll('[data-brush-page]'))p.hidden=p.dataset.brushPage!==b.dataset.brushTab;studioUpdate();};
new ResizeObserver(requestPreview).observe(previewCanvas);

let strokeBuffers=null,liveStamps={key:'',alpha:null,grain:null,map:new Map()};
function reuseBuffers(){if(!strokeBuffers||strokeBuffers.base.width!==N){if(strokeBuffers)for(let c of Object.values(strokeBuffers))c.width=c.height=1;strokeBuffers={base:canvas(),mask:canvas()};}return strokeBuffers;}
function getLiveStamps(b,color){let key=JSON.stringify([b,color]);if(liveStamps.key!==key||liveStamps.alpha!==customAlpha||liveStamps.grain!==customGrain){for(let c of liveStamps.map.values())c.width=c.height=1;liveStamps={key,alpha:customAlpha,grain:customGrain,map:new Map()};}return liveStamps.map;}
function beginStroke(l){
 if(resident?.invalid)throw Error('GPU context lost');if(resident&&(tool==='smudge'||tool==='blur'))resident.syncCanvas(l.c);const {base,mask}=reuseBuffers(),baseCtx=base.getContext('2d'),maskCtx=mask.getContext('2d');baseCtx.clearRect(0,0,N,N);maskCtx.clearRect(0,0,N,N);maskCtx.globalAlpha=1;maskCtx.globalCompositeOperation='source-over';if(!resident||tool==='smudge'||tool==='blur')baseCtx.drawImage(l.c,0,0);let b=brushSettings(),color=$('color').value;
 return {l,base,mask,maskCtx,lastUV:null,lastScreen:null,changed:false,previewDirty:false,cpuQueue:[],clipKey:null,stampCache:getLiveStamps(b,color),historyRect:null,
 color,opacity:+$('opacity').value/100,erase:tool==='eraser',soft:+$('soft').value/100,brush:b,diameter:+$('size').value,pressureSize:$('pressure').checked,carry:0,effect:tool==='smudge'||tool==='blur'?tool:null,cameraMode:engine==='gpu'&&tool!=='smudge'&&tool!=='blur',instant:$('instantPreview').checked,grainSource:customGrain};
}
function previewStroke(s){
 if(!s.previewDirty)return;if(resident&&!s.effect){gpuPaintPreview(s);return;}
 s.previewDirty=false;
 const ctx=s.l.ctx,b=s.region||{x:0,y:0,w:N,h:N};s.region=null;s.historyRect=mergeRect(s.historyRect,b);
 ctx.save();ctx.beginPath();ctx.rect(b.x,b.y,b.w,b.h);ctx.clip();ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.clearRect(b.x,b.y,b.w,b.h);ctx.drawImage(s.base,b.x,b.y,b.w,b.h,b.x,b.y,b.w,b.h);
 ctx.globalCompositeOperation=s.erase?'destination-out':s.l.alpha?'source-atop':'source-over';ctx.globalAlpha=s.opacity;if(!(s.l.alpha&&s.erase))ctx.drawImage(s.mask,b.x,b.y,b.w,b.h,b.x,b.y,b.w,b.h);ctx.restore();invalidateAncestors(s.l);dirty=true;viewDirty=true;
}
function region(s,x,y,r){
 const x0=Math.max(0,Math.floor(x-r-2)),y0=Math.max(0,Math.floor(y-r-2)),x1=Math.min(N,Math.ceil(x+r+2)),y1=Math.min(N,Math.ceil(y+r+2));if(x1<=x0||y1<=y0)return;
 const b=s.region;if(!b)s.region={x:x0,y:y0,w:x1-x0,h:y1-y0};else{const xx=Math.min(b.x,x0),yy=Math.min(b.y,y0);s.region={x:xx,y:yy,w:Math.max(b.x+b.w,x1)-xx,h:Math.max(b.y+b.h,y1)-yy};}
}
function getIslandPath(obj,id){
 let cache=pathCache.get(obj);if(!cache){cache=new Map();pathCache.set(obj,cache);}
 let path=cache.get(id);if(!path){const triangles=islandData.get(obj)?.groups.get(id);if(!triangles)return null;path=islandPath(triangles,N);cache.set(id,path);}return path;
}
function useClip(s,obj,id){
 const key=obj?obj.uuid+':'+id:null;if(s.clipKey===key)return true;
 if(s.clipKey){s.maskCtx.restore();s.clipKey=null;}
 if(!obj)return true;
 const p=getIslandPath(obj,id);if(!p)return false;
 s.maskCtx.save();s.maskCtx.clip(p);s.clipKey=key;return true;
}
function stampDynamics(s,x,y,p){
 let b=s.brush,rand=s.random||Math.random,pressure=Math.pow(clamp(p,0,1),b.pressureCurve/100),r=Math.max(.5,s.diameter*.5*(s.pressureSize?.05+.95*pressure:1));
 r*=1-rand()*b.sizeJitter/100*.8;
 if(b.scatter){x+=(rand()-.5)*r*b.scatter/50;y+=(rand()-.5)*r*b.scatter/50;}
 let rr=Math.max(.5,Math.round(r*2)/2),stamp=s.stampCache.get(rr);
 if(!stamp){stamp=makeStamp(s,rr);if(s.stampCache.size>=24){let first=s.stampCache.keys().next().value;s.stampCache.get(first).width=1;s.stampCache.delete(first);}s.stampCache.set(rr,stamp);}
 return {x,y,r,stamp,alpha:b.flow/100*(b.pressureOpacity?pressure:1),angle:(b.rotation+(rand()-.5)*2*b.rotationJitter)*Math.PI/180+(b.direction?s.angle||0:0)};
}
function drawStamp(ctx,d,x=d.x,y=d.y){ctx.globalAlpha=d.alpha;ctx.globalCompositeOperation='source-over';ctx.save();ctx.translate(x,y);ctx.rotate(d.angle);ctx.drawImage(d.stamp,-d.stamp.width/2,-d.stamp.height/2);ctx.restore();}
function effectDab(s,x,y,p,obj,id){
 let radius=Math.min(128,Math.max(1,s.diameter*.5*(s.pressureSize?.05+.95*p:1))),r=Math.ceil(radius),d=r*2+4;
 if(!s.effectPatch||s.effectPatch.width!==d){for(let c of [s.effectPatch,s.effectSmall,s.effectMask])if(c)c.width=c.height=1;s.effectPatch=canvas(d);s.effectSmall=canvas(Math.max(2,Math.ceil(d/5)));s.effectMask=canvas(d);}
 let patch=s.effectPatch,pc=patch.getContext('2d'),mask=s.effectMask,mc=mask.getContext('2d'),small=s.effectSmall,sc=small.getContext('2d'),prev=s.effectPrev;
 let cx=obj?wrap(x,N):x,cy=obj?wrap(y,N):y;let valid=prev&&prev.obj===obj&&prev.id===id&&Math.hypot(x-prev.x,y-prev.y)<radius*3;
 let sx=s.effect==='smudge'&&valid?(obj?wrap(prev.x,N):prev.x):cx,sy=s.effect==='smudge'&&valid?(obj?wrap(prev.y,N):prev.y):cy;s.effectPrev={x,y,obj,id};
 if(s.effect==='smudge'&&!valid)return;
 pc.clearRect(0,0,d,d);let offsets=obj?[-N,0,N]:[0],island=obj?getIslandPath(obj,id):null;if(obj&&!island)return;for(let dy of offsets)for(let dx of offsets){pc.save();pc.translate(dx-sx+d/2,dy-sy+d/2);if(island)pc.clip(island);pc.drawImage(s.l.c,0,0);pc.restore();}
 if(s.effect==='blur'){sc.clearRect(0,0,small.width,small.height);sc.imageSmoothingEnabled=true;sc.drawImage(patch,0,0,small.width,small.height);pc.clearRect(0,0,d,d);pc.imageSmoothingEnabled=true;pc.drawImage(small,0,0,d,d);}
 mc.clearRect(0,0,d,d);let g=mc.createRadialGradient(d/2,d/2,0,d/2,d/2,radius);g.addColorStop(0,'white');g.addColorStop(1,'rgba(255,255,255,0)');mc.fillStyle=g;mc.fillRect(0,0,d,d);pc.globalCompositeOperation='destination-in';pc.drawImage(mask,0,0);pc.globalCompositeOperation='source-over';
 let ctx=s.l.ctx;ctx.save();if(obj){let path=getIslandPath(obj,id);if(!path){ctx.restore();return;}ctx.clip(path);}ctx.globalAlpha=s.opacity*.65;ctx.globalCompositeOperation=s.l.alpha?'source-atop':'source-over';for(let dy of offsets)for(let dx of offsets){let X=cx+dx-d/2,Y=cy+dy-d/2;if(X+d>0&&Y+d>0&&X<N&&Y<N)ctx.drawImage(patch,X,Y);}ctx.restore();for(let dy of offsets)for(let dx of offsets){region(s,cx+dx,cy+dy,r+3);}s.historyRect=mergeRect(s.historyRect,s.region);s.region=null;s.changed=true;invalidateAncestors(s.l);dirty=true;viewDirty=true;
}

function dab(x,y,p,obj=null,id=null){
 if(!stroke||stroke.opacity<=0||!Number.isFinite(x+y))return;
 const s=stroke,ctx=s.maskCtx;if(s.effect){effectDab(s,x,y,p,obj,id);return;}if(!useClip(s,obj,id))return;
 const d=stampDynamics(s,x,y,p);x=d.x;y=d.y;const r=Math.ceil(d.stamp.width*Math.SQRT1_2);
 // Repeat wrapping applies to integer-offset overlapping UV shells, not separate UDIM tiles.
 if(obj){x=wrap(x,N);y=wrap(y,N);}
 const offsets=obj?[-N,0,N]:[0];
 for(const dy of offsets)for(const dx of offsets){let X=x+dx,Y=y+dy;if(X+r<0||Y+r<0||X-r>N||Y-r>N)continue;drawStamp(ctx,d,X,Y);region(s,X,Y,r+3);}
 s.changed=true;s.previewDirty=true;
}
function pressure(e){return e.pointerType==='pen'?clamp(Number.isFinite(e.pressure)?e.pressure:.25,0,1):1;}
function hit(e,kind){let r=(kind==='3'?pane:uv).getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;if(kind==='2'){let b=bounds();x=(x-b.x)/b.s*N;y=(y-b.y)/b.s*N;return x>=0&&x<=N&&y>=0&&y<=N?{x,y}:null;}ndc.set(x/r.width*2-1,1-y/r.height*2);ray.setFromCamera(ndc,camera);let h=ray.intersectObjects(meshes,false)[0];if(!h?.uv)return null;let id=islandData.get(h.object)?.faceIsland[h.faceIndex];if(id===undefined)return null;return {x:h.uv.x*N,y:(1-h.uv.y)*N,obj:h.object,face:h.faceIndex,island:id};}
function spacedSegment(s,old,h,p,emit){
 let dx=h.x-old.x,dy=h.y-old.y,len=Math.hypot(dx,dy);if(len<.0001)return;
 s.angle=Math.atan2(dy,dx);let step=Math.max(.75,s.diameter*(s.pressureSize?.05+.95*Math.pow(clamp((old.p+p)*.5,0,1),s.brush.pressureCurve/100):1)*s.brush.spacing/100);
 if(s.effect)step=Math.max(1,Math.min(128,s.diameter*.5)*.25);let t=Math.max(0,step-(s.carry||0));
 for(;t<=len;t+=step){let q=t/len;emit(old.x+dx*q,old.y+dy*q,old.p+(p-old.p)*q);}
 s.carry=Math.max(0,len-(t-step));
}
function legacySample(e,kind){
 if(!stroke)return;const s=stroke,prev=s.lastScreen,d=prev?Math.hypot(e.clientX-prev.clientX,e.clientY-prev.clientY):0,pr=pressure(e);
 const radius=Math.max(.5,s.diameter*.5*(s.pressureSize?.05+.95*Math.pow(pr,s.brush.pressureCurve/100):1));
 const spacing=Math.max(.75,radius*2*s.brush.spacing/100),screenStep=kind==='3'?Math.max(1,Math.min(6,radius*.3)):Math.max(1,spacing*bounds().s/N);
 const steps=Math.max(1,Math.ceil(d/screenStep));
 for(let i=1;i<=steps;i++){let t=i/steps,ev=prev?{clientX:prev.clientX+(e.clientX-prev.clientX)*t,clientY:prev.clientY+(e.clientY-prev.clientY)*t}:e;let h=hit(ev,kind);if(!h){s.lastUV=null;s.carry=0;s.effectPrev=null;continue;}
 let old=s.lastUV,p=prev?prev.p+(pr-prev.p)*t:pr;if(old&&old.obj===h.obj&&old.island===h.island)s.angle=Math.atan2(h.y-old.y,h.x-old.x);
 // Never interpolate a straight line across disconnected UV islands or large UV jumps.
 if(old&&old.obj===h.obj&&old.island===h.island&&Math.hypot(h.x-old.x,h.y-old.y)<(kind==='3'?Math.max(12,radius*2):N)){
 spacedSegment(s,old,h,p,(x,y,pr)=>dab(x,y,pr,h.obj,h.island));
 }else {s.carry=0;s.effectPrev=null;dab(h.x,h.y,p,h.obj,h.island);}
 h.p=p;s.lastUV=h;
 }s.lastScreen={clientX:e.clientX,clientY:e.clientY,p:pr};
}
let screenBuffer=null;
function flushCPU(final=false){const s=stroke;if(!s?.cpuQueue?.length)return;let t=performance.now(),queue=s.cpuQueue,i=0;for(;i<queue.length;i++){let e=queue[i];if(s.cameraMode&&e.kind==='3')cameraSample(e,s);else legacySample(e,e.kind);if(!final&&i+1<queue.length&&performance.now()-t>=8){i++;break;}}s.cpuQueue=queue.slice(i);perf.brush=performance.now()-t;perf.queued=s.cpuQueue.length;if(s.cpuQueue.length&&!frame)frame=requestAnimationFrame(draw);}
function sample(e,kind){
 if(!stroke||stroke.opacity<=0)return;let s=stroke,a=s.brush.stabilize/100,prev=s.filtered,x=prev?prev.x*a+e.clientX*(1-a):e.clientX,y=prev?prev.y*a+e.clientY*(1-a):e.clientY;s.filtered={x,y};
 s.cpuQueue.push({clientX:x,clientY:y,pointerType:e.pointerType,pressure:e.pressure,kind});s.lastRaw={x:e.clientX,y:e.clientY,p:pressure(e)};perf.queued=s.cpuQueue.length;if(!frame)frame=requestAnimationFrame(draw);
}
function cameraSample(e,s){const box=s.screenBox||(s.screenBox=pane.getBoundingClientRect());if(!box.width||!box.height)return;
 if(!s.screen){let w=Math.max(1,Math.round(box.width)),h=Math.max(1,Math.round(box.height));if(!screenBuffer||screenBuffer.width!==w||screenBuffer.height!==h){if(screenBuffer)screenBuffer.width=screenBuffer.height=1;screenBuffer=canvas(1);screenBuffer.width=w;screenBuffer.height=h;}s.screen=screenBuffer;s.screenCtx=s.screen.getContext('2d');s.screenCtx.clearRect(0,0,w,h);s.camera=camera.clone();s.camera.updateMatrixWorld();s.camera.aspect=box.width/box.height;s.camera.updateProjectionMatrix();}
 let h={x:(e.clientX-box.left)*s.screen.width/box.width,y:(e.clientY-box.top)*s.screen.height/box.height,p:pressure(e)},old=s.screenLast;
 if(!old)drawStamp(s.screenCtx,stampDynamics(s,h.x,h.y,h.p));else spacedSegment(s,old,h,h.p,(x,y,p)=>drawStamp(s.screenCtx,stampDynamics(s,x,y,p)));s.screenLast=h;s.projectDirty=true;
}
function flushBrush(final=false){
 let s=stroke;if(!s?.screen||(!s.projectDirty&&!(final&&s.lowPreview)))return;if(resident){let t=performance.now();gpuPaintPreview(s);perf.projection=performance.now()-t;perf.read=0;return;}
 let now=performance.now(),delay=Math.max(50,Math.min(180,(s.projectCost||0)*1.6));
 if(!final&&s.previewFailed)return;if(!final&&s.projectAttempt&&now-s.projectAttempt<delay){if(!frame)frame=requestAnimationFrame(draw);return;}
 s.projectAttempt=now;
 try{let res=!final&&s.instant?Math.min(N,Math.max(256,N/2)):N;let result=ensureGPU().projectCanvas(s.screen,s.camera,res,s.screen.width,s.screen.height,s.color,s.maskCtx,s.projectBounds);s.projectBounds=result.bounds;s.lowPreview=res!==N;s.projectDirty=false;s.changed=s.changed||!!result.bounds;s.previewDirty=!!result.dirty;s.region=mergeRect(s.region,result.dirty);s.projectCost=performance.now()-now;perf.projection=s.projectCost;perf.read=result.read;dirty=dirty||s.previewDirty;}
 catch(e){s.previewFailed=true;gpuError=true;if(final){s.l.ctx.clearRect(0,0,N,N);s.l.ctx.drawImage(s.base,0,0);invalidateAncestors(s.l);s.changed=false;s.previewDirty=false;s.projectDirty=false;dirty=true;invalidate();}status('Camera Projection: '+e.message+' · переключись на UV');$('viewTag').textContent='3D · Camera error';console.error(e);}
}
let drawingId=null;const fingers=new Map();let gesture=null,mouseNav=null,gestureFrame=0;
function pair(){let a=[...fingers.values()];if(a.length!==2)return null;return {x:(a[0].x+a[1].x)/2,y:(a[0].y+a[1].y)/2,d:Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y)};}
function touchDown(e,k){
 if(gesture&&gesture.k!==k)return;
 flushGesture();
 fingers.set(e.pointerId,{x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,appliedX:e.clientX,appliedY:e.clientY,k});
 if(!gesture)gesture={start:performance.now(),max:1,moved:false,blocked:!!stroke,k,pair:null};
 gesture.max=Math.max(gesture.max,fingers.size);gesture.pair=pair();if(stroke)gesture.blocked=true;
}
function touchMove(e){let p=fingers.get(e.pointerId);if(!p||!gesture)return;p.x=e.clientX;p.y=e.clientY;
 if(Math.hypot(p.x-p.sx,p.y-p.sy)>5)gesture.moved=true;
 if(stroke)gesture.blocked=true;
 if(!gestureFrame)gestureFrame=requestAnimationFrame(()=>{gestureFrame=0;applyGesture();});
}
function flushGesture(){if(gestureFrame){cancelAnimationFrame(gestureFrame);gestureFrame=0;applyGesture();}}
function applyGesture(){
 if(!gesture||gesture.blocked||stroke||!gesture.moved)return;
 const g=gesture;
 if(fingers.size===2&&g.max===2){let q=pair(),old=g.pair;if(old&&q){pan(g.k,q.x-old.x,q.y-old.y);if(old.d>10&&q.d>10)scale(g.k,q.d/old.d);}g.pair=q;
 }else if(fingers.size===1&&g.max===1){let p=[...fingers.values()][0],dx=p.x-p.appliedX,dy=p.y-p.appliedY;if(g.k==='3'){theta-=dx*.008;phi=clamp(phi-dy*.008,.04,Math.PI-.04);cam();}else pan('2',dx,dy);p.appliedX=p.x;p.appliedY=p.y;}
 invalidate();
}
function touchEnd(e,cancel){let p=fingers.get(e.pointerId);if(!p)return;if(!cancel){p.x=e.clientX;p.y=e.clientY;if(Math.hypot(p.x-p.sx,p.y-p.sy)>5)gesture.moved=true;}flushGesture();if(!cancel)applyGesture();fingers.delete(e.pointerId);if(cancel&&gesture)gesture.blocked=true;if(gesture)gesture.pair=pair();
 if(!fingers.size&&gesture){let g=gesture;gesture=null;if(!g.blocked&&!g.moved&&!stroke&&performance.now()-g.start<350){if(g.max===2)stepHistory();if(g.max===3)stepHistory(true);}}
}
function pan(k,dx,dy){if(k==='2'){px+=dx;py+=dy;}else{let s=2*dist*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))/Math.max(1,pane.clientHeight),right=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0),up=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,1);target.addScaledVector(right,-dx*s).addScaledVector(up,dy*s);cam();}}
function scale(k,ratio){if(k==='2')zoom=clamp(zoom*ratio,.3,12);else{dist=clamp(dist/ratio,.3,20);cam();}invalidate();}
let fillMode='all';
function setTool(t){commitStroke();tool=t;for(const id of ['brush','eraser','eyedropper','fill','smudge','blur'])$(id).setAttribute('aria-pressed',String(id===t));$('paintOptions').hidden=t==='fill'||t==='eyedropper';$('fillOptions').hidden=t!=='fill';$('pickOptions').hidden=t!=='eyedropper';$('intensityLabel').textContent=t==='smudge'||t==='blur'?'STRENGTH':'OPACITY';}
function setFill(m){fillMode=m;for(const [id,v] of [['fillAll','all'],['fillFace','face'],['fillIsland','island']])$(id).setAttribute('aria-pressed',String(v===m));}
function faceKey(c){return c.map(v=>[...v.p,...v.uv].map(x=>Math.round(x*1e5)).join(',')).sort().join('/');}
function faceCorners(obj,face){let g=obj.geometry,idx=g.index,u=g.attributes.uv,p=g.attributes.position;return [0,1,2].map(j=>{let k=idx?idx.getX(face*3+j):face*3+j;return {p:[p.getX(k),p.getY(k),p.getZ(k)],uv:[u.getX(k),u.getY(k)]};});}
function triangleUV(obj,face){return faceCorners(obj,face).map(c=>[c.uv[0],1-c.uv[1]]);}
function inside(x,y,t){let [a,b,c]=t;let cross=(p,q)=>(q[0]-p[0])*(y-p[1])-(q[1]-p[1])*(x-p[0]);let A=cross(a,b),B=cross(b,c),C=cross(c,a);let area=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);return Math.abs(area)>1e-10&&(A>=-1e-8&&B>=-1e-8&&C>=-1e-8||A<=1e-8&&B<=1e-8&&C<=1e-8);}
function pickUVFace(h){let x=h.x/N,y=h.y/N;for(const obj of meshes){let data=islandData.get(obj);if(!data)continue;for(let face=0;face<data.faceIsland.length;face++){let hit=false;tileCopies(triangleUV(obj,face),t=>{if(inside(x,y,t))hit=true;});if(hit)return {...h,obj,face,island:data.faceIsland[face]};}}return null;}
function polygonTriangles(h){let map=h.obj.geometry.userData.logicalFaces,ids=map?.get(h.face);if(ids)return ids.map(i=>triangleUV(h.obj,i));return originalEdges?.polygons?.get(faceKey(faceCorners(h.obj,h.face)))||[triangleUV(h.obj,h.face)];}
function pickColor(e,k){let h=hit(e,k);if(!h)return;if(dirty)draw();let x=Math.floor(wrap(h.x,N)),y=Math.floor(wrap(h.y,N));if(k==='2'){x=clamp(Math.floor(h.x),0,N-1);y=clamp(Math.floor(h.y),0,N-1);}let [r,g,b,a]=resident?resident.read(resident.output,x,N-1-y,1,1):comp.getImageData(x,y,1,1).data;if(!a){status('Пиксель прозрачный');return;}r/=255;g/=255;b/=255;let max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min,H=0;if(d)H=max===r?60*((g-b)/d%6):max===g?60*((b-r)/d+2):60*((r-g)/d+4);HSV={h:wrap(H,360),s:max?d/max:0,v:max};showHSV();changed();status('Цвет: '+$('color').value);}
function applyFill(e,k){
 if(!active||active.kind!=='paint'||!layerVisible(active))return;let h=null,fillTris=null;
 if(fillMode!=='all'){h=hit(e,k);if(!h)return;if(k==='2')h=pickUVFace(h);if(!h?.obj){status('Нажми на полигон или UV-остров');return;}fillTris=fillMode==='face'?polygonTriangles(h):islandData.get(h.obj)?.groups.get(h.island);if(!fillTris)return;}
 commitStroke();let l=active;if(resident){let c=canvas(),cx=c.getContext('2d');if(fillTris){let a=rasterFill(fillTris,N),im=cx.createImageData(N,N);for(let i=0;i<a.length;i++){im.data[i*4]=255;im.data[i*4+3]=a[i];}cx.putImageData(im,0,0);}else{cx.fillStyle='white';cx.fillRect(0,0,N,N);}resident.paint(l.c,c,{color:$('color').value,opacity:1,erase:false,alpha:l.alpha});pushGpuHistory(l,resident.finish(l.c));c.width=c.height=1;refreshThumb(l);dirty=true;invalidate();status('GPU · заливка');return;}let ctx=l.ctx,before=ctx.getImageData(0,0,N,N);ctx.save();ctx.globalAlpha=1;ctx.globalCompositeOperation=l.alpha?'source-atop':'source-over';ctx.fillStyle=$('color').value;
 if(fillTris){let mask=rasterFill(fillTris,N),c=canvas(),cctx=c.getContext('2d'),im=cctx.createImageData(N,N),hex=$('color').value,r=parseInt(hex.slice(1,3),16),g=parseInt(hex.slice(3,5),16),b=parseInt(hex.slice(5,7),16);for(let i=0;i<mask.length;i++){let k=i*4;im.data[k]=r;im.data[k+1]=g;im.data[k+2]=b;im.data[k+3]=mask[i];}cctx.putImageData(im,0,0);ctx.drawImage(c,0,0);c.width=c.height=1;}else ctx.fillRect(0,0,N,N);ctx.restore();
 let after=ctx.getImageData(0,0,N,N);pushHistory({kind:'paint',id:l.id,before,after,bytes:before.data.byteLength+after.data.byteLength});refreshThumb(l);invalidateAncestors(l);dirty=true;invalidate();status(fillMode==='all'?'Слой залит':fillMode==='face'?'Полигон залит':'UV-остров залит');
}

function bind(el,k){el.addEventListener('contextmenu',e=>e.preventDefault());el.addEventListener('pointerdown',e=>{e.preventDefault();try{el.setPointerCapture(e.pointerId);}catch{}if(e.pointerType==='touch'){touchDown(e,k);return;}if(e.pointerType==='mouse'&&(e.button!==0||e.altKey)){mouseNav={id:e.pointerId,x:e.clientX,y:e.clientY};return;}if(projectBusy||drawingId!==null||resident?.invalid)return;if(tool==='eyedropper'){pickColor(e,k);return;}if(tool==='fill'){applyFill(e,k);return;}if(!active||active.kind!=='paint'||!layerVisible(active))return;drawingId=e.pointerId;if(gesture)gesture.blocked=true;try{stroke=beginStroke(active);sample(e,k);}catch(err){stroke=null;drawingId=null;status('Не удалось начать мазок: '+err.message);}});
el.addEventListener('pointermove',e=>{e.preventDefault();if(e.pointerType==='touch'){touchMove(e);return;}if(mouseNav?.id===e.pointerId){let dx=e.clientX-mouseNav.x,dy=e.clientY-mouseNav.y;if(k==='3'){theta-=dx*.008;phi=clamp(phi-dy*.008,.04,Math.PI-.04);cam();}else pan(k,dx,dy);mouseNav.x=e.clientX;mouseNav.y=e.clientY;invalidate();return;}if(drawingId===e.pointerId){const samples=e.getCoalescedEvents?.()||[];for(let s of samples)sample(s,k);let last=samples.at(-1);if(!last||last.clientX!==e.clientX||last.clientY!==e.clientY||last.pressure!==e.pressure)sample(e,k);}});
for(let type of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(type,e=>{if(e.pointerType==='touch'){if(fingers.has(e.pointerId))touchEnd(e,type!=='pointerup');return;}if(mouseNav?.id===e.pointerId)mouseNav=null;if(drawingId===e.pointerId){if(type==='pointerup'&&stroke){let p=stroke.lastRaw;if(!p||Math.hypot(e.clientX-p.x,e.clientY-p.y)>.5)sample(e,k);}drawingId=null;commitStroke();}});el.addEventListener('wheel',e=>{e.preventDefault();if(stroke)return;scale(k,Math.exp(-e.deltaY*.001));},{passive:false});}
bind(pane,'3');bind(uv,'2');
document.addEventListener('dblclick',e=>e.preventDefault(),{passive:false});
for(let type of ['gesturestart','gesturechange','gestureend'])document.addEventListener(type,e=>e.preventDefault(),{passive:false});
document.addEventListener('touchmove',e=>{if(e.touches.length>1)e.preventDefault();},{passive:false});
let lastCanvasTap=0,tapStart=null;document.addEventListener('touchstart',e=>{if(e.touches.length!==1||!e.target.closest?.('.pane,#brushPreview')){tapStart=null;return;}let t=e.touches[0];tapStart={x:t.clientX,y:t.clientY,time:performance.now()};},{passive:true});document.addEventListener('touchend',e=>{let start=tapStart;tapStart=null;if(!start||e.touches.length||e.changedTouches.length!==1)return;let t=e.changedTouches[0],now=performance.now();if(now-start.time>300||Math.hypot(t.clientX-start.x,t.clientY-start.y)>10)return;if(now-lastCanvasTap<300&&e.cancelable)e.preventDefault();lastCanvasTap=now;},{passive:false});
document.addEventListener('selectstart',e=>e.preventDefault());
document.addEventListener('dragstart',e=>e.preventDefault());
document.addEventListener('contextmenu',e=>e.preventDefault());
document.addEventListener('selectionchange',()=>{const s=window.getSelection();if(s&&!s.isCollapsed)s.removeAllRanges();});

function resetView(){theta=.55;phi=1.15;dist=3.6;target.set(0,0,0);zoom=1;px=py=0;cam();invalidate();}
function setMode(m){mode=m;$('modelPane').hidden=m==='2';$('uvPane').hidden=m==='3';$('views').classList.toggle('split',m==='b');for(let [id,val] of [['v3','3'],['v2','2'],['vb','b']])$(id).setAttribute('aria-pressed',String(m===val));invalidate();}
function parseOBJEdges(text){
 let positions=[],uvs=[],lines=[],uvLines=[],polygons=new Map();
 for(const raw of text.split(/\r?\n/)){let a=raw.trim().split(/\s+/),type=a.shift();
 if(type==='v')positions.push(a.slice(0,3).map(Number));else if(type==='vt')uvs.push(a.slice(0,2).map(Number));
 else if(type==='f'&&a.length>=3){let refs=a.map(t=>t.split('/').map(Number));let idx=(v,l)=>v<0?l+v:v-1;let corners=refs.map(r=>({p:positions[idx(r[0],positions.length)],uv:uvs[idx(r[1],uvs.length)]}));if(corners.every(c=>c.p&&c.uv)){let poly=[];for(let j=1;j<corners.length-1;j++)poly.push([corners[0].uv,corners[j].uv,corners[j+1].uv].map(v=>[v[0],1-v[1]]));for(let j=1;j<corners.length-1;j++){let key=faceKey([corners[0],corners[j],corners[j+1]]);if(!polygons.has(key))polygons.set(key,poly);}}for(let i=0;i<refs.length;i++){let p=refs[i],q=refs[(i+1)%refs.length],idx=(v,l)=>v<0?l+v:v-1;let A=positions[idx(p[0],positions.length)],B=positions[idx(q[0],positions.length)],U=uvs[idx(p[1],uvs.length)],V=uvs[idx(q[1],uvs.length)];if(A&&B)lines.push(...A,...B);if(U&&V)uvLines.push(...U,...V);}}
 }
 return {lines,uvLines,polygons};
}
function wireEdge(a,b,c,d){let x0=Math.floor(Math.min(a,c)),x1=Math.floor(Math.max(a,c)),y0=Math.floor(Math.min(b,d)),y1=Math.floor(Math.max(b,d));if(x1-x0>32||y1-y0>32)return;for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){wc.moveTo((a-x)*N,(b-y)*N);wc.lineTo((c-x)*N,(d-y)*N);}}
function buildWire(){
 pathCache=new WeakMap();
 wc.clearRect(0,0,N,N);wc.strokeStyle='rgba(240,240,250,.65)';wc.lineWidth=Math.max(.5,N/1024);wc.beginPath();
 for(const child of [...wireGroup.children]){wireGroup.remove(child);child.geometry.dispose();child.material.dispose();}
 const lineMaterial=()=>new THREE.LineBasicMaterial({color:0x26272b,transparent:true,opacity:.8,depthTest:true,depthWrite:false});
 if(originalEdges){
  const a=originalEdges.uvLines;for(let i=0;i<a.length;i+=4)wireEdge(a[i],1-a[i+1],a[i+2],1-a[i+3]);
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(originalEdges.lines,3));
  const l=new THREE.LineSegments(g,lineMaterial());l.matrixAutoUpdate=false;l.matrix.copy(model.matrixWorld);wireGroup.add(l);
 }else{
  for(const m of meshes){const g=m.geometry,u=g.attributes.uv,idx=g.index,n=idx?idx.count:u.count;if(n>600000)continue;
   const edges=new Map(),pos=g.attributes.position,normal=new THREE.Vector3(),A=new THREE.Vector3(),B=new THREE.Vector3(),C=new THREE.Vector3();
   const pointKey=i=>[pos.getX(i),pos.getY(i),pos.getZ(i)].map(x=>Math.round(x*1e5)).join(',')+'|'+Math.round(u.getX(i)*1e6)+','+Math.round(u.getY(i)*1e6);
   for(let i=0;i+2<n;i+=3){let t=[0,1,2].map(j=>idx?idx.getX(i+j):i+j);A.fromBufferAttribute(pos,t[0]);B.fromBufferAttribute(pos,t[1]);C.fromBufferAttribute(pos,t[2]);normal.subVectors(B,A).cross(C.sub(A)).normalize();
    for(let j=0;j<3;j++){let a=t[j],b=t[(j+1)%3],k=[pointKey(a),pointKey(b)].sort().join('/'),e=edges.get(k);if(e){e.count++;if(e.normal.dot(normal)<.999)e.keep=true;}else edges.set(k,{a,b,count:1,normal:normal.clone(),keep:false});}}
   const vertices=[];for(const e of edges.values()){if(e.count===2&&!e.keep)continue;let a=e.a,b=e.b;wireEdge(u.getX(a),1-u.getY(a),u.getX(b),1-u.getY(b));vertices.push(pos.getX(a),pos.getY(a),pos.getZ(a),pos.getX(b),pos.getY(b),pos.getZ(b));}
   const wg=new THREE.BufferGeometry();wg.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));let l=new THREE.LineSegments(wg,lineMaterial());l.matrixAutoUpdate=false;l.matrix.copy(m.matrixWorld);wireGroup.add(l);
  }
 }
 wc.stroke();wireGroup.visible=wireOn;
}
function dispose(root){if(!root)return;const geoms=new Set(),mats=new Set(),texs=new Set();root.traverse(o=>{if(o.geometry)geoms.add(o.geometry);for(let m of (Array.isArray(o.material)?o.material:[o.material]))if(m&&m!==mat&&m!==litMat){mats.add(m);for(let v of Object.values(m))if(v?.isTexture&&v!==texture)texs.add(v);}});for(let g of geoms)g.dispose();for(let m of mats)m.dispose();for(let t of texs)t.dispose();}
function install(root,name,edges=null){let list=[],count=0,invalid=0,oldMaterials=new Set();root.updateMatrixWorld(true);root.traverse(o=>{if(o.isMesh){if(o.isSkinnedMesh||!o.geometry?.attributes?.uv){invalid++;return;}list.push(o);count+=(o.geometry.index?.count||o.geometry.attributes.position.count)/3;}});if(!list.length||invalid){dispose(root);throw Error('Нужны статические меши с UV у каждого меша.');}if(count>500000&&!confirm('Тяжёлая модель: '+Math.round(count)+' треугольников. Продолжить?')){dispose(root);return;}let box=new THREE.Box3().setFromObject(root),center=box.getCenter(new THREE.Vector3()),s=box.getSize(new THREE.Vector3()),factor=2/Math.max(s.x,s.y,s.z);if(!Number.isFinite(factor)||factor<=0){dispose(root);throw Error('Некорректные размеры модели');}let wrapper=new THREE.Group();wrapper.add(root);wrapper.scale.setScalar(factor);wrapper.position.copy(center).multiplyScalar(-factor);for(let o of list){for(let m of (Array.isArray(o.material)?o.material:[o.material]))if(m&&m!==mat&&m!==litMat)oldMaterials.add(m);o.material=lit?litMat:mat;}for(let m of oldMaterials){for(let v of Object.values(m))if(v?.isTexture&&v!==texture)v.dispose();m.dispose();}if(model){scene.remove(model);dispose(model);}model=wrapper;originalEdges=edges;meshes=list;islandData=new WeakMap();pathCache=new WeakMap();for(const m of meshes)islandData.set(m,buildIslands(m.geometry));tris=Math.round(count);scene.add(model);scene.updateMatrixWorld(true);gpuBrush?.sync(meshes);resident?.sync(meshes);buildWire();resetView();updateDisplay();status(name+' · UV найдены · Pencil рисует, пальцы управляют');}
async function load(file){if(!file)return;if(file.size>40*1024*1024&&!confirm('Большой файл, возможен сбой памяти. Продолжить?'))return;status('Импорт '+file.name+'…');try{let ext=file.name.split('.').pop().toLowerCase(),root,edges=null;if(ext==='obj'){const source=await file.text();root=new OBJLoader().parse(source);edges=parseOBJEdges(source);}else if(ext==='glb'){let buf=await file.arrayBuffer();root=await new Promise((resolve,reject)=>new GLTFLoader().parse(buf,'',g=>resolve(g.scene),reject));}else if(ext==='fbx')root=new FBXLoader().parse(await file.arrayBuffer(),'');else throw Error('Поддерживаются OBJ, GLB, FBX');install(root,file.name,edges);if(model&&meshes.length&&model.children[0]===root){sourceFile=file;changed();}}catch(e){status('Ошибка импорта: '+e.message);console.error(e);}finally{$('file').value='';}}
function demo(){sourceFile=null;let g=new THREE.SphereGeometry(1,32,24);g.userData.logicalFaces=sphereFaces(32,24);install(new THREE.Mesh(g,mat),'Demo sphere');}
$('import').onclick=()=>$('file').click();$('file').onchange=()=>load($('file').files[0]);$('demo').onclick=()=>{if(projectVersion!==cleanVersion&&!confirm('Заменить модель?'))return;demo();changed();$('settingsDialog').close();};
for(let [id,m] of [['v3','3'],['v2','2'],['vb','b']])$(id).onclick=()=>setMode(m);
for(let id of ['brush','eraser','eyedropper','fill','smudge','blur'])$(id).onclick=()=>setTool(id);for(const [id,v] of [['fillAll','all'],['fillFace','face'],['fillIsland','island']])$(id).onclick=()=>setFill(v);
$('size').oninput=()=>{$('sizeValue').value=$('size').value;changed();};$('opacity').oninput=()=>{$('opacityValue').value=$('opacity').value+'%';changed();};$('uvLines').onchange=()=>{$('uvToggle').setAttribute('aria-pressed',String($('uvLines').checked));invalidate();};$('uvToggle').onpointerdown=e=>e.stopPropagation();$('uvToggle').onpointerup=e=>e.stopPropagation();$('uvToggle').onclick=()=>{$('uvLines').checked=!$('uvLines').checked;$('uvLines').onchange();};$('lighting').onclick=()=>{lit=!lit;updateDisplay();};$('wireToggle').onclick=()=>{wireOn=!wireOn;updateDisplay();};$('reset').onclick=resetView;$('add').onclick=()=>addLayer();$('del').onclick=removeLayer;$('up').onclick=()=>moveLayer(1);$('down').onclick=()=>moveLayer(-1);$('layerOpacity').onchange=()=>{if(active)editTree(()=>{active.opacity=+$('layerOpacity').value/100;if(active.kind==='group'&&active.opacity!==1&&active.blend==='pass')active.blend='normal';});};$('undo').onclick=()=>stepHistory();$('redo').onclick=()=>stepHistory(true);
$('folderAdd').onclick=addFolder;$('layerDuplicate').onclick=duplicateLayer;$('layerRename').onclick=()=>{if(!active)return;let n=prompt('Название',active.name);if(n?.trim())editTree(()=>active.name=n.trim().slice(0,80));};$('layerLock').onclick=()=>{if(active)editTree(()=>active.locked=!active.locked);};$('alphaLock').onclick=()=>{if(active?.kind==='paint')editTree(()=>active.alpha=!active.alpha);};$('layerParent').onclick=moveToFolder;$('layerMerge').onclick=mergeDown;$('blendMode').onchange=()=>{if(active)editTree(()=>{active.blend=$('blendMode').value;if(active.blend==='pass')active.opacity=1;});};
$('gpuMode').onclick=()=>switchBackend(resident?'cpu':'gpu');$('textureBackend').onchange=()=>{switchBackend($('textureBackend').value);backendUI();};$('gpuThumbRefresh').onclick=()=>{if(!resident)return;for(let row of $('layers').querySelectorAll('[data-layer-id]')){let l=layers.find(x=>x.id===row.dataset.layerId),el=row.querySelector('.thumb');if(l&&el)gpuThumb(l,el,true);}perfUI(true);};
$('panel').onclick=()=>{$('side').hidden=!$('side').hidden;$('panel').setAttribute('aria-pressed',String(!$('side').hidden));if(!$('side').hidden&&layersNeedRefresh)refreshLayers();};
function resizeTexture(n){
 if(![512,1024].includes(n)||n===N)return;
 commitStroke();drawingId=null;let wasGPU=!!resident;if(wasGPU&&!switchBackend('cpu',false)){$('resolution').value=N;return;}const old=N;
 // Stage all resized layers first, so failed allocations leave the project intact.
 const staged=[];
 try{for(let l of layers){let c=canvas(n),ctx=c.getContext('2d');if(!ctx)throw Error('Недостаточно памяти');staged.push({l,c,ctx});ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(l.c,0,0,n,n);}
 }catch(e){for(let x of staged)x.c.width=x.c.height=1;$('resolution').value=old;status('Не удалось изменить размер: '+e.message);if(wasGPU)switchBackend('gpu',false);return;}
 for(let {l,c,ctx} of staged){let prev=l.c;l.c=c;l.ctx=ctx;prev.width=prev.height=1;}
 N=n;clearHistory();changed();texture.dispose();composite.width=composite.height=N;wire.width=wire.height=N;texture.needsUpdate=true;buildWire();refreshLayers();invalidate(true);
 if(wasGPU)switchBackend('gpu',false);status(old+' → '+N+' px · слои сохранены'+(n<old?' · мелкие детали могут потеряться':''));
}
$('resolution').onchange=()=>resizeTexture(+$('resolution').value);
function qualityInfo(){let aa=renderer.getContext().getContextAttributes()?.antialias; $('quality').value=quality;$('qualityInfo').textContent=(aa?'Сглаживание включено':'Сглаживание отключено')+' · масштаб рендера '+renderer.getPixelRatio().toFixed(2)+'×. Размер текстуры не меняется.';}
$('quality').onchange=()=>{let q=$('quality').value;if(q===quality||!qualityModes[q])return;let wasGPU=!!resident;if(wasGPU&&!switchBackend('cpu',false)){qualityInfo();return;}let next;try{next=createRenderer(q);const old=renderer;gpuBrush?.dispose();gpuBrush=null;renderer=next;quality=q;pane.prepend(next.domElement);old.domElement.remove();old.dispose();old.forceContextLoss();texture.needsUpdate=true;try{localStorage.setItem('handpaint.quality',quality);}catch{}invalidate(true);}catch(e){next?.dispose();status('Не удалось изменить качество: '+e.message);}if(wasGPU)switchBackend('gpu',false);qualityInfo();};
$('settings').onclick=()=>{qualityInfo();$('installState').textContent=(navigator.standalone===true||matchMedia('(display-mode: standalone)').matches)?'Режим приложения · PWA':'Режим браузера · для установки добавь эту страницу на экран Домой';$('settingsDialog').showModal();$('settingsFocus').focus({preventScroll:true});};
$('closeSettings').onclick=()=>$('settingsDialog').close();
function showAlignment(){let cam=engine==='gpu';$('alignment').value=$('brushEngine').value=engine;$('viewTag').textContent='3D · '+(resident?'GPU':'Classic')+' · '+(lit?'Lit':'Unlit')+' · '+(cam?'Camera':'UV');$('instantPreview').disabled=!cam||!!resident;}
function setAlignment(v){commitStroke();drawingId=null;engine=v==='gpu'&&renderer.capabilities.isWebGL2?'gpu':'cpu';$('alignment').value=$('brushEngine').value=engine;gpuError=false;perf.read=perf.projection=0;showAlignment();try{localStorage.setItem('handpaint.engine',engine);}catch{}status(engine==='gpu'?'Camera Projection · experimental':'UV Projection');invalidate();}
$('alignment').onchange=()=>setAlignment($('alignment').value);$('brushEngine').onchange=()=>setAlignment($('brushEngine').value);
function setUIScale(v,persist=true){let n=clamp(+v||100,70,150);document.documentElement.style.setProperty('--ui',n/100);$('uiScale').value=n;$('uiScaleValue').value=n+'%';if(persist)try{localStorage.setItem('handpaint.uiScale',String(n));}catch{}invalidate();}
$('uiScale').oninput=()=>setUIScale($('uiScale').value,false);$('uiScale').onchange=()=>setUIScale($('uiScale').value,true);$('uiReset').onclick=()=>setUIScale(100);try{setUIScale(localStorage.getItem('handpaint.uiScale')||100);$('instantPreview').checked=localStorage.getItem('handpaint.instantPreview061')==='1';}catch{}
$('instantPreview').onchange=()=>{try{localStorage.setItem('handpaint.instantPreview061',$('instantPreview').checked?'1':'0');}catch{}};

let HSV={h:32,s:.4,v:.79};
function hsvHex(h,s,v){const c=v*s,x=c*(1-Math.abs(h/60%2-1)),m=v-c;let rgb=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];return '#'+rgb.map(z=>Math.round((z+m)*255).toString(16).padStart(2,'0')).join('');}
function showHSV(){
 let {h,s,v}=HSV,hex=hsvHex(h,s,v);
 $('hue').value=h;$('saturation').value=Math.round(s*100);$('value').value=Math.round(v*100);
 $('hue').style.background='linear-gradient(to right,red,yellow,lime,cyan,blue,magenta,red)';
 $('saturation').style.background='linear-gradient(to right,'+hsvHex(h,0,v)+','+hsvHex(h,1,v)+')';
 $('value').style.background='linear-gradient(to right,#000000,'+hsvHex(h,s,1)+')';
 $('hValue').value=Math.round(h)+'°';$('sValue').value=Math.round(s*100)+'%';$('vValue').value=Math.round(v*100)+'%';
 $('color').value=hex;$('colorButton').style.background=hex;$('colorPreview').style.background=hex;$('colorReadout').textContent=hex.toUpperCase();
}
$('hue').oninput=()=>{HSV.h=+$('hue').value;showHSV();changed();};
$('saturation').oninput=()=>{HSV.s=+$('saturation').value/100;showHSV();changed();};
$('value').oninput=()=>{HSV.v=+$('value').value/100;showHSV();changed();};
$('colorButton').onclick=()=>{showHSV();$('colorDialog').showModal();};$('closeColor').onclick=()=>$('colorDialog').close();
$('export').onclick=()=>{commitStroke();if(resident){try{setMap(resident.compose(children));resident.exportCanvas(composite);}catch(e){status('GPU export: '+e.message);return;}}else if(dirty||stroke?.previewDirty||stroke?.batch?.length)draw();composite.toBlob(blob=>{if(!blob){status('Не удалось создать PNG');return;}let a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download='hand-paint-'+N+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);status('PNG подготовлен');},'image/png');};
let palettes=[{name:'Default',colors:['#292a2e','#64656a','#a9a8a5','#e7e2d9','#caa47a','#875b40','#546e91','#67805e']}],paletteIndex=0,swatchIndex=-1;
function validPalette(p){return p&&typeof p.name==='string'&&Array.isArray(p.colors)&&p.colors.length<=64&&p.colors.every(c=>/^#[0-9a-f]{6}$/i.test(c));}
try{let data=JSON.parse(localStorage.getItem('handpaint.palettes')||'null');if(Array.isArray(data?.palettes)&&data.palettes.length&&data.palettes.length<=30&&data.palettes.every(validPalette)){palettes=data.palettes;paletteIndex=clamp(+data.index||0,0,palettes.length-1);}}catch{}
function savePalettes(){try{localStorage.setItem('handpaint.palettes',JSON.stringify({palettes,index:paletteIndex}));}catch(e){status('Палитра не сохранена: '+e.message);}}
function setHex(hex){let r=parseInt(hex.slice(1,3),16)/255,g=parseInt(hex.slice(3,5),16)/255,b=parseInt(hex.slice(5,7),16)/255,max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min,h=0;if(d)h=max===r?60*((g-b)/d%6):max===g?60*((b-r)/d+2):60*((r-g)/d+4);HSV={h:wrap(h,360),s:max?d/max:0,v:max};showHSV();changed();}
function renderPalette(){let sel=$('paletteSelect');sel.replaceChildren();palettes.forEach((p,i)=>{let o=document.createElement('option');o.value=i;o.textContent=p.name;sel.append(o);});sel.value=paletteIndex;let grid=$('paletteColors');grid.replaceChildren();palettes[paletteIndex].colors.forEach((c,i)=>{let b=document.createElement('button');b.style.background=c;b.title=c;b.setAttribute('aria-label',c);b.classList.toggle('active',i===swatchIndex);b.onclick=()=>{swatchIndex=i;setHex(c);for(let [j,el] of [...grid.children].entries())el.classList.toggle('active',j===i);};grid.append(b);});let list=$('quickBrushes');list.replaceChildren();function add(n,settings,alpha,grain,action){let b=document.createElement('button'),t=document.createElement('span');t.textContent=n;b.append(brushThumbnail(settings,alpha,grain),t);b.onclick=()=>{action();setTool('brush');$('paletteDialog').close();};list.append(b);}for(let [k,n] of Object.entries({hard:'Hard Round',soft:'Soft Round',flat:'Flat Brush',taper:'Tapered',dry:'Dry Brush',texture:'Textured'}))add(n,defaults(k),null,null,()=>selectBrush(k));for(let u of userPresets)add(u.name,u.settings,u.decoded,u.grainDecoded,()=>{selectedPreset=u;customAlpha=u.decoded||null;customAlphaBlob=u.alpha||null;customGrain=u.grainDecoded||null;customGrainBlob=u.grain||null;applyBrush(u.settings);});}
$('quickPalette').onclick=()=>{renderPalette();$('paletteDialog').showModal();};$('paletteClose').onclick=()=>$('paletteDialog').close();
$('paletteSelect').onchange=()=>{paletteIndex=+$('paletteSelect').value;swatchIndex=-1;savePalettes();renderPalette();};
$('paletteAdd').onclick=()=>{let a=palettes[paletteIndex].colors;if(a.length>=64)return;a.push($('color').value);swatchIndex=a.length-1;savePalettes();renderPalette();};
$('paletteRemove').onclick=()=>{if(swatchIndex<0)return;palettes[paletteIndex].colors.splice(swatchIndex,1);swatchIndex=-1;savePalettes();renderPalette();};
$('paletteNew').onclick=()=>{if(palettes.length>=30)return;let n=prompt('Название палитры');if(!n?.trim())return;palettes.push({name:n.trim().slice(0,80),colors:[]});paletteIndex=palettes.length-1;swatchIndex=-1;savePalettes();renderPalette();};
$('paletteRename').onclick=()=>{let n=prompt('Название',palettes[paletteIndex].name);if(n?.trim()){palettes[paletteIndex].name=n.trim().slice(0,80);savePalettes();renderPalette();}};
$('paletteDelete').onclick=()=>{if(palettes.length<=1||!confirm('Удалить палитру?'))return;palettes.splice(paletteIndex,1);paletteIndex=Math.min(paletteIndex,palettes.length-1);swatchIndex=-1;savePalettes();renderPalette();};
$('paletteExport').onclick=async()=>{try{await offerBrushFile(new Blob([JSON.stringify({version:1,palettes})],{type:'application/json'}),'Hand Paint Palettes.hpalette');}catch(e){if(e.name!=='AbortError')status(e.message);}};
$('paletteImport').onclick=()=>$('paletteFile').click();$('paletteFile').onchange=async()=>{let f=$('paletteFile').files[0];if(!f)return;try{if(f.size>512*1024)throw Error('Palette file too large');let m=JSON.parse(await f.text());if(m.version!==1||!Array.isArray(m.palettes)||!m.palettes.every(validPalette)||palettes.length+m.palettes.length>30)throw Error('Invalid palette file');palettes.push(...m.palettes.map(p=>({name:p.name.slice(0,80),colors:p.colors.slice()})));savePalettes();renderPalette();}catch(e){status(e.message);}finally{$('paletteFile').value='';}};

function markProject(){changed();}
function projectStatus(){return projectVersion===cleanVersion?'Нет новых изменений':'Есть несохранённые изменения';}
$('projectMenu').onclick=()=>{$('projectInfo').textContent=projectStatus();$('projectName').value=projectName;$('projectDialog').showModal();};
$('projectName').onchange=()=>{projectName=$('projectName').value.trim()||'Untitled';changed();};
$('projectClose').onclick=()=>$('projectDialog').close();
$('projectNew').onclick=()=>{if(projectBusy||projectVersion!==cleanVersion&&!confirm('Создать новый проект? Несохранённые изменения будут потеряны.'))return;commitStroke();let wasGPU=!!resident;if(wasGPU&&!switchBackend('cpu',false))return;projectName='Untitled';resetLayers();demo();if(wasGPU)switchBackend('gpu',false);changed();$('projectDialog').close();};
$('projectOpen').onclick=()=>$('projectFile').click();
function lockProject(b){projectBusy=b;document.querySelector('main').inert=b;document.querySelector('header').inert=b;}
async function buildProject(){
 commitStroke();syncLayers();const version=projectVersion,assets=[],nodes=allNodes().map(n=>({id:n.id,kind:n.kind,parent:n.parent,order:n.order,name:n.name,visible:n.visible,opacity:n.opacity,blend:n.blend,locked:!!n.locked,alpha:!!n.alpha,closed:!!n.closed}));
 for(let l of layers)assets.push({name:l.id,blob:await pngBlob(l.c)});
 if(sourceFile)assets.push({name:'model',blob:sourceFile});
 const meta={version:1,name:projectName,resolution:N,nodes,active:active?.id,modelName:sourceFile?.name||null,HSV,size:+$('size').value,opacity:+$('opacity').value,pressure:$('pressure').checked,view:{theta,phi,dist,zoom,px,py,target:target.toArray(),mode,lit,wireOn,uvLines:$('uvLines').checked}};
 return {blob:await encodeProject(meta,assets),version};
}
let prepared=null;
async function prepareSave(){
 if(projectBusy)return;lockProject(true);try{let result=await buildProject();prepared=result;let name=projectName.replace(/[^\p{L}\p{N}_. -]/gu,'_').slice(0,80)||'Untitled';prepared.name=name+'.hpaint';$('projectInfo').textContent='Файл подготовлен. Нажми «Записать в Файлы».';
 $('projectSave').textContent='Записать в Файлы';if(!$('projectDialog').open)$('projectDialog').showModal();
 }catch(e){status('Ошибка сохранения: '+e.message);}finally{lockProject(false);}}
async function deliverProject(){
 if(!prepared||prepared.version!==projectVersion){prepared=null;$('projectSave').textContent='Save .hpaint';return prepareSave();}
 let p=prepared;try{
 let file=new File([p.blob],p.name,{type:'application/octet-stream'});
 if(typeof window.showSaveFilePicker==='function'){let handle=await window.showSaveFilePicker({suggestedName:p.name});let w=await handle.createWritable();await w.write(file);await w.close();cleanVersion=p.version;status('Файл записан');}
 else if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:p.name});status('Файл передан в меню «Поделиться». Проверь папку «Файлы».');if(confirm('Подтверждаешь, что файл сохранён в «Файлы»?'))cleanVersion=p.version;}
 else{let a=document.createElement('a'),u=URL.createObjectURL(file);a.href=u;a.download=p.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);status('Загрузка файла запрошена. Проверь папку «Файлы».');if(confirm('Подтверждаешь, что файл сохранён?'))cleanVersion=p.version;}
 prepared=null;$('projectSave').textContent='Save .hpaint';$('projectInfo').textContent=projectStatus();lastPrompt=Date.now();
 }catch(e){if(e.name!=='AbortError')status('Сохранение: '+e.message);}}
$('projectSave').onclick=()=>prepared?deliverProject():prepareSave();
$('promptSave').onclick=()=>{$('savePrompt').close();prepareSave();};$('promptLater').onclick=()=>{$('savePrompt').close();lastPrompt=Date.now();};
$('saveInterval').value=autosave;$('saveInterval').onchange=()=>{autosave=+$('saveInterval').value;lastPrompt=Date.now();try{localStorage.setItem('handpaint.saveInterval',String(autosave));}catch{}};
setInterval(()=>{if(!autosave||projectBusy||stroke||projectVersion===cleanVersion||document.hidden||document.querySelector('dialog[open]')||Date.now()-lastPrompt<autosave*1000)return;lastPrompt=Date.now();$('savePrompt').showModal();},1000);
async function parseModelFile(file){let ext=file.name.split('.').pop().toLowerCase(),root,edges=null;if(ext==='obj'){let text=await file.text();root=new OBJLoader().parse(text);edges=parseOBJEdges(text);}else if(ext==='fbx')root=new FBXLoader().parse(await file.arrayBuffer(),'');else if(ext==='glb'){let buf=await file.arrayBuffer();root=await new Promise((ok,no)=>new GLTFLoader().parse(buf,'',g=>ok(g.scene),no));}else throw Error('Неподдерживаемая модель');let valid=0,bad=false;root.traverse(o=>{if(o.isMesh){valid++;if(o.isSkinnedMesh||!o.geometry?.attributes?.uv)bad=true;}});if(!valid||bad){dispose(root);throw Error('Модель без UV');}return {root,edges};}
async function openProject(file){
 if(!file||projectBusy)return;if(projectVersion!==cleanVersion&&!confirm('Открыть другой проект? Несохранённые изменения будут потеряны.'))return;
 commitStroke();let wasGPU=!!resident;if(wasGPU&&!switchBackend('cpu',false))return;lockProject(true);let staged=[],parsed=null;try{
 let {meta:m,blobs}=await decodeProject(file),ids=new Set(),nodes=m.nodes;
 for(let n of nodes){if(!/^n\d+$/.test(n.id)||ids.has(n.id)||!['paint','group'].includes(n.kind)||typeof n.name!=='string'||!Number.isFinite(n.order)||!Number.isFinite(n.opacity)||n.opacity<0||n.opacity>1||!(n.blend in BLENDS)&&!(n.kind==='group'&&n.blend==='pass'))throw Error('Некорректные слои');ids.add(n.id);}
 for(let n of nodes){let visited=new Set([n.id]),p=n.parent;while(p){let g=nodes.find(x=>x.id===p&&x.kind==='group');if(!g||visited.has(p))throw Error('Некорректная иерархия');visited.add(p);p=g.parent;}}
 if(!nodes.some(n=>n.kind==='paint')||nodes.filter(n=>n.kind==='paint').length>50)throw Error('Некорректное число слоёв');
 for(let n of nodes){let a={...n,cache:null};if(n.kind==='paint'){let b=blobs.get(n.id);if(!b)throw Error('Нет изображения слоя');let im=await createImageBitmap(b);try{if(im.width!==m.resolution||im.height!==m.resolution)throw Error('Размер слоя не совпадает');a.c=canvas(m.resolution);a.ctx=a.c.getContext('2d');a.ctx.drawImage(im,0,0);}finally{im.close();}}staged.push(a);}
 let newSource=null;if(m.modelName){let b=blobs.get('model');if(!b)throw Error('Нет исходной модели');newSource=new File([b],String(m.modelName).slice(0,200));parsed=await parseModelFile(newSource);}
 let legacyAlpha=blobs.get('alpha');
 if(parsed){install(parsed.root,newSource.name,parsed.edges);if(model.children[0]!==parsed.root)throw Error('Импорт отменён');parsed=null;}else demo();
 N=m.resolution;composite.width=composite.height=N;wire.width=wire.height=N;texture.dispose();texture.needsUpdate=true;$('resolution').value=N;
 layers=staged.filter(n=>n.kind==='paint');groups=staged.filter(n=>n.kind==='group');staged=[];nextId=Math.max(0,...allNodes().map(n=>+n.id.slice(1)))+1;active=allNodes().find(n=>n.id===m.active)||layers.at(-1);
 sourceFile=newSource;projectName=String(m.name||'Untitled').slice(0,80);
 if(m.HSV&&[m.HSV.h,m.HSV.s,m.HSV.v].every(Number.isFinite)){HSV={h:clamp(m.HSV.h,0,359),s:clamp(m.HSV.s,0,1),v:clamp(m.HSV.v,0,1)};showHSV();}
 $('size').value=clamp(+m.size||25,1,512);$('size').oninput();$('opacity').value=clamp(Number.isFinite(m.opacity)?m.opacity:100,0,100);$('opacity').oninput();$('pressure').checked=m.pressure!==false;
 let v=m.view||{};if([v.theta,v.phi,v.dist,v.zoom,v.px,v.py].every(Number.isFinite)){theta=v.theta;phi=clamp(v.phi,.04,Math.PI-.04);dist=clamp(v.dist,.3,20);zoom=clamp(v.zoom,.3,12);px=v.px;py=v.py;if(Array.isArray(v.target)&&v.target.length===3&&v.target.every(Number.isFinite))target.fromArray(v.target);cam();}
 lit=!!v.lit;wireOn=!!v.wireOn;$('uvLines').checked=v.uvLines!==false;$('uvLines').onchange();setMode(['2','3','b'].includes(v.mode)?v.mode:'3');buildWire();updateDisplay();clearHistory();refreshLayers();invalidate(true);prepared=null;$('projectSave').textContent='Save .hpaint';projectVersion++;cleanVersion=projectVersion;lastPrompt=Date.now();if($('projectDialog').open)$('projectDialog').close();status('Проект открыт: '+projectName);if(libraryReady&&Array.isArray(m.presets)&&m.presets.length&&confirm('В старом проекте есть кисти. Импортировать их в глобальную библиотеку?')){let staged=[];for(let r of m.presets.slice(0,30-userPresets.length)){try{staged.push(await stageBrush({...r,alpha:r.settings?.preset==='custom'?legacyAlpha:null}));}catch(e){console.warn(e);}}userPresets.push(...staged);await persistBrushes();}
 }catch(e){for(let a of staged)if(a.c)a.c.width=a.c.height=1;if(parsed)dispose(parsed.root);status('Ошибка открытия: '+e.message);}finally{lockProject(false);if(wasGPU)switchBackend('gpu',false);$('projectFile').value='';}}
$('projectFile').onchange=()=>openProject($('projectFile').files[0]);

new ResizeObserver(()=>invalidate()).observe($('views'));new ResizeObserver(()=>invalidate()).observe(pane);new ResizeObserver(()=>invalidate()).observe($('uvPane'));
resetLayers();demo();setMode('3');historyUI();initialized=true;initLibrary();qualityInfo();showHSV();$('brushEngine').value=$('alignment').value=engine;if(!renderer.capabilities.isWebGL2){engine='cpu';$('brushEngine').value=$('alignment').value='cpu';status('WebGL2 недоступен · Legacy CPU');}
$('undoLimit').onchange=()=>setUndoLimit($('undoLimit').value);setUndoLimit(undoLimit);$('debugMode').onchange=()=>setDebug($('debugMode').checked);setDebug(debugEnabled);backendUI();showAlignment();
if(window===window.top&&'serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(e=>console.warn('PWA cache',e));
