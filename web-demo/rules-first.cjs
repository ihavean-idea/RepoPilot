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
 const key='rp.comparison.hybrid.v5.2';
 const read=()=>JSON.parse(dom.window.localStorage.getItem(key));
 el('protocolPick').value='hybrid';el('protocolPick').onchange();el('suitePick').value='all';el('allowCompare').checked=true;
 let requests=0,checked=false;
 dom.window.fetch=async(url,opt)=>{
  if(url.endsWith('/tags')){
    const r=read();
    assert.equal(r.length,20);assert.equal(r.filter(x=>x.status==='passed').length,14);
    assert.equal(r.filter(x=>x.status==='awaiting model').length,3);
    assert(r.every(x=>!x.modelCalls));checked=true;
    return Response.json({models:[{name:'qwen3.5:9b',digest:'test'}]});
  }
  requests++;
  const req=JSON.parse(opt.body);
  assert(req.format.properties.site);assert(!req.format.properties.choice);
  return Response.json({response:'{}'});
 };
 await el('startCompare').onclick();
 console.log(el('compareState').textContent,el('caseCount').textContent);
 assert(checked);assert.equal(requests,9);
 const r=read();assert.equal(r.filter(x=>x.status==='unresolved'&&x.modelCalls===3).length,3);
 assert.equal(r.filter(x=>x.status==='passed'&&!x.modelCalls).length,14);
 dom.window.fetch=async()=>{requests++;throw TypeError('no connection')};
 await el('startCompare').onclick();assert.equal(requests,9);
 console.log('20 cases processed before Ollama, zero calls for 17 cases, three attempted model fallbacks. Resume skipped completed cases.');
})().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(()=>dom.window.close())
