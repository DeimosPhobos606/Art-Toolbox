// Albedo Forge 0.1 — deterministic, local image processing.
// No neural model, no remote requests. RGB in normalized display space.
export const defaults=Object.freeze({detail:65,scale:24,preserve:70,style:65,colors:35,saturation:105,contrast:105,delight:30,edges:12,seam:100,band:18,offsetX:0,offsetY:0});
export const presets=Object.freeze({
 classic:{...defaults,detail:78,scale:30,style:80,colors:48,contrast:112,edges:14},
 sculpted:{...defaults,detail:65,scale:19,style:76,colors:27,contrast:119,edges:24},
 painterly:{...defaults,detail:75,scale:38,style:90,colors:22,contrast:100,edges:5},
 natural:{...defaults,detail:36,scale:12,style:35,colors:12,contrast:103,edges:4}
});
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const smooth=t=>{t=clamp(t);return t*t*(3-2*t);};
const wrap=(x,n)=>(x%n+n)%n;
const lum=(r,g,b)=>.2126*r+.7152*g+.0722*b;
export function settings(input={}){let s={};for(let [k,v] of Object.entries(defaults)){let n=Number(input[k]??v);s[k]=clamp(Number.isFinite(n)?n:v, k.startsWith("offset")?-100:0,["contrast","saturation"].includes(k)?200:100);}return s;}
function fromRGBA(bytes){let a=new Float32Array(bytes.length/4*3);for(let i=0,j=0;i<bytes.length;i+=4){let alpha=bytes[i+3]/255;for(let c=0;c<3;c++)a[j++]=(bytes[i+c]*alpha+128*(1-alpha))/255;}return a;}
function rgba(a){let b=new Uint8ClampedArray(a.length/3*4);for(let i=0,j=0;i<a.length;i+=3,j+=4){for(let c=0;c<3;c++)b[j+c]=255*clamp(a[i+c]);b[j+3]=255;}return b;}
function box(a,w,h,r,periodic){if(r<=0)return a.slice();let tmp=new Float32Array(a.length),out=new Float32Array(a.length),n=r*2+1;
 const ix=(x,len)=>periodic?wrap(x,len):clamp(x,0,len-1);
 for(let y=0;y<h;y++){let sums=[0,0,0];for(let x=-r;x<=r;x++){let p=(y*w+ix(x,w))*3;for(let c=0;c<3;c++)sums[c]+=a[p+c];}for(let x=0;x<w;x++){let p=(y*w+x)*3,l=(y*w+ix(x-r,w))*3,q=(y*w+ix(x+r+1,w))*3;for(let c=0;c<3;c++){tmp[p+c]=sums[c]/n;sums[c]+=a[q+c]-a[l+c];}}}
 for(let x=0;x<w;x++){let sums=[0,0,0];for(let y=-r;y<=r;y++){let p=(ix(y,h)*w+x)*3;for(let c=0;c<3;c++)sums[c]+=tmp[p+c];}for(let y=0;y<h;y++){let p=(y*w+x)*3,l=(ix(y-r,h)*w+x)*3,q=(ix(y+r+1,h)*w+x)*3;for(let c=0;c<3;c++){out[p+c]=sums[c]/n;sums[c]+=tmp[q+c]-tmp[l+c];}}}
 return out;
}
// Offset and crossfade: opposite edges come from adjacent pixels in the original
// interior, while the wrapped seam is replaced by an overlapping interior strip.
// It is not patch quilting. Wide blends may ghost structured photographs.
export function tile(a,w,h,amount,band,ox=0,oy=0){if(!amount&&ox===0&&oy===0)return a.slice();let out=new Float32Array(a.length),sx=Math.round(w*ox/100),sy=Math.round(h*oy/100),hx=Math.floor(w/2),hy=Math.floor(h/2),bw=Math.max(1,w*band*.005),bh=Math.max(1,h*band*.005);
 for(let y=0;y<h;y++){let Y=wrap(y+sy,h),y1=wrap(Y+hy,h),wy=1-smooth(Math.abs(Y-(h-hy)) /bh);for(let x=0;x<w;x++){let X=wrap(x+sx,w),x1=wrap(X+hx,w),wx=1-smooth(Math.abs(X-(w-hx))/bw);let p=(y*w+x)*3,i=(y1*w+x1)*3,j=(y1*w+X)*3,k=(Y*w+x1)*3,l=(Y*w+X)*3;for(let c=0;c<3;c++)out[p+c]=(a[i+c]*(1-wx)+a[j+c]*wx)*(1-wy)+(a[k+c]*(1-wx)+a[l+c]*wx)*wy;}}
 // At partial strength, blend with original (full strength is the periodic result).
 if(amount<1)for(let y=0;y<h;y++)for(let x=0;x<w;x++){let p=(y*w+x)*3,q=(wrap(y+sy,h)*w+wrap(x+sx,w))*3;for(let c=0;c<3;c++)out[p+c]=a[q+c]*(1-amount)+out[p+c]*amount;}
 return out;
}
// Blend paired strips symmetrically so even a strong interior discontinuity
// at the shifted boundary does not create a hard seam. This remains crossfade,
// not feature-aware patch synthesis.
function joinEdges(a,w,h,amount,band){
 if(!amount)return a;let bx=Math.max(1,Math.min(Math.floor(w/2),Math.round(w*band*.0025))),by=Math.max(1,Math.min(Math.floor(h/2),Math.round(h*band*.0025)));
 for(let y=0;y<h;y++)for(let x=0;x<bx;x++){let t=.5*amount*(1-smooth(x/bx)),p=(y*w+x)*3,q=(y*w+w-1-x)*3;for(let c=0;c<3;c++){let A=a[p+c],B=a[q+c];a[p+c]=A+(B-A)*t;a[q+c]=B+(A-B)*t;}}
 for(let x=0;x<w;x++)for(let y=0;y<by;y++){let t=.5*amount*(1-smooth(y/by)),p=(y*w+x)*3,q=((h-1-y)*w+x)*3;for(let c=0;c<3;c++){let A=a[p+c],B=a[q+c];a[p+c]=A+(B-A)*t;a[q+c]=B+(A-B)*t;}}return a;
}

// Four overlapping quadrant means and luminance variances using summed area tables.
// Soft variance weighting reduces hard quadrant switches and preserves large edges.
export function kuwahara(a,w,h,r,preserve=0.7,periodic=true){if(r<=0)return a.slice();let W=w+2*r,H=h+2*r,stride=W+1,len=(W+1)*(H+1),I=[0,1,2,3,4].map(()=>new Float64Array(len)),idx=(x,n)=>periodic?wrap(x,n):clamp(x,0,n-1);
 for(let y=0;y<H;y++){let row=[0,0,0,0,0],yy=idx(y-r,h);for(let x=0;x<W;x++){let p=(yy*w+idx(x-r,w))*3,red=a[p],green=a[p+1],blue=a[p+2],L=lum(red,green,blue),v=[red,green,blue,L,L*L],j=(y+1)*stride+x+1;for(let k=0;k<5;k++){row[k]+=v[k];I[k][j]=I[k][j-stride]+row[k];}}}
 const sum=(k,x0,y0,x1,y1)=>I[k][y1*stride+x1]-I[k][y0*stride+x1]-I[k][y1*stride+x0]+I[k][y0*stride+x0];
 let out=new Float32Array(a.length),area=(r+1)**2,sharp=2+preserve*7;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){let X=x+r,Y=y+r,s0=0,s1=0,s2=0,ws=0;for(let q=0;q<4;q++){let x0=q&1?X:X-r,y0=q&2?Y:Y-r,x1=x0+r+1,y1=y0+r+1,L=sum(3,x0,y0,x1,y1)/area,variance=Math.max(0,sum(4,x0,y0,x1,y1)/area-L*L),weight=1/(1+Math.pow(variance*800,sharp*.5));s0+=sum(0,x0,y0,x1,y1)/area*weight;s1+=sum(1,x0,y0,x1,y1)/area*weight;s2+=sum(2,x0,y0,x1,y1)/area*weight;ws+=weight;}let p=(y*w+x)*3;out[p]=s0/ws;out[p+1]=s1/ws;out[p+2]=s2/ws;}
 return out;
}
// Orientation-aware sector sampling: structure tensor on luminance, integrated
// over local support. Sample elongated sectors along tangent to image gradients.
// Bounded 32 samples per pixel; CPU preview operates at <=512 px by default.
export function directional(a,w,h,r,preserve,periodic){
 let grad=new Float32Array(a.length),out=new Float32Array(a.length),luma=new Float32Array(w*h),idx=(x,n)=>periodic?wrap(x,n):clamp(x,0,n-1);
 for(let i=0;i<luma.length;i++)luma[i]=lum(a[i*3],a[i*3+1],a[i*3+2]);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){let gx=(luma[y*w+idx(x+1,w)]-luma[y*w+idx(x-1,w)])*.5,gy=(luma[idx(y+1,h)*w+x]-luma[idx(y-1,h)*w+x])*.5,p=(y*w+x)*3;grad[p]=gx*gx;grad[p+1]=gx*gy;grad[p+2]=gy*gy;}
 let T=box(grad,w,h,Math.max(1,Math.round(r*.5)),periodic),N=8,angles=32,levels=8,stencils=[];
 for(let b=0;b<angles;b++)for(let c=0;c<levels;c++){let theta=b*Math.PI/angles,ct=Math.cos(theta),st=Math.sin(theta),coherence=c/(levels-1),major=r*(1+.6*coherence),minor=r*(1-.65*coherence),arr=new Int16Array(N*8);for(let k=0;k<N;k++)for(let j=0;j<4;j++){let angle=(k+(j%2?.23:-.23))*Math.PI*2/N,rad=j<2?.45:1,dx=major*rad*Math.cos(angle),dy=minor*rad*Math.sin(angle),q=k*8+j*2;arr[q]=Math.round(ct*dx-st*dy);arr[q+1]=Math.round(st*dx+ct*dy);}stencils.push(arr);}
 const exp=1.5+preserve*2.5,lut=new Float32Array(4097);for(let k=0;k<lut.length;k++)lut[k]=1/(1+Math.pow(k/4096*225,exp));
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){let p=(y*w+x)*3,A=T[p],B=T[p+1],C=T[p+2],disc=Math.sqrt((A-C)*(A-C)+4*B*B),coherence=clamp(disc/(A+C+1e-8)),theta=.5*Math.atan2(2*B,A-C)+Math.PI*.5,bin=Math.round(theta/Math.PI*angles)%angles,arr=stencils[bin*levels+Math.round(coherence*(levels-1))],ws=0,R=0,G=0,Bl=0,center=luma[y*w+x];
 for(let k=0;k<N;k++){let red=a[p],green=a[p+1],blue=a[p+2],sum=center,sq=center*center;for(let q=k*8;q<k*8+8;q+=2){let xx=idx(x+arr[q],w),yy=idx(y+arr[q+1],h),i=yy*w+xx,j=i*3,l=luma[i];red+=a[j];green+=a[j+1];blue+=a[j+2];sum+=l;sq+=l*l;}let variance=Math.max(0,sq*.2-(sum*.2)**2),weight=lut[Math.min(4096,Math.round(variance*16384))];R+=red*.2*weight;G+=green*.2*weight;Bl+=blue*.2*weight;ws+=weight;}
 out[p]=R/ws;out[p+1]=G/ws;out[p+2]=Bl/ws;
 }return out;
}
export function processImage(bytes,w,h,input={},progress=()=>{}){if(!Number.isInteger(w)||!Number.isInteger(h)||w<2||h<2||w*h>2048*2048||bytes.length!==w*h*4)throw Error("Некорректное изображение или размер");let s=settings(input),a=fromRGBA(bytes),r=Math.max(1,Math.round(Math.min(w,h)*(.003+s.scale*.00040))),periodic=s.seam>0;
 progress(5,"Освещение");if(s.delight){let low=box(a,w,h,Math.max(2,Math.round(Math.min(w,h)*.12)),false),avg=0;for(let i=0;i<low.length;i+=3)avg+=lum(low[i],low[i+1],low[i+2]);avg/=w*h;for(let i=0;i<a.length;i+=3){let l=lum(low[i],low[i+1],low[i+2]),gain=clamp((avg+.08)/(l+.08),.55,1.8),g=1+(gain-1)*s.delight/100;for(let c=0;c<3;c++)a[i+c]=clamp(a[i+c]*g);}}
 progress(15,"Бесшовность");if(s.seam||s.offsetX||s.offsetY)a=tile(a,w,h,s.seam/100,s.band,s.offsetX,s.offsetY);if(s.seam)joinEdges(a,w,h,s.seam/100,s.band);
 progress(25,"Упрощение крупных форм");let base=a;if(s.detail){let k=kuwahara(a,w,h,r,s.preserve/100,periodic),k2=kuwahara(k,w,h,Math.max(1,Math.round(r*.55)),s.preserve/100,periodic),mix=s.detail/100;base=new Float32Array(a.length);for(let i=0;i<a.length;i++)base[i]=a[i]*(1-mix)+(.35*k[i]+.65*k2[i])*mix;}
 progress(52,"Направленная стилизация");if(s.style){let d=directional(base,w,h,Math.max(1,Math.round(r*.7)),s.preserve/100,periodic),mix=s.style/100;for(let i=0;i<base.length;i++)base[i]=base[i]*(1-mix)+d[i]*mix;}
 progress(80,"Цвет и рельеф");let low=s.edges?box(base,w,h,Math.max(1,Math.round(r*.35)),periodic):null,levels=Math.round(4+(1-s.colors/100)*24),quant=s.colors/100*.85;
 for(let i=0;i<base.length;i+=3){let L=lum(base[i],base[i+1],base[i+2]),edge=low?clamp((L-lum(low[i],low[i+1],low[i+2]))*s.edges/100*1.8,-.12,.12):0,q=Math.round(L*(levels-1))/(levels-1),delta=(q-L)*quant;for(let c=0;c<3;c++){let v=L+(base[i+c]-L)*s.saturation/100;v=(v-.5)*s.contrast/100+.5+delta+edge;base[i+c]=clamp(v);}}
 if(s.seam)joinEdges(base,w,h,s.seam/100,Math.min(s.band,8));progress(100,"Готово");return rgba(base);
}
export function seamMetric(bytes,w,h){let dx=0,dy=0;for(let y=0;y<h;y++)for(let c=0;c<3;c++)dx+=Math.abs(bytes[(y*w)*4+c]-bytes[(y*w+w-1)*4+c]);for(let x=0;x<w;x++)for(let c=0;c<3;c++)dy+=Math.abs(bytes[x*4+c]-bytes[((h-1)*w+x)*4+c]);return {x:dx/(h*3*255),y:dy/(w*3*255)};}
