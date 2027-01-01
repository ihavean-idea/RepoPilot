// Paired offline evaluation. Only run the pinned QuixBugs checkout.
// Run from web-demo with node quixbugs.cjs /path/to/QuixBugs
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {loadPyodide} = require('pyodide');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const revision = '4257f44b0ff1181dedaedee6a447e133219fcebf';
const digest = '4f3235f47267b65dc7dd48b6874defdc62130aa04b97e9748c7ef8a999260a65';
const programs = [
  'bitcount',
  'breadth_first_search',
  'bucketsort',
  'depth_first_search',
  'detect_cycle',
  'find_first_in_sorted',
  'find_in_sorted',
  'flatten',
  'gcd',
  'get_factors',
  'hanoi',
  'is_valid_parenthesization',
  'kheapsort',
  'knapsack',
  'kth',
  'lcs_length',
  'levenshtein',
  'lis',
  'longest_common_subsequence',
  'max_sublist_sum',
  'mergesort',
  'minimum_spanning_tree',
  'next_palindrome',
  'next_permutation',
  'pascal',
  'possible_change',
  'powerset',
  'quicksort',
  'reverse_linked_list',
  'rpn_eval',
  'shortest_path_length',
  'shortest_path_lengths',
  'shortest_paths',
  'shunting_yard',
  'sieve',
  'sqrt',
  'subsequences',
  'to_base',
  'topological_ordering',
  'wrap'
];
const graph = new Set(["breadth_first_search","depth_first_search","detect_cycle","minimum_spanning_tree","reverse_linked_list","shortest_path_length","shortest_path_lengths","shortest_paths","topological_ordering"]);
const limit = 25000;
const engines = {
  'v5.1': ['archive/project-v5.1.js','eb4d71c34278073257e9c653bd5cbe54fac9a51813e1d39cc18a779b3c194de9'],
  'v5.2': ['dist/project.js','bea5e17fc0aa8351de1cab630f0cbcb3c342f6b26106adc2d77bfbabcad2c11e']
};

function inputs(root) {
  assert(root, 'Pass a checkout of jkoppel/QuixBugs at '+revision);
  const files = programs.flatMap(n => [
    'python_programs/'+n+'.py', 'correct_python_programs/'+n+'.py',
    'python_testcases/test_'+n+'.py', ...(graph.has(n)?[]:['json_testcases/'+n+'.json'])
  ]);
  files.push('python_testcases/node.py','LICENSE');
  const raw = Object.fromEntries(files.map(p=>[p,fs.readFileSync(path.join(root,p),'utf8')]));
  assert.equal(hash(JSON.stringify(raw)), digest, 'Wrong or modified QuixBugs checkout');
  return raw;
}

function engine(tag) {
  const ctx = vm.createContext({});
  for (const [name, pin] of [engines[tag],
    ['dist/syntax.js','586cd496789a3f40f18fdf4ab8d753bb0d1d6dd372b0774054518a34ae19c61e'],
    ['dist/hybrid.js','b1b1d9e475a1eac2733f377eae0a3f62193856563773f42fda192d0c75b0610f']]) {
    const source = read(name);
    assert.equal(hash(source),pin,name);
    vm.runInContext(source,ctx);
  }
  return vm.runInContext('({projectSuite,syntaxRepair,hybridRepair})',ctx);
}

// Adapt the upstream pytest functions to unittest without changing subject.py.
// JSON rows use one-based numbers. Keep upstream's two default skips out of
// discovery. Apply any extra reference exclusions identically to both engines.
const adapter = String.raw`
import json, math, sys, unittest
class pytest:
    run_slow = False
    class approx:
        def __init__(self, value, *, abs):
            self.expected, self.tolerance = value, abs
        def __eq__(self, value):
            return math.isclose(value, self.expected, rel_tol=0, abs_tol=self.tolerance)

def load_json_testcases(_):
    return [json.loads(row) for row in rows.splitlines()]

__TEST_BODY__

class Cases(unittest.TestCase):
    pass

def register(index, fn, args):
    if index in excluded:
        return
    def check(self):
        previous = sys.gettrace()
        count = 0
        def trace(frame, event, arg):
            nonlocal count
            if frame.f_code.co_filename not in (subject.__file__, __file__):
                return None
            if event == "line":
                count += 1
                if count > budget:
                    timed_out.append(index)
                    raise TimeoutError("QuixBugs line budget exceeded")
            if previous:
                previous(frame, event, arg)
            return trace
        try:
            sys.settrace(trace)
            fn(*args)
        finally:
            sys.settrace(previous)
    setattr(Cases, f"test_{index:03d}", check)

if rows:
    for i, args in enumerate(testdata, 1):
        register(i, test_function, args)
else:
    for i, fn in enumerate([v for k, v in globals().items() if k.startswith("test") and callable(v)], 1):
        register(i, fn, ())
`;

function testFile(raw, n, excluded) {
  const rows = raw['json_testcases/'+n+'.json'] || '';
  const body = raw['python_testcases/test_'+n+'.py']
    .replace('import pytest','import subject')
    .replace('from load_testdata import load_json_testcases','')
    .replace(/if pytest\.use_correct:[\s\S]*?else:\n    from python_programs\.\w+ import \w+/, n+' = subject.'+n)
    .replace(/^@pytest\.mark\.parametrize.*$/m,'');
  assert(!body.includes('python_programs.') && !body.includes('@pytest'));
  return 'rows = '+JSON.stringify(rows)+'\nexcluded = '+JSON.stringify(excluded)+
    '\nbudget = '+limit+'\ntimed_out = []\n'+
    adapter.replace('__TEST_BODY__',()=>body+(rows?'\ntest_function = test_'+n+'\n':''));
}

function execute(py, suite, source, tests, node, options) {
  py.runPython("import sys,os,shutil;os.chdir('/tmp');shutil.rmtree('/tmp/workspace',ignore_errors=True);sys.path[:]=[p for p in sys.path if not p.startswith('/tmp/workspace')];[sys.modules.pop(k,None) for k in ('subject','node','rp_test_0')]");
  py.globals.set('payload',JSON.stringify([
    {path:'subject.py',test:false,text:source},
    {path:'node.py',test:false,text:node},
    {path:'test_cases.py',test:true,text:tests}
  ]));
  py.globals.set('options',JSON.stringify(options));
  const result = JSON.parse(py.runPython(suite));
  if (result.problem) throw Error(result.problem);
  result.limits = JSON.parse(py.runPython("json.dumps(sys.modules['rp_test_0'].timed_out)"));
  assert.deepEqual(result.ids,result.executed);
  assert.equal(result.total,result.ids.length);
  assert.equal(result.skipped,0);
  assert(result.limits.length<=result.failed);
  return result;
}

function validate(py, suite, raw, n) {
  const reference = raw['correct_python_programs/'+n+'.py'];
  const skipped = n==='knapsack'?[10]:n==='levenshtein'?[4]:[];
  const run = exclude => execute(py,suite,reference,testFile(raw,n,exclude),raw['python_testcases/node.py'],null);
  const initial = run(skipped);
  assert.equal(initial.failed,initial.limits.length,n+' reference failed: '+initial.first);
  const excluded = [...skipped,...initial.limits];
  const fixed = initial.limits.length ? run(excluded) : initial;
  assert.equal(fixed.failed,0,n+' reference failed: '+fixed.first);
  assert(fixed.total>0 && fixed.total+initial.limits.length===initial.total);
  return {name:n,skipped,referenceLimits:initial.limits,tests:fixed.total,ids:fixed.ids};
}

async function evaluate(py, api, raw, fixture) {
  const {name:n,skipped,referenceLimits,ids} = fixture;
  const src = raw['python_programs/'+n+'.py'];
  const tests = testFile(raw,n,[...skipped,...referenceLimits]);
  const run = edit => {
    const r = execute(py,api.projectSuite,src,tests,raw['python_testcases/node.py'],
      {target:'subject.py',lo:1,hi:src.split('\n').length,edit});
    assert.deepEqual(r.ids,ids);
    return r;
  };
  const base = run();
  const result = {failed:base.failed,limits:base.limits,status:'already passing',trials:[]};
  if(!base.failed) return result;
  result.status = 'unresolved';
  if(!base.sites.length) return result;
  const ctx = api.syntaxRepair.setup(base,src,0,src.length);
  const runs = [];
  const test = edit => {
    const r = run(edit);
    runs.push({failed:r.failed,limits:r.limits});
    return r;
  };
  const {winner,trials} = await api.hybridRepair.search({ctx,src,task:{},base,test,ask:null,
    signal:new AbortController().signal,progress(){}});
  assert(trials.length<=8);
  result.trials = trials.map(t=>({
    edit:t.edit,reason:t.reason,...(t.edit && !t.outcome.startsWith('Invalid AST edit') ?
      runs.shift() : {rejection:t.outcome})
  }));
  assert.equal(runs.length,0);
  if (winner) {
    assert(api.syntaxRepair.passed(base,run(winner.edit)));
    result.status = 'passed';
    // Only after a patch wins, compare its parsed tree to the upstream fix.
    py.globals.set('candidate',winner.next);
    py.globals.set('reference',raw['correct_python_programs/'+n+'.py']);
    result.astMatch = py.runPython('ast.dump(ast.parse(candidate)) == ast.dump(ast.parse(reference))');
  }
  return result;
}

async function main() {
  const raw = inputs(process.argv[2]);
  const py = await loadPyodide();
  assert.equal(py.version,'0.27.7');
  const apis = Object.fromEntries(Object.keys(engines).map(k=>[k,engine(k)]));
  const fixtures = programs.map(n=>validate(py,apis['v5.2'].projectSuite,raw,n));
  const inventory = JSON.stringify(fixtures.map(({ids,...f})=>f),null,2)+'\n';
  assert.equal(hash(inventory),'a045e31f9f2171e0d4cead8398df85bb26a7c767c2b0c2c715219e5ff472e31c');
  console.error('Validated references:',fixtures.length,fixtures.reduce((sum,f)=>sum+f.tests,0),'tests');
  if(process.argv.includes('--validate')) return process.stdout.write(inventory);
  const results = [];
  for(const fixture of fixtures) {
    const {ids,...record} = fixture;
    for (const [tag,api] of Object.entries(apis)) record[tag] = await evaluate(py,api,raw,fixture);
    assert.equal(record['v5.1'].failed,record['v5.2'].failed);
    assert.deepEqual(record['v5.1'].limits,record['v5.2'].limits);
    results.push(record);
    console.error(record.name,record['v5.1'].status,record['v5.2'].status);
  }
  console.log(JSON.stringify({revision,digest,limit,pyodide:py.version,engines,results},null,2));
}
module.exports = {inputs, engine, testFile, execute, validate, evaluate, revision, digest, limit};
if (require.main === module) main().catch(error=>{console.error(error.stack);process.exitCode=1});
