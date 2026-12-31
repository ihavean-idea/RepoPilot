// After scoring only. Never load reference code in proposal generation.
const fs = require('node:fs');
const verifyRunner = require('./archive/verify-runner.cjs');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {loadPyodide} = require('pyodide');
const {validateInputs,run} = require('./v5-local.cjs');
const read = path => fs.readFileSync(__dirname+'/'+path,'utf8');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const fixtures = JSON.parse(read('v5-cases.json'));
const rules = JSON.parse(read('../benchmarks/v5-run-02.json'));
const pending = rules.results.filter(c=>c.status==='unresolved').map(c=>c.id);
const probes = {
  105497: `
for mask in range(256):
    for value in range(256):
        assert actual['invert'](mask,value) == expected['invert'](mask,value)
`,
  120381: `
for mask in range(8):
    methods = ('__get__', '__set__', '__delete__')
    attrs = {name:lambda *args: None for i,name in enumerate(methods) if mask & (1 << i)}
    item = type('Example', (), attrs)()
    assert actual['method_descriptor'](item) == expected['method_descriptor'](item)
`,
};
const reports = [
  ['local','76d7727d4d031e3b65a1b8ac2a7c54b52bbe5e8c008ba07d2f195c941da57c21'],
  ['normalized','489f3b2a796b80de35bfed30262410dac3fcb4ab066f0c17b96d6cde98688453'],
  ['infill','453dce9e22cca48421a3670d915ca46e57024559d8078b9a1d114a67f609093a'],
];

async function main(){
  validateInputs();
  const py = await loadPyodide();
  for(const [name, digest] of reports){
    const raw = read('../benchmarks/v5-'+name+'-01.json');
    assert.equal(hash(raw),digest);
    const {results,meta}=JSON.parse(raw);
    const calls=results.flatMap(c=>c.attempts);
    if(meta){
      assert.deepEqual(results.map(c=>c.id),pending);
      assert.equal(py.version,meta.pyodide);
      assert.equal(meta.cases,rules.digest);
      verifyRunner(name==='local'?'v5-local.cjs':'v5-infill.cjs', meta.runner);
      console.log(name,results.filter(r=>r.attempts.length).length,'cases with calls,',
        calls.length,'calls,',calls.reduce((n,t)=>n+t.ms,0),'ms,',
        calls.filter(t=>t.outcome==='Invalid syntax').length,'invalid syntax');
    }
    for(const row of results){
      assert(pending.includes(row.id) && row.attempts.length<=2);
      if(row.status!=='passed')continue;
      const c=fixtures.find(f=>f.id===row.id);
      const edit=row.attempts.at(-1).edit;
      const {start,end,expression}=edit;
      const accepted=run(py,c,edit);
      assert.equal(accepted.failed+accepted.skipped,0);
      assert.deepEqual(accepted.ids,accepted.executed);
      const candidate=c.source.slice(0,start)+'('+expression+')'+c.source.slice(end);
      const additional=probes[row.id.split('#')[1]];
      assert(additional,'missing review for '+row.id);
      py.globals.set('candidate',candidate);
      py.globals.set('reference',c.reference);
      py.globals.set('probes',additional);
      const same=py.runPython(`
import ast
actual, expected = {}, {}
exec(candidate,actual)
exec(reference,expected)
exec(probes)
ast.dump(ast.parse(candidate)) == ast.dump(ast.parse(reference))
`);
      console.log(name,row.id,'probes passed, reference AST match:',same);
    }
  }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1});
