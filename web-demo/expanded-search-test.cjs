const assert = require('node:assert/strict');
const {loadPyodide} = require('pyodide');
const {engine} = require('./quixbugs.cjs');
const {setup,repair,tester,proposals,fallback} = require('./expanded-search.cjs');
const {guard} = require('./quixbugs-9b.cjs');

async function main() {
  const py=await loadPyodide(),api=engine('v5.2');
  setup(py);
  const checks = `import unittest, subject as s
class Checks(unittest.TestCase):
    def test_mixed(self):
        self.assertFalse(s.valid([1, 0, 1]))
    def test_valid(self):
        self.assertTrue(s.valid([2, 3]))
`;
  const src = `# 🥝
def valid(values):
    return any(v > 0 for v in values)
`;
  const result = await repair(py,api,src,checks);
  assert.equal(result.origin,'expanded');
  assert.equal(result.extra.length,1);
  assert.equal(result.candidate,src.replace('any(v > 0 for v in values)','(all((v > 0 for v in values)))'));
  assert.equal((await repair(py,api,result.candidate,checks)).status,'already passing');
  const test = tester(py,api,src,checks);
  const base = test();
  const ctx=api.syntaxRepair.setup(base,src,0,src.length);
  const proposed=proposals(py,src,ctx);
  assert.deepEqual(proposed,proposals(py,src,ctx));
  assert.deepEqual(proposals(py,src,{sites:ctx.sites.map(s=>({...s,failing:0}))}),[]);
  assert.equal(fallback(py,api,src,base,test,result.extra).attempts.length,0);
  const cap=src.replace('any(v > 0 for v in values)',Array(12).fill('any(v > 0 for v in values)').join(' or '));
  const capBase=tester(py,api,cap,checks)();
  assert.equal(proposals(py,cap,api.syntaxRepair.setup(capBase,cap,0,cap.length)).length,8);
  const changed=fallback(py,api,src,base,edit=>({...test(edit),executed:[]}),[]);
  assert.equal(changed.status,'unresolved');
  const conflict=checks+'    def test_control(self): self.assertTrue(s.valid([0, 1]))\n';
  assert.equal((await repair(py,api,src,conflict)).status,'unresolved');
  const endpoint = await repair(py,api,'def valid(values):\n    return len(values) > 2\n',
    checks.replace('self.assertFalse(s.valid([1, 0, 1]))','self.assertFalse(s.valid([0]))'));
  assert.equal(endpoint.origin,'v5.2');
  assert.equal(endpoint.extra.length,0);
  py.globals.set('buggy',src);
  for(const expr of ['open("file")','v.__class__','x := 3','values[0] ** 100','unlisted(values)']){
    py.globals.set('proposed',expr);
    assert(py.runPython(guard));
  }
  py.globals.set('proposed','all(v > 0 for v in values)');
  assert.equal(py.runPython(guard),'');
  console.log('Fallback, coverage, budget, Unicode, replay, inventory, controls and model guard passed');
}
main().catch(error=>{console.error(error.stack);process.exitCode=1});
