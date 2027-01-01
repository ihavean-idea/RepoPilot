// Deterministic transfer check. Only run the pinned, trusted Python fixtures.
// Workers bound wall time. They are not a security boundary.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {Worker, isMainThread, workerData, parentPort} = require('node:worker_threads');
const {loadPyodide} = require('pyodide');
const {engine, execute} = require('./quixbugs.cjs');
const {setup, repair} = require('./expanded-search.cjs');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const config = {
  upstream: 'bigcode-project/octopack@e17a8f6470264286bc6a52eb8263582083bf3bf6',
  path: 'evaluation/create/humaneval-x/data/python/data/humanevalpack.jsonl',
  sha256: 'b1376d72be4bd016a62ad043d9de3846edb8d63edf1222da802a31330c14c3a7',
  generator: 'e3f7ef864c7e809a55a83bd28277b59c2a36589613016f59fde2df9ddffbdc8a',
  search: '19b46d4b120c6ccd91ecdf9428692ef2b12e6adbd82c03fc7b9246a6f7628f62',
  engine: 'v5.2', pyodide: '0.27.7', seed: 42, lines: 100000, deadlineMs: 30000
};
assert.equal(hash(fs.readFileSync(require.resolve('./expanded-search.cjs'))),config.search);

// Preserve the upstream check function and invocation as one unittest.
// Forward subject events to RepoPilot's existing coverage collector.
function wrap(code) {
  return `import random, sys, unittest, subject
timed_out = []
class TestPack(unittest.TestCase):
    def test_check(self):
        random.seed(${config.seed})
        previous = sys.gettrace()
        count = 0
        def trace(frame, event, arg):
            nonlocal count
            if frame.f_code.co_filename != subject.__file__:
                return None
            if event == 'line':
                count += 1
                if count > ${config.lines}:
                    timed_out.append(1)
                    raise TimeoutError('subject line budget')
            if previous:
                previous(frame, event, arg)
            return trace
        sys.settrace(trace)
        try:
            exec(compile(${JSON.stringify(code)}, 'checks.py', 'exec'), dict(vars(subject)))
        finally:
            sys.settrace(previous)
        self.assertFalse(timed_out)
`;
}

async function score(py,api,row) {
  const record = {id:row.task_id, name:row.entry_point};
  const done = status => ({...record,status});
  if (!row.example_test.trim()) return done('no examples');
  const examples = wrap(row.example_test);
  const reference = row.declaration + row.canonical_solution;
  const source = row.declaration + row.buggy_solution;
  function run(text,tests) {
    const result = execute(py,api.projectSuite,text,tests,'',null);
    assert.equal(result.total,1);
    return result.limits.length ? 'limit' : result.failed ? 'fail' : 'pass';
  }
  record.referenceExamples = run(reference,examples);
  if (record.referenceExamples !== 'pass') return done('invalid examples');
  // Only the buggy module and public examples enter the search. Never
  // continue searching based on the outcome of a full-suite check.
  const result = await repair(py,api,source,examples);
  record.rules = result.rules.length;
  record.extra = result.extra.length;
  record.examples = result.failed ? 'fail' : 'pass';
  if (result.status === 'passed') {
    record.origin = result.origin;
    record.edit = (result.origin === 'expanded' ? result.extra : result.rules).at(-1).edit;
    assert.equal(run(result.candidate,examples),'pass');
  }
  const full = wrap(row.test);
  record.referenceFull = run(reference,full);
  if (record.referenceFull !== 'pass') return done('invalid reference');
  record.buggyFull = run(source,full);
  if (record.origin) record.patchFull = run(result.candidate,full);
  if (record.buggyFull !== 'fail') return done(record.buggyFull === 'limit' ? 'baseline limit' : 'baseline passes full');
  if (record.examples === 'pass') return done('examples miss bug');
  if (!record.origin) return done('unresolved');
  if (record.patchFull === 'limit') return done('patch limit');
  return done(record.patchFull === 'pass' ? 'verified' : 'examples only');
}

async function worker() {
  const py = await loadPyodide(), api = engine(config.engine);
  assert.equal(py.version,config.pyodide);
  assert.equal(setup(py),config.generator);
  for (const row of workerData) {
    parentPort.postMessage({start:row.task_id});
    const result = await score(py,api,row);
    parentPort.postMessage({result});
  }
}

async function main() {
  const raw = fs.readFileSync(process.argv[2]);
  assert.equal(hash(raw),config.sha256);
  const tasks = raw.toString().trim().split('\n').map(JSON.parse);
  assert.equal(tasks.length,164);
  assert.equal(new Set(tasks.map(t=>t.task_id)).size,164);
  const results = [];
  while (results.length < tasks.length) {
    const child = new Worker(__filename,{workerData:tasks.slice(results.length)});
    let timer, expired = false;
    try {
      await new Promise((resolve,reject)=>{
        child.on('message',({start,result})=>{
          if (expired) return;
          const row = tasks[results.length];
          clearTimeout(timer);
          if (start) {
            assert.equal(start,row.task_id);
            timer = setTimeout(()=>{
              expired = true;
              results.push({id:start,name:row.entry_point,status:'deadline'});
              resolve();
            },config.deadlineMs);
          } else {
            assert.equal(result.id,row.task_id);
            results.push(result);
            console.error(result.id,result.status,result.origin || '');
            if (results.length === tasks.length) resolve();
          }
        });
        child.once('error',reject);
        child.once('exit',code=>reject(Error('Unexpected worker exit '+code)));
      });
    } finally {
      clearTimeout(timer);
      await child.terminate();
    }
  }
  console.log(JSON.stringify({config,results},null,2));
}
(isMainThread ? main() : worker()).catch(error=>{
  console.error(error.stack.slice(0,1500));
  process.exitCode=1;
});
