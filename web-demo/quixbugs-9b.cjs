// Local Qwen fallback on the original v5.2 misses. Only use the reviewed
// QuixBugs checkout. Pyodide runs code in-process and is not a sandbox.
const {Worker, isMainThread, parentPort, workerData} = require('node:worker_threads');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {loadPyodide} = require('pyodide');
const {engine,inputs,execute,testFile} = require('./quixbugs.cjs');
const {normalize,request,models} = require('./compare-local.cjs');
const model = models['9b'];
const read = file => fs.readFileSync(path.join(__dirname,file),'utf8');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const baseline = read('../benchmarks/quixbugs-v52.json');
assert.equal(hash(baseline),'e09da466325e0c1e4c7719ef67a6446a36a3260cce77342bdd942cac2cddc3c2');
const pending = JSON.parse(baseline).results.filter(r=>r['v5.2'].status==='unresolved');

const guard = `
import ast
def check(text, source):
    try:
        tree = ast.parse(text, mode="eval")
    except SyntaxError:
        return "invalid syntax"
    code = ast.parse(source)
    allowed = {n.id for n in ast.walk(code) if isinstance(n, ast.Name)}
    allowed.update(a.arg for a in ast.walk(code) if isinstance(a, ast.arg))
    functions = {n.name for n in ast.walk(code) if isinstance(n, ast.FunctionDef)}
    functions.update(n.func.id for n in ast.walk(code)
                     if isinstance(n, ast.Call) and isinstance(n.func, ast.Name))
    functions.update("abs all any bool dict enumerate float int len list map max min range reversed round set sorted str sum tuple zip".split())
    attrs = {n.attr for n in ast.walk(code) if isinstance(n, ast.Attribute)}
    for node in ast.walk(tree):
        if isinstance(node, (ast.NamedExpr, ast.Lambda, ast.Yield, ast.YieldFrom, ast.Await, ast.Pow, ast.LShift)):
            return "unsupported operation"
        if isinstance(node, ast.Constant) and type(node.value) is int and abs(node.value)>100000:
            return "oversized literal"
        if isinstance(node, ast.Name) and (node.id.startswith("_") or node.id not in allowed | functions):
            return "unlisted name"
        if isinstance(node, ast.Attribute) and (node.attr.startswith("_") or node.attr not in attrs):
            return "unlisted attribute"
        if isinstance(node, ast.Call) and not (isinstance(node.func, ast.Name) and node.func.id in functions
                                               or isinstance(node.func, ast.Attribute) and node.func.attr in attrs):
            return "unlisted call"
    return ""
check(proposed, buggy)
`;

async function local(route, body) {
  const response = await fetch('http://127.0.0.1:11434/api/'+route,{
    method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(150000),
    headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  if(!response.ok) {
    if(route==='generate' && response.status===500 && (await response.text()).includes('token repeat limit reached'))
      return {model,response:'',generationError:'token repeat limit'};
    throw Error('Ollama HTTP '+response.status);
  }
  return response.json();
}

function prompt(src,sites,base,last) {
  return [
    'Repair this Python algorithm with ONE replacement expression at a listed site.',
    'No statements, IO, imports, or hardcoded answers. Preserve passing behavior.',
    'For If and While, supply just the condition. For Return and assignment, supply only the value.',
    src, 'Editable expressions:',
    ...sites.map(s=>s.id+' line '+s.line+' '+s.kind+': '+s.original),
    'Baseline: '+base.failed+' of '+base.total+' tests failed. '+base.first.slice(-420),
    ...(last?['Previous proposal: '+JSON.stringify({site:last.site,expression:last.expression,outcome:last.outcome}),
      'Try a different edit.']:[])
  ].join('\n');
}

// A mutated program can spend unbounded time in a single line. Keep the
// line cap and also stop an isolated test worker after 30 seconds.
async function isolatedTest(source,tests,node,edit) {
  if(!isMainThread)throw Error('nested worker');
  const worker=new Worker(__filename,{workerData:{source,tests,node,edit}});
  try {
    return await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>resolve({timeout:true}),30000);
      worker.once('message',r=>{clearTimeout(timer);resolve(r)});
      worker.once('error',err=>{clearTimeout(timer);reject(err)});
      worker.once('exit',code=>{clearTimeout(timer);reject(Error('Test worker exited '+code))});
    });
  } finally {await worker.terminate()}
}

async function workerMain(){
  const {source,tests,node,edit}=workerData;
  const py=await loadPyodide(),api=engine('v5.2');
  try {
    const result=execute(py,api.projectSuite,source,tests,node,
      {target:'subject.py',lo:1,hi:source.split('\n').length,edit});
    parentPort.postMessage(result);
  } catch(error) {
    if(!error.message.startsWith('Invalid AST edit.')) throw error;
    parentPort.postMessage({invalid:error.message});
  }
}

async function solve(py,api,raw,row,ask) {
  const {name,skipped,referenceLimits}=row;
  const source=raw['python_programs/'+name+'.py'];
  const tests=testFile(raw,name,[...skipped,...referenceLimits]);
  const run=edit=>execute(py,api.projectSuite,source,tests,raw['python_testcases/node.py'],
    {target:'subject.py',lo:1,hi:source.split('\n').length,edit});
  const base=run();
  assert.equal(base.failed,row['v5.2'].failed);
  assert.deepEqual(base.limits,row['v5.2'].limits);
  assert.equal(base.total,row.tests);
  const result={name,status:'unresolved',attempts:[]};
  if(!base.sites.length) return result;
  const ctx=api.syntaxRepair.setup(base,source,0,source.length);
  const sites=ctx.sites.filter(s=>s.failing);
  if(!sites.length) return result;
  for(let i=0;i<2;i++){
    const message=request(model,prompt(source,sites,base,result.attempts.at(-1)),sites.map(s=>s.id));
    const reply=await ask(message,i);
    const trial={promptHash:hash(message.prompt),raw:reply.raw,ms:reply.ms};
    result.attempts.push(trial);
    if(reply.generationError){trial.generationError=reply.generationError;trial.outcome='generation error';continue}
    const clean=normalize(trial.raw,source,sites);
    if(!clean){trial.outcome='invalid response';continue}
    Object.assign(trial,clean.result);
    const {expression}=trial;
    py.globals.set('proposed',expression);
    py.globals.set('buggy',source);
    const problem=py.runPython(guard);
    if(problem){trial.outcome=problem;continue}
    let patch;
    try{patch=api.syntaxRepair.candidate(ctx,clean.result,source)}
    catch(error){trial.outcome=error.message;continue}
    if(row['v5.2'].trials.some(t=>t.edit.start===patch.edit.start && t.edit.expression===expression)){
      trial.outcome='already tried by rules';continue;
    }
    const check=await isolatedTest(source,tests,raw['python_testcases/node.py'],patch.edit);
    if(check.invalid){trial.outcome=check.invalid;continue}
    if(check.timeout){trial.outcome='worker timeout';continue}
    trial.edit=patch.edit;
    trial.failed=check.failed;
    trial.limits=check.limits;
    if(api.syntaxRepair.passed(base,check)) {
      trial.outcome='passed';result.status='passed';break;
    }
    trial.outcome=check.failed+' tests failed. '+check.first.slice(-240);
  }
  return result;
}

async function main(){
  const [root,mode,file]=process.argv.slice(2);
  assert(['--live','--replay'].includes(mode)&&file,'Expected checkout --live|--replay report.json');
  const live=mode==='--live';
  const raw=inputs(root),api=engine('v5.2'),py=await loadPyodide();
  assert.equal(py.version,'0.27.7');
  const scripts=Object.fromEntries(['quixbugs.cjs','quixbugs-9b.cjs','compare-local.cjs','v5-replay.cjs']
    .map(f=>[f,hash(read(f))]));
  const meta={model,baseline:hash(baseline),pyodide:py.version,scripts,options:request(model,'',[]).options};
  const saved=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;
  if(live){
    meta.digest=(await local('tags')).models.find(m=>m.name===model)?.digest;
    assert(meta.digest,'Missing 9B model');
    meta.ollama=(await local('version')).version;
  }else{
    assert.equal(saved.results.length,pending.length);
    meta.digest=saved.meta.digest;meta.ollama=saved.meta.ollama;
  }
  const priorHash='7b6b47ff92d8b806538304c7413d5eac83ed28f9d0f2e3dc7ef651737389b0cd';
  const interrupted=live && process.argv.includes('--resume-interrupted');
  if(interrupted) {
    assert.equal(saved.meta.scripts['quixbugs-9b.cjs'],priorHash);
    saved.meta.beforeWorkerIsolation={hash:priorHash,completed:saved.results.length};
    saved.meta.scripts['quixbugs-9b.cjs']=scripts['quixbugs-9b.cjs'];
  }
  if(saved?.meta.beforeWorkerIsolation) {
    assert.equal(saved.meta.beforeWorkerIsolation.hash,priorHash);
    meta.beforeWorkerIsolation=saved.meta.beforeWorkerIsolation;
  }
  const report=saved||{meta,results:[]};
  const first=report.results.length;
  assert.deepEqual(report.meta,meta);
  assert.deepEqual(report.results.map(r=>r.name),pending.slice(0,report.results.length).map(r=>r.name));
  for(let j=live?report.results.length:0;j<pending.length;j++){
    const result=await solve(py,api,raw,pending[j],async (message,i)=>{
      if(!live)return report.results[j].attempts[i];
      if(interrupted && j===first && i===0)
        return {raw:'',ms:0,generationError:'interrupted before checkpoint'};
      const reply=await local('generate',message);
      assert.equal(reply.model,model);
      return {raw:reply.response,ms:Math.round((reply.total_duration||0)/1e6),generationError:reply.generationError};
    });
    if(live){
      report.results.push(result);
      fs.writeFileSync(file+'.tmp',JSON.stringify(report,null,2)+'\n');
      fs.renameSync(file+'.tmp',file);
    }else assert.deepEqual(JSON.parse(JSON.stringify(result)),report.results[j]);
    console.log(j+1,pending.length,result.name,result.status,result.attempts.length);
  }
}
if(require.main===module)(isMainThread?main():workerMain()).catch(e=>{console.error(e.stack);process.exitCode=1});
module.exports={guard,solve,pending};
