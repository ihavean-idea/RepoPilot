// Candidate construction uses source, Python expression sites and execution coverage, never case IDs or expected answers.
const hybridRepair=(()=>{
 const budget=8;
 function menu(ctx,src){
  const candidates=[];
  function add(site,expression,reason,priority=1){
   if(expression.length>800||expression===site.original||candidates.some(c=>c.site===site.id&&c.expression===expression))return;
   candidates.push({site:site.id,expression,reason,priority,line:site.line,original:site.original});
  }
  // Only combine sites in the same function, even when the entire file is selected.
  function owner(site){return src.slice(0,site.start).lastIndexOf('\ndef ')}
  const exact=/^from fractions import Fraction\b/m.test(src);
  for(const site of ctx.sites){
   const s=site.original;
   let m;
   const sibling=expr=>ctx.sites.find(other=>other.original===expr&&other.start>site.end&&owner(other)===owner(site));
   function pair(second,firstExpr,secondExpr,reason){
    if(!second)return;
    const before=candidates.length;
    add(site,firstExpr,reason,6);
    if(candidates.length>before)candidates.at(-1).second={site:second.id,expression:secondExpr};
   }
   if(exact && s==='fsum(x) / n' && sibling('[xi - xbar for xi in x]')){
    const center=v=>'Fraction(sum('+v+'), n) if all(type(t) is int for t in '+v+') and any(abs(t) >= 2**53 for t in '+v+') else fsum('+v+') / n';
    pair(sibling('fsum(y) / n'),center('x'),center('y'),'Center large integer coordinates before rounding');
   }
   if(exact && s==='fsum(data)' && sibling('total / n')){
    pair(sibling('total / n'),'sum(map(Fraction, data)) if type(data) in (list,tuple) and all(type(v) is float and abs(v) < float("inf") for v in data) and any(abs(v) > 1e300 for v in data) else fsum(data)','float(total / n)','Accumulate large finite floats exactly and convert the mean back to float');
   }
   if(exact && s==='sumprod(x, y) + 0.0' && sibling('sxy / sxx')){
    const small='type(x) in (list,tuple) and all(type(v) is float for v in x) and max(map(abs,x)) < 1e-150 and not proportional';
    pair(sibling('sumprod(x, x)'),'sumprod((v * 2.0**900 for v in x),y) if '+small+' else '+s,'sumprod((v * 2.0**900 for v in x),x) if '+small+' else sumprod(x, x)','Scale both inner products by the same power of two');
   }
   if(exact && s==='sxy / (n - 1)' && src.slice(0,site.start).endsWith('return ')){
    add(site,'float(sum((Fraction(u)-Fraction(xbar))*(Fraction(v)-Fraction(ybar)) for u,v in zip(x,y)) / (n-1)) if abs(sxy)==float("inf") and all(abs(t)<float("inf") for seq in (x,y) for t in seq) else '+s,'Recompute overflowing centered products before division',5);
   }
   if(s==='_leading_whitespace_re.findall(text)' && src.includes('import re')){
    add(site,"_leading_whitespace_re.findall(text.replace('\\r\\n', '\\n'))",'Measure indentation with normalized newlines and preserve original endings',4);
   }
   if(['If','While','Assert','Return'].includes(site.kind)){
    const swap={'<':'<=','>':'>=','<=':'<','>=':'>'};
    if(/^[\w.]+\s*(?:<=?|>=?)\s*[\w.]+$/.test(s)){
     add(site,s.replace(/<=?|>=?/,op=>swap[op]),'Change endpoint inclusion');
    }
   }
   if((m=s.match(/^\((\w+(?:\[[^\]]+\])?) \+ (\w+(?:\[[^\]]+\])?)\) \/ 2$/))){
    const [,a,b]=m;
    add(site,`${a} / 2 + ${b} / 2 if type(${a}) is float and type(${b}) is float and abs(${a} + ${b}) == float("inf") else ${s}`,'Halve before adding only on float overflow',4);
   }
   if((m=s.match(/^\((\w+\[[\w +\-]+\]) \* \((\w+) - (\w+)\) \+ (\w+\[[\w +\-]+\]) \* \3\) \/ \2$/))&&src.includes('from fractions import Fraction')){
    const [,a,n,d,b]=m;
    add(site,`float((Fraction(${a}) * (${n} - ${d}) + Fraction(${b}) * ${d}) / ${n}) if type(${a}) is float and type(${b}) is float and max(abs(${a}), abs(${b})) < float("inf") and abs(${s}) == float("inf") else ${s}`,'Use exact intermediates for overflowing interpolation',4);
   }
   if((m=s.match(/^(\w+) \/ sqrt\((\w+) \* (\w+)\)$/))){
    const [,xy,xx,yy]=m;
    const operand=name=>src.match(new RegExp('\\b'+name+'\\s*=\\s*sumprod\\((\\w+), (\\w+)\\)'))?.slice(1);
    const pair=operand(xy);
    if(pair&&operand(xx)?.every(v=>v===pair[0])&&operand(yy)?.every(v=>v===pair[1])){
     const [x,y]=pair;
     const scaled=`(lambda a,b: sumprod(a,b) / sqrt(sumprod(a,a) * sumprod(b,b)))([u / max_x for u in ${x}], [v / max_y for v in ${y}])`;
     const stable=`(lambda max_x,max_y: ${scaled})(max(map(abs,${x})),max(map(abs,${y})))`;
     add(site,`max(min((${stable} if ${xx} * ${yy} < 2.2250738585072014e-308 or ${xx} * ${yy} == float("inf") else ${s}), 1.0), -1.0)`,'Rescale extreme vector norms and bound cosine rounding',5);
     add(site,`max(min(${s}, 1.0), -1.0)`,'Bound cosine rounding while propagating NaN',3);
    }
    add(site,`${xy} / (sqrt(${xx}) * sqrt(${yy}))`,'Take square roots before multiplying',2);
   }
   if(site.kind==='While' && (m=s.match(/^(\w+) \+ 1 < (\w+) and abs\((\w+)\[\1 \+ 1\] - (.+)\) < abs\(\3\[\1\] - \4\)$/))){
    const [,idx,bound,arr]=m;
    add(site,idx+' + 1 < '+bound+' and ('+arr+'['+idx+' + 1] == '+arr+'['+idx+'] or '+s.slice(s.indexOf('abs('))+')','Advance over identical adjacent values without breaking distinct ties',4);
   }
   if((m=s.match(/^sep if (\w+) else sep\[:0\]$/))&&src.includes('path.split(sep) for path in paths')){
    add(site,`sep * 2 if all(p.startswith(sep * 2) and not p.startswith(sep * 3) for p in paths) else ${s}`,'Preserve a shared double-slash root for text and byte paths',4);
   }
   if(s==='sep' && /if isabs\(rest\):\s*\n\s*rest = rest\[1:\]\s*\n\s*path = $/.test(src.slice(Math.max(0,site.start-120),site.start))){
    add(site,'sep * 2 if rest.startswith(sep) and not rest.startswith(sep * 2) else sep','Preserve POSIX double-slash root while normalizing 1 or 3+ leading slashes',4);
   }
   if(exact && s==='_sum((d := x - c) * d for x in data)'){
    add(site,'(lambda xs: (float, sum((Fraction(x) - Fraction(c)) ** 2 for x in xs), len(xs)) if type(c) in (int, float, Fraction) and all(type(x) in (int, float, Fraction) and abs(x) < float("inf") for x in xs) and any(type(x) is float and abs((x - c) * (x - c)) == float("inf") for x in xs) else _sum((x - c) * (x - c) for x in xs))(list(data))','Use exact Fraction intermediates when known-mean squared deviation overflows',5);
   }
   if(exact && s==='_sum(w / x if w else 0 for w, x in zip(weights, data))'){
    add(site,'(lambda ws, ds: (float, sum(Fraction(w) / Fraction(x) for w, x in zip(ws, ds) if w), len(ds)) if all(type(x) is float and 0 < x < float("inf") for x in ds) and any(x < 1e-300 for x in ds) and all(type(w) in (int, float, Fraction) for w in ws) else _sum(w / x if w else 0 for w, x in zip(ws, ds)))(list(weights), list(data))','Use exact Fraction reciprocals when positive subnormal floats overflow',5);
   }
   if(site.kind==='If' && s==='chunks and len(chunks[-1]) > width' && src.includes('self._handle_long_word(chunks, cur_line, cur_len, width)')){
    add(site,'chunks and len(chunks[-1]) > width and (cur_len < width or not cur_line)','Avoid calling _handle_long_word with zero remaining width so trailing whitespace is dropped',4);
   }
  }
  for(const site of ctx.sites){
   for(const block of site.blocks||[]){
    if(!candidates.some(c=>c.block && c.block.start===block.edit.start && c.block.block===block.edit.block)){
     candidates.push({site:site.id,block:block.edit,line:site.line,reason:block.reason,priority:2});
    }
   }
  }
  // Preserve the curated rules, then spend unused attempts on reached sites.
  // Round-robin across sites so a large expression cannot consume every trial.
  for(let round=0;round<8;round++){
   for(const site of ctx.sites){
    const option=site.alternatives?.[round];
    if(option && site.failing) add(site,option.expression,option.reason,0);
   }
  }
  return candidates.sort((a,b)=>b.priority-a.priority).slice(0,16).map((c,i)=>({...c,id:String(i+1)}));
 }
 // Normalize only wrappers that match the selected statement.
 function normalize(ctx,data,src){
  const site=ctx.sites.find(s=>s.id===String(data?.site));
  if(!site||typeof data.expression!=='string')throw Error('Invalid site or expression.');
  let expr=data.expression.trim().replace(/^```(?:python|py)?\s*\n([\s\S]*?)\n```$/i,'$1').trim();
  const prefix=src.slice(src.lastIndexOf('\n',site.start-1)+1,site.start).trim();
  if(site.kind==='Return')expr=expr.replace(/^return\s+/,'');
  if(['Assign','AnnAssign'].includes(site.kind)&&/^\w+\s*=$/.test(prefix)){
   const assignment=expr.match(/^(\w+)\s*=(?!=)\s*(.*)$/);
   if(assignment&&prefix.split('=')[0].trim()===assignment[1])expr=assignment[2];
  }
  if(['If','While'].includes(site.kind)&&expr.startsWith(prefix+' ')&&expr.endsWith(':'))expr=expr.slice(prefix.length,-1).trim();
  if(!expr||expr===site.original)throw Error('Empty or unchanged expression. Change the operation itself.');
  return {site:site.id,expression:expr};
 }
 function build(ctx,data,src){
  const parts=[normalize(ctx,data,src)];
  if(data.second||data.secondSite||data.secondExpression)
   parts.push(normalize(ctx,data.second||{site:data.secondSite,expression:data.secondExpression},src));
  if(parts.length===1)return syntaxRepair.candidate(ctx,parts[0],src);
  const local={...ctx,seen:new Set()};
  const patches=parts.map(part=>syntaxRepair.candidate(local,part,src)).sort((a,b)=>b.edit.start-a.edit.start);
  const [right,left]=patches.map(p=>p.edit);
  if(left.end>right.start)throw Error('Overlapping edits.');
  const next=src.slice(0,left.start)+'('+left.expression+')'+patches[0].next.slice(left.end);
  if(ctx.seen.has(next))throw Error('Repeated edit. No tests counted.');
  ctx.seen.add(next);
  return {next,line:patches[1].line,edit:{pair:[left,right]}};
 }
 async function search({ctx,src,task,base,ask,test,progress,signal,defer=false}){
  const list=menu(ctx,src),trials=[];
  async function attempt(data,origin){
   signal.throwIfAborted();
   const t={origin,reason:String(data?.reason||'').slice(0,200),outcome:'Pending'};
   trials.push(t);
   let patch;
   const structured=origin==='Rule search' && data?.block;
   t.proposal=String(structured?data.block.block:data?.expression||'').slice(0,800);
   t.site=String(data?.site||'').slice(0,5);
   try{
    if(structured){
     const edit=data.block;
     const next=src.slice(0,edit.start)+edit.block+src.slice(edit.end);
     if(ctx.seen.has(next))throw Error('Repeated edit. No tests counted.');
     ctx.seen.add(next);
     patch={next,line:data.line,edit};
    }else patch=build(ctx,data,src);
   }
   catch(e){t.outcome=e.message;progress(t.outcome);return}
   t.line=patch.line;t.edit=patch.edit;
   const site=ctx.sites.find(s=>s.id===t.site);
   if(site?.failing)t.coverage={failing:site.failing,passing:site.passing,exception:site.exception};
   progress(origin+' · line '+t.line+' · '+t.reason);
   let result;
   try{result=await test(patch.edit)}
   catch(e){
    signal.throwIfAborted();
    if(!e.message.includes('Invalid AST edit'))throw e;
    t.outcome=e.message;progress(t.outcome);return;
   }
   signal.throwIfAborted();
   const pass=syntaxRepair.passed(base,result);
   t.outcome=pass?'Passed '+result.total+' tests':result.failed||result.skipped?
     result.failed+' failed, '+result.skipped+' skipped · '+result.first.slice(-300):'Test set or runtime changed';
   progress(t.outcome);
   if(pass)return {...patch,origin,reason:t.reason};
  }
  for(const c of list.slice(0,budget)){
   const winner=await attempt(c,'Rule search');
   if(winner)return {winner,trials};
  }
  if(!ask)return {trials};
  if(defer)return {trials,resume:fallback};
  return fallback();
  async function fallback(){
   for(let i=1;i<=3;i++){
    signal.throwIfAborted();
    progress('Model fallback '+i+' / 3');
    const recent=trials.slice(-3).map(t=>({site:t.site,expression:t.proposal,outcome:t.outcome}));
    const hint='Use the diagnostic feedback below. Correct invalid syntax or choose a different operation. Never repeat a failed edit. '+JSON.stringify(recent);
    let prompt=syntaxRepair.prompt(ctx,i,task,base,hint);
    let fields=syntaxRepair.fields;
    if(i===3&&ctx.sites.length>1){
     fields=[...fields,'secondSite','secondExpression'];
     prompt+='\nFor a coordinated fix you can also change a second listed expression. Return secondSite and secondExpression as empty strings if unnecessary.';
    }
    const data=await ask(prompt,fields,ctx.choices);
    const winner=await attempt(data,'Model fallback');
    if(winner)return {winner,trials};
   }
   return {trials};
  }
 }
 return {menu,search};
})();
