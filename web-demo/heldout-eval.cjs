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

const heldout = [
  {
    id: 'H01', group: 'variant', module: 'statistics', lo: 217, hi: 246,
    desc: 'stdev([-1e160, 1e160], xbar=0.0) — sibling caller of _ss',
    tests: `import unittest, subject, math
class T(unittest.TestCase):
    def test_00(self):
        self.assertAlmostEqual(subject.stdev([-1e160, 1e160], xbar=0.0), math.sqrt(2) * 1e160, places=0)
    def test_01_control(self):
        self.assertAlmostEqual(subject.stdev([1.0, 2.0, 3.0], xbar=2.0), 1.0)
`,
  },
  {
    id: 'H02', group: 'variant', module: 'statistics', lo: 217, hi: 246,
    desc: 'pvariance([-1e160, 1e160], mu=0.0) — sibling caller of _ss',
    tests: `import unittest, subject, math
class T(unittest.TestCase):
    def test_00(self):
        self.assertTrue(math.isclose(float(subject.pvariance([-1e160, 1e160], mu=0.0)), float('inf')) is False)
    def test_01_control(self):
        self.assertAlmostEqual(subject.pvariance([1.0, 2.0, 3.0], mu=2.0), 2/3)
`,
  },
  {
    id: 'H03', group: 'variant', module: 'statistics', lo: 545, hi: 598,
    desc: 'harmonic_mean([1e-320, 2e-320], weights=[1, 2]) — weighted subnormals',
    tests: `import unittest, subject, math
from fractions import Fraction
class T(unittest.TestCase):
    def test_00(self):
        expected = float(Fraction(3) / (Fraction(1) / Fraction(1e-320) + Fraction(2) / Fraction(2e-320)))
        self.assertEqual(subject.harmonic_mean([1e-320, 2e-320], weights=[1, 2]), expected)
    def test_01_control(self):
        self.assertAlmostEqual(subject.harmonic_mean([40, 60], weights=[5, 30]), 56.0)
`,
  },
  {
    id: 'H04', group: 'variant', module: 'statistics', lo: 825, hi: 865,
    desc: 'quantiles([-6e307, 6e307], n=4, method="inclusive") — inclusive branch',
    tests: `import unittest, subject
from fractions import Fraction
class T(unittest.TestCase):
    def test_00(self):
        a, b = Fraction(-6e307), Fraction(6e307)
        expected = [float((a * 3 + b * 1) / 4), 0.0, float((a * 1 + b * 3) / 4)]
        self.assertEqual(subject.quantiles([-6e307, 6e307], n=4, method='inclusive'), expected)
    def test_01_control(self):
        self.assertEqual(subject.quantiles([1, 2, 3, 4], n=4, method='inclusive'), [1.75, 2.5, 3.25])
`,
  },
  {
    id: 'H05', group: 'variant', module: 'posixpath', lo: 429, hi: 460,
    desc: 'realpath(b"//srv/a/../b") == b"//srv/b" — bytes + parent traversal',
    tests: `import unittest, subject
if not hasattr(subject, 'ALLOW_MISSING'):
    subject.ALLOW_MISSING = object()
class T(unittest.TestCase):
    def test_00(self):
        self.assertEqual(subject.realpath(b'//srv/a/../b'), b'//srv/b')
    def test_01_control_triple(self):
        self.assertEqual(subject.realpath(b'///a/b'), b'/a/b')
    def test_02_control_single(self):
        self.assertEqual(subject.realpath(b'/a/b'), b'/a/b')
`,
  },
  {
    id: 'H06', group: 'variant', module: 'textwrap', lo: 238, hi: 339,
    desc: 'wrap("one two three \\"abcdefghijklmnopqrstuv\\"", 13) — exact boundary',
    tests: `import unittest, subject
class T(unittest.TestCase):
    def test_00(self):
        self.assertEqual(subject.wrap('one two three "abcdefghijklmnopqrstuv"', 13), ['one two three', '"abcdefghijkl', 'mnopqrstuv"'])
    def test_01_control(self):
        self.assertEqual(subject.wrap('one two three', 13), ['one two three'])
`,
  },
  {
    id: 'H07', group: 'unseen', module: 'statistics', lo: 526, hi: 544,
    desc: 'geometric_mean([1e-320, 1e-320]) — unseen function',
    tests: `import unittest, subject, math
class T(unittest.TestCase):
    def test_00(self):
        self.assertTrue(math.isclose(subject.geometric_mean([1e-320, 1e-320]), 1e-320, rel_tol=1e-9))
    def test_01_control(self):
        self.assertAlmostEqual(subject.geometric_mean([4, 9]), 6.0)
`,
  },
  {
    id: 'H08', group: 'unseen', module: 'statistics', lo: 601, hi: 624,
    desc: 'median([-1.5e308, -1.5e308]) — negative overflow variant',
    tests: `import unittest, subject
class T(unittest.TestCase):
    def test_00(self):
        self.assertEqual(subject.median([-1.5e308, -1.5e308]), -1.5e308)
    def test_01_control(self):
        self.assertEqual(subject.median([1.0, 3.0]), 2.0)
`,
  },
  {
    id: 'H09', group: 'unseen', module: 'posixpath', lo: 374, hi: 404,
    desc: 'normpath("//a/b/../c") — unseen function',
    tests: `import unittest, subject
class T(unittest.TestCase):
    def test_00(self):
        self.assertEqual(subject.normpath('//a/b/../c'), '//a/c')
    def test_01_control(self):
        self.assertEqual(subject.normpath('///a/b'), '/a/b')
`,
  },
  {
    id: 'H10', group: 'unseen', module: 'statistics', lo: 874, hi: 917,
    desc: 'variance([-1e200, 1e200]) — unseen large-float variance',
    tests: `import unittest, subject, math
class T(unittest.TestCase):
    def test_00(self):
        self.assertTrue(math.isclose(subject.variance([-1e200, 1e200]), 2e400 if False else float('inf')))
    def test_01_control(self):
        self.assertAlmostEqual(subject.variance([1.0, 2.0, 3.0]), 1.0)
`,
  },
];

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

  const hashes = {
    'hybrid.js': sha256('hybrid.js'),
    'syntax.js': sha256('syntax.js'),
    'routing.js': sha256('routing.js'),
  };

  console.log('=== FROZEN V4 RULE HASHES ===');
  console.log(JSON.stringify(hashes, null, 2));

  const results = [];
  for (const h of heldout) {
    const src = study.modules[h.module];
    const lines = src.split('\n');
    const loOff = lines.slice(0, h.lo - 1).join('\n').length + 1;
    const hiOff = lines.slice(0, h.hi).join('\n').length;
    const files = [{ path: 'subject.py', text: src, test: false }, { path: 'test_cases.py', text: h.tests, test: true }];
    const base = run(files, null, { target: 'subject.py', lo: h.lo, hi: h.hi });
    if (base.failed === 0) {
      console.log(`${h.id} [${h.group}] ALREADY PASSING | ${h.desc}`);
      results.push({ id: h.id, group: h.group, status: 'already passing', desc: h.desc, trials: 0 });
      continue;
    }
    const ctxS = syntaxRepair.setup(base, src, loOff, hiOff);
    const ans = await hybridRepair.search({
      ctx: ctxS,
      src,
      task: { issue: h.desc, source: src.slice(loOff, hiOff) },
      base,
      signal: new AbortController().signal,
      ask: null,
      progress() {},
      test: edit => run(files, null, { target: 'subject.py', lo: h.lo, hi: h.hi, edit }),
    });
    const status = ans.winner ? 'passed' : 'unresolved';
    console.log(`${h.id} [${h.group}] ${status.toUpperCase().padEnd(11)} | trials=${ans.trials.length} | ${h.desc}`);
    results.push({
      id: h.id,
      group: h.group,
      status,
      desc: h.desc,
      baselineFailed: base.failed,
      totalTests: base.total,
      trials: ans.trials.length,
      origin: ans.winner?.origin || null,
      reason: ans.winner?.reason || null,
    });
  }

  const repro = results.filter(r => r.status !== 'already passing');
  const passed = repro.filter(r => r.status === 'passed');
  const vRepro = repro.filter(r => r.group === 'variant');
  const vPass = vRepro.filter(r => r.status === 'passed');
  const uRepro = repro.filter(r => r.group === 'unseen');
  const uPass = uRepro.filter(r => r.status === 'passed');
  console.log('\n=== HELD-OUT SUMMARY (SEPARATE FROM 20-CASE DEV SUITE) ===');
  console.log(`Total reproduced: ${repro.length} | Passed: ${passed.length} / ${repro.length}`);
  console.log(`  Generalization variants: ${vPass.length} / ${vRepro.length}`);
  console.log(`  Unseen functions/shapes: ${uPass.length} / ${uRepro.length}`);

  fs.writeFileSync('../v4-heldout-results.json', JSON.stringify({ hashes, results }, null, 2));
})().catch(e => { console.error(e.stack || e); process.exitCode = 1; }).finally(() => dom.window.close());
