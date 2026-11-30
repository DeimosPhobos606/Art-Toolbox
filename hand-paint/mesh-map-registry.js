// Project-owned slots. Consumers receive shared canvas references, never private copies.
export const MAP_SLOTS=Object.freeze({ao:{label:'Ambient Occlusion',kind:'gray',bake:'ao'},curvature:{label:'Curvature',kind:'gray',bake:'curv'},worldNormal:{label:'World Space Normal',kind:'normal',bake:'normal'},directLight:{label:'Direct Light',kind:'gray',bake:'light'},position:{label:'Position',kind:'vector',bake:'position'},id:{label:'ID Map',kind:'id',bake:'id'},thickness:{label:'Thickness',kind:'gray',bake:'thickness'},bentNormal:{label:'Bent Normal',kind:'normal',bake:'bent'},slope:{label:'Slope / Height',kind:'gray',bake:null}});
export class MeshMapRegistry{
 constructor(){this.slots={};this.geometryRevision=0;this.revision=0;}
 set(key,image,info={}){if(!Object.hasOwn(MAP_SLOTS,key)||!image||!Number.isInteger(image.width)||!Number.isInteger(image.height)||image.width<1||image.height<1||image.width>4096||image.height>4096)throw Error('Invalid mesh map');const s={image,source:info.source==='baked'?'baked':'imported',name:String(info.name||MAP_SLOTS[key].label).slice(0,160),settings:info.settings&&typeof info.settings==='object'?JSON.parse(JSON.stringify(info.settings)):null,stale:!!info.stale,geometryRevision:this.geometryRevision,revision:++this.revision};this.slots[key]=s;return s;}
 remove(key){if(this.slots[key]){delete this.slots[key];this.revision++;}}
 replaceGeometry(){this.geometryRevision++;for(const s of Object.values(this.slots))s.stale=true;this.revision++;}
 accept(key){let s=this.slots[key];if(s){s.stale=false;s.geometryRevision=this.geometryRevision;s.revision=++this.revision;}}
 clear(){this.slots={};this.revision++;}
 usable(){return Object.fromEntries(Object.entries(this.slots).filter(([,s])=>!s.stale).map(([k,s])=>[k,s.image]));}
 metadata(){return Object.fromEntries(Object.entries(this.slots).map(([k,s])=>[k,{source:s.source,name:s.name,settings:s.settings,stale:s.stale,geometryRevision:s.geometryRevision,width:s.image.width,height:s.image.height}]));}
}
