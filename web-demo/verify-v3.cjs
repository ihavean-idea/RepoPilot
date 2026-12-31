const fs=require('fs'),{JSDOM}=require('jsdom'),vm=require('vm');
const dom=new JSDOM(fs.readFileSync('index.html','utf8'),{url:'http://localhost:8505/#workspace',runScripts:'outside-only'});
Object.assign(dom.window,{AbortController,AbortSignal,Response,TextEncoder,TextDecoder,scrollTo(){},matchMedia(){return {matches:false}},structuredClone});
const ctx=dom.getInternalVMContext();
for(const script of dom.window.document.scripts) vm.runInContext(script.src?fs.readFileSync(new URL(script.src).pathname.slice(1),'utf8'):script.textContent,ctx);
const assert=require('node:assert/strict');
(async()=>{
 const py=await require('pyodide').loadPyodide();
 const srcJS=fs.readFileSync('workspace.js','utf8');vm.runInContext(srcJS.slice(srcJS.indexOf('function diagnosticTests'),srcJS.indexOf('const requestBody')),ctx);
 const {projectSuite,study,diagnosticTests,syntaxRepair}=vm.runInContext('({projectSuite,study,diagnosticTests,syntaxRepair})',ctx);
 function run(files,signal,opt=null){
  signal?.throwIfAborted();
  py.runPython("import sys,os,shutil;os.chdir('/tmp');shutil.rmtree('/tmp/workspace',ignore_errors=True);[sys.modules.pop(k,None) for k in ('subject','rates','shipping')]");
  py.globals.set('payload',JSON.stringify(files));py.globals.set('options',JSON.stringify(opt));
  const r=JSON.parse(py.runPython(projectSuite));if(r.problem)throw Error(r.problem);return r;
 }
 const el=id=>dom.window.document.getElementById(id);
 dom.window.runProject=run;
 let calls=0;
 dom.window.fetch=async()=>{calls++;throw Error('No inference expected')};
 const previousKey='rp.comparison.offline.v5.1';
 dom.window.localStorage.setItem(previousKey,'[{"id":"old"}]');
 el('protocolPick').value='offline';el('protocolPick').onchange();el('suitePick').value='all';el('allowCompare').checked=true;
 await el('startCompare').onclick();
 const records=JSON.parse(dom.window.localStorage.getItem('rp.comparison.offline.v5.2'));
 assert.equal(dom.window.localStorage.getItem(previousKey),'[{"id":"old"}]');
 assert.equal(calls,0);assert.equal(records.length,20);
 const passed=records.filter(r=>r.status==='passed');
 console.log('Offline',el('caseCount').textContent,passed.map(r=>r.id),records.reduce((a,r)=>a+r.trials.length,0),'trials');
 assert(!records.some(r=>r.status==='error'));
 assert.equal(passed.length,14);
 const extra={
 integerCenter:`for m in [2**60,-2**60,10**25]:
    x=[m,m+1,m+2]
    self.assertAlmostEqual(subject.correlation(x,x),1.)
    self.assertAlmostEqual(subject.correlation(x,x[::-1]),-1.)
    self.assertRaises(subject.StatisticsError,subject.correlation,x,[m]*3)
self.assertAlmostEqual(subject.correlation([0.5,1.5],[1.,3.]),1.)`,
 fmean:`from fractions import Fraction
for seq in [[1e308,1.5e308],[-1e308,-1e308],[1e308,-1e308,3.0],[1.,2.],[Fraction(1,3),Fraction(2,3)]]:
    value=subject.fmean(seq)
    self.assertIs(type(value),float)
    self.assertEqual(value,float(sum(map(Fraction,seq))/len(seq)))
self.assertEqual(subject.fmean(iter([1.,2.])),1.5)
self.assertRaises(subject.StatisticsError,subject.fmean,[])`,
 covariance:`import math
for a in [5e153,7e153,8e153]:
    x=[-a,-a,a,a]
    self.assertTrue(math.isclose(subject.covariance(x,x[::-1]),-a*a* (4/3)))
self.assertEqual(subject.covariance([1.,1.],[3.,4.]),0.)
self.assertRaises(subject.StatisticsError,subject.covariance,[1],[2])`,
 linear_regression:`for a in [1e-170,1e-200,1e-260,1.]:
    line=subject.linear_regression([-a,0.,a],[2*a,0.,-2*a])
    self.assertAlmostEqual(line.slope,-2.)
    self.assertIs(type(line.slope),float)
self.assertRaises(subject.StatisticsError,subject.linear_regression,[0.,0.],[1.,2.])`,
 dedent:`for sep in ['\\r\\n','\\n']:
    for indent in ['  ','\\t']:
        inp=sep.join([indent+'A','',indent+'  B',''])
        self.assertEqual(subject.dedent(inp),sep.join(['A','','  B','']))`,
 correlation:`import math
for scale in [1.,1e-190,1e-100,1e150,1e155]:
    a=[-scale,0.,scale]
    self.assertAlmostEqual(subject.correlation(a,a),1.)
    self.assertAlmostEqual(subject.correlation(a,a[::-1]),-1.)
    self.assertAlmostEqual(subject.correlation(a,[1.,-2.,1.]),0.)
self.assertTrue(math.isnan(subject.correlation([1.,2.,float("nan")],[1.,2.,3.])))
self.assertRaises(subject.StatisticsError,subject.correlation,[1.,1.],[2.,3.])
self.assertEqual(subject.correlation([1,3,2],[2,6,4],method="ranked"),1.)`,
 median:`from decimal import Decimal
from fractions import Fraction
import math
self.assertEqual(subject.median([Decimal("1"),Decimal("2")]), Decimal("1.5"))
self.assertIsInstance(subject.median([Fraction(1),Fraction(2)]),Fraction)
self.assertEqual(subject.median([-1.7e308,-1.7e308]),-1.7e308)
self.assertEqual(subject.median([5e-324, 5e-324]),5e-324)
self.assertEqual(subject.median([1.,float("inf")]),float("inf"))
self.assertTrue(math.isnan(subject.median([-float("inf"),float("inf")])))`,
 commonpath:`self.assertEqual(subject.commonpath([b'//host/a',b'//host/b']),b'//host')
self.assertEqual(subject.commonpath(['///a','///b']),'/')
self.assertEqual(subject.commonpath(['//a','/b']),'/')
self.assertEqual(subject.commonpath(['//a','//b']),'//')
self.assertEqual(subject.commonpath(['a/b','a/c']),'a')
self.assertRaises(ValueError,subject.commonpath,['/x','y'])`,
 realpath:`self.assertEqual(subject.realpath('/'),'/')
self.assertEqual(subject.realpath('//'),'//')
self.assertEqual(subject.realpath('///'),'/')
self.assertEqual(subject.realpath('//foo'),'//foo')
self.assertEqual(subject.realpath('///foo'),'/foo')
self.assertEqual(subject.realpath(b'//foo'),b'//foo')
self.assertEqual(subject.realpath(b'///foo'),b'/foo')`,
 pstdev:`import math
from decimal import Decimal
self.assertEqual(subject.pstdev([-1e160,1e160],mu=0.0),1e160)
self.assertAlmostEqual(subject.pstdev([1.,2.,3.],mu=2.0),math.sqrt(2/3))
self.assertEqual(subject.pstdev([5.,5.,5.],mu=5.0),0.)
self.assertRaises(subject.StatisticsError,subject.pstdev,[],0.0)
self.assertIsInstance(subject.pstdev([Decimal('1'),Decimal('3')],mu=Decimal('2')),Decimal)`,
 harmonic_mean:`self.assertEqual(subject.harmonic_mean([1e-320,1e-320]),1e-320)
self.assertIs(type(subject.harmonic_mean([1e-320,1e-320])),float)
self.assertEqual(subject.harmonic_mean([1e-320,0.0]),0)
self.assertEqual(subject.harmonic_mean([40,60]),48.0)
self.assertAlmostEqual(subject.harmonic_mean([40,60],weights=[5,30]),56.0)
self.assertRaises(subject.StatisticsError,subject.harmonic_mean,[-1.,1.])`,
 wrap:`self.assertEqual(subject.wrap('Did you say "supercalifragilisticexpialidocious?"',12),['Did you say','"supercalifr','agilisticexp','ialidocious?','"'])
self.assertEqual(subject.wrap('hello world',12),['hello world'])
self.assertEqual(subject.wrap('aaaa bbbb cccc',4),['aaaa','bbbb','cccc'])`};
 for(const row of passed){
 const f=study.fixtures.find(f=>f.id===row.id);
 const src=study.modules[study.audit.rows.find(r=>r.number===row.id).module],name=f.case.split('(')[0];
 assert(extra[name]);const checks=diagnosticTests(f)+'\n    def test_extra(self):\n        '+extra[name==='correlation'&&row.trials.at(-1).edit.pair?'integerCenter':name].split('\n').join('\n        ')+'\n';
 const result=run([{path:'subject.py',text:src,test:false},{path:'test_cases.py',text:checks,test:true}],null,{target:'subject.py',lo:f.lo,hi:f.hi,edit:row.trials.at(-1).edit});
 assert.equal(result.failed,0,result.first);
 console.log(row.id,'extra checks passed');
 }
 fs.writeFileSync('../offline-v5.2.json',JSON.stringify({protocol:'Offline rules v5.2. Pyodide 0.27.7, no model. Timings use a reused runtime.',results:records},null,2));
 el('multiDemo').click();el('trustProject').checked=true;el('searchMode').value='hybrid';el('searchMode').onchange();
 await el('team').onclick();assert(el('reviewLabel').textContent.includes('3 project tests passed'),el('events').textContent);assert.equal(calls,0);
 el('discardAI').click();
 const search=vm.runInContext('hybridRepair.search',ctx);
 const sample='x > y\na > b';
 const input={src:sample,task:'compare',signal:new AbortController().signal,progress(){},base:{first:'failure',total:1,failed:1,skipped:0,ids:['t'],version:'3'}};
 input.ctx=syntaxRepair.setup({...input.base,sites:[{line:1,start:0,end:5,kind:'If'},{line:2,start:6,end:11,kind:'If'}]},sample,0,sample.length);
 input.ask=async(prompt,fields)=>fields.includes('choice')?{choice:'2'}:{site:'1',expression:'x != y'};
 input.test=async edit=>({...input.base,failed:edit.expression==='x != y'?0:1});
 const result=await search(input);
 assert.equal(result.trials[0].line,1);assert.equal(result.winner.origin,'Model fallback');
 console.log('Shipping, rules first and fallback verified');
})().catch(e=>{console.log(e.message);process.exitCode=1}).finally(()=>dom.window.close())
