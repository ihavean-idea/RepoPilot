// Verify the probe suite against both sides of every eligible case.
const {loadPyodide}=require('pyodide');
const {validateInputs}=require('./v5-local.cjs');
const {readFileSync}=require('node:fs');
(async ()=>{
  validateInputs();
  const py=await loadPyodide();
  py.runPython(readFileSync(__dirname+'/model-probes.py','utf8'));
  const cases=require('./v5-cases.json');
  let n=0;
  for(const row of require('../benchmarks/v5-run-02.json').results){
    if(row.status==='passed') continue;
    const c=cases.find(x=>x.id===row.id);
    py.globals.set('issue',Number(c.id.split('#')[1]));
    py.globals.set('source',c.source);
    py.globals.set('reference',c.reference);
    const diff=py.runPython(`
original=list(observations(issue,source))
correct=list(observations(issue,reference))
assert correct and len(original)==len(correct)
assert correct==list(observations(issue,reference))
sum(a!=b for a,b in zip(original,correct))
`);
    if(!diff) {console.error(c.id,'not detected');process.exitCode=1;}
    else n++;
  }
  console.log(n,'reductions distinguished from their references');
})().catch(e=>{console.error(e.stack);process.exitCode=1});
