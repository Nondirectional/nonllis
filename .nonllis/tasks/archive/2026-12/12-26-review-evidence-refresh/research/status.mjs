// 用同一份明确的结论核对手动收尾与受管终态。只构造回执，不启动真实子角色。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const source = path => import(pathToFileURL(resolve(path)));
const { validateCloseInput } = await source('extensions/nonllis/close-evidence.ts');
const { verdict, role } = await source('omp/reviewer.mjs');
const cases = new Map();
for (const subject of ['评审','独立评审结果','复核回执','验收证据']) {
  for (const status of ['已过期','失效','无效','缺失','未确认','未执行']) {
    for (const reason of ['','：补丁有变化','（范围改变）','。需要更新','，补丁有变化','；请重试','因依赖有变化']) {
      cases.set('测试通过，'+subject+status+reason,false);
    }
  }
}
for (const subject of ['review','independent review is','review status:','verdict is','approval']) {
  for (const status of ['expired','invalid','stale','missing','incomplete','unavailable']) {
    for (const reason of ['',': new patch',' (new patch)','; scope changed',', patch changed',' after edits',' - check again']) {
      cases.set('Tests passed. '+subject+' '+status+reason,false);
    }
  }
}
for (const status of ['过期','失效','缺失','无效','未确认','未执行']) {
  cases.set('独立评审'+status+'的记录处理通过',true);
  cases.set('复核'+status+'时的恢复逻辑通过',true);
}
for (const status of ['expired','invalid','stale','missing','incomplete','unavailable']) {
  cases.set('Review '+status+'-record handling passed',true);
  cases.set('Review of '+status+' records passed: no issues',true);
}
if (process.argv[3]==='fields') {
  cases.clear();
  for (const sep of [':','：','=','＝',' = ']) {
    for (const state of ['missing','expired','stale','required','unavailable','incomplete']) {
      cases.set('Tests passed. Review status'+sep+state,false);
      cases.set('Tests passed. Review'+sep+state+' (scope changed)',false);
    }
    for (const state of ['过期','无效','已失效','缺失','未执行']) {
      cases.set('单测通过，评审状态'+sep+state,false);
      cases.set('单测通过，独立评审'+sep+state+'：需重查',false);
      cases.set('检查评审状态'+sep+state+'的记录处理，验证通过',true);
    }
  }
  for (const subject of ['further','additional','more']) {
    for (const noun of ['review','independent review','re-review']) {
      for (const action of ['required','is required','needed','necessary']) {
        const clause=[subject,noun,action].join(' ');
        cases.set('Reviewed patch passed. No '+clause+'.',true);
        cases.set('Reviewed patch passed. '+clause+'.',false);
        cases.set('Reviewed patch passed. No '+clause+'. Review expired.',false);
      }
    }
  }
}
if (['action','cn'].includes(process.argv[3])) {
  cases.clear();
  for (const subject of ['review','independent review','fresh review','re-review']) {
    for (const verb of ['performed','conducted','completed','done','carried out','provided']) {
      for (const end of ['.',' for the new patch.',' (changed scope).']) {
        for (const phrase of ['No '+subject+' was ','No '+subject+' has been ',subject+' was not ',
          subject+' has not yet been ',subject+' was never ']) {
          cases.set('Build passed. '+phrase+verb+end,false);
        }
      }
    }
  }
  // 保留 action 初测的输入和分母。cn 模式对相同的词双向生成，并加入常用变体。
  const both = process.argv[3]==='cn';
  const subjects = ['评审','独立评审','复核','复审'];
  const verbs = ['进行','安排','完成','开展','执行','发起'];
  const negations = ['没有','未'];
  if (both) {
    subjects.push('审查','审核','自检','初审','验收');
    verbs.push('做','启动','开始','做过');
    negations.push('没');
  }
  for (const subject of subjects) for (const verb of verbs) for (const neg of negations) {
    cases.set('构建通过，'+neg+verb+subject+'。',false);
    if (both) {
      cases.set('构建通过，'+subject+neg+verb+'。',false);
      cases.set('构建通过，'+subject+'还'+neg+verb+'：需确认',false);
    }
  }
  for (const noun of ['issues','blockers','comments','findings']) {
    cases.set('Reviewed patch passed. No review '+noun+' found.',true);
  }
  for (const action of ['required','needed','necessary']) {
    cases.set('Reviewed patch passed. No further review '+action+'.',true);
  }
}
const errors = [];
for (const [conclusion,ok] of cases) {
  const input = { name:'12-23-demo',summary:'核对结论',tests:['npm test passed'],review:{
    kind:'independent',outcome:'passed',source:'thread-17',conclusion,commits:['a'.repeat(40)]
  }};
  const final = 'DONE PASS\n'+conclusion;
  const run = {session:'child',agent:'registry-id',ended:true,requests:1,final};
  const child = {agent:role,agentSource:'user',id:run.agent,exitCode:0,truncated:false,output:final};
  const accept = op => { try { op(); return true; } catch { return false; } };
  const manual = accept(()=>validateCloseInput(input));
  const managed = accept(()=>verdict(run,{details:{results:[child]}}));
  assert.equal(manual,managed);
  if (ok!==manual) errors.push({conclusion,ok});
}
console.log(cases.size,errors.filter(x=>x.ok).length,errors.filter(x=>!x.ok).length);
if (process.argv[2]==='after') assert.deepEqual(errors,[]);
else assert(process.argv[2]==='before' && errors.some(x=>!x.ok));
