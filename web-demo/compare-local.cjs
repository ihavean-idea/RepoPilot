// One paired protocol for the installed Ollama models. Use reviewed fixtures only.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const {Worker} = require('node:worker_threads');
const {loadPyodide} = require('pyodide');
const {validateInputs, run, solve} = require('./v5-local.cjs');
const {unwrap} = require('./v5-replay.cjs');
const read = p => fs.readFileSync(__dirname+'/'+p,'utf8');
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const syntax = vm.runInNewContext(read('dist/syntax.js')+'\nsyntaxRepair');
const models = {'3b':'qwen2.5-coder:3b','7b':'qwen2.5-coder:7b','9b':'qwen3.5:9b'};
const options = {temperature:0, seed:42, num_ctx:4096, num_predict:128};
const instruction = [
  'Output only a JSON object with site and expression strings.',
  'Example: to replace site 4 in "return x + y" with a difference, reply {"site":"4","expression":"x - y"}.',
  'Never include return, a leading if, an assignment, a colon after a condition, or markdown.',
  'Choose a listed site. Solve the general problem, preserve passing behavior, and use names in scope.'
].join(' ');

function normalize(raw,source,sites){
  const text=raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i,'$1');
  let obj;
  try { obj=JSON.parse(text); } catch { return null; }
  if(!obj || typeof obj.expression!=='string')return null;
  const site=String(obj.site);
  if(!sites.some(s=>s.id===site))return null;
  const expression=obj.expression.trim().replace(/^```(?:python|py)?\s*\n([^\r\n]+)\n```$/i,'$1').trim();
  if(!expression || /[\r\n]/.test(expression))return null;
  const result=unwrap(source,sites,{site,expression});
  return {result,adjusted:result.site!==site || result.expression!==obj.expression || text!==raw.trim()};
}

async function api(route,body){
  const r=await fetch('http://127.0.0.1:11434/api/'+route,{
    method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
    headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(150000)});
  if(!r.ok){
    const detail=(await r.text()).slice(0,200);
    // Count a generation abort against its attempt budget. Do not drop the case.
    if(route==='generate' && r.status===500 && detail.includes('token repeat limit reached')){
      return {model:body.model,response:'',errorRecorded:'Ollama HTTP 500: token repeat limit reached'};
    }
    throw Error('Ollama HTTP '+r.status+' '+detail);
  }
  const data=await r.json();
  if(data.error)throw Error(data.error);
  return data;
}

function request(model,prompt,choices){
  const properties={site:{type:'string',enum:choices},expression:{type:'string'}};
  return {model,stream:false,...(model===models['9b']?{think:false}:{}),options,
    format:{type:'object',properties,required:['site','expression'],additionalProperties:false},
    prompt:prompt+'\n'+instruction};
}

async function main(){
  validateInputs();
  const model=models[process.argv[2]], file=process.argv[3];
  assert(typeof model==='string' && file,'Usage: node compare-local.cjs 3b|7b|9b output.json');
  const installed=(await api('tags')).models.find(m=>m.name===model);
  assert(installed,'Model not installed locally');
  const py=await loadPyodide();
  const rules=JSON.parse(read('../benchmarks/v5-run-02.json'));
  const fixtures=JSON.parse(read('v5-cases.json'));
  const pending=rules.results.filter(r=>r.status==='unresolved');
  const files=['compare-local.cjs','v5-local.cjs','v5-replay.cjs'];
  const meta={model,digest:installed.digest,ollama:(await api('version')).version,options,
    node:process.version,pyodide:py.version,cases:rules.digest,
    baseline:hash(read('../benchmarks/v5-run-02.json')),
    scripts:Object.fromEntries(files.map(f=>[f,hash(read(f))]))};
  const report=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{meta,results:[]};
  assert.deepEqual(report.meta,meta);
  assert.deepEqual(report.results.map(r=>r.id),pending.slice(0,report.results.length).map(r=>r.id));
  const flag=new Int32Array(new SharedArrayBuffer(4));
  py.setInterruptBuffer(flag);
  const watch=new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    let timer;
    parentPort.on('message',start=>{
      clearTimeout(timer);
      if(start)timer=setTimeout(()=>Atomics.store(workerData,0,2),5000);
    });
  `,{eval:true,workerData:flag});
  watch.unref();
  for(const prior of pending.slice(report.results.length)){
    const c=fixtures.find(c=>c.id===prior.id);
    const sites=syntax.setup(run(py,c),c.source,0,c.source.length).sites.filter(s=>s.failing&&s.kind!=='While');
    const replies=[];
    const row=await solve(py,c,prior,async(prompt,choices)=>{
      watch.postMessage(false);
      const msg=await api('generate',request(model,prompt,choices));
      assert.equal(msg.model,model);
      const clean=normalize(msg.response,c.source,sites);
      replies.push({raw:msg.response,adjusted:clean?.adjusted||false,
        ...(msg.errorRecorded?{generationError:msg.errorRecorded}:{})});
      Atomics.store(flag,0,0);
      watch.postMessage(true);
      return {...msg,response:clean?JSON.stringify(clean.result):''};
    });
    watch.postMessage(false);
    Atomics.store(flag,0,0);
    row.attempts.forEach((t,i)=>Object.assign(t,replies[i]));
    report.results.push(row);
    fs.writeFileSync(file+'.tmp',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
    fs.renameSync(file+'.tmp',file);
    console.log(report.results.length+'/'+pending.length,model,row.id,row.status,row.attempts.length);
  }
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1});
module.exports={normalize,request,models};
