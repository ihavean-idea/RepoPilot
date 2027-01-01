// Optional second pass for trusted single-module Python projects.
// The existing verifier re-parses and tests every proposed expression.
const fs = require('node:fs');
const crypto = require('node:crypto');
const {loadPyodide} = require('pyodide');
const {engine} = require('./quixbugs.cjs');
const read = path => fs.readFileSync(__dirname+'/'+path,'utf8');
const hash = text => crypto.createHash('sha256').update(text).digest('hex');

function setup(py) {
  const code = read('expanded_expressions.py');
  py.globals.set('extra_source',code);
  py.runPython("extra_env={};exec(extra_source,extra_env)");
  return hash(code);
}

function proposals(py,source,ctx) {
  py.globals.set('buggy',source);
  py.globals.set('ranked',JSON.stringify(ctx.sites));
  return JSON.parse(py.runPython("json.dumps(extra_env['propose'](buggy,json.loads(ranked)))"));
}

function fallback(py,api,source,base,test,prior) {
  const result = {status:'unresolved',attempts:[]};
  if(!base.sites.length) return result;
  const ctx=api.syntaxRepair.setup(base,source,0,source.length);
  for(const proposed of proposals(py,source,ctx)) {
    const patch=api.syntaxRepair.candidate(ctx,proposed,source);
    if(prior.some(({edit})=>edit.start===patch.edit.start && edit.expression===patch.edit.expression))continue;
    const attempt={reason:proposed.reason,edit:patch.edit};
    result.attempts.push(attempt);
    let run;
    try{run=test(patch.edit)}catch(error){
      if(!error.message.startsWith('Invalid AST edit.'))throw error;
      attempt.outcome=error.message;
      continue;
    }
    attempt.failed=run.failed;
    attempt.limits=run.limits;
    if(api.syntaxRepair.passed(base,run)){
      attempt.outcome='passed';
      result.status='passed';
      break;
    }
    attempt.outcome='failed';
  }
  return result;
}

// Reuse projectSuite directly for ordinary unittest modules. No benchmark
// test adapter, prompt, model or reference is loaded into the test workspace.
function tester(py,api,source,tests) {
  return edit=>{
    py.runPython("import sys,os,shutil;os.chdir('/tmp');shutil.rmtree('/tmp/workspace',ignore_errors=True);sys.path[:]=[p for p in sys.path if not p.startswith('/tmp/workspace')];[sys.modules.pop(k,None) for k in ('subject','rp_test_0')]");
    py.globals.set('payload',JSON.stringify([
      {path:'subject.py',text:source,test:false},
      {path:'test_subject.py',text:tests,test:true}
    ]));
    py.globals.set('options',JSON.stringify({target:'subject.py',lo:1,hi:source.split('\n').length,edit}));
    const result=JSON.parse(py.runPython(api.projectSuite));
    if(result.problem)throw Error(result.problem);
    return result;
  };
}

async function repair(py,api,source,tests) {
  const test=tester(py,api,source,tests);
  const base=test();
  if(!base.total || base.skipped || JSON.stringify(base.ids)!==JSON.stringify(base.executed))
    throw Error('Expected a complete, unskipped test inventory');
  const report={total:base.total,failed:base.failed,status:'unresolved',rules:[],extra:[]};
  if(!base.failed)return {...report,status:'already passing'};
  if(!base.sites.length)return report;
  const ctx=api.syntaxRepair.setup(base,source,0,source.length);
  const {winner,trials}=await api.hybridRepair.search({ctx,src:source,task:{},base,test,ask:null,
    signal:new AbortController().signal,progress(){}});
  report.rules=trials;
  if(winner)return {...report,status:'passed',origin:'v5.2',candidate:winner.next};
  const second=fallback(py,api,source,base,test,trials.filter(t=>t.edit));
  report.extra=second.attempts;
  if(second.status!=='passed')return report;
  const {start,end,expression}=second.attempts.at(-1).edit;
  const candidate=source.slice(0,start)+'('+expression+')'+source.slice(end);
  return {...report,status:'passed',origin:'expanded',candidate};
}

async function main(){
  const [flag,target,tests]=process.argv.slice(2);
  if(flag!=='--trusted' || !target || !tests)
    throw Error('Usage: node expanded-search.cjs --trusted subject.py test_subject.py');
  const api=engine('v5.2'),py=await loadPyodide();
  setup(py);
  const result=await repair(py,api,fs.readFileSync(target,'utf8'),fs.readFileSync(tests,'utf8'));
  return result;
}

// A proposal may stop making progress. Bound the entire CLI run, including
// baseline execution, inside a worker that can be stopped from the parent.
if(require.main===module) {
  const {Worker,isMainThread,parentPort}=require('node:worker_threads');
  if(isMainThread) {
    const worker=new Worker(__filename,{argv:process.argv.slice(2)});
    const timer=setTimeout(()=>{
      console.error('Search exceeded the 90 second limit.');
      process.exitCode=1;
      worker.terminate();
    },90000);
    worker.once('message',result=>console.log(JSON.stringify(result,null,2)));
    worker.once('error',error=>{console.error(error.message);process.exitCode=1});
    worker.once('exit',code=>{clearTimeout(timer);if(code)process.exitCode=1});
  }else main().then(value=>parentPort.postMessage(value)).catch(error=>{throw error});
}
module.exports={setup,proposals,fallback,tester,repair};
