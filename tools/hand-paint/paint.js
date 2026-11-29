import * as THREE from 'three';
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
let renderer,quality='balanced';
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
const texture=new THREE.CanvasTexture(composite);texture.colorSpace=THREE.SRGBColorSpace;texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter;texture.magFilter=THREE.LinearFilter;
const mat=new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide});const backdrop=canvas();backdrop.width=backdrop.height=32;let bc=backdrop.getContext('2d');bc.fillStyle='#a6a8ac';bc.fillRect(0,0,32,32);bc.fillStyle='#96999e';bc.fillRect(0,0,16,16);bc.fillRect(16,16,16,16);
let theta=.55,phi=1.15,dist=3.6,zoom=1,px=0,py=0;
function cam(){camera.position.set(target.x+dist*Math.sin(phi)*Math.sin(theta),target.y+dist*Math.cos(phi),target.z+dist*Math.sin(phi)*Math.cos(theta));camera.lookAt(target);camera.updateMatrixWorld();viewDirty=true;}
function invalidate(paint=false){if(paint)dirty=true;viewDirty=true;if(!frame)frame=requestAnimationFrame(draw);}
function bounds(){const w=uv.clientWidth,h=uv.clientHeight,s=Math.min(w,h)*.92*zoom;return {w,h,s,x:(w-s)/2+px,y:(h-s)/2+py};}
function draw(){frame=0;if(dirty){comp.clearRect(0,0,N,N);for(let l of layers)if(l.visible){comp.globalAlpha=l.opacity;comp.drawImage(l.c,0,0);}comp.globalAlpha=1;texture.needsUpdate=true;dirty=false;viewDirty=true;}if(!viewDirty)return;viewDirty=false;
if(!$('modelPane').hidden&&pane.clientWidth&&pane.clientHeight){let w=pane.clientWidth,h=pane.clientHeight;if(renderer.getSize(new THREE.Vector2()).x!==w||renderer.getSize(new THREE.Vector2()).y!==h){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}scene.background=new THREE.Color(0x252932);renderer.render(scene,camera);}
if(!$('uvPane').hidden){const b=bounds();if(b.w&&b.h){if(uv.width!==b.w||uv.height!==b.h){uv.width=b.w;uv.height=b.h;}uc.clearRect(0,0,b.w,b.h);uc.save();uc.translate(b.x,b.y);uc.scale(b.s/N,b.s/N);uc.fillStyle=uc.createPattern(backdrop,'repeat');uc.fillRect(0,0,N,N);uc.drawImage(composite,0,0);if($('uvLines').checked)uc.drawImage(wire,0,0);uc.restore();}}
$('stats').textContent=N+'² · '+layers.length+' layers · '+tris.toLocaleString()+' tris · history '+Math.round(historyBytes/1048576)+' MiB';}
function refreshLayers(){let box=$('layers');box.replaceChildren();for(let l of [...layers].reverse()){let row=document.createElement('div');row.className='layer';let b=document.createElement('button');b.textContent=l.name;b.classList.toggle('active',l===active);b.onclick=()=>{active=l;refreshLayers();};b.ondblclick=()=>{let n=prompt('Имя слоя',l.name);if(n){l.name=n;refreshLayers();}};let eye=document.createElement('button');eye.textContent=l.visible?'◉':'○';eye.setAttribute('aria-label','Видимость '+l.name);eye.onclick=()=>{l.visible=!l.visible;refreshLayers();invalidate(true);};row.append(b,eye);box.append(row);} $('layerOpacity').value=active?Math.round(active.opacity*100):100;$('del').disabled=layers.length<=1;$('up').disabled=layers.indexOf(active)>=layers.length-1;$('down').disabled=layers.indexOf(active)<=0;}
function historyUI(){$('undo').disabled=!undo.length;$('redo').disabled=!redo.length;}
function clearHistory(){undo=[];redo=[];historyBytes=0;historyUI();}
function addLayer(name){if(layers.length>=50){status('Лимит прототипа: 50 слоёв');return;}if(N===1024&&layers.length===29&&!confirm('30+ слоёв: возможна нехватка памяти на iPad. Продолжить?'))return;let c=canvas();active={c,ctx:c.getContext('2d'),name:name||'Layer '+(++serial),visible:true,opacity:1};layers.push(active);refreshLayers();invalidate(true);}
function resetLayers(){layers=[];serial=0;clearHistory();addLayer('Base');active.ctx.fillStyle='#a9a8a5';active.ctx.fillRect(0,0,N,N);addLayer('Paint');invalidate(true);}
function removeLayer(){if(layers.length<=1)return;let i=layers.indexOf(active);layers.splice(i,1);active=layers[Math.min(i,layers.length-1)];clearHistory();refreshLayers();invalidate(true);}
function moveLayer(dir){let i=layers.indexOf(active),j=i+dir;if(j<0||j>=layers.length)return;[layers[i],layers[j]]=[layers[j],layers[i]];refreshLayers();invalidate(true);}
function commitStroke(){if(!stroke)return;let s=stroke;stroke=null;if(!s.changed)return;let after=s.l.ctx.getImageData(0,0,N,N),e={l:s.l,before:s.before,after};for(let r of redo)historyBytes-=r.before.data.byteLength+r.after.data.byteLength;redo=[];undo.push(e);historyBytes+=e.before.data.byteLength+e.after.data.byteLength;while(undo.length>12||historyBytes>48*1024*1024){let old=undo.shift();historyBytes-=old.before.data.byteLength+old.after.data.byteLength;}historyUI();invalidate(true);}
function applySnapshot(l,img){if(img.width===N&&img.height===N){l.ctx.putImageData(img,0,0);return;}let temp=canvas(img.width);temp.getContext('2d').putImageData(img,0,0);l.ctx.clearRect(0,0,N,N);l.ctx.imageSmoothingEnabled=true;l.ctx.imageSmoothingQuality='high';l.ctx.drawImage(temp,0,0,N,N);temp.width=temp.height=1;}
function stepHistory(reverse=false){commitStroke();let from=reverse?redo:undo,to=reverse?undo:redo,e=from.pop();if(!e)return;applySnapshot(e.l,reverse?e.after:e.before);to.push(e);active=e.l;refreshLayers();historyUI();invalidate(true);}
function dab(x,y,p){if(!stroke||!Number.isFinite(x+y))return;const ctx=stroke.l.ctx,r=Math.max(.5,+$('size').value*.5*( $('pressure').checked ? .2+.8*p :1)),a=+$('opacity').value/100,soft=+$('soft').value/100;ctx.save();ctx.globalCompositeOperation=tool==='eraser'?'destination-out':'source-over';ctx.globalAlpha=a;const c=$('color').value;if(soft>.01){const g=ctx.createRadialGradient(x,y,r*(1-soft),x,y,r);g.addColorStop(0,c);g.addColorStop(1,c+'00');ctx.fillStyle=g;}else ctx.fillStyle=c;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();ctx.restore();stroke.changed=true;invalidate(true);}
function pressure(e){return e.pointerType==='pen'?clamp(e.pressure||.25,.03,1):1;}
function hit(e,kind){let r=(kind==='3'?pane:uv).getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;if(kind==='2'){let b=bounds();x=(x-b.x)/b.s*N;y=(y-b.y)/b.s*N;return x>=0&&x<=N&&y>=0&&y<=N?{x,y}:null;}ndc.set(x/r.width*2-1,1-y/r.height*2);ray.setFromCamera(ndc,camera);let h=ray.intersectObjects(meshes,false)[0];if(!h?.uv)return null;return {x:h.uv.x*N,y:(1-h.uv.y)*N,obj:h.object,face:h.faceIndex};}
function sample(e,kind){if(!stroke)return;let prev=stroke.lastScreen;let d=prev?Math.hypot(e.clientX-prev.clientX,e.clientY-prev.clientY):0;let spacing=Math.max(1,+$('size').value*.16);let steps=clamp(Math.ceil(d/Math.min(5,spacing)),1,100);for(let i=1;i<=steps;i++){let t=i/steps,ev=prev?{clientX:prev.clientX+(e.clientX-prev.clientX)*t,clientY:prev.clientY+(e.clientY-prev.clientY)*t}:e;let h=hit(ev,kind);if(!h){stroke.lastUV=null;continue;}let old=stroke.lastUV,pr=pressure(e);if(old&&old.obj===h.obj&&Math.hypot(h.x-old.x,h.y-old.y)<(kind==='3'?Math.max(24,+$('size').value*2):N)){let n=clamp(Math.ceil(Math.hypot(h.x-old.x,h.y-old.y)/spacing),1,120);for(let j=1;j<=n;j++)dab(old.x+(h.x-old.x)*j/n,old.y+(h.y-old.y)*j/n,pr);}else dab(h.x,h.y,pr);stroke.lastUV=h;}stroke.lastScreen={clientX:e.clientX,clientY:e.clientY};}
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
function bind(el,k){el.addEventListener('contextmenu',e=>e.preventDefault());el.addEventListener('pointerdown',e=>{e.preventDefault();try{el.setPointerCapture(e.pointerId);}catch{}if(e.pointerType==='touch'){touchDown(e,k);return;}if(e.pointerType==='mouse'&&(e.button!==0||e.altKey)){mouseNav={id:e.pointerId,x:e.clientX,y:e.clientY};return;}if(drawingId!==null||!active||!active.visible)return;drawingId=e.pointerId;if(gesture)gesture.blocked=true;try{stroke={l:active,before:active.ctx.getImageData(0,0,N,N),lastUV:null,lastScreen:null,changed:false};sample(e,k);}catch(err){stroke=null;drawingId=null;status('Не удалось начать мазок: '+err.message);}});
el.addEventListener('pointermove',e=>{e.preventDefault();if(e.pointerType==='touch'){touchMove(e);return;}if(mouseNav?.id===e.pointerId){let dx=e.clientX-mouseNav.x,dy=e.clientY-mouseNav.y;if(k==='3'){theta-=dx*.008;phi=clamp(phi-dy*.008,.04,Math.PI-.04);cam();}else pan(k,dx,dy);mouseNav.x=e.clientX;mouseNav.y=e.clientY;invalidate();return;}if(drawingId===e.pointerId){const samples=e.getCoalescedEvents?.()||[];for(let s of samples.length?samples:[e])sample(s,k);}});
for(let type of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(type,e=>{if(e.pointerType==='touch'){if(fingers.has(e.pointerId))touchEnd(e,type!=='pointerup');return;}if(mouseNav?.id===e.pointerId)mouseNav=null;if(drawingId===e.pointerId){drawingId=null;commitStroke();}});el.addEventListener('wheel',e=>{e.preventDefault();scale(k,Math.exp(-e.deltaY*.001));},{passive:false});}
bind(pane,'3');bind(uv,'2');
document.addEventListener('selectstart',e=>e.preventDefault());
document.addEventListener('dragstart',e=>e.preventDefault());
document.addEventListener('contextmenu',e=>e.preventDefault());
document.addEventListener('selectionchange',()=>{const s=window.getSelection();if(s&&!s.isCollapsed)s.removeAllRanges();});

function resetView(){theta=.55;phi=1.15;dist=3.6;target.set(0,0,0);zoom=1;px=py=0;cam();invalidate();}
function setMode(m){mode=m;$('modelPane').hidden=m==='2';$('uvPane').hidden=m==='3';$('views').classList.toggle('split',m==='b');for(let [id,val] of [['v3','3'],['v2','2'],['vb','b']])$(id).setAttribute('aria-pressed',String(m===val));invalidate();}
function buildWire(){wc.clearRect(0,0,N,N);wc.strokeStyle='rgba(240,240,250,.48)';wc.lineWidth=Math.max(.5,N/1024);wc.beginPath();for(let m of meshes){let g=m.geometry,u=g.attributes.uv,idx=g.index,n=idx?idx.count:u.count;if(n>600000)continue;for(let i=0;i+2<n;i+=3){for(let j=0;j<3;j++){let k=idx?idx.getX(i+j):i+j,x=u.getX(k)*N,y=(1-u.getY(k))*N;j?wc.lineTo(x,y):wc.moveTo(x,y);}wc.closePath();}}wc.stroke();}
function dispose(root){if(!root)return;const geoms=new Set(),mats=new Set(),texs=new Set();root.traverse(o=>{if(o.geometry)geoms.add(o.geometry);for(let m of (Array.isArray(o.material)?o.material:[o.material]))if(m&&m!==mat){mats.add(m);for(let v of Object.values(m))if(v?.isTexture&&v!==texture)texs.add(v);}});for(let g of geoms)g.dispose();for(let m of mats)m.dispose();for(let t of texs)t.dispose();}
function install(root,name){let list=[],count=0,invalid=0,oldMaterials=new Set();root.updateMatrixWorld(true);root.traverse(o=>{if(o.isMesh){if(o.isSkinnedMesh||!o.geometry?.attributes?.uv){invalid++;return;}list.push(o);count+=(o.geometry.index?.count||o.geometry.attributes.position.count)/3;}});if(!list.length||invalid){dispose(root);throw Error('Нужны статические меши с UV у каждого меша.');}if(count>500000&&!confirm('Тяжёлая модель: '+Math.round(count)+' треугольников. Продолжить?')){dispose(root);return;}let box=new THREE.Box3().setFromObject(root),center=box.getCenter(new THREE.Vector3()),s=box.getSize(new THREE.Vector3()),factor=2/Math.max(s.x,s.y,s.z);if(!Number.isFinite(factor)||factor<=0){dispose(root);throw Error('Некорректные размеры модели');}let wrapper=new THREE.Group();wrapper.add(root);wrapper.scale.setScalar(factor);wrapper.position.copy(center).multiplyScalar(-factor);for(let o of list){for(let m of (Array.isArray(o.material)?o.material:[o.material]))if(m&&m!==mat)oldMaterials.add(m);o.material=mat;}for(let m of oldMaterials){for(let v of Object.values(m))if(v?.isTexture&&v!==texture)v.dispose();m.dispose();}if(model){scene.remove(model);dispose(model);}model=wrapper;meshes=list;tris=Math.round(count);scene.add(model);scene.updateMatrixWorld(true);buildWire();resetView();status(name+' · UV найдены · Pencil рисует, пальцы управляют');}
async function load(file){if(!file)return;if(file.size>40*1024*1024&&!confirm('Большой файл, возможен сбой памяти. Продолжить?'))return;status('Импорт '+file.name+'…');try{let ext=file.name.split('.').pop().toLowerCase(),root;if(ext==='obj')root=new OBJLoader().parse(await file.text());else if(ext==='glb'){let buf=await file.arrayBuffer();root=await new Promise((resolve,reject)=>new GLTFLoader().parse(buf,'',g=>resolve(g.scene),reject));}else if(ext==='fbx')root=new FBXLoader().parse(await file.arrayBuffer(),'');else throw Error('Поддерживаются OBJ, GLB, FBX');install(root,file.name);}catch(e){status('Ошибка импорта: '+e.message);console.error(e);}finally{$('file').value='';}}
function demo(){install(new THREE.Mesh(new THREE.SphereGeometry(1,32,24),mat),'Demo sphere');}
$('import').onclick=()=>$('file').click();$('file').onchange=()=>load($('file').files[0]);$('demo').onclick=()=>{demo();$('settingsDialog').close();};
for(let [id,m] of [['v3','3'],['v2','2'],['vb','b']])$(id).onclick=()=>setMode(m);
for(let id of ['brush','eraser'])$(id).onclick=()=>{tool=id;$('brush').setAttribute('aria-pressed',String(id==='brush'));$('eraser').setAttribute('aria-pressed',String(id==='eraser'));};
$('size').oninput=()=>$('sizeValue').value=$('size').value;$('uvLines').onchange=()=>invalidate();$('reset').onclick=resetView;$('add').onclick=()=>addLayer();$('del').onclick=removeLayer;$('up').onclick=()=>moveLayer(1);$('down').onclick=()=>moveLayer(-1);$('layerOpacity').oninput=()=>{if(active){active.opacity=+$('layerOpacity').value/100;invalidate(true);}};$('undo').onclick=()=>stepHistory();$('redo').onclick=()=>stepHistory(true);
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
$('quality').onchange=()=>{let q=$('quality').value;if(q===quality||!qualityModes[q])return;let next;try{next=createRenderer(q);const old=renderer;renderer=next;quality=q;pane.prepend(next.domElement);old.domElement.remove();old.dispose();old.forceContextLoss();texture.needsUpdate=true;try{localStorage.setItem('handpaint.quality',quality);}catch{}invalidate(true);}catch(e){next?.dispose();status('Не удалось изменить качество: '+e.message);}qualityInfo();};
$('settings').onclick=()=>{qualityInfo();$('settingsDialog').showModal();};
$('closeSettings').onclick=()=>$('settingsDialog').close();
$('export').onclick=()=>{if(dirty)draw();composite.toBlob(blob=>{if(!blob){status('Не удалось создать PNG');return;}let a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download='hand-paint-'+N+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);status('PNG подготовлен');},'image/png');};
new ResizeObserver(()=>invalidate()).observe($('views'));new ResizeObserver(()=>invalidate()).observe(pane);new ResizeObserver(()=>invalidate()).observe($('uvPane'));
resetLayers();demo();setMode('3');historyUI();qualityInfo();
if(window===window.top&&'serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(e=>console.warn('PWA cache',e));
