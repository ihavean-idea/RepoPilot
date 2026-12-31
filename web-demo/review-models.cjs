// Offline audit. Only execute the reviewed, pinned reports shipped in this repo.
const fs = require('node:fs');
const verifyRunner = require('./archive/verify-runner.cjs');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {loadPyodide} = require('pyodide');
const {run,validateInputs} = require('./v5-local.cjs');
const {normalize,models} = require('./compare-local.cjs');
const read = file => fs.readFileSync(__dirname+'/'+file,'utf8');
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const syntax = vm.runInNewContext(read('dist/syntax.js')+'\nsyntaxRepair');
const data = require('./v5-cases.json');
const baseline = require('../benchmarks/v5-run-02.json');
const pending = baseline.results.filter(r=>r.status==='unresolved');
const pinned = {
  "3b": "7141b93facc33d594a1ed9a5c9a2e51cf6cb425280a4b65a986af770d3f22d8e",
  "7b": "ed5dd34a46598e2452553b4960d14ba20978c3e44ab2d1ffe7207702ae2f46c7",
  "9b": "dc6c03699037c3d9e9a8b7215e822952642d98c0dfb4b147de23325d63b1b004"
};

async function main(){
  validateInputs();
  const py=await loadPyodide();
  py.runPython(read('model-probes.py'));
  const summary=[];
  for(const [tag,checksum] of Object.entries(pinned)){
    const text=read('../benchmarks/compare-'+tag+'.json');
    assert.equal(hash(text),checksum);
    const {meta,results}=JSON.parse(text);
    assert.equal(meta.model,models[tag]);
    assert.equal(meta.pyodide,py.version);
    assert.equal(meta.cases,baseline.digest);
    assert.equal(meta.baseline,hash(read('../benchmarks/v5-run-02.json')));
    for(const [file,digest] of Object.entries(meta.scripts)){
      if(file==='compare-local.cjs' && tag!=='3b'){
        // Commit 05f300c, before handling Ollama's token-repeat HTTP 500.
        assert.equal(digest,'2d354c2e8b068e3b1c70e2ab1581212ff8f00c46830b79cd171d4c1a98a96414');
      } else verifyRunner(file, digest);
    }
    assert.deepEqual(results.map(c=>c.id),pending.map(c=>c.id));
    const trials=results.flatMap(c=>c.attempts);
    const stats={model:meta.model,called:results.filter(r=>r.attempts.length).length,
      calls:trials.length,ms:trials.reduce((n,t)=>n+(t.ms||0),0),
      normalized:trials.filter(t=>t.adjusted).length,
      generationErrors:trials.filter(t=>t.generationError).length,
      rejectedFormat:trials.filter(t=>!t.generationError && t.outcome==='Invalid JSON').length,
      unchanged:trials.filter(t=>t.outcome.includes('Unchanged expression')).length,
      repeated:trials.filter(t=>t.outcome.startsWith('Repeated edit')).length,
      syntaxErrors:trials.filter(t=>t.outcome==='Invalid syntax').length,
      tested:trials.filter(t=>t.outcome==='passed'||/^\d+ tests failed/.test(t.outcome)).length,
      passes:[],reviewed:0};
    for(const r of results){
      const c=data.find(f=>f.id===r.id);
      const base=run(py,c);
      const sites=syntax.setup(base,c.source,0,c.source.length).sites.filter(s=>s.failing && s.kind!=='While');
      const accepted=r.status==='passed';
      if(!sites.length)assert.equal(r.attempts.length,0);
      else if(accepted)assert([1,2].includes(r.attempts.length));
      else assert.equal(r.attempts.length,2);
      assert.equal(r.attempts.filter(t=>t.outcome==='passed').length,Number(accepted));
      for(const a of r.attempts){
        const result=normalize(a.raw,c.source,sites);
        if(!result){ assert.equal(a.outcome,'Invalid JSON'); continue; }
        assert.equal(a.adjusted,result.adjusted);
        assert.equal(a.site,result.result.site);
        assert.equal(a.expression,result.result.expression);
      }
      if(!accepted)continue;
      const last=r.attempts.at(-1);
      assert.equal(last.outcome,'passed');
      const {start,end,expression}=last.edit;
      const site=sites.find(s=>s.id===last.site);
      assert.equal(site.start,start);
      assert.equal(site.end,end);
      assert.equal(expression,last.expression);
      const check=run(py,c,last.edit);
      assert(syntax.passed(base,check));
      const edited=c.source.slice(0,start)+'('+expression+')'+c.source.slice(end);
      py.globals.set('issue',Number(r.id.split('#')[1]));
      py.globals.set('candidate',edited);
      py.globals.set('reference',c.reference);
      const review=JSON.parse(py.runPython(`
import ast,json
expected=list(observations(issue,reference))
initial=len(expected)
expected.extend(followup(issue,reference))
actual=list(observations(issue,candidate))
actual.extend(followup(issue,candidate))
assert len(actual)==len(expected)>0
different=[i for i,(a,b) in enumerate(zip(actual,expected)) if a!=b]
first=different[0] if different else None
json.dumps(dict(initial=initial,probes=len(actual),initialMismatches=sum(i<initial for i in different),mismatches=len(different),
    astMatch=ast.dump(ast.parse(candidate))==ast.dump(ast.parse(reference)),
    example=None if first is None else dict(index=first,expected=expected[first],actual=actual[first])))
`));
      if(review.mismatches===0)stats.reviewed++;
      stats.passes.push({id:r.id,attempt:r.attempts.length,adjusted:last.adjusted,...review});
    }
    summary.push(stats);
  }
  console.log(JSON.stringify(summary,null,2));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1});
