function pythonSession(signal){
 let worker,disabled=false;
 function close(){worker?.terminate();worker=null;disabled=true}
 async function test(src){
 signal.throwIfAborted();
 if(disabled)return null;
 const cold=!worker;
 try{worker??=new Worker('python-worker.js')}catch{close();return null}
 return new Promise((resolve,reject)=>{
 const end=result=>{
 clearTimeout(timer);signal.removeEventListener('abort',stop);
 if(!result||result.error){close();resolve(null)}else resolve(result);
 };
 const stop=()=>{clearTimeout(timer);close();reject(signal.reason)};
 const timer=setTimeout(()=>end(null),cold?55000:8000);
 signal.addEventListener('abort',stop,{once:true});
 worker.onmessage=e=>end(e.data);worker.onerror=()=>end(null);
 worker.postMessage(src);
 });
 }
 return {test,close};
}
