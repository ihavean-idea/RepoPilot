// Post-run review of the first v5 report only. Do not load this in search.
// From web-demo: node review-v5.cjs. Use only the reviewed fixtures and report.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {loadPyodide} = require('pyodide');
const read = path => fs.readFileSync(__dirname + '/' + path, 'utf8');
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const cases = read('v5-cases.json');
const raw = read('../benchmarks/v5-run-01.json');
assert.equal(sha(raw), '8baaafdf9694ed0fec1182bbb38afcd75e0aa111508c8d76f7bb1e0ff7b051bc');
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

async function main() {
  const py = await loadPyodide();
  assert.equal(py.version, report.pyodide);
  const winners = report.results.filter(row => row.status === 'passed');
  assert.equal(winners.length, Object.keys(checks).length);
  for (const row of winners) {
    const fixture = JSON.parse(cases).find(c => c.id === row.id);
    const {start, end, expression} = row.trials.at(-1).edit;
    const patched = fixture.source.slice(0, start) + '(' + expression + ')' + fixture.source.slice(end);
    const probes = checks[row.id.split('#')[1]];
    assert(probes);
    py.globals.set('candidate', patched);
    py.globals.set('reference', fixture.reference);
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
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
