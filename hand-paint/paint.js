import * as THREE from 'three';
import {GPUBrush} from './gpu-brush.js?v=042';
import {wrap,buildIslands,islandPath,tileCopies} from './uv-islands.js?v=042';
import {OBJLoader} from 'three/addons/loaders/OBJLoader.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';
const $=id=>document.getElementById(id), status=s=>$('status').textContent=s;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
let N=1024,layers=[],active=null,serial=0,mode='3',tool='brush',model=null,meshes=[],tris=0,undo=[],redo=[],historyBytes=0,stroke=null,dirty=true,viewDirty=true,frame=0;
const canvas=(n=N)=>Object.assign(document.createElement('canvas'),{width:n,height:n});
const composite=canvas(), comp=composite.getContext('2d'), wire=canvas(), wc=wire.getContext('2d');
const uv=$('uv'), uc=uv.getContext('2d'), pane=$('modelPane');
const qualityModes={fast:{aa:false,ratio:1},balanced:{aa:true,ratio:1},high:{aa:true,ratio:Math.min(2,window.devicePixelRatio||1)}};
let renderer,quality='balanced',gpuBrush=null,engine='cpu',gpuError=false;
// CPU is default on iPad; GPU remains opt-in.
try{if(localStorage.getItem('handpaint.engine')==='gpu')engine='gpu';}catch{}
try{const q=localStorage.getItem('handpaint.quality');if(qualityModes[q])quality=q;}catch{}
function createRenderer(q){
 const config=qualityModes[q],r=new THREE.WebGLRenderer({antialias:config.aa,alpha:false,powerPreference:'high-performance'});
 r.setPixelRatio(config.ratio);r.outputColorSpace=THREE.SRGBColorSpace;r.setClearColor(0x252932);
 r.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();if(renderer===r)status('WebGL context lost. Экспортируй PNG, если возможно.');});
 r.domElement.addEventListener('webglcontextrestored',()=>{if(renderer===r){texture.needsUpdate=true;invalidate(true);status('WebGL восстановлен');}});
 return r;
}
try{renderer=createRenderer(quality);}catch(e){try{quality='fast';renderer=createRenderer(quality);}catch(err){status('WebGL недоступен: '+err.message);throw err;}}
pane.prepend(renderer.domElement);
const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(43,1,.01,100), target=new THREE.Vector3(), ray=new THREE.Raycaster(), ndc=new THREE.Vector2();
const texture=new THREE.CanvasTexture(composite);texture.colorSpace=THREE.SRGBColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter;texture.magFilter=THREE.LinearFilter;
const mat=new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide});
const litMat=new THREE.MeshLambertMaterial({map:texture,side:THREE.DoubleSide});
scene.add(new THREE.HemisphereLight(0xffffff,0x555563,1.5));const keyLight=new THREE.DirectionalLight(0xffffff,2);keyLight.position.set(3,5,4);scene.add(keyLight);
let lit=false,wireOn=false,wireGroup=new THREE.Group(),originalEdges=null;
let islandData=new WeakMap(),pathCache=new WeakMap();scene.add(wireGroup);
function ensureGPU(){if(gpuBrush)return gpuBrush;gpuBrush=new GPUBrush(renderer);gpuBrush.sync(meshes);return gpuBrush;}
function updateDisplay(){for(const m of meshes)m.material=lit?litMat:mat;wireGroup.visible=wireOn;$('viewTag').textContent='3D · '+(lit?'Lit':'Unlit');$('lighting').setAttribute('aria-pressed',String(lit));$('wireToggle').setAttribute('aria-pressed',String(wireOn));invalidate();}
const backdrop=canvas();backdrop.width=backdrop.height=32;let bc=backdrop.getContext('2d');bc.fillStyle='#a6a8ac';bc.fillRect(0,0,32,32);bc.fillStyle='#96999e';bc.fillRect(0,0,16,16);bc.fillRect(16,16,16,16);
let theta=.55,phi=1.15,dist=3.6,zoom=1,px=0,py=0;
function cam(){camera.position.set(target.x+dist*Math.sin(phi)*Math.sin(theta),target.y+dist*Math.cos(phi),target.z+dist*Math.sin(phi)*Math.cos(theta));camera.lookAt(target);camera.updateMatrixWorld();viewDirty=true;}
function invalidate(paint=false){if(paint)dirty=true;viewDirty=true;if(!frame)frame=requestAnimationFrame(draw);}
function bounds(){const w=uv.clientWidth,h=uv.clientHeight,s=Math.min(w,h)*.92*zoom;return {w,h,s,x:(w-s)/2+px,y:(h-s)/2+py};}
function draw(){frame=0;flushCPU();flushBrush();if(stroke?.previewDirty)previewStroke(stroke);if(dirty){comp.clearRect(0,0,N,N);for(let l of layers)if(l.visible){comp.globalAlpha=l.opacity;comp.drawImage(l.c,0,0);}comp.globalAlpha=1;texture.needsUpdate=true;dirty=false;viewDirty=true;}if(!viewDirty)return;viewDirty=false;
if(!$('modelPane').hidden&&pane.clientWidth&&pane.clientHeight){let w=pane.clientWidth,h=pane.clientHeight;if(renderer.getSize(new THREE.Vector2()).x!==w||renderer.getSize(new THREE.Vector2()).y!==h){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}scene.background=new THREE.Color(0x252932);renderer.render(scene,camera);}
if(!$('uvPane').hidden){const b=bounds();if(b.w&&b.h){if(uv.width!==b.w||uv.height!==b.h){uv.width=b.w;uv.height=b.h;}uc.clearRect(0,0,b.w,b.h);uc.save();uc.translate(b.x,b.y);uc.scale(b.s/N,b.s/N);uc.fillStyle=uc.createPattern(backdrop,'repeat');uc.fillRect(0,0,N,N);uc.drawImage(composite,0,0);if($('uvLines').checked)uc.drawImage(wire,0,0);uc.restore();}}
$('stats').textContent=N+'² · '+layers.length+' layers · '+(engine==='gpu'?'GPU':'CPU')+' · '+tris.toLocaleString()+' tris · history '+Math.round(historyBytes/1048576)+' MiB';}
function refreshLayers(){let box=$('layers');box.replaceChildren();for(let l of [...layers].reverse()){let row=document.createElement('div');row.className='layer';let b=document.createElement('button');b.textContent=l.name;b.classList.toggle('active',l===active);b.onclick=()=>{active=l;refreshLayers();};b.ondblclick=()=>{let n=prompt('Имя слоя',l.name);if(n){l.name=n;refreshLayers();}};let eye=document.createElement('button');eye.textContent=l.visible?'◉':'○';eye.setAttribute('aria-label','Видимость '+l.name);eye.onclick=()=>{l.visible=!l.visible;refreshLayers();invalidate(true);};row.append(b,eye);box.append(row);} $('layerOpacity').value=active?Math.round(active.opacity*100):100;$('del').disabled=layers.length<=1;$('up').disabled=layers.indexOf(active)>=layers.length-1;$('down').disabled=layers.indexOf(active)<=0;}
function historyUI(){$('undo').disabled=!undo.length;$('redo').disabled=!redo.length;}
function clearHistory(){undo=[];redo=[];historyBytes=0;historyUI();}
function addLayer(name){if(layers.length>=50){status('Лимит прототипа: 50 слоёв');return;}if(N===1024&&layers.length===29&&!confirm('30+ слоёв: возможна нехватка памяти на iPad. Продолжить?'))return;let c=canvas();active={c,ctx:c.getContext('2d'),name:name||'Layer '+(++serial),visible:true,opacity:1};layers.push(active);refreshLayers();invalidate(true);}
function resetLayers(){layers=[];serial=0;clearHistory();addLayer('Base');active.ctx.fillStyle='#a9a8a5';active.ctx.fillRect(0,0,N,N);addLayer('Paint');invalidate(true);}
function removeLayer(){if(layers.length<=1)return;let i=layers.indexOf(active);layers.splice(i,1);active=layers[Math.min(i,layers.length-1)];clearHistory();refreshLayers();invalidate(true);}
function moveLayer(dir){let i=layers.indexOf(active),j=i+dir;if(j<0||j>=layers.length)return;[layers[i],layers[j]]=[layers[j],layers[i]];refreshLayers();invalidate(true);}
function commitStroke(){if(!stroke)return;flushCPU();flushBrush();if(stroke.previewDirty)previewStroke(stroke);let s=stroke;stroke=null;if(s.clipKey)s.maskCtx.restore();if(!s.changed){s.mask.width=s.mask.height=s.base.width=s.base.height=1;return;}let before=s.base.getContext('2d').getImageData(0,0,N,N),after=s.l.ctx.getImageData(0,0,N,N),e={l:s.l,before,after};s.mask.width=s.mask.height=s.base.width=s.base.height=1;for(let r of redo)historyBytes-=r.before.data.byteLength+r.after.data.byteLength;redo=[];undo.push(e);historyBytes+=e.before.data.byteLength+e.after.data.byteLength;while(undo.length>12||historyBytes>48*1024*1024){let old=undo.shift();historyBytes-=old.before.data.byteLength+old.after.data.byteLength;}historyUI();invalidate(true);}
function applySnapshot(l,img){if(img.width===N&&img.height===N){l.ctx.putImageData(img,0,0);return;}let temp=canvas(img.width);temp.getContext('2d').putImageData(img,0,0);l.ctx.clearRect(0,0,N,N);l.ctx.imageSmoothingEnabled=true;l.ctx.imageSmoothingQuality='high';l.ctx.drawImage(temp,0,0,N,N);temp.width=temp.height=1;}
function stepHistory(reverse=false){commitStroke();let from=reverse?redo:undo,to=reverse?undo:redo,e=from.pop();if(!e)return;applySnapshot(e.l,reverse?e.after:e.before);to.push(e);active=e.l;refreshLayers();historyUI();invalidate(true);}
function beginStroke(l){
 const base=canvas(),mask=canvas(),baseCtx=base.getContext('2d'),maskCtx=mask.getContext('2d');
 baseCtx.drawImage(l.c,0,0);
 return {l,base,mask,maskCtx,lastUV:null,lastScreen:null,changed:false,previewDirty:false,cpuQueue:[],clipKey:null,stampCache:new Map(),
 color:$('color').value,opacity:+$('opacity').value/100,erase:tool==='eraser',soft:+$('soft').value/100};
}
function previewStroke(s){
 if(!s.previewDirty)return;
 s.previewDirty=false;
 const ctx=s.l.ctx,b=s.region||{x:0,y:0,w:N,h:N};s.region=null;
 ctx.save();ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.clearRect(b.x,b.y,b.w,b.h);ctx.drawImage(s.base,b.x,b.y,b.w,b.h,b.x,b.y,b.w,b.h);
 ctx.globalCompositeOperation=s.erase?'destination-out':'source-over';ctx.globalAlpha=s.opacity;ctx.drawImage(s.mask,b.x,b.y,b.w,b.h,b.x,b.y,b.w,b.h);ctx.restore();dirty=true;viewDirty=true;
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
function dab(x,y,p,obj=null,id=null){
 if(!stroke||stroke.opacity<=0||!Number.isFinite(x+y))return;
 const s=stroke,ctx=s.maskCtx;if(!useClip(s,obj,id))return;
 const r=Math.max(.5,+$('size').value*.5*($('pressure').checked?.2+.8*p:1)),soft=s.soft,c=s.color;
 // Cache a brush stamp by quantized radius for fast repeated dabs.
 const rr=Math.max(.5,Math.round(r*2)/2);let stamp=s.stampCache.get(rr);
 if(!stamp){let d=Math.ceil(rr*2)+4;stamp=canvas(d);let gctx=stamp.getContext('2d'),mid=d/2;
 if(soft>.01){const g=gctx.createRadialGradient(mid,mid,rr*(1-soft),mid,mid,rr);g.addColorStop(0,c);g.addColorStop(1,c+'00');gctx.fillStyle=g;}else gctx.fillStyle=c;
 gctx.beginPath();gctx.arc(mid,mid,rr,0,Math.PI*2);gctx.fill();if(s.stampCache.size>=24){let first=s.stampCache.keys().next().value;s.stampCache.get(first).width=1;s.stampCache.delete(first);}s.stampCache.set(rr,stamp);}
 ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
 // Repeat wrapping applies to integer-offset overlapping UV shells, not separate UDIM tiles.
 if(obj){x=wrap(x,N);y=wrap(y,N);}
 const offsets=obj?[-N,0,N]:[0];
 for(const dy of offsets)for(const dx of offsets){let X=x+dx,Y=y+dy;if(X+r<0||Y+r<0||X-r>N||Y-r>N)continue;ctx.drawImage(stamp,X-stamp.width/2,Y-stamp.height/2);region(s,X,Y,r);}
 s.changed=true;s.previewDirty=true;
}
function pressure(e){return e.pointerType==='pen'?clamp(e.pressure||.25,.03,1):1;}
function hit(e,kind){let r=(kind==='3'?pane:uv).getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;if(kind==='2'){let b=bounds();x=(x-b.x)/b.s*N;y=(y-b.y)/b.s*N;return x>=0&&x<=N&&y>=0&&y<=N?{x,y}:null;}ndc.set(x/r.width*2-1,1-y/r.height*2);ray.setFromCamera(ndc,camera);let h=ray.intersectObjects(meshes,false)[0];if(!h?.uv)return null;let id=islandData.get(h.object)?.faceIsland[h.faceIndex];if(id===undefined)return null;return {x:h.uv.x*N,y:(1-h.uv.y)*N,obj:h.object,face:h.faceIndex,island:id};}
function legacySample(e,kind){
 if(!stroke)return;const s=stroke,prev=s.lastScreen,d=prev?Math.hypot(e.clientX-prev.clientX,e.clientY-prev.clientY):0,pr=pressure(e);
 const radius=Math.max(.5,+$('size').value*.5*($('pressure').checked?.2+.8*pr:1));
 const spacing=Math.max(.75,radius*.22),screenStep=kind==='3'?Math.max(1,Math.min(6,radius*.3)):Math.max(1,spacing*bounds().s/N);
 const steps=Math.max(1,Math.ceil(d/screenStep));
 for(let i=1;i<=steps;i++){let t=i/steps,ev=prev?{clientX:prev.clientX+(e.clientX-prev.clientX)*t,clientY:prev.clientY+(e.clientY-prev.clientY)*t}:e;let h=hit(ev,kind);if(!h){s.lastUV=null;continue;}
 let old=s.lastUV,p=prev?prev.p+(pr-prev.p)*t:pr;
 // Never interpolate a straight line across disconnected UV islands or large UV jumps.
 if(old&&old.obj===h.obj&&old.island===h.island&&Math.hypot(h.x-old.x,h.y-old.y)<(kind==='3'?Math.max(12,radius*2):N)){
 let n=Math.max(1,Math.ceil(Math.hypot(h.x-old.x,h.y-old.y)/spacing));for(let j=1;j<=n;j++)dab(old.x+(h.x-old.x)*j/n,old.y+(h.y-old.y)*j/n,old.p+(p-old.p)*j/n,h.obj,h.island);
 }else dab(h.x,h.y,p,h.obj,h.island);
 h.p=p;s.lastUV=h;
 }s.lastScreen={clientX:e.clientX,clientY:e.clientY,p:pr};
}
function flushCPU(){
 const s=stroke;if(!s?.cpuQueue?.length)return;
 let queue=s.cpuQueue;s.cpuQueue=[];
 for(const e of queue)legacySample(e,e.kind);
}
function sample(e,kind){
 if(!stroke||stroke.opacity<=0)return;
 if(engine==='cpu'){stroke.cpuQueue.push({clientX:e.clientX,clientY:e.clientY,pointerType:e.pointerType,pressure:e.pressure,kind});invalidate();return;}
 const box=(kind==='3'?pane:uv).getBoundingClientRect(),b=kind==='2'?bounds():null;
 if(!box.width||!box.height||(b&&!b.s))return;
 let x=e.clientX-box.left,y=e.clientY-box.top;
 let diameter=+$('size').value,pr=$('pressure').checked?.2+.8*pressure(e):1;
 let radius=diameter*.5*pr;
 if(kind==='2'){x=(x-b.x)/b.s*N;y=(y-b.y)/b.s*N;radius=radius/b.s*N;}
 const p={x,y,r:radius},prev=stroke.gpuLast||p;
 if(!stroke.batch)stroke.batch=[];
 stroke.batch.push({ax:prev.x,ay:prev.y,bx:p.x,by:p.y,ar:prev.r,br:p.r});
 stroke.gpuLast=p;stroke.kind=kind;stroke.gpuW=kind==='3'?box.width:N;stroke.gpuH=kind==='3'?box.height:N;
 stroke.settings={color:stroke.color,soft:stroke.soft,opacity:1,erase:false};
 invalidate();
}
function flushBrush(){
 if(!stroke?.batch?.length)return;
 const s=stroke,batch=s.batch;s.batch=[];
 try{ensureGPU().paint(batch,s.kind,camera,N,s.gpuW,s.gpuH,s.settings,s.maskCtx);s.changed=true;s.previewDirty=true;s.region={x:0,y:0,w:N,h:N};dirty=true;}
 catch(e){gpuError=true;status('GPU кисть: '+e.message+' · включи Legacy CPU в настройках');console.error(e);}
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
function bind(el,k){el.addEventListener('contextmenu',e=>e.preventDefault());el.addEventListener('pointerdown',e=>{e.preventDefault();try{el.setPointerCapture(e.pointerId);}catch{}if(e.pointerType==='touch'){touchDown(e,k);return;}if(e.pointerType==='mouse'&&(e.button!==0||e.altKey)){mouseNav={id:e.pointerId,x:e.clientX,y:e.clientY};return;}if(drawingId!==null||!active||!active.visible)return;drawingId=e.pointerId;if(gesture)gesture.blocked=true;try{stroke=beginStroke(active);sample(e,k);}catch(err){stroke=null;drawingId=null;status('Не удалось начать мазок: '+err.message);}});
el.addEventListener('pointermove',e=>{e.preventDefault();if(e.pointerType==='touch'){touchMove(e);return;}if(mouseNav?.id===e.pointerId){let dx=e.clientX-mouseNav.x,dy=e.clientY-mouseNav.y;if(k==='3'){theta-=dx*.008;phi=clamp(phi-dy*.008,.04,Math.PI-.04);cam();}else pan(k,dx,dy);mouseNav.x=e.clientX;mouseNav.y=e.clientY;invalidate();return;}if(drawingId===e.pointerId){const samples=e.getCoalescedEvents?.()||[];for(let s of samples.length?samples:[e])sample(s,k);}});
for(let type of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(type,e=>{if(e.pointerType==='touch'){if(fingers.has(e.pointerId))touchEnd(e,type!=='pointerup');return;}if(mouseNav?.id===e.pointerId)mouseNav=null;if(drawingId===e.pointerId){if(type==='pointerup'&&stroke&&engine==='cpu'){const p=stroke.cpuQueue.at(-1)||stroke.lastScreen;if(!p||Math.hypot(e.clientX-p.clientX,e.clientY-p.clientY)>.5)sample(e,k);}drawingId=null;commitStroke();}});el.addEventListener('wheel',e=>{e.preventDefault();scale(k,Math.exp(-e.deltaY*.001));},{passive:false});}
bind(pane,'3');bind(uv,'2');
document.addEventListener('selectstart',e=>e.preventDefault());
document.addEventListener('dragstart',e=>e.preventDefault());
document.addEventListener('contextmenu',e=>e.preventDefault());
document.addEventListener('selectionchange',()=>{const s=window.getSelection();if(s&&!s.isCollapsed)s.removeAllRanges();});

function resetView(){theta=.55;phi=1.15;dist=3.6;target.set(0,0,0);zoom=1;px=py=0;cam();invalidate();}
function setMode(m){mode=m;$('modelPane').hidden=m==='2';$('uvPane').hidden=m==='3';$('views').classList.toggle('split',m==='b');for(let [id,val] of [['v3','3'],['v2','2'],['vb','b']])$(id).setAttribute('aria-pressed',String(m===val));invalidate();}
function parseOBJEdges(text){
 let positions=[],uvs=[],lines=[],uvLines=[];
 for(const raw of text.split(/\r?\n/)){let a=raw.trim().split(/\s+/),type=a.shift();
 if(type==='v')positions.push(a.slice(0,3).map(Number));else if(type==='vt')uvs.push(a.slice(0,2).map(Number));
 else if(type==='f'&&a.length>=3){let refs=a.map(t=>t.split('/').map(Number));for(let i=0;i<refs.length;i++){let p=refs[i],q=refs[(i+1)%refs.length],idx=(v,l)=>v<0?l+v:v-1;let A=positions[idx(p[0],positions.length)],B=positions[idx(q[0],positions.length)],U=uvs[idx(p[1],uvs.length)],V=uvs[idx(q[1],uvs.length)];if(A&&B)lines.push(...A,...B);if(U&&V)uvLines.push(...U,...V);}}
 }
 return {lines,uvLines};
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
function install(root,name,edges=null){let list=[],count=0,invalid=0,oldMaterials=new Set();root.updateMatrixWorld(true);root.traverse(o=>{if(o.isMesh){if(o.isSkinnedMesh||!o.geometry?.attributes?.uv){invalid++;return;}list.push(o);count+=(o.geometry.index?.count||o.geometry.attributes.position.count)/3;}});if(!list.length||invalid){dispose(root);throw Error('Нужны статические меши с UV у каждого меша.');}if(count>500000&&!confirm('Тяжёлая модель: '+Math.round(count)+' треугольников. Продолжить?')){dispose(root);return;}let box=new THREE.Box3().setFromObject(root),center=box.getCenter(new THREE.Vector3()),s=box.getSize(new THREE.Vector3()),factor=2/Math.max(s.x,s.y,s.z);if(!Number.isFinite(factor)||factor<=0){dispose(root);throw Error('Некорректные размеры модели');}let wrapper=new THREE.Group();wrapper.add(root);wrapper.scale.setScalar(factor);wrapper.position.copy(center).multiplyScalar(-factor);for(let o of list){for(let m of (Array.isArray(o.material)?o.material:[o.material]))if(m&&m!==mat&&m!==litMat)oldMaterials.add(m);o.material=lit?litMat:mat;}for(let m of oldMaterials){for(let v of Object.values(m))if(v?.isTexture&&v!==texture)v.dispose();m.dispose();}if(model){scene.remove(model);dispose(model);}model=wrapper;originalEdges=edges;meshes=list;islandData=new WeakMap();pathCache=new WeakMap();for(const m of meshes)islandData.set(m,buildIslands(m.geometry));tris=Math.round(count);scene.add(model);scene.updateMatrixWorld(true);gpuBrush?.sync(meshes);buildWire();resetView();updateDisplay();status(name+' · UV найдены · Pencil рисует, пальцы управляют');}
async function load(file){if(!file)return;if(file.size>40*1024*1024&&!confirm('Большой файл, возможен сбой памяти. Продолжить?'))return;status('Импорт '+file.name+'…');try{let ext=file.name.split('.').pop().toLowerCase(),root,edges=null;if(ext==='obj'){const source=await file.text();root=new OBJLoader().parse(source);edges=parseOBJEdges(source);}else if(ext==='glb'){let buf=await file.arrayBuffer();root=await new Promise((resolve,reject)=>new GLTFLoader().parse(buf,'',g=>resolve(g.scene),reject));}else if(ext==='fbx')root=new FBXLoader().parse(await file.arrayBuffer(),'');else throw Error('Поддерживаются OBJ, GLB, FBX');install(root,file.name,edges);}catch(e){status('Ошибка импорта: '+e.message);console.error(e);}finally{$('file').value='';}}
function demo(){install(new THREE.Mesh(new THREE.SphereGeometry(1,32,24),mat),'Demo sphere');}
$('import').onclick=()=>$('file').click();$('file').onchange=()=>load($('file').files[0]);$('demo').onclick=()=>{demo();$('settingsDialog').close();};
for(let [id,m] of [['v3','3'],['v2','2'],['vb','b']])$(id).onclick=()=>setMode(m);
for(let id of ['brush','eraser'])$(id).onclick=()=>{tool=id;$('brush').setAttribute('aria-pressed',String(id==='brush'));$('eraser').setAttribute('aria-pressed',String(id==='eraser'));};
$('size').oninput=()=>$('sizeValue').value=$('size').value;$('opacity').oninput=()=>$('opacityValue').value=$('opacity').value+'%';$('uvLines').onchange=()=>{$('uvToggle').setAttribute('aria-pressed',String($('uvLines').checked));invalidate();};$('uvToggle').onpointerdown=e=>e.stopPropagation();$('uvToggle').onpointerup=e=>e.stopPropagation();$('uvToggle').onclick=()=>{$('uvLines').checked=!$('uvLines').checked;$('uvLines').onchange();};$('lighting').onclick=()=>{lit=!lit;updateDisplay();};$('wireToggle').onclick=()=>{wireOn=!wireOn;updateDisplay();};$('reset').onclick=resetView;$('add').onclick=()=>addLayer();$('del').onclick=removeLayer;$('up').onclick=()=>moveLayer(1);$('down').onclick=()=>moveLayer(-1);$('layerOpacity').oninput=()=>{if(active){active.opacity=+$('layerOpacity').value/100;invalidate(true);}};$('undo').onclick=()=>stepHistory();$('redo').onclick=()=>stepHistory(true);
$('panel').onclick=()=>{$('side').hidden=!$('side').hidden;$('panel').setAttribute('aria-pressed',String(!$('side').hidden));invalidate();};
function resizeTexture(n){
 if(![512,1024].includes(n)||n===N)return;
 commitStroke();drawingId=null;const old=N;
 // Stage all resized layers first, so failed allocations leave the project intact.
 const staged=[];
 try{for(let l of layers){let c=canvas(n),ctx=c.getContext('2d');if(!ctx)throw Error('Недостаточно памяти');staged.push({l,c,ctx});ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(l.c,0,0,n,n);}
 }catch(e){for(let x of staged)x.c.width=x.c.height=1;$('resolution').value=old;status('Не удалось изменить размер: '+e.message);return;}
 for(let {l,c,ctx} of staged){let prev=l.c;l.c=c;l.ctx=ctx;prev.width=prev.height=1;}
 N=n;texture.dispose();composite.width=composite.height=N;wire.width=wire.height=N;texture.needsUpdate=true;buildWire();refreshLayers();invalidate(true);
 status(old+' → '+N+' px · слои сохранены'+(n<old?' · мелкие детали могут потеряться':''));
}
$('resolution').onchange=()=>resizeTexture(+$('resolution').value);
function qualityInfo(){let aa=renderer.getContext().getContextAttributes()?.antialias; $('quality').value=quality;$('qualityInfo').textContent=(aa?'Сглаживание включено':'Сглаживание отключено')+' · масштаб рендера '+renderer.getPixelRatio().toFixed(2)+'×. Размер текстуры не меняется.';}
$('quality').onchange=()=>{let q=$('quality').value;if(q===quality||!qualityModes[q])return;let next;try{next=createRenderer(q);const old=renderer;gpuBrush?.dispose();gpuBrush=null;renderer=next;quality=q;pane.prepend(next.domElement);old.domElement.remove();old.dispose();old.forceContextLoss();texture.needsUpdate=true;try{localStorage.setItem('handpaint.quality',quality);}catch{}invalidate(true);}catch(e){next?.dispose();status('Не удалось изменить качество: '+e.message);}qualityInfo();};
$('settings').onclick=()=>{qualityInfo();$('installState').textContent=(navigator.standalone===true||matchMedia('(display-mode: standalone)').matches)?'Режим приложения · PWA':'Режим браузера · для установки добавь эту страницу на экран Домой';$('settingsDialog').showModal();$('settingsFocus').focus({preventScroll:true});};
$('closeSettings').onclick=()=>$('settingsDialog').close();
$('brushEngine').onchange=()=>{commitStroke();engine=$('brushEngine').value;gpuError=false;try{localStorage.setItem('handpaint.engine',engine);}catch{}status(engine==='gpu'?'GPU projection — эксперимент':'Legacy CPU');invalidate();};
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
$('hue').oninput=()=>{HSV.h=+$('hue').value;showHSV();};
$('saturation').oninput=()=>{HSV.s=+$('saturation').value/100;showHSV();};
$('value').oninput=()=>{HSV.v=+$('value').value/100;showHSV();};
$('colorButton').onclick=()=>{showHSV();$('colorDialog').showModal();};$('closeColor').onclick=()=>$('colorDialog').close();
$('export').onclick=()=>{if(dirty||stroke?.previewDirty||stroke?.batch?.length)draw();composite.toBlob(blob=>{if(!blob){status('Не удалось создать PNG');return;}let a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download='hand-paint-'+N+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);status('PNG подготовлен');},'image/png');};
new ResizeObserver(()=>invalidate()).observe($('views'));new ResizeObserver(()=>invalidate()).observe(pane);new ResizeObserver(()=>invalidate()).observe($('uvPane'));
resetLayers();demo();setMode('3');historyUI();qualityInfo();showHSV();$('brushEngine').value=engine;if(!renderer.capabilities.isWebGL2){engine='cpu';$('brushEngine').value='cpu';status('WebGL2 недоступен · Legacy CPU');}
if(window===window.top&&'serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(e=>console.warn('PWA cache',e));
