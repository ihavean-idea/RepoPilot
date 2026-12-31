// Smoke and parser checks with no Ollama traffic.
const assert=require('node:assert/strict');
const {normalize,request,models}=require('./compare-local.cjs');
const src='def tax(price):\n    due = price + 1\n    if due > 4:\n        return due\n    return 0\n';
const sites=['price + 1','due > 4','due\n','0\n'].map((s,i)=>({id:String(i+1),start:src.lastIndexOf(s)}));
const parse=(s,site='1')=>normalize(JSON.stringify({site,expression:s}),src,sites);
assert.deepEqual(parse('due = price * 2','2'),{result:{site:'1',expression:'price * 2'},adjusted:true});
assert.equal(parse('if due >= 4:').result.site,'2');
assert.equal(parse('return 9','4').result.expression,'9');
assert.equal(parse('return 9','1').result.expression,'return 9'); // Ambiguous, verifier rejects.
assert(!parse('due == 0','2').adjusted);
assert(!parse('price * 2',1).adjusted);
assert.equal(parse('x = 1\ny = 2'),null);
assert.equal(parse('price',99),null);
assert.equal(parse(''),null);
assert.equal(normalize('not json',src,sites),null);
assert.equal(parse('```python\nprice * 4\n```').result.expression,'price * 4');
assert(normalize('```json\n{"site":"1","expression":"price"}\n```',src,sites).adjusted);
for(const model of Object.values(models)){
  const req=request(model,'task',['1','2']);
  assert.deepEqual(req.format.properties.site.enum,['1','2']);
  assert.equal(req.options.seed,42);
  assert.equal(req.think,model===models['9b']?false:undefined);
}
console.log('Format handling and model requests passed.');
