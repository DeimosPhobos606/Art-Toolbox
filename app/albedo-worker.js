import {processImage,seamMetric} from "./albedo-engine.js?v=062";
self.onmessage=e=>{let {id,bytes,w,h,settings}=e.data;try{let out=processImage(bytes,w,h,settings,(percent,stage)=>self.postMessage({id,percent,stage}));self.postMessage({id,result:out,metric:seamMetric(out,w,h)},[out.buffer]);}catch(e){self.postMessage({id,error:e.message});}};
