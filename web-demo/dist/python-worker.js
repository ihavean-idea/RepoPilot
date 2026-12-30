importScripts('runner.js','sample.js');
const dir='https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
let py;
self.onmessage=async ({data})=>{
 try{
 if(!py){
 importScripts(dir+'pyodide.js');
 py=await loadPyodide({indexURL:dir});
 py.runPython(suite);
 py.globals.set('original',bundled.files.find(f=>f.path.endsWith('/_closest.py')).base);
 }
 py.globals.set('candidate',data);
 self.postMessage(JSON.parse(py.runPython('json.dumps(verify(candidate,original))')));
 }catch{self.postMessage({error:true})}
};
