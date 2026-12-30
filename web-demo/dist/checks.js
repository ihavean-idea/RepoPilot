// Only known loop conditions can be simulated. Never evaluate supplied code.
const nearestChecks=(()=>{
 const base=bundled.files.find(f=>f.path.endsWith('/_closest.py')).base;
 const line=base.split('\n').find(l=>l.includes('while j + 1'));
 const start=base.indexOf(line),end=start+line.length;
 const closer='abs(b[j + 1] - a[i]) < abs(b[j] - a[i])',same='b[j + 1] == b[j]';
 const forms=new Map();
 const normalized=s=>s.replace(/[ \t]+/g,' ').replace(/ *([()[\]+<=>-]) */g,'$1');
 function add(expr,fn){
 const full='        while j + 1 < m and '+expr+':';
 forms.set(normalized(full),{full,fn});
 }
 add(closer,(x,y,q)=>Math.abs(y-q)<Math.abs(x-q));
 add(closer.replace('<','<='),(x,y,q)=>Math.abs(y-q)<=Math.abs(x-q));
 for(const eq of [same,'b[j] == b[j + 1]']){
 for(const expr of [eq+' or '+closer,closer+' or '+eq]){
 add('('+expr+')',(x,y,q)=>x===y||Math.abs(y-q)<Math.abs(x-q));
 }}
 const cases=[];
 function push(a,b){
 const expected=a.map(q=>b.reduce((x,y)=>Math.abs(y-q)<Math.abs(x-q)?y:x));
 cases.push({a,b,expected});
 }
 push([9],[1,1,9]);push([1],[0,2]);
 function grid(b){
 if(b.length)for(let i=0;i<5;i++)for(let k=i;k<5;k++)push([i,k],b);
 if(b.length<5)for(let v=b.at(-1)??0;v<5;v++)grid([...b,v]);
 }
 grid([]);
 function check(src){
 const guard=src.slice(start,src.length-(base.length-end));
 const form=forms.get(normalized(guard));
 if(!form||!guard.startsWith('        while ')||src!==base.slice(0,start)+guard+base.slice(end)||/[<>!=] +[=]/.test(guard))return null;
 let failed=0,first='';
 for(const {a,b,expected} of cases){
 let j=0;
 const got=a.map(q=>{while(j+1<b.length&&form.fn(b[j],b[j+1],q))j++;return b[j]});
 if(got.some((x,i)=>x!==expected[i])){
 failed++;
 if(!first)first='a = ['+a+'], b = ['+b+'] returned ['+got+'], expected ['+expected+'].';
 }}
 return {failed,first,total:cases.length};
 }
 function search(){
 for(const {full} of forms.values()){
 const next=base.replace(line,full);
 if(!check(next).failed)return next;
 }
 }
 return {base,line,check,search};
})();
