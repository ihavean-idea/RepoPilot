// Offline only. Never feed reference results back into patch selection.
const fs = require('node:fs');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {loadPyodide} = require('pyodide');
const {run, validateInputs} = require('./v5-local.cjs');
const read = name => fs.readFileSync(__dirname+'/'+name, 'utf8');
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const pinned = {
  '3b':'7141b93facc33d594a1ed9a5c9a2e51cf6cb425280a4b65a986af770d3f22d8e',
  '7b':'ed5dd34a46598e2452553b4960d14ba20978c3e44ab2d1ffe7207702ae2f46c7',
  '9b':'dc6c03699037c3d9e9a8b7215e822952642d98c0dfb4b147de23325d63b1b004'
};

function load(name, digest) {
  const text = read('../benchmarks/'+name+'.json');
  assert.equal(hash(text),digest);
  return JSON.parse(text);
}

function replay(py, fixture, edit, count) {
  const result = run(py, fixture, edit);
  assert.equal(result.skipped,0);
  assert.equal(result.total,count ?? result.ids.length);
  assert.deepEqual(result.ids,result.executed);
  return result;
}

function firstFailure(result, calls) {
  if (!result.failed) return null;
  const match = result.first.match(/\.test_(\d+) /);
  assert(match && calls[Number(match[1])]);
  return calls[Number(match[1])];
}

async function main() {
  validateInputs();
  const py = await loadPyodide();
  const rules = require('../benchmarks/v5-run-02.json');
  assert.equal(py.version, rules.pyodide);
  const data = require('./v5-cases.json');
  const reports = {rules};
  for (const [tag, digest] of Object.entries(pinned)) {
    reports[tag] = load('compare-'+tag, digest);
  }

  const generator = read('generate_regressions.py');
  py.globals.set('generator',generator);
  py.runPython(`
import ast, json
reg = {"__name__": "regressions"}
exec(generator, reg)

def make_suites(raw):
    case = json.loads(raw)
    source = case["source"]
    # These frozen reductions contain reviewed pure functions and constructors.
    factories = ["multipart", "Fraction"]
    functions = [node.name for node in ast.parse(source).body
                 if isinstance(node, ast.FunctionDef) and node.name not in factories]
    args = (source, case["tests"], functions, factories)
    return json.dumps([reg["generate"](*args, reference=case["reference"]),
                       reg["generate"](*args)])
`);
  const suites = new Map();
  const records = [];
  const edits = new Map();
  for (const [tag, report] of Object.entries(reports)) {
    for (const row of report.results.filter(r=>r.status==='passed')) {
      const c = data.find(f=>f.id===row.id);
      const edit = (row.trials ?? row.attempts).at(-1).edit;
      const key = JSON.stringify([c.id,edit.start,edit.end,edit.block ?? '('+edit.expression+')']);
      if (!edits.has(key)) edits.set(key, edits.size+1);
      assert.equal(replay(py,c,edit).failed,0);
      if (!suites.has(c.id)) {
        py.globals.set('raw_case',JSON.stringify(c));
        const pair = JSON.parse(py.runPython('make_suites(raw_case)'));
        for (const [i, {tests,calls}] of pair.entries()) {
          if (!calls.length) continue;
          const source = i===0 ? c.reference : c.source;
          const check = replay(py,{source,tests},undefined,calls.length);
          assert.equal(check.failed,0,check.first);
        }
        const {tests,calls} = pair[0];
        pair[0].originalFailures = calls.length ? replay(py,{source:c.source,tests},undefined,calls.length).failed : null;
        suites.set(c.id,pair);
      }
      const [reference, baseline] = suites.get(c.id).map(({tests,calls})=>{
        if (!calls.length) return {checks:0, failures:null, example:null};
        const result = replay(py,{source:c.source,tests},edit,calls.length);
        return {checks:calls.length, failures:result.failed, example:firstFailure(result,calls)};
      });
      reference.originalFailures = suites.get(c.id)[0].originalFailures;
      records.push({tag,id:c.id,edit:edits.get(key),reference,baseline});
    }
  }

  // Historical labels are joined only after all proposed edits have run.
  const reviews = load('model-review','3829842726afcd71b424220e462c5790929b5732d6bac193d8e911be78711889');
  for (const record of records) {
    const {id,tag,reference} = record;
    if (tag==='rules') {
      // The withheld set asserted by review-v5.cjs 02.
      record.withheld = ['python/cpython#101360','python/cpython#130959'].includes(id);
    } else {
      const review = reviews.find(r=>r.model.endsWith(':'+tag)).passes.find(p=>p.id===id);
      record.withheld = review.mismatches>0;
    }
    record.result = !reference.checks ? 'inconclusive' : reference.failures ? 'flagged' : 'matched';
  }
  const distinct = [...new Map(records.map(r=>[r.edit,r])).values()];
  const summary = rows => ({
    patches:rows.length, withheld:rows.filter(r=>r.withheld).length,
    caught:rows.filter(r=>r.withheld && r.result==='flagged').length,
    newlyFlagged:rows.filter(r=>!r.withheld && r.result==='flagged').length,
    inconclusive:rows.filter(r=>r.result==='inconclusive').length,
    baselineChanges:rows.filter(r=>r.baseline.failures>0).length
  });
  const report = {pyodide:py.version,generator:hash(generator),cases:suites.size,
    generated:[...suites.values()].reduce((sum,pair)=>sum+pair[0].calls.length,0),
    distinguished:[...suites.values()].filter(([ref])=>ref.originalFailures>0).length,
    all:summary(records),distinct:summary(distinct),records};
  if (process.argv.includes('--print')) {
    console.log(JSON.stringify(report,null,2));
  } else {
    assert.deepEqual(report,JSON.parse(read('../benchmarks/regressions.json')));
    console.log('Regression replay verified', report.all, 'distinct', report.distinct);
  }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1});
