// Post-run review of the archived v5 reports. Do not load this in search.
// From web-demo: node review-v5.cjs [01|02|03]. Use only the reviewed fixtures and report.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {loadPyodide} = require('pyodide');
const read = path => fs.readFileSync(__dirname + '/' + path, 'utf8');
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const cases = read('v5-cases.json');
const run = process.argv[2] || '01';
const hashes = {
  '03': '711ec7791fdef816a879331cdc2247725bf09388ab2c2c1818a033d3f1d5c29e',
  '01': '8baaafdf9694ed0fec1182bbb38afcd75e0aa111508c8d76f7bb1e0ff7b051bc',
  '02': '256243431538675c0fba379dbc958d4f9d2a0129b45358bee1debcf15336124c',
};
assert(Object.hasOwn(hashes, run));
const raw = read('../benchmarks/v5-run-' + run + '.json');
assert.equal(sha(raw), hashes[run]);
const report = JSON.parse(raw);
assert.equal(sha(cases), report.digest);

const checks = {
  130959: `
for text in [' 400', '+400', '12_3', '4 ']:
    try:
        micros(text)
    except ValueError:
        continue
    raise AssertionError('accepted ' + repr(text))
assert micros('0001') == 100
`,
  101360: `
assert match('C:/docs/a.py', 'C:/docs/*.py'), 'exact drive rejected'
assert match('D:/docs/a.py', '*:/docs/*.py')
assert not match('C:/docs/a.py', 'D:/docs/*.py')
`,
  159304: `
first, second = EmailMessage(), EmailMessage()
first['Content-Disposition'] = 'attachment'
group = multipart([first, second])
assert find(group, multipart('bad payload')) == []
assert find(group, group) == [second]
assert find(group, multipart([])) == []
`,
  163819: `
a, b = float('nan'), float('nan')
assert counts([a, b, [], b, a], b) == 2
assert counts([[1], [1], []], [1]) == 2
assert counts([0, False, 1], False) == 2
`
};

if (run !== '01') {
  checks[95087] = `
for zone in ('UTC', '', '1984'):
    assert year_token(',', zone) is None
    assert year_token('', zone) is None
    assert year_token('7,', zone) == '7'
    assert year_token('2026', zone) == '2026'
    assert year_token('GMT,', zone) == zone
`;
  checks[130941] = `
values = dict(a='hello', b=None, c='$a!', d='', e='None')
assert expand(['b', 'a', 'b', 'd', 'e', 'c', 'b'], values) == 'helloNonehello!'
assert expand(['b', 'b'], values) == ''
assert expand([], values) == ''
try:
    expand(['b', 'absent'], values)
except KeyError:
    pass
else:
    raise AssertionError('missing option must raise')
`;
}

async function main() {
  const py = await loadPyodide();
  assert.equal(py.version, report.pyodide);
  const winners = report.results.filter(row => row.status === 'passed');
  const additions = run === '03' ? [93156,114709,161966,86165] : [];
  if (additions.length) {
    const previous = read('../benchmarks/v5-run-02.json');
    assert.equal(sha(previous),hashes['02']);
    const before = JSON.parse(previous).results;
    assert.deepEqual(report.results.map(r=>r.id),before.map(r=>r.id));
    for (const [i,row] of report.results.entries()) {
      if (additions.includes(Number(row.id.split('#')[1]))) {
        assert.equal(before[i].status,'unresolved');
        assert.equal(row.status,'passed');
        assert(row.trials.at(-1).edit.block);
      } else assert.deepEqual(row,before[i]);
    }
    const probes = read('model-probes.py');
    assert.equal(sha(probes),'bb4b4436fd25dcc026fdf89597e7eb8e80e0be5b366447cbbbbb646716378589');
    py.runPython(probes);
  }
  assert.equal(winners.length, Object.keys(checks).length + additions.length);
  const reviewed = [], withheld = [], equivalent = [];
  for (const row of winners) {
    const fixture = JSON.parse(cases).find(c => c.id === row.id);
    const {start, end, expression, block} = row.trials.at(-1).edit;
    assert(typeof block === 'string' || typeof expression === 'string');
    const replacement = block ?? '(' + expression + ')';
    const patched = fixture.source.slice(0, start) + replacement + fixture.source.slice(end);
    const issue = Number(row.id.split('#')[1]);
    py.globals.set('candidate', patched);
    py.globals.set('reference', fixture.reference);
    if (additions.includes(issue)) {
      py.globals.set('issue',issue);
      py.globals.set('original',fixture.source);
      const [count, same] = JSON.parse(py.runPython(`
import ast, json
expected = list(observations(issue, reference))
actual = list(observations(issue, candidate))
assert expected and expected != list(observations(issue, original))
assert actual == expected, (issue, actual, expected)
json.dumps([len(expected), ast.dump(ast.parse(candidate)) == ast.dump(ast.parse(reference))])
`));
      console.log(row.id, count, 'probes passed, reference AST match:', same);
      (same ? reviewed : equivalent).push(row.id);
      continue;
    }
    const probes = checks[issue];
    assert(probes);
    py.globals.set('probes', probes);
    const result = py.runPython(`
import ast
exec(reference + '\\n' + probes, {})
same = ast.dump(ast.parse(candidate)) == ast.dump(ast.parse(reference))
try:
    exec(candidate + '\\n' + probes, {})
except Exception as error:
    verdict = 'counterexample: ' + str(error)
else:
    verdict = 'extra checks passed'
f'{verdict}, reference AST match={same}'
`);
    console.log(row.id, result);
    if (result === 'extra checks passed, reference AST match=True') reviewed.push(row.id);
    else withheld.push(row.id);
  }
  assert.deepEqual(withheld.sort(), ['python/cpython#101360', 'python/cpython#130959']);
  assert.equal(reviewed.length, {'01':2,'02':4,'03':6}[run]);
  if (run === '03') {
    assert.deepEqual(equivalent.sort(),['python/cpython#161966','python/cpython#86165']);
    console.log('Additional checks passed:', reviewed.length + equivalent.length, '/', report.total);
  }
  console.log('Reference matches passing additional checks:', reviewed.length, '/', report.total);
  console.log('Withheld:', withheld.join(', '));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
