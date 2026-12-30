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
 let reproduced=0;
 for(const f of study.fixtures){
 const src=study.modules[study.audit.rows.find(r=>r.number===f.id).module];
 const group=[{path:'subject.py',text:src,test:false},{path:'test_cases.py',text:diagnosticTests(f),test:true}];
 const scope={target:'subject.py',lo:f.lo,hi:f.hi};
 const r=run(group,null,scope),orig=run(group);
 assert.deepEqual([r.failed,r.total,r.skipped],[orig.failed,orig.total,0]);
 assert(r.sites.length&&r.failed<=1);
 if(r.failed){assert(r.trace.length&&r.first.includes('.test_00 '));reproduced++}
 }
 console.log('20 baselines traced and untraced',reproduced,'reproduced');
 const source='# 🐍\ndef f(x):\n    if x:\n        return x + 1\n    return x + 1\n';
 const files=[{path:'subject.py',test:false,text:source},{path:'test.py',test:true,text:'import subject, unittest\nclass T(unittest.TestCase):\n    def test_x(self): self.assertEqual(subject.f(0),2)'}];
 const scope={target:'subject.py',lo:5,hi:5},base=run(files,null,scope);
 const setup=syntaxRepair.setup(base,source,0,source.length);
 assert.equal(setup.sites.length,1);assert.equal(setup.sites[0].original,'x + 1');
 const proposal={site:'1',expression:'x + 2'};
 const patch=syntaxRepair.candidate(setup,proposal,source);
 assert.equal(run(files,null,{...scope,edit:patch.edit}).failed,0);
 assert.throws(()=>syntaxRepair.candidate(setup,proposal,source),/Repeated/);
 for(const edit of [{...patch.edit,expression:'1);x=3;('},{...patch.edit,expression:'x+1'},{...patch.edit,start:0}])assert.throws(()=>run(files,null,{...scope,edit}),/Invalid AST/);
 console.log('Unicode, duplicate source lines, invalid AST, selection and repeat checks passed');
 dom.window.runProject=run;
 let calls=[],batch=false;
 dom.window.fetch=async(url,opts)=>{
 if(!opts.body)return Response.json({models:['qwen2.5-coder:3b','qwen2.5-coder:7b','qwen3.5:9b'].map(name=>({name,digest:name}))});
 const req=JSON.parse(opts.body);
 assert(!req.prompt.includes('private previous expression')&&!req.prompt.includes('subtotal == -100')&&!req.prompt.includes('priorAttempts'));
 const task=JSON.parse(req.prompt.split('\n').at(-1));assert(task.traceBeforeLines.length);
 calls.push(req.model);
 const site=task.sites.find(s=>s.original===(batch?'(data[i - 1] + data[i]) / 2':'subtotal > FREE_AT'));
 if(!site)throw Error(JSON.stringify(task.sites));
 const expression=batch?'(data[i - 1] / 2 + data[i] / 2) if abs(data[i - 1]) > 1e307 else (data[i - 1] + data[i]) / 2':['subtotal == -100','x +','subtotal >= FREE_AT'][calls.length-1];
 return Response.json({response:JSON.stringify({expression,site:site.id,reason:'private previous expression'})})
 };
 const el=id=>dom.window.document.getElementById(id);
 el('multiDemo').click();el('autoRoute').checked=el('trustProject').checked=el('useSyntax').checked=true;
 await el('team').onclick();
 console.log(el('reviewLabel').textContent,calls);
 assert(el('reviewLabel').textContent.includes('3 project tests passed'),el('events').textContent.slice(-400));
 el('discardAI').click();batch=true;calls=[];
 el('protocolPick').value='syntax';el('protocolPick').onchange();el('allowCompare').checked=true;
 await el('startCompare').onclick();
 const records=JSON.parse(dom.window.localStorage.getItem('rp.comparison.ast.v1'));
 console.log(records?.[0]?.status,records?.[0]?.message.slice(-200),records?.[0]?.trials.at(-1)?.outcome);
 assert.equal(records[0].status,'passed');assert.equal(calls.length,1);
 await el('startCompare').onclick();assert.equal(calls.length,1);
 let runs=0;
 dom.window.runProject=()=>{
   if(++runs===1)throw Error('deliberate failure');
   return {version:'3.12.7',first:'',ids:['a'],failed:0,skipped:0,total:1}
 };
 el('suitePick').value='all';el('suitePick').onchange();
 await el('startCompare').onclick();
 assert.equal(runs,19);
 assert.match(el('caseCount').textContent,/19 \/ 20 runs completed/);
 assert(dom.window.localStorage.getItem('rp.comparison.ast.v1').includes('deliberate failure'));
 await el('startCompare').onclick();
 assert.equal(runs,20);
 assert.match(el('caseCount').textContent,/20 \/ 20 runs completed/);
 assert.equal(calls.length,1);
 console.log('Baseline failure isolated, subsequent cases and retry passed');
 console.log('Independent proposals, workspace, benchmark, early stop and resume passed');
})().finally(()=>dom.window.close())
