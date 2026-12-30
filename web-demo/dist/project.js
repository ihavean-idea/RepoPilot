const miniProject=[
 {path:'shipping.py',base:'from rates import BASE_FEE, FREE_AT\n\n\ndef delivery_fee(subtotal):\n    """Return the delivery fee in cents."""\n    if subtotal > FREE_AT:\n        return 0\n    return BASE_FEE\n'},
 {path:'rates.py',base:'"""Amounts in cents. Free delivery starts at the threshold, inclusive."""\nBASE_FEE = 499\nFREE_AT = 5000\n'},
 {path:'tests/test_shipping.py',base:'import unittest\nfrom shipping import delivery_fee\nfrom rates import BASE_FEE, FREE_AT\n\n\nclass DeliveryTests(unittest.TestCase):\n    def test_below(self):\n        self.assertEqual(delivery_fee(FREE_AT - 1), BASE_FEE)\n\n    def test_boundary(self):\n        self.assertEqual(delivery_fee(FREE_AT), 0)\n\n    def test_above(self):\n        self.assertEqual(delivery_fee(FREE_AT + 1), 0)\n'}
];
const isTest=path=>/(^|\/)(test_[^/]*|[^/]*_test|tests)\.py$/i.test(path);
function retrieve(project,target,query){
 const tokens=s=>s.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().match(/[a-z0-9]{3,}/g)||[];
 const source=project.find(f=>f.path===target)?.text||'';
 const terms=new Set(tokens(query+' '+target+' '+(source.match(/(?:def|class|from|import)\s+[\w.]+/g)||[]).join(' ')));
 const chunks=[],freq=new Map();
 for(const {path,text} of project){
 if(path===target)continue;
 const rows=text.split('\n');
 for(let i=0;i<rows.length;i+=16){
 const snippet=rows.slice(i,i+20).join('\n').slice(0,1100);
 if(!snippet.trim())continue;
 const words=tokens(path+' '+snippet),counts=new Map();
 for(const w of words)if(terms.has(w))counts.set(w,(counts.get(w)||0)+1);
 for(const w of counts.keys())freq.set(w,(freq.get(w)||0)+1);
 chunks.push({path,line:i+1,snippet,counts,len:words.length});
 }}
 const avg=chunks.reduce((s,c)=>s+c.len,0)/chunks.length||1;
 for(const c of chunks){
 c.score=isTest(c.path)?1:0;
 for(const [w,n] of c.counts)c.score+=Math.log(1+(chunks.length-freq.get(w)+.5)/(freq.get(w)+.5))*n*2.2/(n+1.2*(.25+.75*c.len/avg));
 }
 const selected=[];
 for(const c of chunks.sort((a,b)=>b.score-a.score)){
 if(selected.length===4)break;
 if(!selected.some(x=>x.path===c.path))selected.push({path:c.path,line:c.line,snippet:c.snippet});
 }
 return selected;
}
const projectSuite=String.raw`
import contextlib, io, json, os, sys, unittest, traceback
from pathlib import Path
import ast
from collections import deque

def expression_sites(src, config):
    # AST column offsets are UTF-8 byte offsets. JS edits use UTF-16 units.
    lines = src.splitlines(keepends=True)
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line.encode("utf-16-le")) // 2)
    def offset(line, column):
        prefix = lines[line-1].encode()[:column].decode()
        return offsets[line-1] + len(prefix.encode("utf-16-le")) // 2
    sites = []
    for node in ast.walk(ast.parse(src)):
        if isinstance(node, (ast.Return, ast.Assign, ast.AnnAssign, ast.AugAssign)):
            expr = node.value
        elif isinstance(node, (ast.If, ast.While, ast.Assert)):
            expr = node.test
        else:
            continue
        if expr is None or not config['lo'] <= expr.lineno <= expr.end_lineno <= config['hi']:
            continue
        start = offset(expr.lineno, expr.col_offset)
        end = offset(expr.end_lineno, expr.end_col_offset)
        if 0 < end-start <= 480:
            sites.append(dict(line=expr.lineno,kind=type(node).__name__,start=start,end=end))
    return sorted(sites, key=lambda x:x['start'])

def prepare(files, config):
    if not config:
        return []
    f = next(f for f in files if f['path']==config['target'] and not f['test'])
    src = f['text']
    sites = expression_sites(src, config)
    if 'edit' not in config:
        return sites
    edit = config['edit']
    if 'pair' in edit:
        edits = sorted(edit['pair'], key=lambda e:e['start'], reverse=True)
        if len(edits)!=2 or edits[0]['start'] < edits[1]['end']:
            raise ValueError('Choose two distinct non-overlapping expressions')
        for part in edits:
            if 'pair' in part or not any(s['start']==part['start'] and s['end']==part['end'] for s in sites):
                raise ValueError('Invalid paired site')
            prepare(files, dict(config,edit=part))
        return []
    site = next(s for s in sites if s['start']==edit['start'] and s['end']==edit['end'])
    raw = src.encode('utf-16-le')
    left, right = site['start']*2, site['end']*2
    original = raw[left:right].decode('utf-16-le')
    replacement = edit['expression']
    if not replacement or len(replacement)>800 or '\n' in replacement or '\r' in replacement:
        raise ValueError('Expected a single expression')
    value = ast.parse(replacement, mode='eval').body
    if any(isinstance(n,(ast.NamedExpr,ast.Yield,ast.YieldFrom,ast.Await)) for n in ast.walk(value)):
        raise ValueError('Unsupported expression')
    if ast.dump(ast.parse('('+original+')',mode='eval').body)==ast.dump(value):
        raise ValueError('Unchanged expression')
    candidate = raw[:left].decode('utf-16-le')+'('+replacement+')'+raw[right:].decode('utf-16-le')
    # Verify that parsing the complete file changed only the selected expression.
    expected = ast.parse(src)
    for node in ast.walk(expected):
        if isinstance(node,(ast.Return,ast.Assign,ast.AnnAssign,ast.AugAssign,ast.If,ast.While,ast.Assert)):
            attr = 'test' if hasattr(node,'test') else 'value'
            child = getattr(node,attr)
            if child and child.lineno==site['line'] and ast.get_source_segment(src,child)==original:
                setattr(node,attr,value)
                if ast.dump(expected)==ast.dump(ast.parse(candidate)):
                    compile(candidate, f['path'], 'exec')
                    f['text']=candidate
                    return []
                setattr(node,attr,child)
    raise ValueError('Edit changed surrounding syntax')

def capture(config, events):
    path = str(Path('/tmp/workspace')/config['target'])
    def trace(frame,event,arg):
        if frame.f_code.co_filename != path:
            return None
        if event in ('line','return','exception') and config['lo']<=frame.f_lineno<=config['hi']:
            values={}
            for key,v in frame.f_locals.items():
                if len(values)>=8: break
                if type(v) in (int,float,bool) and len(key)<=32:
                    values[key]=repr(v)[:40] if type(v)!=int or v.bit_length()<128 else 'large int'
                elif type(v) in (list,tuple,dict):
                    values[key]='len='+str(len(v))
            if event=='return' and type(arg) in (float,bool):
                values['<return>']=repr(arg)
            events.append([frame.f_lineno,event,values])
        return trace
    return trace

def execute(payload):
    root=Path('/tmp/workspace')
    root.mkdir()
    tests=[]
    files=json.loads(payload)
    config=json.loads(options)
    try:
        sites=prepare(files,config)
    except (ValueError, SyntaxError, StopIteration, RecursionError, OverflowError) as error:
        detail = error.msg if isinstance(error, SyntaxError) else str(error)
        return {'problem': 'Invalid AST edit. ' + (detail[:180] or 'Select a listed expression.')}
    for f in files:
        p=Path(f['path'])
        if p.is_absolute() or '..' in p.parts or p.suffix!='.py':
            raise ValueError('Invalid source path')
        out=root/p
        out.parent.mkdir(parents=True,exist_ok=True)
        out.write_text(f['text'],encoding='utf-8')
        if f['test']:
            tests.append(p)
    os.chdir(root)
    sys.path[:0]=[str(root),str(root/'src')]
    suite=unittest.TestSuite()
    sink=io.StringIO()
    with contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        for index,p in enumerate(tests):
            module='.'.join(p.with_suffix('').parts)
            if not (p.parent/'__init__.py').exists():
                module='rp_test_'+str(index)
            import types
            mod=types.ModuleType(module)
            mod.__file__=str(root/p)
            mod.__package__=module.rpartition('.')[0]
            sys.modules[module]=mod
            exec(compile(p.read_text(encoding='utf-8'),str(p),'exec'),vars(mod))
            suite.addTests(unittest.defaultTestLoader.loadTestsFromModule(mod))
        def flatten(item):
            if isinstance(item,unittest.TestSuite):
                for child in item:
                    yield from flatten(child)
            else:
                yield item.id()
        ids=sorted(flatten(suite))
        if not ids:
            return {'problem':'No unittest.TestCase tests found. Include test_*.py files with test methods.'}
        events=deque(maxlen=8)
        class Result(unittest.TestResult):
            failure_trace=None
            def startTest(self,test):
                events.clear()
                super().startTest(test)
            def stopTest(self,test):
                if self.failure_trace is None and (self.errors or self.failures):
                    self.failure_trace=list(events)
                super().stopTest(test)
        result=Result()
        if config and 'edit' not in config:
            sys.settrace(capture(config,events))
        try:
            suite.run(result)
        finally:
            sys.settrace(None)
    errors=result.errors+result.failures
    return dict(sites=sites, trace=result.failure_trace or [], ids=ids,total=result.testsRun,failed=len(errors)+len(result.unexpectedSuccesses),
                skipped=len(result.skipped)+len(result.expectedFailures),
                first=(errors[0][0].id()+' '+errors[0][1][-900:]) if errors else '',version=sys.version.split()[0])
try:
    report=execute(payload)
except BaseException:
    report={'problem':traceback.format_exc()[-800:]}
json.dumps(report)
`;
async function isolatedJob(e){
 const send=self.postMessage.bind(self);
 try{
 const dir='https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
 importScripts(dir+'pyodide.js');
 const runtime=await loadPyodide({indexURL:dir});
 runtime.globals.set('options',JSON.stringify(e.data.options||null));
 runtime.globals.set('payload',JSON.stringify(e.data.files));
 send(JSON.parse(runtime.runPython(e.data.code)));
 }catch{send({problem:'Python worker unavailable. Check the Pyodide download and browser permissions.'})}
}
function runProject(files,signal,options=null){
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
 const frame=document.createElement('iframe');
 frame.hidden=true;frame.setAttribute('sandbox','allow-scripts');
 const channel=new MessageChannel();
 const end=(r,err)=>{
 clearTimeout(timer);signal.removeEventListener('abort',abort);channel.port1.close();frame.remove();
 if(err)reject(err);else resolve(r);
 };
 const abort=()=>end(null,signal.reason);
 const timer=setTimeout(()=>end(null,new Error('Python stopped after 60 seconds. Check imports and loops.')),60000);
 signal.addEventListener('abort',abort,{once:true});
 channel.port1.onmessage=({data})=>{
 if(data?.problem)return end(null,new Error(String(data.problem).slice(0,900)));
 if(!Array.isArray(data?.ids)||!Number.isInteger(data.total)||data.total<1||data.ids.length!==data.total||
 !Number.isInteger(data.failed)||!Number.isInteger(data.skipped)||data.failed<0||data.skipped<0||typeof data.first!=='string')return end(null,new Error('Invalid test report.'));
 end(data);
 };
 frame.onload=()=>frame.contentWindow?.postMessage({files,options,code:projectSuite,script:'self.onmessage='+isolatedJob.toString()},'*',[channel.port2]);
 frame.srcdoc='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; worker-src blob:; script-src \'unsafe-inline\' \'unsafe-eval\' https://cdn.jsdelivr.net/pyodide/v0.27.7/full/; connect-src https://cdn.jsdelivr.net/pyodide/v0.27.7/full/"><script>onmessage=e=>{if(e.source!==parent)return;const p=e.ports[0];try{const w=new Worker(URL.createObjectURL(new Blob([e.data.script],{type:"text/javascript"})));w.onmessage=m=>p.postMessage(m.data);w.onerror=()=>p.postMessage({problem:"Browser blocked the Python worker."});w.postMessage(e.data)}catch{p.postMessage({problem:"Worker could not start."})}}<\/script>';
 document.body.append(frame);
 });
}
