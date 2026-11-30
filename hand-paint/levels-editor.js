export function histogramRGBA(data,channel=0){let bins=new Float32Array(256);for(let i=0;i<data.length;i+=4){let a=data[i+3]/255;if(channel===4)bins[data[i+3]]++;else if(a>0){if(channel===0){bins[data[i]]+=a/3;bins[data[i+1]]+=a/3;bins[data[i+2]]+=a/3;}else bins[data[i+channel-1]]+=a;}}return bins;}
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function levelValue(p,v,kind){let a=[...p];if(kind===0)a[0]=clamp(v,0,a[1]-.001);else if(kind===1)a[1]=clamp(v,a[0]+.001,1);else if(kind===2)a[2]=clamp(v,.1,4);else a[kind]=clamp(v,0,1);return a;}
export function levelGamma(x,b,w){return clamp(Math.log(clamp((x-b)/Math.max(.001,w-b),.0001,.9999))/Math.log(.5),.1,4);}
export function createLevelsEditor(box,f,{change,finish,request,scalar=false}){
 let data=null,drag=null,dead=false;const el=(tag,cls)=>{let e=document.createElement(tag);if(cls)e.className=cls;return e;};
 let row=el('div','levelsHeader'),sel=el('select');for(let [i,n] of ['RGB','Red','Green','Blue','Alpha'].entries())sel.add(new Option(n,i));sel.value=scalar?0:f.params[5]||0;if(scalar){sel.replaceChildren(new Option('Grayscale',0));sel.disabled=true;}let refresh=el('button');refresh.textContent='Refresh histogram';row.append(sel,refresh);box.append(row);
 let info=el('small');info.textContent='Input histogram · sampled from previous effect';box.append(info);
 let charts=[],fields=[];
 for(let [label,kinds] of [['Input Levels',[0,2,1]],['Output Levels',[3,4]]]){
  let title=el('p');title.textContent=label;box.append(title);let wrap=el('div','levelsGraph'),c=el('canvas');c.width=256;c.height=label==='Input Levels'?100:22;wrap.append(c);let marks=el('div','levelsMarkers');wrap.append(marks);box.append(wrap);let nums=el('div','levelsNumbers');
  let group={c,kinds,buttons:[],marks};charts.push(group);
  for(let k of kinds){let button=el('button','levelsMarker');button.type='button';button.title=['Input black','Input white','Gamma','Output black','Output white'][k];button.style.setProperty('--marker-color',k===0||k===3?'#101114':k===2?'#92949b':'#f1f1f1');marks.append(button);group.buttons.push(button);
   button.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();try{button.setPointerCapture(e.pointerId);}catch{}drag={id:e.pointerId,k,x:e.clientX,start:position(k),width:marks.getBoundingClientRect().width};};
   button.onpointermove=e=>{if(drag?.id!==e.pointerId)return;let v=clamp(drag.start+(e.clientX-drag.x)/Math.max(1,drag.width),0,1);mutate(k,k===2?levelGamma(v,f.params[0],f.params[1]):v);};
   let up=e=>{if(drag?.id!==e.pointerId)return;drag=null;finish();};button.onpointerup=button.onpointercancel=button.onlostpointercapture=up;
   button.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();mutate(k,f.params[k]+(e.key==='ArrowRight'?1:-1)*(k===2?.05:1/255));finish();};
   let field=el('input');field.type='number';field.min=k===2?.1:0;field.max=k===2?4:255;field.step=k===2?.05:1;field.title=button.title;field.onchange=()=>{let v=Number(field.value);if(Number.isFinite(v))mutate(k,k===2?v:v/255);finish();render();};nums.append(field);fields[k]=field;
  }box.append(nums);
 }
 function position(k){let p=f.params;return k===2?p[0]+(p[1]-p[0])*Math.pow(.5,p[2]):p[k];}
 function mutate(k,v){if(dead)return;change(()=>{f.params=levelValue(f.params,v,k);});render();}
 function render(){let p=f.params;for(let g of charts){let c=g.c,ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);ctx.fillStyle='#191a1e';ctx.fillRect(0,0,c.width,c.height);if(g.kinds.length===3&&data){let bins=histogramRGBA(data,scalar?0:p[5]||0),max=Math.max(1,...bins);ctx.fillStyle='#9a9da4';for(let i=0;i<256;i++){let h=Math.sqrt(bins[i]/max)*(c.height-2);ctx.fillRect(i,c.height-h,1,h);}ctx.fillStyle='#0008';ctx.fillRect(0,0,p[0]*256,c.height);ctx.fillRect(p[1]*256,0,256,c.height);}else if(g.kinds.length===2){let gradient=ctx.createLinearGradient(0,0,256,0);gradient.addColorStop(0,'rgb('+[p[3],p[3],p[3]].map(v=>Math.round(v*255)).join(',')+')');gradient.addColorStop(1,'rgb('+[p[4],p[4],p[4]].map(v=>Math.round(v*255)).join(',')+')');ctx.fillStyle=gradient;ctx.fillRect(0,0,256,c.height);}g.kinds.forEach((k,i)=>g.buttons[i].style.left=position(k)*100+'%');}for(let k=0;k<5;k++)fields[k].value=k===2?p[k].toFixed(2):Math.round(p[k]*255);}
 function load(){info.textContent='Reading input histogram…';request(bytes=>{if(dead||!box.contains(row))return;data=bytes;info.textContent='Input histogram · sampled 128²';render();},msg=>{if(!dead&&box.contains(row))info.textContent=msg;});}
 sel.onchange=()=>{change(()=>f.params[5]=+sel.value);finish();render();};refresh.onclick=load;let reset=el('button');reset.textContent='Reset levels';reset.onclick=()=>{change(()=>{f.params=[0,1,1,0,1,f.params[5]||0];});finish();render();};box.append(reset);render();load();return {refresh:load,dispose(){dead=true;drag=null;}};
}
