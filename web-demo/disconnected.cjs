const fs=require('fs'),{JSDOM}=require('jsdom'),vm=require('vm');
const dom=new JSDOM(fs.readFileSync('index.html','utf8'),{url:'http://localhost:8505/#workspace',runScripts:'outside-only'});
Object.assign(dom.window,{AbortController,AbortSignal,Response,TextEncoder,TextDecoder,scrollTo(){},matchMedia(){return {matches:false}},structuredClone});
const ctx=dom.getInternalVMContext();
for(const script of dom.window.document.scripts) vm.runInContext(script.src?fs.readFileSync(new URL(script.src).pathname.slice(1),'utf8'):script.textContent,ctx);
const assert=require('node:assert/strict');
(async()=>{
 const py=await require('pyodide').loadPyodide();
 const srcJS=fs.readFileSync('workspace.js','utf8');vm.runInContext(srcJS.slice(srcJS.indexOf('function diagnosticTests'),srcJS.indexOf('const requestBody')),ctx);
 const {projectSuite,study,diagnosticTests,syntaxRepair}=vm.runInContext('({projectSuite,study,diagnosticTests,syntaxRepair})',ctx);
 function run(files,signal,opt=null){
  signal?.throwIfAborted();
  py.runPython("import sys,os,shutil;os.chdir('/tmp');shutil.rmtree('/tmp/workspace',ignore_errors=True);[sys.modules.pop(k,None) for k in ('subject','rates','shipping')]");
  py.globals.set('payload',JSON.stringify(files));py.globals.set('options',JSON.stringify(opt));
  const r=JSON.parse(py.runPython(projectSuite));if(r.problem)throw Error(r.problem);return r;
 }
 const el=id=>dom.window.document.getElementById(id);
 dom.window.runProject=run;
 const key='rp.comparison.hybrid.v5.1';
 const read=()=>JSON.parse(dom.window.localStorage.getItem(key));
 el('protocolPick').value='hybrid';el('protocolPick').onchange();el('suitePick').value='all';el('allowCompare').checked=true;

 let calls=0;
 dom.window.fetch=async()=>{calls++;throw new dom.window.TypeError('unavailable')};
 el('suitePick').value='160633';
 await el('startCompare').onclick();
 console.log(el('compareState').textContent);
 assert.match(el('compareState').textContent,/Start Ollama/);
 assert.equal(read()[0].status,'awaiting model');assert.equal(calls,1);
 el('suitePick').value='161259';await el('startCompare').onclick();
 assert.equal(calls,1);assert.equal(read().find(x=>x.id===161259).status,'passed');
 console.log('Offline recovery passed. Only the unresolved case requested model availability.');
})().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(()=>dom.window.close())
