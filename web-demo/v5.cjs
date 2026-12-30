// Run from web-demo/dist. Only use reviewed fixtures. Tests execute Python.
const assert = require('node:assert/strict');
const fs = require('fs');
const { JSDOM } = require('jsdom');
const vm = require('vm');
const crypto = require('node:crypto');

const dom = new JSDOM(fs.readFileSync('index.html', 'utf8'), {
  url: 'http://localhost:8505/#bench',
  runScripts: 'outside-only',
});
Object.assign(dom.window, {
  AbortController,
  AbortSignal,
  Response,
  TextEncoder,
  TextDecoder,
  scrollTo() {},
  matchMedia() { return { matches: false }; },
  structuredClone,
});
const ctx = dom.getInternalVMContext();
for (const script of dom.window.document.scripts) {
  vm.runInContext(
    script.src ? fs.readFileSync(new URL(script.src).pathname.slice(1), 'utf8') : script.textContent,
    ctx
  );
}

const sha256 = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');


const smoke = {
  id: 'smoke', issue: 'A discount should apply at the threshold.',
  source: 'def eligible(x):\n    return x > 10\n',
  reference: 'def eligible(x):\n    return x >= 10\n',
  tests: `import unittest, subject
class T(unittest.TestCase):
    def test_boundary(self):
        self.assertTrue(subject.eligible(10))
    def test_control(self):
        self.assertFalse(subject.eligible(9))
`
};

function validate(cases) {
  assert.equal(cases.length, 50, 'need exactly 50 cases');
  for (const c of cases) {
    for (const key of Object.keys(smoke)) {
      assert(typeof c[key] === 'string' && c[key].trim(), 'missing ' + key);
    }
    assert.match(c.id, /^[\w.-]+\/[\w.-]+#[1-9]\d*$/);
    assert.match(c.revision, /^[a-f0-9]{40}$/);
    assert(c.license?.trim() && c.path?.endsWith('.py'), 'missing attribution');
    assert.notEqual(c.source, c.reference);
  }
  for (const key of ['id', 'tests']) {
    assert.equal(new Set(cases.map(c => c[key].trim().toLowerCase())).size, 50, 'duplicate ' + key);
  }
}

(async () => {
  const py = await require('pyodide').loadPyodide();
  const srcJS = fs.readFileSync('workspace.js', 'utf8');
  vm.runInContext(srcJS.slice(srcJS.indexOf('function diagnosticTests'), srcJS.indexOf('const requestBody')), ctx);
  const { projectSuite, study, syntaxRepair, hybridRepair } = vm.runInContext('({projectSuite, study, syntaxRepair, hybridRepair})', ctx);

  function run(files, signal, opt = null) {
    signal?.throwIfAborted();
    py.runPython(
      "import sys,os,shutil;os.chdir('/tmp');shutil.rmtree('/tmp/workspace',ignore_errors=True);[sys.modules.pop(k,None) for k in ('subject','rates','shipping')]"
    );
    py.globals.set('payload', JSON.stringify(files));
    py.globals.set('options', JSON.stringify(opt));
    const r = JSON.parse(py.runPython(projectSuite));
    if (r.problem) throw Error(r.problem);
    return r;
  }


  function check(c) {
    const opt = {target: 'subject.py', lo: 1, hi: c.source.split('\n').length};
    const execute = (text, edit) => run([
      {path: 'subject.py', text, test: false},
      {path: 'test_cases.py', text: c.tests, test: true},
    ], null, {...opt, hi: text.split('\n').length, edit});
    const base = execute(c.source);
    assert(base.total >= 2 && base.failed > 0 && base.failed < base.total &&
      base.skipped === 0, c.id + ': require failure and passing control');
    const fixed = execute(c.reference);
    assert.equal(fixed.failed + fixed.skipped, 0, c.id + ': invalid reference');
    assert.deepEqual(fixed.ids, base.ids);
    assert.equal(fixed.total, base.total);
    return {base, test: edit => execute(c.source, edit)};
  }

  async function evaluate(c) {
    const {id, issue, source: src} = c;
    const {base, test} = check(c);
    const ans = await hybridRepair.search({
      ctx: syntaxRepair.setup(base, src, 0, src.length), src,
      task: {issue, source: src}, base, test, ask: null,
      signal: new AbortController().signal, progress() {},
    });
    return {id, failedBefore: base.failed, tests: base.total,
      status: ans.winner ? 'passed' : 'unresolved', trials: ans.trials};
  }

  const mode = process.argv[2];
  assert(['smoke', 'freeze', 'run'].includes(mode), 'use smoke, freeze or run');
  const file = '../v5-cases.json';
  const lock = file + '.sha256';
  const cases = mode === 'smoke' ? [smoke] : JSON.parse(fs.readFileSync(file, 'utf8'));
  if (mode === 'smoke') {
    assert.throws(() => validate([]), /exactly 50/);
    assert.throws(() => check({...smoke, source: smoke.reference}), /passing control/);
    assert.throws(() => check({...smoke, reference: smoke.source}), /invalid reference/);
    const result = await evaluate(smoke);
    assert.equal(result.status, 'passed');
    assert.equal(result.trials.at(-1).origin, 'Rule search');
    console.log('Synthetic smoke only:', result);
    return;
  }

  validate(cases);
  const digest = sha256(file);
  if (mode === 'freeze') {
    cases.forEach(check);
    fs.writeFileSync(lock, digest + '\n', {flag: 'wx'});
    console.log('Validated and frozen:', digest);
    return;
  }
  assert.equal(fs.readFileSync(lock, 'utf8').trim(), digest, 'case file changed');
  const results = [];
  for (const c of cases) results.push(await evaluate(c));
  const files = ['project.js', 'workspace.js', 'syntax.js', 'routing.js', 'hybrid.js'];
  console.log(JSON.stringify({digest, mode: 'rules-only', node: process.version,
    pyodide: py.version, engine: Object.fromEntries(files.map(f => [f, sha256(f)])),
    passed: results.filter(r => r.status === 'passed').length, total: results.length, results
  }, null, 2));
})().catch(e => { console.error(e.stack || e); process.exitCode = 1; }).finally(() => dom.window.close());
