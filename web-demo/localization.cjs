// Independent development checks. Run from dist, without the v5 benchmark.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({});
for (const file of ['project.js', 'syntax.js', 'hybrid.js']) {
  vm.runInContext(fs.readFileSync(file, 'utf8'), context);
}
const {projectSuite, syntaxRepair, hybridRepair} = vm.runInContext(
  '({projectSuite, syntaxRepair, hybridRepair})', context
);

async function main() {
  const py = await require('pyodide').loadPyodide();

  function start(src, assertions) {
    const tests = 'import unittest, subject as s\nclass Checks(unittest.TestCase):\n' +
      assertions.map((line, i) => '    def test_' + i + '(self):\n        ' + line + '\n').join('');
    function run(edit) {
      py.runPython("import sys,os,shutil;os.chdir('/tmp');shutil.rmtree('/tmp/workspace',ignore_errors=True);sys.modules.pop('subject',None)");
      py.globals.set('payload', JSON.stringify([
        {path:'subject.py', text:src, test:false},
        {path:'test_checks.py', text:tests, test:true}
      ]));
      py.globals.set('options', JSON.stringify({target:'subject.py', lo:1, hi:src.split('\n').length, edit}));
      const result = JSON.parse(py.runPython(projectSuite));
      if (result.problem) throw Error(result.problem);
      return result;
    }
    const base = run();
    const ctx = syntaxRepair.setup(base, src, 0, src.length);
    async function search() {
      const result = await hybridRepair.search({ctx, src, base, ask:null, test:run,
        task:{}, signal:new AbortController().signal, progress() {}});
      assert(result.trials.length <= 8);
      return result;
    }
    return {ctx, base, search, run};
  }

  async function expectRepair(src, assertions, expected) {
    const job = start(src, assertions);
    assert(job.base.failed > 0 && job.base.failed < job.base.total);
    const {winner, trials} = await job.search();
    assert(winner, JSON.stringify(trials));
    assert.equal(winner.edit.expression, expected);
    assert.equal(winner.origin, 'Rule search');
    assert.equal(job.run(winner.edit).failed, 0);
    return job;
  }

  // Repeat a failing-only line in a loop. Count each test only once, even
  // when that line has fallen out of the last eight trace events.
  const ranked = await expectRepair(`def balance(x, cost):
    if cost:
        for i in range(12):
            due = x + cost
    else:
        due = x
    for i in range(10):
        marker = i
    return due
`, [
    'self.assertEqual(s.balance(20, 3), 17)',
    'self.assertEqual(s.balance(20, 0), 20)',
    'self.assertEqual(s.balance(2, 3), -1)',
  ], 'x - cost');
  assert(!ranked.ctx.trace.some(row => row[0] === 4));
  const top = ranked.ctx.sites[0];
  assert.equal(top.line, 4);
  assert.equal(top.score, 1);
  assert.equal(top.failing, 2);
  assert.equal(top.passing, 0);
  const shared = ranked.ctx.sites.find(s => s.line === 9);
  assert.equal(shared.passing, 1);
  assert(Math.abs(shared.score - 2 / Math.sqrt(6)) < 1e-8);
  assert(!ranked.ctx.sites.find(s => s.line === 6).alternatives);
  assert.throws(() => ranked.run({start:0,end:2,expression:'True'}), /Invalid AST edit/);

  const error = await expectRepair(`def quote(price, coupon):
    if price == 0:
        return 0
    return price / coupon
`, [
    'self.assertEqual(s.quote(7, 0), 0)',
    'self.assertEqual(s.quote(0, 5), 0)',
    'self.assertEqual(s.quote(4, 1), 4)',
  ], 'price * coupon');
  assert.equal(error.ctx.sites[0].exception, 1);

  await expectRepair(`def access(member, invited):
    return member and invited
`, [
    'self.assertTrue(s.access(False, True))',
    'self.assertFalse(s.access(False, False))',
    'self.assertTrue(s.access(True, True))',
  ], 'member or invited');

  await expectRepair(`def prefix(text, final):
    return text[:final]
`, [
    'self.assertEqual(s.prefix("abc", 1), "ab")',
    'self.assertEqual(s.prefix("x", 1), "x")',
    'self.assertEqual(s.prefix("xyz", 0), "x")',
  ], 'text[:final + 1]');

  await expectRepair(`from types import SimpleNamespace as Box
def label(current, target):
    return current.name
`, [
    'self.assertEqual(s.label(s.Box(name="a"), s.Box(name="b")), "b")',
    'self.assertEqual(s.label(s.Box(name="a"), s.Box(name="a")), "a")',
  ], 'target.name');

  await expectRepair(`class Proxy:
    def __eq__(self, other):
        return False

def same(a, b):
    return a == b

token = Proxy()
`, [
    'self.assertTrue(s.same(s.token, s.token))',
    'self.assertTrue(s.same([2], [2]))',
    'self.assertFalse(s.same(s.token, s.Proxy()))',
  ], 'a is b or a == b');

  async function expectBlock(src, assertions, pattern) {
    const job = start(src, assertions);
    const {winner} = await job.search();
    assert(winner, 'missing block repair for '+src);
    const edit = winner.edit;
    assert.match(edit.block, pattern);
    assert.equal(winner.next, src.slice(0,edit.start)+edit.block+src.slice(edit.end));
    assert.equal(job.run(edit).failed, 0);
    assert.equal(start(winner.next, assertions).base.failed, 0);
    assert.throws(()=>job.run({...edit, block:edit.block+'\\npass'}), /Unrecognized statement edit/);
    assert.throws(()=>job.run({...edit, start:edit.start+1}), /Unrecognized statement edit/);
    assert.throws(()=>job.run({pair:[edit,edit]}), /overlapping/);
    const partial = syntaxRepair.setup(job.base,src,0,edit.end-1);
    assert(!hybridRepair.menu(partial,src).some(c=>c.block && c.block.end===edit.end));
    const good = job.run(edit);
    assert(!syntaxRepair.passed(job.base,{...good,executed:good.ids.map(()=>good.ids[0])}));
    assert(!syntaxRepair.passed(job.base,{...good,executed:undefined}));
    assert(!syntaxRepair.passed(job.base,{...good,skipped:1}));
  }

  await expectBlock(`# title 🍀
def first(rows):
    if not rows:
        raise ValueError('no rows')
    rows = list(rows)
    return rows[0]
`, [
    'self.assertRaises(ValueError, s.first, iter([]))',
    'self.assertEqual(s.first(iter([7, 8])), 7)',
    'self.assertRaises(ValueError, s.first, [])',
  ], /rows = list\(rows\)\n    if not rows/);

  await expectBlock(`def initials(word):
    if not word:
        return None
    if word.startswith('@'):
        word = word[1:]
    return word[0]
`.replaceAll('\n','\r\n'), [
    'self.assertIsNone(s.initials("@"))',
    'self.assertEqual(s.initials("@Sam"), "S")',
    'self.assertIsNone(s.initials(""))',
    'self.assertEqual(s.initials("Rio"), "R")',
  ], /if not word:\r\n +return None/);

  await expectBlock(`def titles(rows):
    output = []
    for row in rows:
        title = row.upper()
        output.append(title)
    return output
`, [
    'self.assertEqual(s.titles(["x", None, "y"]), ["X", "Y"])',
    'self.assertEqual(s.titles([""]), [""])',
    'self.assertEqual(s.titles([]), [])',
  ], /if row is None:\n +continue/);

  await expectBlock(`def top(items):
    if not items:
        raise ValueError("empty")
    items = list(map(int, items))
    return items[0]
`, [
    'self.assertRaises(ValueError, s.top, iter([]))',
    'self.assertEqual(s.top(iter(["0","9"])), 0)',
    'self.assertRaises(ValueError, s.top, [])',
  ], /items = list\(map\(int, items\)\)\n    if not items/);

  await expectBlock(`# 🍃
def trim(rows, position):
    length = len(rows) - 1
    if position >= length or position < -length:
        raise IndexError(position)
    return rows[:-position - 1]
`.replaceAll('\n','\r\n'), [
    'self.assertEqual(s.trim("wxyz", -1), "w")',
    'self.assertEqual(s.trim("wxyz", -3), "wxy")',
    'self.assertEqual(s.trim("wxyz", 1), "wx")',
    'self.assertRaises(IndexError, s.trim, "wxyz", -4)',
    'self.assertRaises(IndexError, s.trim, "wxyz", 3)',
  ], /if position < 0:\r\n +position \+= length/);

  await expectBlock(`def consumed(data):
    for pos, item in enumerate(data):
        if item == "stop":
            return pos
    return pos + 1
`, [
    'self.assertEqual(s.consumed(iter([])), 0)',
    'self.assertEqual(s.consumed(["a", "b"]), 2)',
    'self.assertEqual(s.consumed(["stop"]), 0)',
  ], /pos = -1\n    for pos/);

  await expectBlock(`from types import SimpleNamespace as Box
def limit(record, default):
    try:
        value = record.max_items
    except AttributeError:
        value = default
    return value + 1
`, [
    'self.assertEqual(s.limit(s.Box(max_items=None), 10), 11)',
    'self.assertEqual(s.limit(s.Box(max_items=0), 10), 1)',
    'self.assertEqual(s.limit(s.Box(), 10), 11)',
    'self.assertEqual(s.limit(s.Box(max_items=4), 10), 5)',
  ], /else:\n +if value is None:\n +value = default/);

  function noBlock(source, check) {
    const job = start(source, [check]);
    assert.equal(job.base.failed, 1);
    assert(!hybridRepair.menu(job.ctx,source).some(c=>c.block), source);
  }
  noBlock(`def count(data):
    for i, item in enumerate(data, 1):
        pass
    return i + 1
`, 'self.assertEqual(s.count([]), 1)');
  noBlock(`def count(data):
    for i, item in enumerate(data):
        pass
    return i + 1
`, 'self.assertEqual(s.count(["a"]), 2)');
  noBlock(`def load(data):
    try:
        result = data.key
    except Exception:
        result = 0
    return result
`, 'self.assertEqual(s.load(None), 1)');
  noBlock(`def trim(rows, pos):
    size = len(rows)
    if pos >= size or pos < -size:
        raise IndexError
    return rows[pos:]
`, 'self.assertEqual(s.trim("xyz", -1), "x")');
  noBlock(`def top(items, other):
    if not items:
        raise ValueError
    items = tuple(map(int, other))
    return items[0]
`, 'self.assertRaises(ValueError, s.top, iter([]), [])');
  console.log('Mapped inputs, bounded indices, empty loops and None fallbacks passed');

  const controls = start(`def fee(values):
    if not values:
        raise ValueError('bad input')
    values = list(values)
    return values[0]
`, [
    'self.assertRaises(ValueError, s.fee, iter([]))',
    'self.assertRaises(ValueError, s.fee, None)',
    'self.assertEqual(s.fee([4]), 4)',
  ]);
  const rejected = await controls.search();
  assert(!rejected.winner);
  assert(rejected.trials.some(t=>t.edit?.block && t.outcome.includes('failed')));
  console.log('Structured edits, scope, inventory, preview and control regressions passed');

  const unsolved = start(`def value(x):
    return x + 2
`, ['self.assertEqual(s.value(5), 15)', 'self.assertEqual(s.value(0), 2)']);
  assert(!(await unsolved.search()).winner);
  console.log('Coverage ranking, trace truncation, exception priority, AST edits and rejection passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
