'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pretty=v=>'<pre>'+esc(typeof v==='string'?v:JSON.stringify(v,null,2))+'</pre>';
const tag=(s,kind='')=>'<span class="tag '+kind+'">'+esc(s)+'</span>';
const source=v=>({ollama:'Model authored',search:'Search',guided_search:'Model selected'}[v]||v||'—');
const secs=v=>Number.isFinite(v)?v.toFixed(2)+'s':'—';
const details=(label,data,badge='')=>'<details><summary>'+badge+esc(label)+'</summary>'+pretty(data)+'</details>';
const dl='<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M8 1v9M4 6l4 4 4-4M2 10v4h12v-4"/></svg>';
let state,current,benchmark,watch=null,view='workspace',benchLabel='Bundled offline run',filter='All',busy=false;
async function api(url,options){
 const res=await fetch(url,options), data=await res.json();
 if(!res.ok)throw Error(data.error||'Could not load report');
 return data;
}
function error(e){$('error').hidden=!e;$('error').textContent=e?.message||''}
function save(name,data){
 const blob=new Blob([typeof data==='string'?data:JSON.stringify(data,null,2)],{type:'application/octet-stream'});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function page(id){
 view=id;error(null);
 for(const [nav,body] of [['workspace','home'],['analytics','bench'],['history','past']]){
  $(nav).classList.toggle('active',id===nav);$(body).hidden=id!==nav;
 }
 if(id==='history')historyView();
 if(id==='analytics')analytics();
}
function diff(patch){
 let left=0,right=0,plus=0,minus=0,old=[],fresh=[],rows='';
 const cell=(row,kind)=>'<div class="'+(row?kind:'')+'"><span class="num">'+(row?row[0]:'')+'</span>'+esc(row?.[1]||' ')+'</div>';
 function flush(){
  for(let i=0;i<Math.max(old.length,fresh.length);i++)rows+=cell(old[i],'del')+cell(fresh[i],'add');
  old=[];fresh=[];
 }
 for(const line of patch.split('\n')){
  const m=line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
  if(m){flush();left=+m[1];right=+m[2];continue}
  if(!left&&!right)continue;
  if(line.startsWith('-')){old.push([left++,line.slice(1)]);minus++}
  else if(line.startsWith('+')){fresh.push([right++,line.slice(1)]);plus++}
  else if(line.startsWith(' ')){flush(); rows+=cell([left++,line.slice(1)],'')+cell([right++,line.slice(1)],'')}
 }
 flush();
 return '<div class="fileline mono">'+esc(patch.split('\n')[0].replace(/^--- a\//,''))+'<span>+'+plus+' &nbsp; −'+minus+'</span></div>'+
 '<div id="code"><div class="split"><div class="label">Original</div><div class="label">Proposed</div>'+rows+'</div></div>';
}
function timeline(events,live=false){
 return '<div class="timeline">'+events.map((e,i)=>{
 const bad=e.stage==='Error'||['failed','rejected','skipped','investigation error','no usable example','unresolved'].includes(e.message),last=live&&i===events.length-1;
 return '<div class="step"><span class="tick '+(last?'pulse':bad?'bad':'')+'">'+(last?'●':bad?'!':'✓')+'</span><div><b>'+esc(e.stage)+'</b><small>'+esc(e.message)+'</small></div><span class="tiny">'+secs(e.seconds)+'</span></div>'
 }).join('')+'</div>'
}
function report(r,label){
 current=r;
 const ok=r.status==='passed',available=ok&&typeof r.patch==='string'&&r.patch.length>0;
 const disputed=r.status==='needs review'&&typeof r.review_patch==='string';
 const patch=disputed?r.review_patch:r.patch;
 const events=r.events||r.workflow?.map(e=>({stage:e.role,message:e.error||e.result?.outcome||'Completed',seconds:e.seconds}))||[];
 const failures=Object.keys(r.baseline?.failures||{}).length;
 const head='<div class="row heading"><div><div class="kicker">'+esc(label)+'</div><div class="row" style="justify-content:flex-start;flex-wrap:wrap"><h2>'+esc(r.issue?.url==='https://github.com/sktime/sktime/issues/12377'?'Closest event with duplicate positions':r.issue.title)+'</h2>'+tag(ok?'Tests passed':r.status,ok?'':'warn')+'</div></div><div class="actions"><button id="json">'+dl+'Report JSON</button>'+(available?'<button id="patch">'+dl+'Download patch</button>':'')+'</div></div>';
 const metrics=[['Baseline failures',r.baseline?.tests?failures:'—'],['Attempts',r.attempts.length],[disputed?'Candidate by':'Repair by',source(r.solved_by||r.candidate_origin)],['Runtime',secs(r.seconds)]];
 $('result').innerHTML=head+(r.model_error?'<div class="warning">Model error · '+esc(r.model_error)+'</div>':'')+
 '<div class="grid"><aside><div class="panel"><div class="panelhead"><h3>Run activity</h3><span class="tiny">'+events.length+' events</span></div>'+
 (events.length?timeline(events):'<p class="pad">No event trace in this report.</p>')+'</div></aside><div>'+
 '<div class="panel"><div class="metrics">'+metrics.map(([k,v])=>'<div class="metric"><small>'+k+'</small><b>'+esc(v)+'</b></div>').join('')+'</div></div>'+
 '<div class="panel"><div class="panelhead"><h3>Patch review</h3>'+(available||disputed?'<button class="switch" id="toggle">Unified diff</button>':'')+'</div>'+
 (disputed?'<div class="warning">Local tests passed. Human review required. '+esc(r.review_reason)+'</div>':'')+
 (available||disputed?diff(patch):'<div class="empty"><h3>No passing patch</h3><p class="sub">'+esc(r.diagnostic||r.status)+'</p></div>')+'</div>'+
 '<div class="panel"><div class="panelhead"><h3>Investigation details</h3><span class="tiny">'+esc(r.model)+'</span></div>'+
 (r.generated?details('Generated regression test · '+r.generated.origin,r.generated.source):'')+
 details('Issue description',r.issue.body)+details('Test baseline',r.baseline)+details('Ranked functions',r.ranked||[])+
 (r.workflow?details('Agent decisions',r.workflow):'')+
 r.attempts.map((a,i)=>details('Attempt '+(i+1)+' · '+source(a.origin),a,tag(a.outcome,a.outcome==='passed'?'':'neutral'))).join('')+
 (r.additional_checks?details('Additional checks',r.additional_checks):'')+'</div></div></div>';
 $('json').onclick=()=>save('results.json',r);
 if(available||disputed){
  if(available)$('patch').onclick=()=>save('candidate.patch',patch);
  const split=$('code').innerHTML;let unified=false;
  $('toggle').onclick=()=>{unified=!unified;$('code').innerHTML=unified?pretty(patch):split;$('toggle').textContent=unified?'Side by side':'Unified diff'};
 }
}
function analytics(){
 const b=benchmark,rows=b.rows;
 const groups=[['Passed','#238364',rows.filter(x=>x.repaired)],['Unresolved','#daa349',rows.filter(x=>x.reproduced&&!x.repaired)],['Other','#a9b7b3',rows.filter(x=>!x.reproduced&&!x.repaired)]];
 const matches=filter==='All'?rows:groups.find(g=>g[0]===filter)[2];
 const stats=[['Issue examples',rows.length],['Reproduced',rows.filter(x=>x.reproduced).length],['Passed checks',groups[0][2].length],['Model authored',rows.filter(x=>x.repaired&&x.origin==='ollama').length]];
 $('bench').innerHTML='<div class="top"><h1>Benchmarks</h1><div class="actions"><button id="reset">Bundled run</button><button id="summary">'+dl+'Summary JSON</button></div></div>'+
 '<p class="sub">'+esc(benchLabel)+' · Python '+esc(b.python)+' · '+esc(b.platform)+' · '+esc(b.mode)+'</p>'+
 '<div class="stats">'+stats.map(([k,v])=>'<div class="stat"><small>'+k+'</small><strong>'+v+'</strong></div>').join('')+'</div>'+
 '<div class="panel pad"><div class="stack">'+groups.map(([k,c,a])=>'<span style="background:'+c+';width:'+a.length*100/rows.length+'%"></span>').join('')+
 '</div><div class="legend">'+groups.map(([k,c,a])=>'<span><i style="background:'+c+'"></i>'+k+' · '+a.length+'</span>').join('')+'</div><p class="sub">Recorded checks on local modules. Other includes already passing cases and setup errors. Import summary.json to inspect your own run.</p></div>'+
 '<div class="panel"><div class="panelhead"><h3>Issues · '+matches.length+'</h3><select id="filter" aria-label="Filter by outcome">'+['All',...groups.map(g=>g[0])].map(k=>'<option '+(filter===k?'selected':'')+'>'+k+'</option>').join('')+'</select></div>'+
 '<div class="scroll"><table><thead><tr><th>Issue</th><th>Example</th><th>Method</th><th>Attempts</th><th>Time</th><th>Outcome</th></tr></thead><tbody>'+
 matches.map(r=>'<tr><td><a target="_blank" rel="noopener" href="https://github.com/python/cpython/issues/'+Number(r.number)+'">#'+esc(r.number)+'</a></td><td>'+details(r.title,r)+'</td><td>'+esc(source(r.origin))+'</td><td>'+esc(r.attempts)+'</td><td>'+secs(r.seconds)+'</td><td>'+tag(r.status,r.repaired?'':r.reproduced?'warn':'neutral')+'</td></tr>').join('')+
 '</tbody></table></div></div>';
 $('filter').onchange=e=>{filter=e.target.value;analytics()};
 $('reset').onclick=async()=>{benchmark=await api('/benchmark');filter='All';benchLabel='Bundled offline run';analytics()};
 $('summary').onclick=()=>save('summary.json',b);
}
function historyView(){
 $('past').innerHTML='<div class="top"><h1>Run history</h1><span class="mono">'+esc(state.repo)+'</span></div><div class="panel">'+
 (state.history.length?state.history.map((h,i)=>'<div class="row panelhead"><div><b>'+esc(h.title)+'</b><p class="sub">'+esc(new Date(h.date*1000).toLocaleString())+' · '+secs(h.seconds)+' · '+esc(h.status)+'</p></div><button data-open="'+i+'">Open</button></div>').join(''):'<div class="empty">Run a repair to save your first local report.</div>')+'</div>';
 for(const button of document.querySelectorAll('[data-open]')){
  const h=state.history[button.dataset.open];
  button.onclick=async()=>{try{const r=await api('/runs/'+h.id);page('workspace');report(r,'Saved run');$('assertion').value='';$('url').value=r.issue.url||''}catch(e){error(e)}};
 }
}
function hint(){
 $('hint').textContent=(state.target?'CPython · '+state.target+' · Public issue fetched from GitHub':state.demo?'Bundled sktime snapshot · Saved issue #12377':'Trusted checkout · Public issues for '+state.repo)+' · '+($('mode').value==='team'?state.model+' via local Ollama':'No model calls');
}
function live(j){
 const events=j.events, last=events[events.length-1];
 $('result').innerHTML='<div class="panel"><div class="panelhead"><h2>'+esc(last?.message||'Starting')+'</h2>'+tag('Running · '+Math.max(0,Math.floor(Date.now()/1000-j.start))+'s','live')+'</div>'+timeline(events,true)+'</div>';
 const list=document.querySelector('.timeline');list.scrollTop=list.scrollHeight;
}
async function poll(){
 if(busy)return;busy=true;
 try{
  state=await api('/state');const j=state.job;
  $('run').disabled=!!j?.running;
  if(!j)return;
  if(j.running){watch=j.id;live(j)}
  else if(watch===j.id){
   if(j.error){$('result').innerHTML='';error(Error(j.error))}
   else report(await api('/runs/'+j.id),'Local run');
   watch=null;
   if(view==='history')historyView();
  }
 }catch(e){error(e)}finally{busy=false}
}
async function init(){
 state=await api('/state'); benchmark=await api('/benchmark');
 $('repo').textContent=state.repo;
 $('url').value=state.demo?'https://github.com/sktime/sktime/issues/12377':'';
 $('exampleField').hidden=!state.target;
 if(state.target)$('assertion').placeholder='assert '+state.target.split('.')[1]+'(...) == expected';
 $('mode').onchange=hint;hint();
 if(state.history.length)report(await api('/runs/'+state.history[0].id),'Last local run');
 else if(state.demo)report(await api('/example'),'Example run · #12377');
 else $('result').innerHTML='<div class="panel empty">Enter an issue URL for the trusted checkout to start.</div>';
 for(const id of ['workspace','analytics','history'])$(id).onclick=()=>page(id);
 $('import').onclick=()=>$('file').click();
 $('file').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
   if(file.size>10000000)throw Error('Choose a JSON report under 10 MB.');
   const obj=JSON.parse(await file.text());
   if(Array.isArray(obj.rows)&&obj.rows.length&&obj.rows.every(x=>x&&Number.isInteger(x.number)&&typeof x.status==='string')){
    benchmark=obj;benchLabel=file.name;filter='All';page('analytics');
   }else if(obj.issue?.title&&Array.isArray(obj.attempts)&&obj.baseline){
    if(watch)throw Error('Wait for the current run before opening an investigation.');
    page('workspace');report(obj,'Imported · '+file.name);
   }else throw Error('Choose a benchmark summary.json or repository agent results.json.');
  }catch(ex){error(ex)}finally{e.target.value=''}
 };
 $('launch').onsubmit=async e=>{
  e.preventDefault();error(null);$('run').disabled=true;
  try{
   const job=await api('/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:$('url').value.trim(),mode:$('mode').value,assertion:$('assertion').value.trim()})});
   watch=job.id;await poll();
  }catch(ex){error(ex);$('run').disabled=false}
 };
 await poll();setInterval(()=>{if(watch)poll()},500);
}
init().catch(error);
