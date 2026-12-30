const $ = id => document.getElementById(id);
const all = selector => Array.from(document.querySelectorAll(selector));
const cases = [
 {name:"urljoin()", id:84774, stages:[
 ["An empty path segment disappears", "The relative path contains two consecutive slashes. Joining it to the base loses one slash.", "urljoin('http://www.example.com/', 'this//double/path')\n\n− Actual    http://www.example.com/this/double/path\n+ Expected  http://www.example.com/this//double/path", "Failing example"],
 ["Where the path changes", "The test trace reaches a filter that removes every empty interior segment. An empty string can represent a deliberate slash.", "base_parts = bpath.split('/')\n⋮\nsegments = base_parts + path.split('/')\nsegments[1:-1] = filter(None, segments[1:-1])", "urllib/parse.py · selected lines"],
 ["Two edits work together", "Drop the final base component even if it is empty. Then retain interior empty segments in the relative path.", "− if base_parts[-1] != '':\n+ if base_parts:\n      del base_parts[-1]\n⋮\n− segments[1:-1] = filter(None, segments[1:-1])", "Candidate 01 · abbreviated diff"],
 ["Ready for human review", "The candidate preserved the double slash and passed the ordinary example and five additional checks. This local result covers a subset of URL behavior.", "+ 1 / 1  Reproduction test\n+ 1 / 1  Ordinary control\n+ 5 / 5  Additional checks\n\nCandidate retained for review", "Recorded verdict · search"]
 ]},
 {name:"shlex.split()", id:51860, stages:[
 ["A hash inside a word", "This issue proposes that a hash should start a comment only at a token boundary. The example tests that proposed behavior.", "split('foo#bar', comments=True, posix=True)\n\n− Actual    ['foo']\n+ Expected  ['foo#bar']", "Failing example"],
 ["Trace the comments flag", "The split function disables comment parsing when comments are off. A condition here changes the behavior of every input.", "lex = shlex(s, posix=posix)\nlex.whitespace_split = True\nif not comments:\n    lex.commenters = ''", "shlex.py · line 311"],
 ["A plausible but incorrect fix", "The second candidate inverted the condition. It kept the hash in the original example but also disabled genuine comments.", "− if not comments:\n+ if comments:\n      lex.commenters = ''", "Candidate 02 · abbreviated diff"],
 ["Additional checks caught the regression", "Two of four additional checks failed. Search withheld this candidate and no passing repair emerged in 12 attempts.", "split('a # b', comments=True)\n− Actual    ['a', '#', 'b']\n+ Expected  ['a']\n\nsplit('a#b')\n− Actual    ['a']\n+ Expected  ['a#b']", "Recorded verdict · withheld"]
 ]}
];
let selected=0,step=0,op=0;
function pressed(el,value){el.setAttribute('aria-pressed',String(value))}
function view(name){
 stopPlay();location.hash=name==="replay"?replayHash():name;window.scrollTo(0,0);
 for(const el of all('[data-view]')){
  const active=el.dataset.view===name;
  pressed(el,active); $(el.dataset.view).hidden=!active;
 }
}
for(const el of all('[data-view]'))el.onclick=()=>view(el.dataset.view);
function render(){
 if(!$('replay').hidden) history.replaceState(null,"",replayHash());
 const item=cases[selected], [title,body,code,label]=item.stages[step];
 $('caseTitle').textContent=item.name;
 $('issue').href='https://github.com/python/cpython/issues/'+item.id;
 all('[data-case]').forEach((el,i)=>pressed(el,i===selected));
 all('.steps button').forEach((el,i)=>{pressed(el,i===step);el.classList.toggle('done',i<step)});
 $('stage').innerHTML='<h3></h3><p class="space"></p><div class="terminal"><div class="file"></div><pre></pre></div>';
 const stage=$('stage');stage.querySelector('h3').textContent=title;
 stage.querySelector('p').textContent=body;
 stage.querySelector('.file').textContent=label;
 for(const line of code.split('\n')){
  const part=document.createElement('span');
  part.className=line.startsWith('−')?'minus':line.startsWith('+')?'plus':'';
  part.textContent=line+'\n';stage.querySelector('pre').append(part);
 }
 $('counter').textContent='Step '+(step+1)+' of 4 · Recorded search';
 $('prev').disabled=step===0;
 $('next').textContent=step<3?'Next step →':selected?'Try a fix →':'See withheld edit →';
}
all('[data-case]').forEach((el,i)=>el.onclick=()=>{selected=i;step=0;render()});
all('.steps button').forEach((el,i)=>el.onclick=()=>{step=i;render()});
$('prev').onclick=()=>{step=Math.max(0,step-1);render()};
$('next').onclick=()=>{if(step<3)step++;else if(!selected){selected=1;step=0}else return view('lab');render()};
const verdict=(x,flag)=>flag&&[x>18,x>=18,x<18][op];
function lab(){
 matrix();
 const age=Number($('age').value), enabled=$('enabled').checked;
 const expected=enabled&&age>=18,actual=verdict(age,enabled);
 $('ageOut').textContent=age;
 $('rule').textContent='enabled and age '+['>','>=','<'][op]+' 18\n\nExpected   '+expected+'\nActual     '+actual;
 $('status').textContent=actual===expected?'Input passes':'Input fails';
 $('status').className=actual===expected?'pill':'pill warn';
 let pass=0;
 for(let x=0;x<=26;x++)for(const flag of [true,false])if(verdict(x,flag)===(flag&&x>=18))pass++;
 $('pass').textContent=pass+' / 54 checks passed';
 $('fill').style.width=pass/54*100+'%';
 $('explain').textContent=['The original rule excludes enabled users aged exactly 18.','The inclusive comparison preserves the account check and includes the boundary.','The reversed rule admits underage users and excludes adults.'][op];
 all('[data-op]').forEach((el,i)=>pressed(el,i===op));
}
all('[data-op]').forEach((el,i)=>el.onclick=()=>{op=i;lab()});
$('age').oninput=$('enabled').onchange=lab;
$('reset').onclick=()=>{op=0;$('age').value=18;$('enabled').checked=true;lab()};
// Initialize after wiring the interactive panels.
let timer=null;
function replayHash(){return '#replay/'+cases[selected].id+'/'+(step+1)}
function stopPlay(){
 clearInterval(timer);timer=null;$('play').textContent='▶ Play';
}
$('play').onclick=()=>{
 if(timer)return stopPlay();
 if(step===3){step=0;render()}
 $('play').textContent='Ⅱ Pause';
 timer=setInterval(()=>{step++;render();if(step===3)stopPlay()},5500);
};
document.addEventListener('click',event=>{
 if(event.target.closest('.steps,.cases,.controls'))stopPlay();
},true);
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopPlay()});
$('share').onclick=async()=>{
 try{await navigator.clipboard.writeText(location.href);$('share').textContent='Copied ✓'}
 catch{window.prompt('Copy this replay link',location.href)}
 setTimeout(()=>$('share').textContent='Copy link',1800);
};
function route(){
 if(!location.hash||location.hash==="#workspace")return view("workspace");
 const [,id,n]=location.hash.split('/');
 if(location.hash==='#bench'||location.hash==='#lab')return view(location.hash.slice(1));
 selected=id==='51860'?1:0;step=/^[1-4]$/.test(n)?Number(n)-1:0;
 view('replay');render();
}
window.addEventListener('hashchange',route);
for(const btn of all('[data-go]'))btn.onclick=()=>view(btn.dataset.go);
function setInput(x,flag){
 $('age').value=x;$('enabled').checked=flag;lab();
 $('rule').scrollIntoView({block:'center'});
}
function matrix(){
 const grid=$('matrix');grid.replaceChildren();
 let first=null;
 for(const enabled of [true,false]){
  const title=document.createElement('strong'),row=document.createElement('div');
  title.textContent=enabled?'Enabled':'Disabled';row.className='gridline';
  for(let x=0;x<=26;x++){
   const b=document.createElement('button');
   const ok=verdict(x,enabled)===(enabled&&x>=18);
   if(!ok&&!first)first=[x,enabled];
   b.textContent=x;b.className=ok?'good':'bad';
   b.setAttribute('aria-label',title.textContent+', age '+x+', '+(ok?'passes':'fails'));
   pressed(b,Number($('age').value)===x&&$('enabled').checked===enabled);
   b.onclick=()=>setInput(x,enabled);row.append(b)
  }
  grid.append(title,row)
 }
 $('failure').disabled=!first;
 $('failure').textContent=first?'Inspect first failure':'All inputs pass';
 $('failure').onclick=()=>{if(first)setInput(...first)}
}
const labels={passed:'Passed checks',unresolved:'Unresolved','generated checks already pass':'Already passing'};
const columns=['Issue','Example','Attempts','Calls','Seconds','Outcome','Withheld attempts'];
function filtered(){
 const term=$('query').value.trim().toLowerCase().replace(/^#/,'');
 return runs.filter(r=>(r.module+' '+r.title+' '+r.id).toLowerCase().includes(term)&&
  (!$('outcome').value||r.modes[$('mode').value][0]===$('outcome').value));
}
function values(r){
 const [outcome,attempts,seconds,calls,withheld]=r.modes[$('mode').value];
 return [r.id,r.title,attempts,calls,seconds,labels[outcome],withheld]
}
function refresh(){
 const rows=filtered();$('count').textContent=rows.length+' of '+runs.length+' cases';
 $('empty').hidden=!!rows.length;$('download').disabled=!rows.length;
 $('rows').replaceChildren();
 for(const r of rows){
  const row=document.createElement('tr');
  const [id,title,attempts,calls,seconds,outcome,withheld]=values(r);
  const cells=[id,title,attempts,calls,seconds.toFixed(2)+' s',outcome].map((v,i)=>{
   const td=document.createElement('td');td.dataset.column=columns[i];td.textContent=v;row.append(td);return td;
  });
  const link=document.createElement('a');link.href='https://github.com/python/cpython/issues/'+id;
  link.textContent='#'+id;cells[0].replaceChildren(link);
  const mod=document.createElement('small');mod.textContent=r.module;cells[1].append(mod);
  const badge=document.createElement('span');badge.className='pill '+(outcome===labels.passed?'':outcome===labels.unresolved?'warn':'neutral');
  badge.textContent=outcome;cells[5].replaceChildren(badge);
  if(withheld){const note=document.createElement('small');note.textContent=withheld+' withheld';cells[5].append(note)}
  $('rows').append(row)
 }
}
$('query').oninput=$('mode').onchange=$('outcome').onchange=refresh;
$('clear').onclick=()=>{$('query').value='';$('outcome').value='';refresh()};
$('download').onclick=()=>{
 const rows=[['Mode','Module',...columns],...filtered().map(r=>[$('mode').value,r.module,...values(r)])];
 const payload=rows.map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n');
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([payload],{type:'text/csv;charset=utf-8'}));
 a.download='repopilot-'+$('mode').value+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)
};
route();lab();refresh();
