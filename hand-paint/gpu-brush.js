import * as THREE from 'three';
// GPU rasterizes a swept screen-space brush into UV space, with a depth pass for visibility.
// CPU transfer is retained for the existing Canvas2D layer/history backend.
const MAX=16;
const vertexUV=`
varying vec4 vScreen;
void main(){vScreen=projectionMatrix*modelViewMatrix*vec4(position,1.0);gl_Position=vec4(uv*2.0-1.0,0.0,1.0);}
`;
const vertex2D=`
varying vec4 vScreen;
void main(){vScreen=vec4(position.xy,0.0,1.0);gl_Position=vScreen;}
`;
const fragment=`
precision highp float;
varying vec4 vScreen;
uniform sampler2D depthMap;
uniform sampler2D brushMap;
uniform bool useStampMap;
uniform vec2 viewSize;
uniform vec4 segs[${MAX}];
uniform vec2 radii[${MAX}];
uniform int count;
uniform float softness;
uniform float opacity;
uniform bool projected;
void main(){
 if(vScreen.w<=0.0)discard;
 vec3 ndc=vScreen.xyz/vScreen.w;
 vec2 st=ndc.xy*.5+.5;
 if(st.x<0.0||st.x>1.0||st.y<0.0||st.y>1.0||ndc.z< -1.0||ndc.z>1.0)discard;
 if(projected){
  float z=ndc.z*.5+.5;
  float front=texture2D(depthMap,st).r;
  if(z>front+0.00012)discard;
 }
 if(useStampMap){float a=texture2D(brushMap,st).a;if(a<=0.0)discard;gl_FragColor=vec4(a,0.0,0.0,1.0);return;}
 vec2 p=vec2(st.x,1.0-st.y)*viewSize;
 float a=0.0;
 for(int i=0;i<${MAX};i++){
  if(i>=count)break;
  vec2 A=segs[i].xy,B=segs[i].zw,d=B-A;
  float t=clamp(dot(p-A,d)/max(dot(d,d),0.00001),0.0,1.0);
  float radius=max(.5,mix(radii[i].x,radii[i].y,t));
  float dist=length(p-(A+t*d));
  float edge=max(.6,radius*softness);
  a=max(a,1.0-smoothstep(max(0.0,radius-edge),radius,dist));
 }
 if(a<=0.0)discard;
 gl_FragColor=vec4(a*opacity,0.0,0.0,1.0);
}
`;
export class GPUBrush{
 constructor(renderer){
  if(!renderer.capabilities.isWebGL2)throw Error('WebGL2 required for GPU projection');
  this.r=renderer;this.n=0;this.mask=null;this.targets=new Map();this.depth=null;this.depthKey='';this.depthCamera=new THREE.Camera();
  this.projection=new THREE.Scene();this.depthScene=new THREE.Scene();this.owned=[];this.quadScene=new THREE.Scene();this.quadCamera=new THREE.Camera();
  this.uniforms={brushMap:{value:null},useStampMap:{value:false},depthMap:{value:null},viewSize:{value:new THREE.Vector2()},segs:{value:Array.from({length:MAX},()=>new THREE.Vector4())},radii:{value:Array.from({length:MAX},()=>new THREE.Vector2())},count:{value:0},softness:{value:.1},opacity:{value:1},projected:{value:true}};
  const options={uniforms:this.uniforms,fragmentShader:fragment,depthTest:false,depthWrite:false,side:THREE.DoubleSide,transparent:false,blending:THREE.CustomBlending,blendEquation:THREE.MaxEquation,blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor,blendEquationAlpha:THREE.MaxEquation,blendSrcAlpha:THREE.OneFactor,blendDstAlpha:THREE.OneFactor};
  this.projectMat=new THREE.ShaderMaterial({...options,vertexShader:vertexUV});
  this.quadMat=new THREE.ShaderMaterial({...options,vertexShader:vertex2D});
  this.depthMat=new THREE.MeshBasicMaterial({side:THREE.DoubleSide});
  this.quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),this.quadMat);this.quad.frustumCulled=false;this.quadScene.add(this.quad);
  this.canvas=document.createElement('canvas');this.ctx=this.canvas.getContext('2d');this.bytes=null;
 }
 invalidate(){this.depthKey='';}
 resize(n){
  if(this.n===n)return;this.n=n;let t=this.targets.get(n);
  if(!t){if(this.targets.size>=2){let key=this.targets.keys().next().value,old=this.targets.get(key);old.mask.dispose();old.canvas.width=old.canvas.height=1;this.targets.delete(key);}
   let mask=new THREE.WebGLRenderTarget(n,n,{depthBuffer:false,stencilBuffer:false,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter}),canvas=document.createElement('canvas');canvas.width=canvas.height=n;let ctx=canvas.getContext('2d');t={mask,canvas,ctx,bytes:new Uint8Array(n*n*4),image:ctx.createImageData(n,n)};this.targets.set(n,t);}
  Object.assign(this,t);
 }
 sync(meshes){
  this.projection.clear();this.depthScene.clear();for(const g of this.owned)g.dispose();this.owned=[];
  function proxy(geometry,material,m,scene){let p=new THREE.Mesh(geometry,material);p.matrixAutoUpdate=false;p.matrix.copy(m.matrixWorld);p.frustumCulled=false;scene.add(p);}
  for(const m of meshes){proxy(m.geometry,this.depthMat,m,this.depthScene);
   const g=m.geometry,uv=g.attributes.uv,pos=g.attributes.position,idx=g.index;let outside=false;for(let i=0;i<uv.count;i++)if(uv.getX(i)<0||uv.getX(i)>1||uv.getY(i)<0||uv.getY(i)>1){outside=true;break;}
   if(!outside){proxy(g,this.projectMat,m,this.projection);continue;}
   const pp=[],uu=[],count=idx?idx.count:uv.count;
   for(let i=0;i+2<count;i+=3){let vs=[0,1,2].map(j=>idx?idx.getX(i+j):i+j),us=vs.map(j=>uv.getX(j)),ys=vs.map(j=>uv.getY(j));
    let x0=Math.floor(Math.min(...us)),x1=Math.ceil(Math.max(...us))-1,y0=Math.floor(Math.min(...ys)),y1=Math.ceil(Math.max(...ys))-1;if(x1-x0>32||y1-y0>32)continue;
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)for(let j=0;j<3;j++){let v=vs[j];pp.push(pos.getX(v),pos.getY(v),pos.getZ(v));uu.push(us[j]-x,ys[j]-y);}}
   let wrapped=new THREE.BufferGeometry();wrapped.setAttribute('position',new THREE.Float32BufferAttribute(pp,3));wrapped.setAttribute('uv',new THREE.Float32BufferAttribute(uu,2));this.owned.push(wrapped);proxy(wrapped,this.projectMat,m,this.projection);
  }
  this.projection.updateMatrixWorld(true);this.depthScene.updateMatrixWorld(true);this.invalidate();
 }
 renderDepth(camera,w,h){
  const key=[w,h,...camera.matrixWorld.elements,...camera.projectionMatrix.elements].join(',');
  if(key===this.depthKey)return;
  if(!this.depth||this.depth.width!==w||this.depth.height!==h){
   this.depth?.dispose();this.depth=new THREE.WebGLRenderTarget(w,h,{depthBuffer:true,stencilBuffer:false,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});
   this.depth.depthTexture=new THREE.DepthTexture(w,h,THREE.UnsignedIntType);this.depth.depthTexture.minFilter=this.depth.depthTexture.magFilter=THREE.NearestFilter;
  }
  this.projection.overrideMaterial=this.depthMat;
  try{this.r.setRenderTarget(this.depth);this.r.clear(true,true,false);this.r.render(this.depthScene,camera);}finally{this.projection.overrideMaterial=null;}
  this.depthKey=key;this.uniforms.depthMap.value=this.depth.depthTexture;
 }
 paint(segments,kind,camera,n,w,h,settings,ctx){
  if(!segments.length)return;
  this.resize(n);
  const r=this.r,old=r.getRenderTarget(),oldColor=r.getClearColor(new THREE.Color()),oldAlpha=r.getClearAlpha(),auto=r.autoClear;
  try{
   r.autoClear=false;r.setClearColor(0,0);
   if(kind==='3')this.renderDepth(camera,Math.max(1,Math.round(w)),Math.max(1,Math.round(h)));
   this.uniforms.projected.value=kind==='3';this.uniforms.viewSize.value.set(w,h);
   this.uniforms.softness.value=settings.soft;this.uniforms.opacity.value=settings.opacity;
   r.setRenderTarget(this.mask);r.clear(true,false,false);
   for(let start=0;start<segments.length;start+=MAX){
    let batch=segments.slice(start,start+MAX);this.uniforms.count.value=batch.length;
    for(let i=0;i<batch.length;i++){let s=batch[i];this.uniforms.segs.value[i].set(s.ax,s.ay,s.bx,s.by);this.uniforms.radii.value[i].set(s.ar,s.br);}
    r.render(kind==='3'?this.projection:this.quadScene,kind==='3'?camera:this.quadCamera);
   }
   r.readRenderTargetPixels(this.mask,0,0,n,n,this.bytes);
   let data=this.image.data,hex=settings.color,red=parseInt(hex.slice(1,3),16),green=parseInt(hex.slice(3,5),16),blue=parseInt(hex.slice(5,7),16);
   for(let y=0;y<n;y++){let src=(n-1-y)*n*4,dst=y*n*4;for(let x=0;x<n;x++,src+=4,dst+=4){data[dst]=red;data[dst+1]=green;data[dst+2]=blue;data[dst+3]=this.bytes[src];}}
   this.ctx.putImageData(this.image,0,0);
   ctx.save();ctx.globalCompositeOperation=settings.erase?'destination-out':'source-over';ctx.drawImage(this.canvas,0,0);ctx.restore();
  }finally{r.setRenderTarget(old);r.setClearColor(oldColor,oldAlpha);r.autoClear=auto;}
 }
 projectCanvas(screen,camera,n,w,h,color,ctx,previous=null){
 this.resize(n);const r=this.r,old=r.getRenderTarget(),oldColor=r.getClearColor(new THREE.Color()),oldAlpha=r.getClearAlpha(),auto=r.autoClear;
 if(!this.screenTex||this.screenTex.image!==screen){this.screenTex?.dispose();this.screenTex=new THREE.CanvasTexture(screen);this.screenTex.generateMipmaps=false;this.screenTex.minFilter=this.screenTex.magFilter=THREE.LinearFilter;}
 this.screenTex.needsUpdate=true;
 try{r.autoClear=false;r.setClearColor(0,0);this.renderDepth(camera,w,h);this.uniforms.projected.value=true;this.uniforms.useStampMap.value=true;this.uniforms.brushMap.value=this.screenTex;r.setRenderTarget(this.mask);r.clear(true,false,false);r.render(this.projection,camera);let readStart=performance.now();r.readRenderTargetPixels(this.mask,0,0,n,n,this.bytes);let read=performance.now()-readStart;
 let d=this.image.data,red=parseInt(color.slice(1,3),16),green=parseInt(color.slice(3,5),16),blue=parseInt(color.slice(5,7),16);
 let minX=n,minY=n,maxX=-1,maxY=-1;
 for(let y=0;y<n;y++){let i=(n-1-y)*n*4;for(let x=0;x<n;x++,i+=4)if(this.bytes[i]){if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;}}
 let bounds=null,scale=ctx.canvas.width/n;
 if(maxX>=0){let x0=Math.max(0,minX-1),y0=Math.max(0,minY-1),x1=Math.min(n,maxX+2),y1=Math.min(n,maxY+2);for(let y=y0;y<y1;y++){let i=((n-1-y)*n+x0)*4,j=(y*n+x0)*4;for(let x=x0;x<x1;x++,i+=4,j+=4){d[j]=red;d[j+1]=green;d[j+2]=blue;d[j+3]=this.bytes[i];}}this.ctx.putImageData(this.image,0,0,x0,y0,x1-x0,y1-y0);bounds={x:Math.floor(x0*scale),y:Math.floor(y0*scale),w:Math.ceil(x1*scale)-Math.floor(x0*scale),h:Math.ceil(y1*scale)-Math.floor(y0*scale)};
 ctx.save();ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';if(previous)ctx.clearRect(previous.x,previous.y,previous.w,previous.h);ctx.clearRect(bounds.x,bounds.y,bounds.w,bounds.h);ctx.drawImage(this.canvas,x0,y0,x1-x0,y1-y0,bounds.x,bounds.y,bounds.w,bounds.h);ctx.restore();}
 else if(previous)ctx.clearRect(previous.x,previous.y,previous.w,previous.h);
 let dirty=bounds||previous;if(bounds&&previous){let x=Math.min(bounds.x,previous.x),y=Math.min(bounds.y,previous.y);dirty={x,y,w:Math.max(bounds.x+bounds.w,previous.x+previous.w)-x,h:Math.max(bounds.y+bounds.h,previous.y+previous.h)-y};}return {bounds,dirty,read};
 }finally{this.uniforms.useStampMap.value=false;r.setRenderTarget(old);r.setClearColor(oldColor,oldAlpha);r.autoClear=auto;}
 }
 dispose(){this.screenTex?.dispose();for(let t of this.targets.values()){t.mask.dispose();t.canvas.width=t.canvas.height=1;}this.targets.clear();this.depth?.dispose();this.projectMat.dispose();this.quadMat.dispose();this.depthMat.dispose();this.quad.geometry.dispose();this.projection.clear();this.depthScene.clear();for(const g of this.owned)g.dispose();this.owned=[];this.canvas.width=this.canvas.height=1;}
}
