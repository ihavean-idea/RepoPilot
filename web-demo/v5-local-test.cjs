// No Ollama needed. Exercise the actual prompt, AST and Pyodide verification.
const assert = require('node:assert/strict');
const {loadPyodide} = require('pyodide');
const {solve, validateInputs} = require('./v5-local.cjs');

async function main(){
  validateInputs();
  const py=await loadPyodide();
  const fixture={
    id:'hidden-fixture', issue:'Calculate the amount remaining after a purchase.',
    source:'def remaining(total, cost):\n    return total + cost\n',
    reference:'NEVER_SEND_THIS_REFERENCE',
    tests:`import unittest, subject
class Example(unittest.TestCase):
    def test_bug(self):
        self.assertEqual(subject.remaining(11, 3), 8)
    def test_control(self):
        self.assertEqual(subject.remaining(9, 0), 9)
`
  };
  async function trial(expressions, prior={trials:[]}){
    const prompts=[];
    const result=await solve(py,fixture,prior,async (prompt, sites)=>{
      assert(!prompt.includes(fixture.reference));
      assert(!prompt.includes(fixture.id));
      assert(!prompt.includes('def test_control'));
      const expression=expressions[prompts.length];
      prompts.push(prompt);
      return {response:JSON.stringify({site:sites[0],expression}),total_duration:1e6,eval_count:8};
    });
    return {result,prompts};
  }
  const good='total - cost';
  const a=await trial(['total * cost',good]);
  assert.equal(a.result.status,'passed');
  assert.equal(a.prompts.length,2);
  assert.match(a.prompts[1],/total \* cost/);
  assert.match(a.prompts[1],/2 tests failed/);
  assert.equal((await trial([good])).prompts.length,1);
  const b=await trial(['8','8']);
  assert.equal(b.result.status,'unresolved');
  assert.match(b.result.attempts[1].outcome,/Repeated edit/);
  const c=await trial(['unknown_operation(total)','return total - cost']);
  assert.equal(c.result.status,'unresolved');
  assert.match(c.result.attempts[0].outcome,/Unsupported call/);
  const d=await trial([good,good],{trials:[{edit:a.result.attempts[1].edit}]});
  assert.match(d.result.attempts[0].outcome,/Already tried/);
  assert.equal(d.result.status,'unresolved');
  console.log('Fallback prompt isolation, feedback, controls, retry limit and attribution passed.');
}
main().catch(e=>{console.error(e.stack);process.exitCode=1});
