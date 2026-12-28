// 共享收尾和受管入口必须对同一条有来源的结论给出相同判断。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const source = path => import(pathToFileURL(resolve(path)));
const { validateCloseInput } = await source('extensions/nonllis/close-evidence.ts');
const { verdict, role } = await source('omp/reviewer.mjs');
const accept = f => { try { f(); return true; } catch { return false; } };
const fields=new Map(), counts=new Map();
for (const label of ['review status','review outcome','review verdict','review result','status','review','评审状态','独立评审结论','复核结果','验收状态']) {
  for (const sep of [': ', ' = ', '：','＝']) {
    for (const state of ['PARTIAL','NEEDS_DECISION','DONE FAIL','BLOCKED','CHANGES_REQUESTED','INCOMPLETE','PASSED','DONE PASS']) {
      for (const quote of ['', '**','"','\x60']) {
        for (const suffix of ['.', ' - after checks.']) {
          fields.set(label+sep+quote+state+quote+suffix, ['PASSED','DONE PASS'].includes(state));
        }
      }
    }
  }
}
for (const state of ['PARTIAL','BLOCKED','NEEDS_DECISION','Partial: missing','PARTIAL not completed','needs_decision with user','Partial review only.']) {
  for(const sep of ['\n','\n  ','\r\n','\u2028']) fields.set(sep+state,false);
}
for (const phrase of ['Partial staging checks passed.', 'Review partial staging and verify index.',
  '按评审状态=PARTIAL的记录进行筛选，校验通过','Review status: PASSED. Partial staging checks passed.']) fields.set(phrase,true);
for (const n of ['0','1','10','1,000','0/12','1/12','0%','25%','zero']) {
  for (const label of ['change requested','changes requested','further changes requested','additional changes requested']) {
    for (const phrase of [n+' '+label,label+': '+n,label+' = '+n,label+'：'+n]) {
      const ok = ['0','0/12','0%','zero'].includes(n);
      counts.set(phrase,ok);
      counts.set(phrase+'. Review expired.',false);
      counts.set(phrase+'. Changes requested: 1',false);
      counts.set(phrase+'. Review status: PARTIAL',false);
    }
  }
}
for(const prefix of ['Required changes','Requested changes']) {
  for(const sep of [': ', ' = ', '：','＝']) {
    counts.set(prefix+sep+'0', true);
    counts.set(prefix+sep+'1', false);
  }
}
for (const phrase of ['Changes requested: none','No more changes requested','No changes requested, 0 skipped','Changes requested: 0. No further changes requested.']) counts.set(phrase,true);
for (const phrase of ['0 changes requested: 1','No changes requested: 1','Changes requested.','1 change requested.','0 changes requested, changes requested']) counts.set(phrase,false);
for(const [name,cases] of [['fields',fields],['counts',counts]]) {
  const errors=[]; let disagreements=0;
  for (const [suffix,ok] of cases) {
    const conclusion='Reviewed patch passed. '+suffix;
    const params={ name:'12-23-demo',summary:'复核',tests:['npm test passed'],review:{
      kind:'independent',source:'thread-1',commits:['a'.repeat(40)],outcome:'passed',conclusion,
    }};
    const final='DONE PASS\n'+conclusion;
    const run={ session:'child',agent:'reg',ended:true,requests:1,final };
    const event={ details:{ results:[{agent:role,agentSource:'user',id:'reg',exitCode:0,truncated:false,output:final}] } };
    const manual=accept(()=>validateCloseInput(params));
    const managed=accept(()=>verdict(run,event));
    if (manual!==managed) disagreements++;
    if (ok!==manual || ok!==managed) errors.push({suffix,ok});
  }
  console.log(name,cases.size,errors.filter(x=>x.ok).length,errors.filter(x=>!x.ok).length,disagreements);
  if (process.argv[2]==='after') assert.deepEqual(errors.slice(0,5),[]);
  else assert(process.argv[2]==='before' && errors.length>0);
}
