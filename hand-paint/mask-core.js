export const MASK_BLENDS=['normal','multiply','screen','add','subtract','darken','lighten','overlay'];
export const sat=x=>Math.max(0,Math.min(1,x));
export const luminance=(r,g,b)=>.2126*r+.7152*g+.0722*b;
export const coverage=(r,g,b,a=1)=>sat(luminance(r,g,b)*a);
export function grayHex(hex){let v=Math.round(luminance(...[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)))).toString(16).padStart(2,'0');return '#'+v+v+v;}
export function blendMask(b,v,mode='normal',amount=1){let x=mode==='multiply'?b*v:mode==='screen'?1-(1-b)*(1-v):mode==='add'?b+v:mode==='subtract'?b-v:mode==='darken'?Math.min(b,v):mode==='lighten'?Math.max(b,v):mode==='overlay'?(b<.5?2*b*v:1-2*(1-b)*(1-v)):v;return sat(b+(sat(x)-b)*sat(amount));}
export const effectiveMask=(v,root)=>root?.enabled===false||!root?1:1-(1-(root.params?.[2]>.5?1-v:v))*sat((root.params?.[0]??1)*(root.amount??1));
export const maskLevel=(v,p)=>sat((p[3]??0)+((p[4]??1)-(p[3]??0))*Math.pow(sat((v-p[0])/Math.max(.001,p[1]-p[0])),1/Math.max(.05,p[2])));
export function generatorValue(type,r,g,b,a,p,colors){let v=r;if(type==='ao'||type==='curvature'){if(type==='ao')v=p[2]>.5?1-v:v;else{let n=128/255,edge=Math.max(0,(v-n)/(1-n)),cavity=Math.max(0,(n-v)/n);v=p[3]<.5?edge:p[3]<1.5?cavity:Math.max(edge,cavity);}let spread=Math.max(.001,p[5]??1),lo=Math.min(.999,sat((p[4]??.5)-spread*.5)),hi=Math.max(lo+.001,sat((p[4]??.5)+spread*.5));v=sat((v-lo)/(hi-lo));v=sat((v-.5)*(1+(p[1]||0))+.5);v=sat(v*(p[7]??1));if(type==='curvature'&&p[2]>.5)v=1-v;}
else if(type==='worldLight'||type==='bentLight'){let x=r*2-1,y=g*2-1,z=b*2-1,len=Math.hypot(x,y,z)||1,az=p[1]*Math.PI/180,el=p[2]*Math.PI/180;v=sat((x*Math.cos(el)*Math.cos(az)+y*Math.sin(el)+z*Math.cos(el)*Math.sin(az))/len);if(p[3]>.5)v=1-v;}
else if(type==='positionGradient'){v=p[1]<.5?r:p[1]<1.5?g:b;if(p[2]>.5)v=1-v;v=sat((v-.5)*(1+p[3])+.5);}
else if(type==='idMask'){let rgb=[1,3,5].map(i=>parseInt((colors?.[0]||'#252a3a').slice(i,i+2),16)/255),d=Math.hypot(r-rgb[0],g-rgb[1],b-rgb[2]),t=sat((d-p[1])/.004);v=1-t*t*(3-2*t);}
else if(p[2]>.5)v=1-v;return sat(v)*a;}
export const isMaskGenerator=t=>['ao','curvature','worldLight','positionGradient','directLight','thickness','idMask','bentLight'].includes(t);
export function maskArray(rgba){let out=new Float32Array(rgba.length/4);for(let i=0,j=0;i<out.length;i++,j+=4)out[i]=coverage(rgba[j]/255,rgba[j+1]/255,rgba[j+2]/255,rgba[j+3]/255);return out;}
export function evaluateMask(values,n,effects,lookup,before=null){let input=values;const wrap=x=>((x%n)+n)%n;const sample=(a,x,y)=>{let ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;let a0=a[wrap(iy)*n+wrap(ix)],a1=a[wrap(iy)*n+wrap(ix+1)],a2=a[wrap(iy+1)*n+wrap(ix)],a3=a[wrap(iy+1)*n+wrap(ix+1)];return (a0+(a1-a0)*fx)*(1-fy)+(a2+(a3-a2)*fx)*fy;};
for(let f of effects){if(f.enabled===false||f.target!=='mask')continue;if(before&&before===f.id)return input;let t=f.type,p=f.params||[],gen=isMaskGenerator(t),map=lookup(t),m=map?.data;if((gen||t==='slope')&&!m)continue;let amount=sat((f.amount??1)*(gen?(p[0]??1):1));if(!amount)continue;let out=new Float32Array(input.length),radius=(p[0]||0)*.5,blur=(t==='blur'||t==='sharpen'),clr=t==='gradientMap'?f.colors.map(hex=>luminance(...[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255))):null;
let blurred=null;if(blur&&radius>0){let tmp=new Float32Array(input.length);blurred=new Float32Array(input.length);for(let i=0;i<input.length;i++){let x=i%n,y=Math.floor(i/n),sum=0;for(let j=-2;j<=2;j++)sum+=sample(input,x+j*radius,y);tmp[i]=sum/5;}for(let i=0;i<input.length;i++){let x=i%n,y=Math.floor(i/n),sum=0;for(let j=-2;j<=2;j++)sum+=sample(tmp,x,y+j*radius);blurred[i]=sum/5;}}
for(let i=0;i<input.length;i++){let b=input[i],v=b,j=i*4,x=i%n,y=Math.floor(i/n);
 if(gen){v=generatorValue(t,m[j]/255,m[j+1]/255,m[j+2]/255,m[j+3]/255,p,f.colors);if((t==='ao'||t==='curvature')&&p[6]>.01&&m[j+3]){let sum=0,w=0,dx=p[6]*n/map.width,dy=p[6]*n/map.height;for(let yy=-1;yy<=1;yy++)for(let xx=-1;xx<=1;xx++){let k=(Math.max(0,Math.min(n-1,Math.round(y+yy*dy)))*n+Math.max(0,Math.min(n-1,Math.round(x+xx*dx))))*4,wt=(2-Math.abs(xx))*(2-Math.abs(yy))*m[k+3]/255;if(wt){sum+=generatorValue(t,m[k]/255,m[k+1]/255,m[k+2]/255,1,p,f.colors)*wt;w+=wt;}}if(w)v=sum/w*m[j+3]/255;}}
 else if(t==='levels')v=maskLevel(b,p);
 else if(t==='contrast')v=sat((b-.5)*(1+p[1])+.5+p[0]);
 else if(t==='hsl')v=sat(b+p[2]);
 else if(t==='posterize'){let steps=Math.max(1,p[0]-1);v=Math.round(b*steps)/steps;}
 else if(t==='gradientMap'){let mid=Math.max(.01,Math.min(.99,p[0]));v=b<mid?clr[0]+(clr[1]-clr[0])*b/mid:clr[1]+(clr[2]-clr[1])*(b-mid)/(1-mid);}
 else if(blurred){let avg=blurred[i];v=t==='blur'?avg:sat(b+(b-avg)*p[1]);}
 else if(t==='slope'){let ox=Math.max(1,Math.round(n/map.width)),oy=Math.max(1,Math.round(n/map.height)),at=(xx,yy)=>m[(wrap(yy)*n+wrap(xx))*4]/255,dx=(at(x+ox,y)-at(x-ox,y))*p[0],dy=(at(x,y+oy)-at(x,y-oy))*p[0];let sum=0;for(let k=0;k<8;k++)sum+=sample(input,x+dx*k/7,y+dy*k/7);v=sum/8;}
 out[i]=blendMask(b,v,f.blend,amount);
}input=out;}return input;}
export function maskPixels(values,alpha=false){let a=new Uint8ClampedArray(values.length*4);for(let i=0,j=0;i<values.length;i++,j+=4){let v=Math.round(sat(values[i])*255);a[j]=a[j+1]=a[j+2]=alpha?255:v;a[j+3]=alpha?v:255;}return a;}
