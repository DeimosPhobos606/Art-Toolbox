import * as THREE from 'three';
const V=`varying vec2 vUV;void main(){vUV=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const P=`precision highp float;varying vec2 vUV;`;
const F={
 copy:P+`uniform sampler2D src;void main(){gl_FragColor=texture2D(src,vUV);}`,
 fill:P+`uniform vec4 color;void main(){gl_FragColor=color;}`,
 paint:P+`uniform sampler2D src,mask;uniform vec3 color;uniform float opacity;uniform bool erase,alphaLock;
 void main(){vec4 b=texture2D(src,vUV);float a=texture2D(mask,vUV).r*opacity;if(erase){gl_FragColor=alphaLock?b:vec4(b.rgb,b.a*(1.-a));return;}
 if(alphaLock){gl_FragColor=vec4(mix(b.rgb,color,a),b.a);return;}float outA=a+b.a*(1.-a);gl_FragColor=vec4(outA>0.? (color*a+b.rgb*b.a*(1.-a))/outA:vec3(0.),outA);}`,
 blend:P+`uniform sampler2D bottom,top;uniform float opacity;uniform int mode;
 void main(){vec4 b=texture2D(bottom,vUV),t=texture2D(top,vUV);float a=t.a*opacity,o=a+b.a*(1.-a);
 vec3 f=t.rgb;if(mode==1)f=b.rgb*t.rgb;else if(mode==2)f=1.-(1.-b.rgb)*(1.-t.rgb);
 vec3 rgb=(1.-a)*b.a*b.rgb+a*((1.-b.a)*t.rgb+b.a*f);gl_FragColor=vec4(o>0.?rgb/o:vec3(0.),o);}`,
 filter:P+`uniform sampler2D src;uniform vec2 texel;uniform float amount,opacity;uniform int mode;
 vec3 prem(vec4 v){return v.rgb*v.a;}
 void main(){vec4 b=texture2D(src,vUV),r=b;if(mode==0){r.rgb=clamp((b.rgb-.5)*(1.+amount*1.8)+.5,0.,1.);}
 else if(mode==1){float l=dot(b.rgb,vec3(.2126,.7152,.0722));r.rgb=clamp(mix(vec3(l),b.rgb,1.+amount),0.,1.);}
 else {vec4 sum=vec4(0.);for(int y=-2;y<=2;y++){for(int x=-2;x<=2;x++){vec4 q=texture2D(src,vUV+vec2(float(x),float(y))*texel*max(1.,amount*5.));sum+=vec4(prem(q),q.a);}}sum/=25.;r=vec4(sum.a>0.?sum.rgb/sum.a:vec3(0.),sum.a);}
 float a=mix(b.a,r.a,opacity);vec3 c=mix(prem(b),prem(r),opacity);gl_FragColor=vec4(a>0.?c/a:vec3(0.),a);}`,
 noise:P+`uniform sampler2D src;uniform float amount,opacity,seed;uniform vec3 color;
 float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7))+seed)*43758.5453);}
 float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
 void main(){vec4 b=texture2D(src,vUV);float a=smoothstep(.25,.75,noise(vUV*max(2.,amount*64.)))*opacity,o=a+b.a*(1.-a);gl_FragColor=vec4(o>0.?(color*a+b.rgb*b.a*(1.-a))/o:vec3(0.),o);}`
};
const stampV=`attribute vec4 dab;attribute float strength;uniform vec2 dimensions;varying vec2 vLocal;varying float vStrength;
 void main(){vLocal=position.xy;vStrength=strength;vec2 p=dab.xy+position.xy*dab.zw;gl_Position=vec4(p/dimensions*2.-1.,0.,1.);}`;
const stampF=`precision highp float;varying vec2 vLocal;varying float vStrength;uniform float soft,grain;
 void main(){float d=length(vLocal);if(d>1.)discard;float a=(1.-smoothstep(max(0.,1.-max(.008,soft)),1.,d))*vStrength;
 float g=fract(sin(dot(floor(vLocal*32.),vec2(12.9898,78.233)))*43758.5453);a*=mix(1.,g,grain);gl_FragColor=vec4(a,0.,0.,1.);}`;
const projV=`varying vec4 vClip;void main(){vClip=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position=vec4(uv*2.-1.,0.,1.);}`;
const projF=`precision highp float;varying vec4 vClip;uniform sampler2D depthMap,screenMask;
 void main(){if(vClip.w<=0.)discard;vec3 p=vClip.xyz/vClip.w;vec2 q=p.xy*.5+.5;if(any(lessThan(q,vec2(0.)))||any(greaterThan(q,vec2(1.)))||abs(p.z)>1.)discard;
 float front=texture2D(depthMap,q).r;if(p.z*.5+.5>front+.00018)discard;float a=texture2D(screenMask,q).r;if(a<=0.)discard;gl_FragColor=vec4(a,0.,0.,1.);}`;
const maxBlend={transparent:true,blending:THREE.CustomBlending,blendEquation:THREE.MaxEquation,blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor,blendEquationAlpha:THREE.MaxEquation,blendSrcAlpha:THREE.OneFactor,blendDstAlpha:THREE.OneFactor,depthTest:false,depthWrite:false,side:THREE.DoubleSide};
const shader=(v,f,u,extra={})=>new THREE.ShaderMaterial({vertexShader:v,fragmentShader:f,uniforms:u,depthTest:false,depthWrite:false,blending:THREE.NoBlending,...extra});
const uniforms=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,{value:v}]));
export const blendIndex=m=>m==='multiply'?1:m==='screen'?2:0;
export function pressureValue(e){return e.pointerType==='pen'?Math.min(1,Math.max(0,Number.isFinite(e.pressure)?e.pressure:.25)):1;}
export function historyBytes(n,actions){return n*n*4*actions;}
export class GPUCore{
 constructor(renderer,n=1024){
  if(!renderer.capabilities.isWebGL2)throw Error('WebGL2 required');this.r=renderer;this.n=n;this.layers=[];this.undo=[];this.redo=[];this.seq=0;this.stroke=null;this.readbacks=0;this.passes=0;
  this.r.autoClear=false;this.quadScene=new THREE.Scene();this.quadCam=new THREE.Camera();this.quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2));this.quad.frustumCulled=false;this.quadScene.add(this.quad);this.materials={};
  for(let [k,f] of Object.entries(F)){let u={copy:{src:null},fill:{color:new THREE.Vector4()},paint:{src:null,mask:null,color:new THREE.Vector3(),opacity:1,erase:false,alphaLock:false},blend:{bottom:null,top:null,opacity:1,mode:0},filter:{src:null,texel:new THREE.Vector2(),amount:0,opacity:1,mode:0},noise:{src:null,amount:.5,opacity:1,seed:1,color:new THREE.Vector3()}}[k];this.materials[k]=shader(V,f,uniforms(u));}
  this.stampGeo=new THREE.InstancedBufferGeometry();let q=new THREE.PlaneGeometry(2,2);this.stampGeo.setAttribute('position',q.attributes.position.clone());this.stampGeo.setIndex(q.index.clone());q.dispose();this.stampGeo.setAttribute('dab',new THREE.InstancedBufferAttribute(new Float32Array(2048*4),4).setUsage(THREE.DynamicDrawUsage));this.stampGeo.setAttribute('strength',new THREE.InstancedBufferAttribute(new Float32Array(2048),1).setUsage(THREE.DynamicDrawUsage));
  this.stampMat=shader(stampV,stampF,uniforms({dimensions:new THREE.Vector2(),soft:.15,grain:0}),maxBlend);
  this.stampScene=new THREE.Scene();let sm=new THREE.Mesh(this.stampGeo,this.stampMat);sm.frustumCulled=false;this.stampScene.add(sm);
  this.projectScene=new THREE.Scene();this.depthScene=new THREE.Scene();this.projMat=shader(projV,projF,uniforms({depthMap:null,screenMask:null}),maxBlend);this.depthMat=new THREE.MeshBasicMaterial({side:THREE.DoubleSide});this.meshes=[];this.wrapped=[];
  this.a=this.target();this.b=this.target();this.mask=this.target();this.preview=this.target();this.screen=null;this.depth=null;this.output=this.a;this.addFill('Base',[.55,.55,.54],1);this.addPaint('Paint');this.compose();
 }
 target(w=this.n,h=w,depth=false){let t=new THREE.WebGLRenderTarget(w,h,{format:THREE.RGBAFormat,type:THREE.UnsignedByteType,depthBuffer:depth,stencilBuffer:false,minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,generateMipmaps:false});t.texture.colorSpace=THREE.NoColorSpace;if(depth){t.depthTexture=new THREE.DepthTexture(w,h,THREE.UnsignedIntType);t.depthTexture.minFilter=t.depthTexture.magFilter=THREE.NearestFilter;}return t;}
 clear(t,depth=false){this.r.setRenderTarget(t);this.r.setScissorTest(false);this.r.setClearColor(0,0);this.r.clear(true,depth,false);}
 run(kind,t,values){let m=this.materials[kind];for(let [k,v] of Object.entries(values))m.uniforms[k].value=v;this.quad.material=m;this.r.setRenderTarget(t);this.r.setScissorTest(false);this.r.render(this.quadScene,this.quadCam);this.passes++;}
 copy(from,to){this.run('copy',to,{src:from.texture});}
 addPaint(name='Paint'){if(this.layers.length>=16||this.layers.filter(l=>l.type==='paint').length>=8)throw Error('8 paint / 16 total layers max');let t=this.target();this.clear(t);let l={id:++this.seq,name,type:'paint',rt:t,visible:true,opacity:1,blend:'normal',alphaLock:false};this.layers.push(l);this.active=l;return l;}
 addFill(name='Fill',color=[.6,.6,.6],opacity=1){if(this.layers.length>=16)throw Error('16 layers max');let l={id:++this.seq,name,type:'fill',color,opacity,visible:true,blend:'normal'};this.layers.push(l);return l;}
 addFilter(mode=0){if(this.layers.length>=16)throw Error('16 layers max');let l={id:++this.seq,name:['Contrast','Saturation','Blur'][mode],type:'filter',mode,amount:.35,opacity:1,visible:true};this.layers.push(l);return l;}
 addNoise(){if(this.layers.length>=16)throw Error('16 layers max');let l={id:++this.seq,name:'Noise generator',type:'noise',amount:.4,opacity:.5,color:[.22,.16,.12],seed:1,visible:true};this.layers.push(l);return l;}
 remove(l){if(this.stroke)return;if(l.type==='paint'&&this.layers.filter(x=>x.type==='paint').length===1)return;l.rt?.dispose();this.layers=this.layers.filter(x=>x!==l);this.clearHistory();if(this.active===l)this.active=this.layers.slice().reverse().find(x=>x.type==='paint');}
 move(l,dir){if(this.stroke)return;let i=this.layers.indexOf(l),j=i+dir;if(j<0||j>=this.layers.length)return;[this.layers[i],this.layers[j]]=[this.layers[j],this.layers[i]];}
 compose(){let a=this.a,b=this.b;this.clear(a);if(this.stroke&&!this.stroke.previewValid){let s=this.stroke;this.run('paint',this.preview,{src:s.layer.rt.texture,mask:this.mask.texture,color:new THREE.Vector3(...s.color),opacity:s.opacity,erase:s.erase,alphaLock:s.layer.alphaLock});s.previewValid=true;}
 for(let l of this.layers){if(!l.visible||l.opacity<=0)continue;if(l.type==='paint')this.run('blend',b,{bottom:a.texture,top:this.stroke?.layer===l?this.preview.texture:l.rt.texture,opacity:l.opacity,mode:blendIndex(l.blend)});
 else if(l.type==='fill'){this.run('fill',this.fillRT||(this.fillRT=this.target()),{color:new THREE.Vector4(...l.color,1)});this.run('blend',b,{bottom:a.texture,top:this.fillRT.texture,opacity:l.opacity,mode:blendIndex(l.blend)});}
 else if(l.type==='filter')this.run('filter',b,{src:a.texture,texel:new THREE.Vector2(1/this.n,1/this.n),amount:l.amount,opacity:l.opacity,mode:l.mode});
 else this.run('noise',b,{src:a.texture,amount:l.amount,opacity:l.opacity,seed:l.seed,color:new THREE.Vector3(...l.color)});
 [a,b]=[b,a];}this.output=a;return a.texture;}
 sync(meshes){this.meshes=meshes;this.projectScene.clear();this.depthScene.clear();for(let g of this.wrapped)g.dispose();this.wrapped=[];
 for(let m of meshes){let p=new THREE.Mesh(m.geometry,this.projMat),d=new THREE.Mesh(m.geometry,this.depthMat);for(let obj of [p,d]){obj.matrixAutoUpdate=false;obj.matrix.copy(m.matrixWorld);obj.frustumCulled=false;}this.projectScene.add(p);this.depthScene.add(d);}
 this.projectScene.updateMatrixWorld(true);this.depthScene.updateMatrixWorld(true);}
 start(options,camera,w,h){if(this.stroke||!this.active?.visible)return false;let s={...options,layer:this.active,camera:camera.clone(),changed:false};s.camera.updateMatrixWorld();this.clear(this.mask);if(s.mode==='camera'){let ratio=Math.min(1,1536/Math.max(w,h));w=Math.max(1,Math.round(w*ratio));h=Math.max(1,Math.round(h*ratio));s.w=w;s.h=h;if(!this.screen||this.screen.width!==w||this.screen.height!==h){this.screen?.dispose();this.depth?.dispose();this.screen=this.target(w,h);this.depth=this.target(w,h,true);}this.clear(this.screen);this.clear(this.depth,true);this.r.render(this.depthScene,s.camera);this.passes++;}this.stroke=s;return true;}
 stamps(dabs){let s=this.stroke;if(!s||!dabs.length)return;let t=s.mode==='camera'?this.screen:this.mask,geo=this.stampGeo,da=geo.attributes.dab,st=geo.attributes.strength;this.stampMat.uniforms.dimensions.value.set(t.width,t.height);this.stampMat.uniforms.soft.value=s.soft;this.stampMat.uniforms.grain.value=s.grain;
 this.r.setRenderTarget(t);this.r.setScissorTest(false);
 for(let i=0;i<dabs.length;i+=2048){let batch=dabs.slice(i,i+2048);for(let j=0;j<batch.length;j++){let d=batch[j];da.setXYZW(j,d.x*t.width,d.y*t.height,d.r*t.width,d.ry*t.height);st.setX(j,d.a);}da.needsUpdate=st.needsUpdate=true;geo.instanceCount=batch.length;this.r.render(this.stampScene,this.quadCam);this.passes++;}
 s.previewValid=false;if(s.mode==='camera'){this.projMat.uniforms.depthMap.value=this.depth.depthTexture;this.projMat.uniforms.screenMask.value=this.screen.texture;this.r.setRenderTarget(this.mask);this.r.render(this.projectScene,s.camera);this.passes++;}s.changed=true;}
 finish(){let s=this.stroke;if(!s)return;this.stroke=null;if(!s.changed)return;for(let e of this.redo)e.rt.dispose();this.redo=[];let prev=s.layer.rt;
 // swap GPU-resident targets; the old paint target becomes a history snapshot, no CPU transfer.
 if(!s.previewValid)this.run('paint',this.preview,{src:prev.texture,mask:this.mask.texture,color:new THREE.Vector3(...s.color),opacity:s.opacity,erase:s.erase,alphaLock:s.layer.alphaLock});s.layer.rt=this.preview;this.undo.push({id:s.layer.id,rt:prev});let reuse=this.trim(true);this.preview=reuse||this.target();}
 trim(reuse=false){let max=Math.min(12,Math.floor(24*1024*1024/(4*this.n*this.n))),spare=null;while(this.undo.length+this.redo.length>max){let e=this.undo.length?this.undo.shift():this.redo.shift();if(reuse&&!spare)spare=e.rt;else e.rt.dispose();}return spare;}
 history(reverse=false){if(this.stroke)return;let from=reverse?this.redo:this.undo,to=reverse?this.undo:this.redo,e=from.pop();if(!e)return;let l=this.layers.find(x=>x.id===e.id);if(!l){e.rt.dispose();return;}let old=l.rt;l.rt=e.rt;to.push({id:l.id,rt:old});this.active=l;}
 clearHistory(){for(let e of [...this.undo,...this.redo])e.rt.dispose();this.undo=[];this.redo=[];}
 exportPNG(){this.compose();let bytes=new Uint8Array(this.n*this.n*4);this.r.readRenderTargetPixels(this.output,0,0,this.n,this.n,bytes);this.readbacks++;let c=document.createElement('canvas');c.width=c.height=this.n;let ctx=c.getContext('2d'),im=ctx.createImageData(this.n,this.n);for(let y=0;y<this.n;y++)im.data.set(bytes.subarray((this.n-1-y)*this.n*4,(this.n-y)*this.n*4),y*this.n*4);ctx.putImageData(im,0,0);return new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('PNG export failed')),'image/png'));}
 dispose(){this.clearHistory();for(let l of this.layers)l.rt?.dispose();for(let t of [this.a,this.b,this.mask,this.preview,this.fillRT,this.screen,this.depth])t?.dispose();for(let m of Object.values(this.materials))m.dispose();this.stampMat.dispose();this.stampGeo.dispose();this.projMat.dispose();this.depthMat.dispose();this.quad.geometry.dispose();}
}
