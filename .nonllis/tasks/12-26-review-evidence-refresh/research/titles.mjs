// 在两个隔离检出重放相同的受管回执，检查状态与明确标数的字段。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const source = path => import(pathToFileURL(resolve(path)));
const { verdict, role } = await source('omp/reviewer.mjs');
const { passed } = await source('extensions/nonllis/close-evidence.ts');
const accept = text => {
  const final = 'DONE PASS\n'+text;
  const run = {session:'child',agent:'reg',ended:true,requests:1,final};
  const event = {details:{results:[{agent:role,agentSource:'user',id:'reg',exitCode:0,truncated:false,output:final}]}};
  try { return verdict(run,event).conclusion===text; } catch { return false; }
};
const replies = new Map();
for (const sep of ['\n', '\n   ', '\r\n', '\n\t', '\u2028']) {
  for (const word of ['Partial', 'partial', 'Partial-staging', 'Done reviewing']) {
    replies.set('Candidate patch passed.' + sep + word + ' staging checks passed.', true);
  }
  for (const label of ['PARTIAL only', 'PARTIAL', 'Partial: needs changes', 'partial — still checking',
    'DONE', 'DONE PASS', 'Done pass', 'DONE FAIL', 'Blocked', 'BLOCKED Unverified', 'needs_decision', 'NEEDS_DECISION']) {
    replies.set('Candidate patch passed.' + sep + label, false);
  }
}
const fields = new Map();
for (const [number,all,zero] of [['0',false,true],['1',true,false],['1,000',true,false],['1/3',false,false],
  ['0/3',false,true],['3/3',true,false],['0%',false,true],['100%',true,false],['99%',false,false]]) {
  for (const sep of [': ', '=', '：', ' = ']) {
    for (const state of ['Passed','Failed','Skipped']) for (const noun of ['tests','checks']) {
      fields.set('npm test passed, '+state+' '+noun+sep+number, state==='Passed' ? all : zero);
    }
    for (const state of ['通过','失败','跳过','未执行','未运行']) for (const noun of ['测试','检查','校验']) {
      fields.set('npm test 通过，'+state+noun+sep+number, state==='通过' ? all : zero);
    }
  }
}
for (const [name,input] of [['replies',replies],['fields',fields]]) {
  const errors = [];
  for (const [text,expected] of input) {
    const actual = accept(text);
    if (input===fields) assert.equal(actual,passed(text),text);
    if (actual!==expected) errors.push({text,expected});
  }
  console.log(name,input.size,errors.filter(x=>x.expected).length,errors.filter(x=>!x.expected).length);
  if (process.argv[2]==='after') assert.deepEqual(errors.slice(0,5),[]);
  else assert(process.argv[2]==='before' && errors.length>0);
}
