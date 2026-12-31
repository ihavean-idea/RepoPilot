// Post-run experiment. Reuse the original replies, including failed retries.
// No Ollama calls, issue-specific routing, test changes or guessed expressions.
const fs = require('node:fs');
const verifyRunner = require('./archive/verify-runner.cjs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {loadPyodide} = require('pyodide');
const {run,solve,validateInputs} = require('./v5-local.cjs');
const read = file => fs.readFileSync(__dirname+'/'+file,'utf8');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const syntax = vm.runInNewContext(read('dist/syntax.js')+'\nsyntaxRepair');

function unwrap(source,sites,reply){
  const raw=reply.expression?.trim();
  if(!raw || /[\r\n]/.test(raw)) return reply;
  const match=/^(?:(return)\s+(.+)|(if)\s+(.+):|([A-Za-z_]\w*)\s*=(?!=)\s*(.+))$/.exec(raw);
  if(!match) return reply;
  const prefix=match[1] || match[3] || match[5]+'=';
  const eligible=sites.filter(s=>{
    const left=source.slice(source.lastIndexOf('\n',s.start-1)+1,s.start).trim();
    return left.replace(/\s*=$/,'=')===prefix;
  });
  const target=eligible.find(s=>s.id===reply.site) || (eligible.length===1 && eligible[0]);
  if(!target) return reply;
  return {site:target.id,expression:(match[2] || match[4] || match[6]).trim()};
}

async function main(){
  validateInputs();
  const cases=JSON.parse(read('v5-cases.json'));
  const baseline=JSON.parse(read('../benchmarks/v5-run-02.json'));
  const transcript=read('../benchmarks/v5-local-01.json');
  assert.equal(hash(transcript),'76d7727d4d031e3b65a1b8ac2a7c54b52bbe5e8c008ba07d2f195c941da57c21');
  const live=JSON.parse(transcript);
  assert.equal(live.meta.baseline,hash(read('../benchmarks/v5-run-02.json')));
  verifyRunner('v5-local.cjs', live.meta.runner);
  const pending=baseline.results.filter(c=>c.status==='unresolved');
  assert.deepEqual(live.results.map(c=>c.id),pending.map(c=>c.id));
  const py=await loadPyodide();
  const results=[];
  const {Worker}=require('node:worker_threads');
  const flag=new Int32Array(new SharedArrayBuffer(4));
  py.setInterruptBuffer(flag);
  const watchdog=new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    let timer;
    parentPort.on('message',start=>{
      clearTimeout(timer);
      if(start) timer=setTimeout(()=>Atomics.store(workerData,0,2),5000);
    });
  `,{eval:true,workerData:flag});
  watchdog.unref();
  for(const [i,row] of live.results.entries()){
    if(row.status==='passed' || !row.attempts.some(t=>t.outcome==='Invalid syntax')) continue;
    const fixture=cases.find(c=>c.id===row.id);
    const base=run(py,fixture);
    const src=fixture.source;
    const sites=syntax.setup(base,src,0,src.length).sites.filter(s=>s.failing && s.kind!=='While');
    const changes=[];
    const proposals=row.attempts.map((t,j)=>{
      const reply={site:t.site,expression:t.expression};
      const parsed=t.outcome==='Invalid syntax'?unwrap(src,sites,reply):reply;
      if(parsed!==reply) changes.push(j+1);
      return parsed;
    });
    if(!changes.length) continue;
    let next=0;
    Atomics.store(flag,0,0);
    watchdog.postMessage(true);
    const result=await solve(py,fixture,pending[i],async()=>{
      const t=row.attempts[next];
      assert(t,'missing response');
      const answer=proposals[next++];
      return {response:t.outcome==='Invalid JSON'?'':JSON.stringify(answer)};
    });
    watchdog.postMessage(false);
    for(const t of result.attempts){delete t.ms; delete t.tokens;}
    results.push({...result,normalizedAttempts:changes.filter(n=>n<=next)});
  }
  console.log(JSON.stringify({transcript:hash(transcript),results},null,2));
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1});
module.exports={unwrap};
