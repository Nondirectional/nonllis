// 对比同一份合成报告在共享收尾、omp 预览和独立结论中的结果，不使用模型。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const source = path => import(pathToFileURL(resolve(path)));
const { validateCloseInput } = await source('extensions/nonllis/close-evidence.ts');
const { validatePreview } = await source('omp/draft.mjs');
const { verdict, role } = await source('omp/reviewer.mjs');
const accept = op => { try { op(); return true; } catch { return false; } };
const input = (tests, conclusion = '候选补丁复核通过', kind = 'independent') => ({
  name:'12-23-demo', summary:'复核', tests, review:{
    kind, outcome:'passed', conclusion, commits:['a'.repeat(40)],
    ...(kind === 'self' ? {} : { source:'thread-17' }),
  },
});
const checks = new Map();
const positive = ['pass','tests pass','passed', 'tests passed', 'checks passed', '通过', '测试通过', '校验通过'];
const negative = ['skip','fail','tests fail','skipped','failed','errors','tests skipped','checks not run','tests failed','跳过','检查未执行','错误','测试失败'];
for (const [part,total] of [[0,12],[1,12],[12,12],[13,12],[0,0],[1000,1000],[999,1000]]) {
  const n = part.toLocaleString('en-US'), d = total.toLocaleString('en-US');
  for (const sep of ['/', ' / ', '／', ' of ', ' out of ']) {
    const value = n+sep+d;
    for (const state of [...positive,...negative]) {
      const ok = positive.includes(state) ? part>0 && part===total : part===0;
      const unit = /[\u4e00-\u9fa5]/.test(state) ? ' 项' : ' ';
      for (const field of [value+unit+state, state+': '+value, state+'='+value]) {
        for (const suffix of ['', ', 1/12 tests failed']) {
          checks.set('npm test passed, '+field+suffix, ok && !suffix);
        }
      }
    }
  }
}
for (const n of ['0','1','100','101','0.0','1.5','99.9','100.0','100.000']) {
  for (const state of [...positive,...negative]) {
    const ok = positive.includes(state) ? Number(n)===100 : Number(n)===0;
    for (const field of [n+'% '+state, state+': '+n+'%',state+'='+n+'％']) checks.set('npm test passed, '+field,ok);
  }
}
for (const f of ['passed: 12 / 12 skipped: 0 / 12','failed: 0 / 12 passed: 12 / 12','12 passed / 0 skipped','passed: 12 / skipped: 0','passed: 12 / 0 failed','failed: 0 / 12 passed',
  '12/12 tests passed, 0/12 tests skipped','12/12 passed 0/12 skipped','0/12 tests failed 12/12 tests passed',
  '12/12 项测试通过，0/12 项跳过','checks passed: 12/12, checks not run: 0/12','100% tests passed, 0 tests failed out of 12']) {
  checks.set('npm test: '+f,true);
}
for (const f of ['0/12 tests passed','12/12 tests passed, 1/12 tests skipped','99% tests passed','0% tests passed','4/5 passed',
  '5/5 tests passed 1/5 tests failed','0/12 项测试通过','12/12 项通过，1/12 项跳过','checks passed: 12/12, checks not run: 1/12']) {
  checks.set('npm test: '+f,false);
}
const mismatches=[];
for (const [test,ok] of checks) {
  const tests=[test];
  const manual=accept(()=>validateCloseInput(input(tests)));
  assert.equal(manual,accept(()=>validatePreview({files:[{path:'a.txt'}],subject:'work',tests})),test);
  if (manual!==ok) mismatches.push({test,ok});
}
console.log('counts',checks.size,mismatches.filter(x=>x.ok).length,mismatches.filter(x=>!x.ok).length);
const self=[], independent=[];
let selfCount=0, independentCount=0;
const reviewed = conclusion => {
  const final = 'DONE PASS\n'+conclusion;
  return accept(()=>verdict({session:'child',agent:'reg',ended:true,requests:1,final},
    {details:{results:[{agent:role,agentSource:'user',id:'reg',exitCode:0,truncated:false,output:final}]}}));
};
assert(reviewed('Reviewed the patch. All tests passed.'));
for (const suffix of [
  '没有独立评审。','无独立评审。','No independent review required.','No independent review was needed.',
  '未进行独立评审。','独立评审未进行。','未开展独立复核。','没有进行独立评审。','未执行独立审查。',
  'No independent review was performed.', 'No independent review was done.', 'Independent review was not conducted.',
  'An independent review was not performed.', 'No independent review.',
]) {
  const conclusion = 'Line-by-line self-check of patch and full suite passed. '+suffix;
  const tests=['npm test passed'];
  const accepted = accept(()=>validateCloseInput(input(tests,conclusion)));
  assert.equal(accepted,reviewed(conclusion),conclusion);
  independentCount++;
  if (accepted) independent.push(suffix);
  selfCount++;
  if (!accept(()=>validateCloseInput(input(tests,conclusion,'self')))) self.push(suffix);
  for (const extra of ['自检仍待处理。','独立评审待确认。','自检未进行。','未开展自检。','自检没有完成。','独立评审未通过。','Review expired.',
    'No self-check was performed.', 'Self-check was not performed.', 'Self-review was not done.', 'Self check failed.']) {
    selfCount++;
    if (accept(()=>validateCloseInput(input(tests,conclusion+extra,'self')))) self.push([suffix,extra]);
  }
}
console.log('self',selfCount,self.length,'independent',independentCount,independent.length);
if (process.argv[2]==='after') {
  assert.deepEqual(mismatches.slice(0,10),[]);
  assert.deepEqual(self.slice(0,10),[]);
  assert.deepEqual(independent,[]);
} else {
  assert.equal(process.argv[2],'before');
  assert(mismatches.some(x=>x.ok) && mismatches.some(x=>!x.ok) && self.length);
}
