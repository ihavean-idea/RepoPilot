// Local-only fallback experiment on the frozen v5 reductions. Run from web-demo.
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {loadPyodide} = require('pyodide');
const read = f => fs.readFileSync(path.resolve(__dirname, f), 'utf8');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const model = 'qwen2.5-coder:3b';
const baseURL = 'http://127.0.0.1:11434/api/';
const options = {seed:42, temperature:0, num_ctx:4096, num_predict:128};
const format = choices => ({type:'object', properties:{
  site:{type:'string',enum:choices}, expression:{type:'string'}
}, required:['site','expression'], additionalProperties:false});
// Keep historical model experiments on the verifier used to collect their replies.
function engine(name) {
  if (name === 'project.js') return read('archive/project-v5.1.js');
  const source = read('dist/'+name);
  // The UI is only checked for provenance, never executed by this runner.
  // Restore its old protocol labels before checking the archived byte digest.
  return name === 'workspace.js' ? source.replaceAll('v5.2','v5.1') : source;
}
const sandbox = vm.createContext({});
for (const name of ['project.js','syntax.js']) {
  vm.runInContext(engine(name), sandbox);
}
const {projectSuite, syntaxRepair} = vm.runInContext('({projectSuite,syntaxRepair})', sandbox);
const rulesText = read('../benchmarks/v5-run-02.json');
const rules = JSON.parse(rulesText);
const fixtures = read('v5-cases.json');
const cases = JSON.parse(fixtures);
const filename = path.resolve(process.argv[2] || 'v5-local.json');

function validateInputs(){
  assert.equal(hash(fixtures), read('v5-cases.json.sha256').trim());
  assert.equal(hash(fixtures), rules.digest);
  assert.equal(hash(rulesText),'256243431538675c0fba379dbc958d4f9d2a0129b45358bee1debcf15336124c');
  for (const [name,digest] of Object.entries(rules.engine)) assert.equal(hash(engine(name)),digest);
  assert.deepEqual(cases.map(c=>c.id), rules.results.map(r=>r.id));
}

async function api(route, body){
  const r = await fetch(baseURL+route, {method:body?'POST':'GET',redirect:'error',
    headers:{'Content-Type':'application/json'}, body:body?JSON.stringify(body):undefined,
    signal:AbortSignal.timeout(90000)});
  if(!r.ok) throw Error('Local Ollama HTTP '+r.status);
  const data = await r.json();
  if(data.error) throw Error(data.error);
  return data;
}

// Extra restrictions before the existing projectSuite verifier. These do not
// make Pyodide a sandbox. Use the pinned, reviewed fixture set only.
const restrict = `
import ast
def check_expression(text, source):
    try:
        node = ast.parse(text, mode='eval')
    except (SyntaxError, ValueError):
        return 'Invalid syntax'
    calls = {n.func.id for n in ast.walk(ast.parse(source))
             if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)}
    calls.update('abs all any bool bytes dict enumerate float frozenset getattr hasattr int isinstance issubclass len list map max min range repr reversed round set sorted str sum tuple type zip'.split())
    for n in ast.walk(node):
        if isinstance(n, (ast.NamedExpr, ast.Await, ast.Yield, ast.YieldFrom, ast.Lambda, ast.Pow, ast.LShift)):
            return 'Unsupported operation'
        if isinstance(n, ast.Name) and n.id.startswith('__'):
            return 'Unsupported name'
        if isinstance(n, ast.Attribute) and n.attr.startswith('__') and n.attr not in source:
            return 'Unsupported attribute'
        if isinstance(n, ast.Call):
            if isinstance(n.func, ast.Name) and n.func.id in calls:
                continue
            if isinstance(n.func, ast.Attribute) and ('.'+n.func.attr in source or n.func.attr in
                'strip lstrip rstrip startswith endswith split join replace isdigit isidentifier get lower upper'.split()):
                continue
            return 'Unsupported call'
    return ''
check_expression(expr, original)
`;

function run(py, {source,tests}, edit){
  py.runPython("import sys,os,shutil;os.chdir('/tmp');shutil.rmtree('/tmp/workspace',ignore_errors=True);sys.modules.pop('subject',None);sys.path[:]=[p for p in sys.path if not p.startswith('/tmp/workspace')]");
  py.globals.set('payload', JSON.stringify([{path:'subject.py',text:source,test:false},
    {path:'test_cases.py',text:tests,test:true}]));
  py.globals.set('options',JSON.stringify({target:'subject.py',lo:1,hi:source.split('\n').length,edit}));
  const result = JSON.parse(py.runPython(projectSuite));
  if(result.problem) throw Error(result.problem);
  return result;
}

function promptFor(issue, source, sites, base, previous){
  const lines = sites.map(s=>s.id+' line '+s.line+' '+s.kind+': '+s.original);
  return [
    'Repair this Python bug. Output JSON with site ID and ONE replacement expression.',
    'Change only that expression. No statements, imports, I/O, test changes or hardcoded answers.',
    'Preserve other behavior. For an If, supply only the condition. For a Return, only its value.',
    'Bug: '+issue, source, 'Editable expressions (ID first):', ...lines,
    'Failure: '+base.first.slice(-440),
    ...(previous?['Last proposal failed: '+JSON.stringify(previous),
      'Use this feedback. Choose a different expression or site.']:[])
  ].join('\n');
}

async function solve(py, {id, issue, source, tests}, prior, ask){
  const base = run(py,{source,tests});
  assert.equal(base.failed,1);
  assert.equal(base.skipped,0);
  assert.match(base.first,/\.test_bug /);
  assert.deepEqual(base.executed, base.ids);
  const ctx = syntaxRepair.setup(base,source,0,source.length);
  const sites = ctx.sites.filter(s=>s.failing && s.kind!=='While');
  const row = {id,status:'unresolved',attempts:[]};
  if(!sites.length) return row;
  for(let n=0;n<2;n++){
    const previous = row.attempts.at(-1);
    const prompt = promptFor(issue,source,sites,base,previous&&{
      site:previous.site,expression:previous.expression,outcome:previous.outcome});
    const answer = await ask(prompt,sites.map(s=>s.id));
    const trial = {ms:Math.round(answer.total_duration/1e6), tokens:answer.eval_count};
    row.attempts.push(trial);
    let data;
    try{data=JSON.parse(answer.response)}catch{trial.outcome='Invalid JSON';continue}
    trial.site = String(data?.site);
    trial.expression = typeof data?.expression==='string'?data.expression.trim():'';
    try {
      const site=sites.find(s=>s.id===trial.site);
      if(!site) throw Error('Invalid site');
      const patch=syntaxRepair.candidate(ctx,trial,source);
      if(prior.trials.some(t=>t.edit?.start===site.start && t.edit.expression===trial.expression))
        throw Error('Already tried by offline rules');
      py.globals.set('expr',trial.expression);
      py.globals.set('original',source);
      const problem=py.runPython(restrict);
      if(problem) throw Error(problem);
      trial.edit=patch.edit;
      const result=run(py,{source,tests},patch.edit);
      if(syntaxRepair.passed(base,result)){
        trial.outcome='passed';
        row.status='passed';
        break;
      }
      trial.outcome=result.failed+' tests failed. '+(result.first.slice(-280)||'Skipped or changed tests');
    } catch(e){trial.outcome=e.message.slice(-300)}
  }
  return row;
}

async function main(){
  validateInputs();
  const installed=(await api('tags')).models.find(m=>m.name===model);
  assert(installed, 'Install '+model+' in local Ollama first');
  const py=await loadPyodide();
  const meta={model,digest:installed.digest,ollama:(await api('version')).version,options,
    node:process.version,pyodide:py.version,cases:rules.digest,baseline:hash(rulesText),runner:hash(read('v5-local.cjs'))};
  const report=fs.existsSync(filename)?JSON.parse(fs.readFileSync(filename,'utf8')):{meta,results:[]};
  assert.deepEqual(report.meta,meta,'Use a fresh output path for a changed run');
  const pending=rules.results.filter(r=>r.status==='unresolved');
  assert.deepEqual(report.results.map(r=>r.id),pending.slice(0,report.results.length).map(r=>r.id));
  for(const prior of pending.slice(report.results.length)){
    const fixture=cases.find(c=>c.id===prior.id);
    const row=await solve(py,fixture,prior,async(prompt,choices)=>{
      const data=await api('generate',{model,options,stream:false,format:format(choices),prompt});
      assert.equal(data.model,model);
      return data;
    });
    report.results.push(row);
    fs.writeFileSync(filename+'.tmp',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
    fs.renameSync(filename+'.tmp',filename);
    console.log(report.results.length+'/'+pending.length,row.id,row.status,row.attempts.length);
  }
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1});
module.exports={solve,run,validateInputs};
