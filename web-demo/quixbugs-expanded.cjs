// Experimental rule fallback for trusted fixtures only. Keep historical search frozen.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {loadPyodide} = require('pyodide');
const {engine,inputs,execute,testFile} = require('./quixbugs.cjs');
const {pending} = require('./quixbugs-9b.cjs');
const read = path => fs.readFileSync(__dirname+'/'+path,'utf8');
const hash = text => crypto.createHash('sha256').update(text).digest('hex');

const {setup,fallback,tester} = require('./expanded-search.cjs');

async function cpython(py,api,generator){
  const cases=read('v5-cases.json'),run=read('../benchmarks/v5-run-03.json');
  assert.equal(hash(cases),'09954557a0d82ae7f084e4512985b1035121a5f5e6db37b43b8a8547286912f9');
  assert.equal(hash(run),'711ec7791fdef816a879331cdc2247725bf09388ab2c2c1818a033d3f1d5c29e');
  const fixtures=JSON.parse(cases),results=[];
  for(const row of JSON.parse(run).results.filter(r=>r.status==='unresolved')){
    const {source,tests}=fixtures.find(f=>f.id===row.id);
    const test=tester(py,api,source,tests);
    const base=test();
    assert.equal(base.failed,row.failedBefore);
    assert.equal(base.total,row.tests);
    assert.deepEqual(base.executed,base.ids);
    assert.equal(base.skipped,0);
    results.push({name:row.id,...fallback(py,api,source,base,test,row.trials.filter(t=>t.edit))});
  }
  assert.equal(results.length,40);
  console.log(JSON.stringify({generator,pyodide:py.version,baseline:hash(run),results},null,2));
}

async function main(){
  const api=engine('v5.2'),py=await loadPyodide();
  assert.equal(py.version,'0.27.7');
  const generator=setup(py);
  if(process.argv[2]==='--cpython')return cpython(py,api,generator);
  const raw=inputs(process.argv[2]);
  const results=[];
  for(const row of pending) {
    const {name,skipped,referenceLimits}=row;
    const source=raw['python_programs/'+name+'.py'];
    const tests=testFile(raw,name,[...skipped,...referenceLimits]);
    const test=edit=>execute(py,api.projectSuite,source,tests,raw['python_testcases/node.py'],
      {target:'subject.py',lo:1,hi:source.split('\n').length,edit});
    const base=test();
    assert.equal(base.total,row.tests);
    assert.equal(base.failed,row['v5.2'].failed);
    assert.deepEqual(base.limits,row['v5.2'].limits);
    const result=fallback(py,api,source,base,test,row['v5.2'].trials);
    results.push({name,...result});
    console.error(name,result.status,result.attempts.length);
  }
  const report={generator,pyodide:py.version,baseline:hash(read('../benchmarks/quixbugs-v52.json')),results};
  console.log(JSON.stringify(report,null,2));
}

if(require.main===module)main().catch(error=>{console.error(error.stack);process.exitCode=1});
