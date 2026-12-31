// Paired prompt experiment. Same verifier, same eligible cases and call budget.
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {loadPyodide}=require('pyodide');
const {Worker}=require('node:worker_threads');
const {run,solve,validateInputs}=require('./v5-local.cjs');
const read=f=>fs.readFileSync(__dirname+'/'+f,'utf8');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const syntax=vm.runInNewContext(read('dist/syntax.js')+'\nsyntaxRepair');
const endpoint='http://127.0.0.1:11434/api/';
const output=process.argv[2] || 'infill.json';

function rank(site){
  return 10*(site.exception||0)+(site.score||0)+
    (site.kind==='If'?0.25:site.kind==='Return'?0.2:0);
}

function request(source,issue,base,site,last,meta){
  const note=last?'# Previous expression failed: '+JSON.stringify(last)+'\n':'';
  return {model:meta.model,stream:false,
    options:{...meta.options,stop:['\n']},
    prompt:'# Repair: '+issue+'\n# '+base.first.trim().split('\n').at(-1).slice(0,170)+'\n'+
      '# Replace the faulty expression '+JSON.stringify(site.original)+' with a different Python expression.\n'+
      note+source.slice(0,site.start),
    suffix:source.slice(site.end)};
}

async function main(){
  validateInputs();
  const data=JSON.parse(read('v5-cases.json'));
  const rules=JSON.parse(read('../benchmarks/v5-run-02.json'));
  const raw=read('../benchmarks/v5-local-01.json');
  assert.equal(hash(raw),'76d7727d4d031e3b65a1b8ac2a7c54b52bbe5e8c008ba07d2f195c941da57c21');
  const meta={...JSON.parse(raw).meta,runner:hash(read('v5-infill.cjs')),
    mode:'prefix-suffix',stop:['\n']};
  const tags=await (await fetch(endpoint+'tags')).json();
  assert(tags.models.some(m=>m.name===meta.model && m.digest===meta.digest));
  assert.equal((await (await fetch(endpoint+'version')).json()).version,meta.ollama);
  const py=await loadPyodide();
  assert.equal(py.version,meta.pyodide);
  assert.equal(process.version,meta.node);
  const flag=new Int32Array(new SharedArrayBuffer(4));
  py.setInterruptBuffer(flag);
  const guard=new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    let timer;
    parentPort.on('message',start=>{
      clearTimeout(timer);
      if(start)timer=setTimeout(()=>Atomics.store(workerData,0,2),5000);
    });
  `,{eval:true,workerData:flag});
  guard.unref();
  const pending=rules.results.filter(c=>c.status==='unresolved');
  const report=fs.existsSync(output)?JSON.parse(fs.readFileSync(output,'utf8')):{meta,results:[]};
  assert.deepEqual(report.meta,meta);
  assert.deepEqual(report.results.map(c=>c.id),pending.slice(0,report.results.length).map(c=>c.id));
  for(const prior of pending.slice(report.results.length)){
    const fixture=data.find(c=>c.id===prior.id);
    const {source,issue}=fixture;
    const base=run(py,fixture);
    const sites=syntax.setup(base,source,0,source.length).sites
      .filter(s=>s.failing && s.kind!=='While').sort((a,b)=>rank(b)-rank(a));
    let calls=0;
    const row=await solve(py,fixture,prior,async prompt=>{
      guard.postMessage(false);
      const last=calls?JSON.parse(prompt.split('Last proposal failed: ').at(-1).split('\n')[0]):null;
      const target=sites[calls++ % sites.length];
      const req=request(source,issue,base,target,last,meta);
      const res=await fetch(endpoint+'generate',{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(req),signal:AbortSignal.timeout(90000)});
      if(!res.ok) throw Error('Ollama HTTP '+res.status);
      const msg=await res.json();
      assert.equal(msg.model,meta.model);
      Atomics.store(flag,0,0);
      guard.postMessage(true);
      return {...msg,response:JSON.stringify({site:target.id,expression:msg.response.trim()})};
    });
    guard.postMessage(false);
    Atomics.store(flag,0,0);
    report.results.push(row);
    fs.writeFileSync(output+'.tmp',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
    fs.renameSync(output+'.tmp',output);
    console.log(report.results.length+'/'+pending.length,row.id,row.status,row.attempts.length);
  }
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1});
module.exports={rank,request};
