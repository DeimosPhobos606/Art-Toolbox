// Shared Hand Paint navigation and parameter input policy.
export const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function orbitAngles(theta,phi,dx,dy){return [theta-dx*.008,clamp(phi-dy*.008,.04,Math.PI-.04)];}
export function cameraPosition(theta,phi,dist,target){return [target[0]+dist*Math.sin(phi)*Math.sin(theta),target[1]+dist*Math.cos(phi),target[2]+dist*Math.sin(phi)*Math.cos(theta)];}
export function panFactor(dist,fov,height){return 2*dist*Math.tan(fov*Math.PI/360)/Math.max(1,height);}
export function uvBounds(w,h,zoom,px,py){let s=Math.min(w,h)*.92*zoom;return {w,h,s,x:(w-s)/2+px,y:(h-s)/2+py};}
export function navScale(k,v,ratio){return k==='2'?clamp(v*ratio,.3,12):clamp(v/ratio,.3,20);}
export function createTouchNavigation({orbit,pan,scale,blocked=()=>false,redraw=()=>{},tap=()=>{}}){
 const fingers=new Map();let gesture=null,frame=0;
 function pair(){let a=[...fingers.values()];return a.length===2?{x:(a[0].x+a[1].x)/2,y:(a[0].y+a[1].y)/2,d:Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y)}:null;}
 function apply(){if(!gesture||gesture.blocked||blocked()||!gesture.moved)return;let g=gesture;
 if(fingers.size===2&&g.max===2){let q=pair(),old=g.pair;if(q&&old){pan(g.k,q.x-old.x,q.y-old.y);if(old.d>10&&q.d>10)scale(g.k,q.d/old.d);}g.pair=q;}
 else if(fingers.size===1&&g.max===1){let p=[...fingers.values()][0],dx=p.x-p.ax,dy=p.y-p.ay;if(g.k==='3')orbit(dx,dy);else pan('2',dx,dy);p.ax=p.x;p.ay=p.y;}redraw();}
 function flush(){if(frame){cancelAnimationFrame(frame);frame=0;apply();}}
 function down(e,k){if(gesture&&gesture.k!==k)return;flush();fingers.set(e.pointerId,{x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,ax:e.clientX,ay:e.clientY});if(!gesture)gesture={k,start:performance.now(),max:1,moved:false,blocked:blocked(),pair:null};gesture.max=Math.max(gesture.max,fingers.size);gesture.pair=pair();if(blocked())gesture.blocked=true;}
 function move(e){let p=fingers.get(e.pointerId);if(!p||!gesture)return;p.x=e.clientX;p.y=e.clientY;if(Math.hypot(p.x-p.sx,p.y-p.sy)>5)gesture.moved=true;if(blocked())gesture.blocked=true;if(!frame)frame=requestAnimationFrame(()=>{frame=0;apply();});}
 function end(e,cancel=false){let p=fingers.get(e.pointerId);if(!p)return;if(cancel&&gesture)gesture.blocked=true;if(!cancel){p.x=e.clientX;p.y=e.clientY;if(Math.hypot(p.x-p.sx,p.y-p.sy)>5)gesture.moved=true;}flush();if(!cancel)apply();fingers.delete(e.pointerId);if(gesture)gesture.pair=pair();if(!fingers.size&&gesture){let g=gesture;gesture=null;if(!g.blocked&&!g.moved&&!blocked()&&performance.now()-g.start<350)tap(g.max);}}
 return {down,move,end,has:id=>fingers.has(id),block(){if(gesture)gesture.blocked=true;},reset(){if(frame)cancelAnimationFrame(frame);frame=0;fingers.clear();gesture=null;}};
}
export function relativeRangeValue(start,dx,width,min,max,step){if(dx===0)return clamp(start,min,max);let v=start+dx/Math.max(60,width)*(max-min);return clamp(Number((min+Math.round((v-min)/step)*step).toFixed(8)),min,max);}
export function installRelativeRanges(root=document,{exclude=()=>false}={}){let drag=null;
 function finish(e){if(!drag||e&&e.pointerId!==drag.id)return;let d=drag;drag=null;if(d.changed)d.el.dispatchEvent(new Event('change',{bubbles:true}));}
 root.addEventListener('pointerdown',e=>{let el=e.target;if(el?.tagName!=='INPUT'||el.type!=='range'||el.disabled||exclude(el)||e.button!==0||drag)return;e.preventDefault();el.focus({preventScroll:true});drag={el,id:e.pointerId,x:e.clientX,start:+el.value,width:el.getBoundingClientRect().width,changed:false};try{el.setPointerCapture(e.pointerId);}catch{}},true);
 root.addEventListener('pointermove',e=>{if(!drag||e.pointerId!==drag.id)return;e.preventDefault();let d=drag,el=d.el;if(!el.isConnected){finish(e);return;}let v=relativeRangeValue(d.start,e.clientX-d.x,d.width,+el.min||0,el.max===''?100:+el.max,el.step==='any'?.001:(+el.step||1));if(+el.value!==v){el.value=String(v);d.changed=true;el.dispatchEvent(new Event('input',{bubbles:true}));}},true);
 for(let type of ['pointerup','pointercancel','lostpointercapture'])root.addEventListener(type,finish,true);
 return {finish:()=>finish()};
}
