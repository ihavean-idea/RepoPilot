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
 const fail=study.fixtures.find(f=>f.id===160633);
 const src=study.modules[study.audit.rows.find(r=>r.number===fail.id).module];
 const opts={target:'subject.py',lo:fail.lo,hi:fail.hi};
 const files=[{path:'subject.py',text:src,test:false},{path:'test_cases.py',text:diagnosticTests(fail),test:true}];
 const base=run(files,null,opts);
 const sites=syntaxRepair.setup(base,src,0,src.length);
 const target=sites.sites.find(s=>s.original.startsWith('TextWrapper('));
 assert(target);
 const search=vm.runInContext('hybridRepair.search',ctx);
 let count=0;
 const input={src,task:'wrap',ctx:sites,base,progress(){},signal:new AbortController().signal,
 test:edit=>run(files,null,{...opts,edit}),
 ask:async(prompt)=>{
 count++;
 if(count===2)assert.match(prompt,/keyword argument repeated: width/);
 if(count===3)assert.match(prompt,/failed, 0 skipped/);
 return {site:target.id,expression:['TextWrapper(width=width, width=len(text), max_lines=1, **kwargs)','w = TextWrapper(width=width+1, max_lines=1, **kwargs)','TextWrapper(width=width+1, max_lines=1, **kwargs)'][count-1]};
 }};
 const res=await search(input);
 console.log(res.trials.map(t=>t.outcome.slice(0,80)));
 assert.equal(count,3);assert.match(res.trials.at(-1).outcome,/Repeated/);assert(!res.winner);
 const ctl=new AbortController();ctl.abort();await assert.rejects(()=>search({...input,signal:ctl.signal}),/abort/i);
 const old='rp.comparison.hybrid.v1';
 dom.window.localStorage.setItem(old,'[{"id":160633}]');
 el('protocolPick').value='hybrid';el('protocolPick').onchange();
 assert(!el('legacyExport').hidden);assert.equal(el('suitePick').options.length,21);
 el('suitePick').value='160633';el('allowCompare').checked=true;
 dom.window.runProject=run;
 let n=0;
 dom.window.fetch=async(url,opt)=>url.endsWith('tags')?Response.json({models:[{name:'qwen3.5:9b',digest:'mock'}]}):Response.json({response:JSON.stringify({site:target.id,expression:++n===1?'TextWrapper(width=width, width=len(text), max_lines=1, **kwargs)':'TextWrapper(width=width+2, max_lines=1, **kwargs)'})});
 await el('startCompare').onclick();
 const rec=JSON.parse(dom.window.localStorage.getItem('rp.comparison.hybrid.v5.2'))[0];
 assert.equal(rec.status,'unresolved');assert.equal(rec.trials.filter(t=>t.origin==='Model fallback').length,3);
 assert.equal(rec.modelCalls,3);
 assert(rec.trials.filter(t=>t.origin==='Rule search').length<=8);
 await el('startCompare').onclick();assert.equal(n,3);
 assert.equal(dom.window.localStorage.getItem(old),'[{"id":160633}]');
 console.log('Compilation, retry, duplicate detection, abort, v1 preservation and resume passed');
})().catch(e=>{console.log(e.stack);process.exitCode=1}).finally(()=>dom.window.close())
