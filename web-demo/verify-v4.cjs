const fs = require('fs');
const { JSDOM } = require('jsdom');
const vm = require('vm');
const assert = require('node:assert/strict');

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

(async () => {
  const py = await require('pyodide').loadPyodide();
  const srcJS = fs.readFileSync('workspace.js', 'utf8');
  vm.runInContext(srcJS.slice(srcJS.indexOf('function diagnosticTests'), srcJS.indexOf('const requestBody')), ctx);
  const { projectSuite, study, diagnosticTests } = vm.runInContext('({projectSuite, study, diagnosticTests})', ctx);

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

  const el = id => dom.window.document.getElementById(id);
  dom.window.runProject = run;
  let calls = 0;
  dom.window.fetch = async () => { calls++; throw Error('No inference expected'); };

  el('protocolPick').value = 'offline';
  el('protocolPick').onchange();
  el('suitePick').value = 'all';
  el('allowCompare').checked = true;
  const t0 = Date.now();
  await el('startCompare').onclick();
  const elapsed = ((Date.now() - t0) / 1000).toFixed(2);

  const records = JSON.parse(dom.window.localStorage.getItem('rp.comparison.offline.v2'));
  assert.equal(calls, 0);
  assert.equal(records.length, 20);
  assert(!records.some(r => r.status === 'error'));

  const passed = records.filter(r => r.status === 'passed');
  const unresolved = records.filter(r => r.status === 'unresolved');
  const already = records.filter(r => r.status === 'already passing');
  console.log(`\n=== V4 OFFLINE STRICT FIXTURE RESULTS (${elapsed}s) ===`);
  console.log(`passed=${passed.length} unresolved=${unresolved.length} already=${already.length}`);
  console.log('passed IDs:', passed.map(r => r.id));
  console.log('unresolved IDs:', unresolved.map(r => r.id));

  // Extra independent regression controls for the newly solved cases + #158759 exact IEEE-754 oracle
  const extraControls = {
    117338: `
self.assertEqual(subject.realpath('/'), '/')
self.assertEqual(subject.realpath('//'), '//')
self.assertEqual(subject.realpath('///'), '/')
self.assertEqual(subject.realpath('//foo'), '//foo')
self.assertEqual(subject.realpath('///foo'), '/foo')
self.assertEqual(subject.realpath('/foo'), '/foo')
self.assertEqual(subject.realpath(b'//foo'), b'//foo')
self.assertEqual(subject.realpath(b'///foo'), b'/foo')
self.assertEqual(subject.realpath('//foo/bar/../baz'), '//foo/baz')
`,
    158754: `
import math
from decimal import Decimal
self.assertEqual(subject.pstdev([-1e160, 1e160], mu=0.0), 1e160)
self.assertAlmostEqual(subject.pstdev([1.0, 2.0, 3.0], mu=2.0), math.sqrt(2/3))
self.assertEqual(subject.pstdev([5.0, 5.0, 5.0], mu=5.0), 0.0)
self.assertEqual(subject.pstdev(iter([-1e160, 1e160]), mu=0.0), 1e160)
self.assertRaises(subject.StatisticsError, subject.pstdev, [], 0.0)
self.assertIsInstance(subject.pstdev([Decimal('1'), Decimal('3')], mu=Decimal('2')), Decimal)
`,
    158755: `
self.assertEqual(subject.harmonic_mean([1e-320, 1e-320]), 1e-320)
self.assertIs(type(subject.harmonic_mean([1e-320, 1e-320])), float)
self.assertEqual(subject.harmonic_mean([1e-320, 0.0]), 0)
self.assertEqual(subject.harmonic_mean([40, 60]), 48.0)
self.assertAlmostEqual(subject.harmonic_mean([40, 60], weights=[5, 30]), 56.0)
self.assertEqual(subject.harmonic_mean(iter([1e-320, 1e-320])), 1e-320)
self.assertRaises(subject.StatisticsError, subject.harmonic_mean, [-1.0, 1.0])
self.assertRaises(subject.StatisticsError, subject.harmonic_mean, [])
`,
    139065: `
self.assertEqual(subject.wrap('Did you say "supercalifragilisticexpialidocious?"', 12), ['Did you say', '"supercalifr', 'agilisticexp', 'ialidocious?', '"'])
self.assertEqual(subject.wrap('hello world', 12), ['hello world'])
self.assertEqual(subject.wrap('aaaa bbbb cccc', 4), ['aaaa', 'bbbb', 'cccc'])
self.assertEqual(subject.wrap('a verylongwordthatwraps', 6), ['a very', 'longwo', 'rdthat', 'wraps'])
self.assertEqual(subject.wrap('  leading space', 20), ['  leading space'])
`,
  };

  console.log('\n=== EXTRA REGRESSION CONTROLS FOR NEWLY PASSING CASES ===');
  for (const idStr of Object.keys(extraControls)) {
    const id = Number(idStr);
    const row = records.find(r => r.id === id);
    if (row.status !== 'passed') {
      console.log(`#${id} NOT passed (status=${row.status}); trials:`);
      for (const t of row.trials) console.log('  L' + t.line, t.reason, '|', t.outcome.slice(0, 160));
      continue;
    }
    const f = study.fixtures.find(x => x.id === id);
    const src = study.modules[study.audit.rows.find(r => r.number === id).module];
    const checks = diagnosticTests(f) + '\n    def test_extra_v4(self):\n        ' +
      extraControls[id].trim().split('\n').join('\n        ') + '\n';
    const result = run(
      [{ path: 'subject.py', text: src, test: false }, { path: 'test_cases.py', text: checks, test: true }],
      null,
      { target: 'subject.py', lo: f.lo, hi: f.hi, edit: row.trials.at(-1).edit }
    );
    if (result.failed !== 0) {
      console.log(`#${id} EXTRA CONTROLS FAILED: ${result.first}`);
    } else {
      console.log(`#${id} PASSED ${result.total} / ${result.total} (including extra regression controls)`);
    }
  }

  // Separate exact IEEE-754 oracle check for #158759 (reported separately, never folded into strict fixture count)
  const f759 = study.fixtures.find(x => x.id === 158759);
  const src759 = study.modules['statistics'];
  const r759 = records.find(r => r.id === 158759);
  const edit759 = r759.trials.find(t => t.line === 862)?.edit;
  if (edit759) {
    const oracle759 = `import unittest, subject, math
from fractions import Fraction
class Oracle(unittest.TestCase):
    def test_exact_ieee754(self):
        got = subject.quantiles([-6e307, 6e307], n=4)
        expected = [float(Fraction(-6e307) * 3 / 2), 0.0, float(Fraction(6e307) * 3 / 2)]
        self.assertEqual(got, expected)
        self.assertTrue(all(math.isclose(a, b, rel_tol=1e-15, abs_tol=0.0) for a, b in zip(got, [-9e307, 0.0, 9e307])))
        self.assertEqual(subject.quantiles([1, 2, 3, 4], n=4), [1.25, 2.5, 3.75])
`;
    const res759 = run(
      [{ path: 'subject.py', text: src759, test: false }, { path: 'test_cases.py', text: oracle759, test: true }],
      null,
      { target: 'subject.py', lo: f759.lo, hi: f759.hi, edit: edit759 }
    );
    assert.equal(res759.failed, 0, res759.first);
    console.log('\n#158759 EXACT IEEE-754 ORACLE: PASSED (1 ULP difference vs decimal literal -9e307; strict fixture remains unresolved)');
  }

  fs.writeFileSync('../v4-offline-results.json', JSON.stringify({
    note: 'v4 working copy (separate from frozen v3 snapshot). Strict fixture count does NOT change #158759.',
    elapsedSeconds: Number(elapsed),
    results: records,
  }, null, 2));
})().catch(e => { console.error(e.stack || e); process.exitCode = 1; }).finally(() => dom.window.close());
