export function wrap(v,n){return ((v%n)+n)%n;}
export function buildIslands(geometry){
 const uv=geometry.attributes.uv,pos=geometry.attributes.position,idx=geometry.index;
 const count=Math.floor((idx?idx.count:uv.count)/3),parent=new Int32Array(count),rank=new Uint8Array(count),edges=new Map();
 for(let i=0;i<count;i++)parent[i]=i;
 function find(i){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;}
 function join(a,b){a=find(a);b=find(b);if(a===b)return;if(rank[a]<rank[b])[a,b]=[b,a];parent[b]=a;if(rank[a]===rank[b])rank[a]++;}
 const keys=new Map();
 function key(i){let k=keys.get(i);if(k!==undefined)return k;k=[pos.getX(i),pos.getY(i),pos.getZ(i)].map(x=>Math.round(x*1e5)).join(',')+'|'+[uv.getX(i),uv.getY(i)].map(x=>Math.round(x*1e6)).join(',');keys.set(i,k);return k;}
 const triangles=new Array(count);
 for(let t=0;t<count;t++){const v=[0,1,2].map(j=>idx?idx.getX(t*3+j):t*3+j);triangles[t]=v.map(i=>[uv.getX(i),1-uv.getY(i)]);
 for(let j=0;j<3;j++){const a=key(v[j]),b=key(v[(j+1)%3]),k=a<b?a+'/'+b:b+'/'+a,old=edges.get(k);if(old!==undefined)join(t,old);else edges.set(k,t);}}
 const groups=new Map(),faceIsland=new Int32Array(count);
 for(let i=0;i<count;i++){const k=find(i);faceIsland[i]=k;let list=groups.get(k);if(!list)groups.set(k,list=[]);list.push(triangles[i]);}
 return {faceIsland,groups};
}
export function tileCopies(tri,visit){
 const xs=tri.map(p=>p[0]),ys=tri.map(p=>p[1]);const x0=Math.floor(Math.min(...xs)),x1=Math.ceil(Math.max(...xs))-1,y0=Math.floor(Math.min(...ys)),y1=Math.ceil(Math.max(...ys))-1;
 if(x1-x0>32||y1-y0>32)return;
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)visit(tri.map(p=>[p[0]-x,p[1]-y]));
}
export function islandPath(triangles,n){
 const p=new Path2D();for(const tri of triangles)tileCopies(tri,t=>{let [a,b,c]=t;let cross=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);if(cross<0)[b,c]=[c,b];p.moveTo(a[0]*n,a[1]*n);p.lineTo(b[0]*n,b[1]*n);p.lineTo(c[0]*n,c[1]*n);p.closePath();});return p;
}
