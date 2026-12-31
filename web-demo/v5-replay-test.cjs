const assert = require('node:assert/strict');
const {unwrap}=require('./v5-replay.cjs');
const src='def f(n):\n    v = n\n    if v < 0:\n        return 0\n    return v\n';
const sites=['n\n','v < 0','0\n','v\n'].map((s,j)=>({id:String(j+1),start:src.lastIndexOf(s)}));
const parse=(site,expression)=>unwrap(src,sites,{site,expression});
assert.deepEqual(parse('1','if v <= 0:'),{site:'2',expression:'v <= 0'});
assert.deepEqual(parse('2','v = abs(n)'),{site:'1',expression:'abs(n)'});
assert.deepEqual(parse('4','return v + 1'),{site:'4',expression:'v + 1'});
for(const value of ['return v','v == n','wrong = 4','return 1\nreturn 2','if v: pass']){
  assert.deepEqual(parse('2',value),{site:'2',expression:value});
}
console.log('Statement wrappers, ambiguity and multiline exclusions passed');
