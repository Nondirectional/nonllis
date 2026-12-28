// 对同一记录换常用行内排版，核对内容不改写、状态不反转。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const source = path => import(pathToFileURL(resolve(path)));
const { validateCloseInput } = await source('extensions/nonllis/close-evidence.ts');
const { verdict, role } = await source('omp/reviewer.mjs');
const { validatePreview } = await source('omp/draft.mjs');
const accept = op => { try { return op()!==false; } catch { return false; } };
const manual = (test,conclusion) => accept(()=> {
  const data = validateCloseInput({ name:'12-23-demo',summary:'复核',tests:[test],review:{
    kind:'independent',source:'thread-1',commits:['a'.repeat(40)],outcome:'passed',conclusion,
  }});
  return data.review.conclusion===conclusion && data.tests[0]===test;
});
const managed = (conclusion,first='DONE PASS') => {
  const final=first+'\n'+conclusion;
  const run={session:'child',agent:'reg',ended:true,requests:1,final};
  const event={details:{results:[{agent:role,agentSource:'user',id:'reg',exitCode:0,truncated:false,output:final}]}};
  return accept(()=>verdict(run,event).conclusion===conclusion);
};
const checks=new Map(),reviews=new Map(),managedOnly=new Map();
for (const mark of ['', '*','**','***','__','_','\x60','\x60\x60']) {
  const wrap = s => mark+s+mark;
  const variants=(key,val,sep) => {
    const label=key+sep;
    return [wrap(key)+sep+' '+val,wrap(label)+' '+val,label+' '+wrap(val),wrap(label+' '+val),
      wrap(label)+' '+wrap(val),wrap(key)+sep+' '+wrap(val)];
  };
  for(const sep of [':','=', '：','＝']) {
    for (const label of ['Passed tests','Failed tests','Skipped tests','测试通过','检查未执行']) {
      for(const n of ['0','1','12/12','0/12','1/12']) {
        const ok = /Passed|通过/.test(label) ? n==='1'||n==='12/12' : n==='0'||n==='0/12';
        for (const form of variants(label,n,sep)) checks.set('npm test passed. '+form,ok);
      }
    }
    for (const label of ['Review status','Review outcome','Review','评审状态','独立评审']) {
      for(const state of ['PARTIAL','NEEDS_DECISION','BLOCKED','INCOMPLETE','PASSED','DONE PASS']) {
        for(const form of variants(label,state,sep)) reviews.set('Reviewed patch passed. '+form,['PASSED','DONE PASS'].includes(state));
      }
    }
    for (const state of ['PARTIAL scope changed', 'NEEDS_DECISION ask first', 'Partial review only.']) {
      for (const form of variants('Review',state,sep)) reviews.set('Reviewed patch passed. '+form,false);
    }
    for(const noun of ['Changes requested','Requested changes']) {
      for(const n of ['1','0']) for(const form of variants(noun,n,sep)) reviews.set('Reviewed patch passed. '+form,n==='0');
    }
    for (const phrase of ['Partial staging checks passed.', 'missing evidence handling passed.',
      'expired session handling passed.','incomplete results handling passed.', 'Review of expired records passed.']) {
      for(const form of variants('Review',phrase,sep)) reviews.set(form,true);
    }
  }
  for (const lead of ['','- ', '  + ','1. ']) {
    for (const state of ['PARTIAL','NEEDS_DECISION','BLOCKED']) reviews.set('Reviewed patch passed.\n'+lead+wrap(state),false);
    managedOnly.set('Reviewed patch passed.\n'+lead+wrap('DONE PASS'),false);
  }
  if (mark) assert(!managed('Reviewed patch passed.',wrap('DONE PASS')));
}
if (process.argv[3]==='bullets') {
  for(const cases of [checks,reviews,managedOnly]) cases.clear();
  for (const mark of ['', '*','**','***','__','_','\x60','\x60\x60']) {
    const wrap=s=>mark+s+mark;
    for (const lead of ['* ','  * ','- ','+ ','1. ','1) ','> ','## ','* - ','> * ']) {
      const review='Reviewed patch passed.\n'+lead;
      for (const state of ['PARTIAL','BLOCKED','NEEDS_DECISION','PASSED']) {
        reviews.set(review+wrap('Review status:')+' '+state,state==='PASSED');
        if(state!=='PASSED') reviews.set(review+wrap(state),false);
      }
      managedOnly.set(review+wrap('DONE PASS'),false);
      reviews.set(review+wrap('Partial staging checks passed.'),true);
      for (const n of ['0','1']) {
        for(const label of ['Changes requested','Requested changes']) {
          reviews.set(review+wrap(label+':')+' '+n,n==='0');
        }
        for (const label of ['Passed tests','Failed tests','Skipped tests']) {
          for(const start of ['npm test passed.\n'+lead,'npm test -- *.ts passed. ','npm test -- **/*.ts passed. ']) {
            checks.set(start+wrap(label+':')+' '+n,label==='Passed tests' ? n==='1' : n==='0');
          }
        }
      }
    }
  }
}
const scope=new Map();
if (process.argv[3]==='labels') {
  for(const cases of [checks,reviews,managedOnly]) cases.clear();
  const prefix='Reviewed patch passed.\n';
  for(const key of ['Review status','review outcome','review_state','reviewStatus','status','verdict','review',
    'approval','review-result','conclusion','decision','评审状态','独立复核结论','复审结果','审核','验收状态']) {
    for (const state of ['PARTIAL','expired','NEEDS_DECISION','incomplete','unknown','stale','invalid',
      'BLOCKED','CHANGES_REQUESTED','未确认','已过期','部分完成','PASSED','DONE PASS','通过']) {
      const ok=['PASSED','DONE PASS','通过'].includes(state);
      const entry={[key]:state};
      for(const obj of [entry,{...entry,files:2},{files:2,...entry},{review:entry},[entry]]) {
        reviews.set(prefix+JSON.stringify(obj),ok);
      }
      if (ok) {
        for(const line of [key+': '+state,key+'='+state,'* **'+key+':** '+state,JSON.stringify(entry)]) {
          scope.set(line,false);
          scope.set('Dependency changes checked. '+line,true);
        }
      }
    }
  }
  for(const noun of ['Status checks','Approval tests','状态检查','结果校验']) {
    scope.set(noun+(/^[A-Z]/.test(noun)?' passed':'通过'),true);
  }
  for(const empty of ['','none','N/A','null','无','未填写']) {
    scope.set(JSON.stringify({status:'PASSED',scope:empty}),false);
    scope.set('评审状态：通过，范围：'+empty,false);
  }
  for (const noun of ['Passed tests','Passed test cases','测试用例通过','通过用例','Skipped','Skipped test cases','失败测试用例','未运行用例']) {
    for (const n of [0,1,'0/12','1/12','12/12','100%','0%']) {
      const ok = /Passed|通过/.test(noun) ? n===1 || n==='12/12' || n==='100%' : /^0(?:$|[/%])/.test(n);
      for(const obj of [{[noun]:n,files:2},{files:2,[noun]:n}]) checks.set('npm test passed. '+JSON.stringify(obj),ok);
    }
  }
  for(const noun of ['test cases','test case','test-cases','cases','unit tests','unit test cases','integration tests',
    'integration test cases','regression tests','e2e tests','测试用例','用例','集成测试','回归测试用例','单元测试用例']) {
    const cn=/[\u4e00-\u9fa5]/.test(noun);
    for (const [name,ok] of [['0/12',false],['4/12',false],['12/12',true],['0',false],['1',true],['100%',true],['0%',false]]) {
      for(const state of cn?['通过','已跳过','失败','未运行']:['passed','skipped','failed','not run']) {
        const positive=/passed|通过/.test(state);
        const pass=positive?ok:/^0(?:$|%|\/)/.test(name);
        const unit=cn?' 个':' ', gap=cn?'':' ';
        for(const field of [name+unit+noun+gap+state,noun+gap+state+': '+name,state+gap+noun+': '+name]) {
          checks.set('npm test passed. '+field,pass);
        }
      }
    }
    for(const [passed,skipped] of [[0,12],[12,0],[11,1],[12,1]]) {
      const summary=cn ? passed+'/12 个'+noun+'通过，'+skipped+'/12 个'+noun+'跳过' :
        passed+'/12 '+noun+' passed, '+skipped+'/12 '+noun+' skipped';
      checks.set('npm test: '+summary,passed===12 && skipped===0);
    }
  }
}
if (process.argv[3]==='equivalent') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const prefix='Reviewed patch passed.\n';
  for (const state of ['skipped','inconclusive','not done','unavailable','absent','unconfirmed','unknown',
    'required','overdue','unverified','incomplete','expired','invalid','stale','necessary','needed',
    'NOT_RUN','NOT_PERFORMED','PARTIAL','NEEDS_DECISION','changes_requested','in progress','not started',
    'partially complete','not completed','NOT_APPROVED','NOT_PASSED','REQUEST_CHANGES','requested changes','needs changes','BLOCKED','已过期','未执行','已跳过','未确认','部分完成',
    '需要修改','待决策','需复审','待处理','缺失','不可用','待修改','PASSED','approved','DONE PASS','通过']) {
    const ok=['PASSED','approved','DONE PASS','通过'].includes(state);
    for(const key of ['Review status','reviewStatus','review_state','review-outcome','review','status','verdict','评审状态','评审结果']) {
      for(const form of [key+': '+state,'**'+key+':** '+state,key+'='+state,JSON.stringify({[key]:state}),
        JSON.stringify({[key]:state,files:2},null,2),JSON.stringify({files:2,[key]:state}),JSON.stringify({review:{[key]:state}})]) {
        reviews.set(prefix+form,ok);
      }
    }
  }
  for(const key of ['评审状态','独立复核结论','审核结果','评审结论','验收状态','复审结果']) {
    for(const sep of ['是','为',' = ',' 为 ',' 是 ','为：','：','']) {
      for(const value of ['通过','已通过','PASS','PASSED']) {
        const line=key+sep+value;
        if (!sep && /^[A-Z]/.test(value)) continue;
        scope.set(line,false);
        scope.set('核对依赖变更，'+line,true);
      }
    }
  }
  for(const empty of [null,[],{},true,false,'','none','N/A','null','无','未填写']) {
    for(const key of ['scope','范围']) {
      const entry={[key]:empty,status:'PASSED'};
      scope.set(JSON.stringify(entry),false);
      scope.set(JSON.stringify({...entry,[key]:['task files']}),true);
    }
  }
  for (const [n,all,zero] of [['0/12',false,true],['4/12',false,false],['12/12',true,false],
    ['100%',true,false],['1',true,false],['0',false,true]]) {
    for(const noun of ['测试用例','单元测试','检查','校验','用例','']) {
      for(const adverb of ['',' ','已',' 已 ','已经','均',' 都已 ',' 全部 ','均已','已全部']) {
        for(const verb of ['通过','失败','跳过']) {
          checks.set('npm test 通过，'+n+' 项'+noun+adverb+verb,verb==='通过'?all:zero);
        }
      }
      for(const gap of ['',' ']) for(const verb of ['未执行','未运行','已跳过','已被跳过']) {
        checks.set('npm test 通过，'+n+' 项'+noun+gap+verb,zero);
      }
    }
    for (const noun of ['test cases','tests','checks','unit tests']) {
      for(const aux of ['','were ','are ','have been ','have ','had been ','successfully ','have successfully ']) {
        for(const verb of ['passed','failed','skipped']) {
          checks.set('npm test passed. '+n+' '+noun+' '+aux+verb,verb==='passed'?all:zero);
        }
      }
    }
  }
  for (const n of ['0/12', '4/12', '12/12']) {
    for(const adverb of ['已',' ',' 已 ']) checks.set('npm test：'+n+' 个测试用例'+adverb+'通过',n==='12/12');
  }
}
if (process.argv[3]==='claims') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const prefix='Reviewed patch passed.\n';
  for (const state of ['REQUEST_CHANGES','REQUESTED_CHANGES','requested changes','required changes',
    'changes requested','changes required','NEEDS_CHANGES','needs changes','changes_requested']) {
    for(const reason of ['',' - add coverage',': add coverage',' because of a failing test',' (update coverage)','：请补充测试']) {
      for(const key of ['Review status','reviewOutcome','review_state','review','评审状态']) {
        for(const form of [key+': '+state+reason,'**'+key+':** '+state+reason,key+'='+state+reason,
          JSON.stringify({[key]:state+reason}),JSON.stringify({review:{[key]:state+reason}})]) reviews.set(prefix+form,false);
      }
    }
  }
  for (const key of ['Changes requested','Requested changes','Required changes']) {
    for (const value of ['0','0/12','none','zero','1','1/12']) {
      for(const lead of ['Review: ','']) reviews.set(prefix+lead+key+': '+value,!value.startsWith('1'));
    }
  }
  for(const label of ['passed','ok','approved','通过','passed tests','passed test cases']) {
    for(const reason of [' - check results',' due to coverage',' (lint)',' skipped: false']) {
      const field=label+': false'+reason;
      checks.set('npm test passed. '+field,false);
      reviews.set(prefix+field,false);
    }
    for (const v of [[],{},-1]) {
      const obj=JSON.stringify({[label]:v});
      checks.set('npm test passed. '+obj,false);
      reviews.set(prefix+obj,false);
    }
  }
  for(const state of [false,null,'PARTIAL','skipped','unknown','not run','incomplete','unverified','expired','FAILED','BLOCKED','PASSED']) {
    for (const label of ['status','outcome','result','状态']) {
      const field=JSON.stringify({[label]:state});
      checks.set('npm test passed. '+field,state==='PASSED');
      reviews.set(prefix+field,state==='PASSED');
    }
  }
  for(const line of ['Review completed, no issues found.','Review passed with no issues found.',
    '评审结论为未发现问题','审核通过，没有发现问题','Review complete: no issues found.']) {
    scope.set(line,false);
    scope.set('Dependency update reviewed. '+line,true);
  }
  for (const claim of ['未发现问题','未发现缺陷','未发现阻断问题','未发现遗留问题','无问题','无未解决缺陷','评审后未发现缺陷',
    'No issues','No issues found','No findings','No findings were reported','No issues were identified','no issues detected']) {
    for(const label of ['','Review: ','评审结论：','**Review status:** ','* 评审结论：']) {
      scope.set(label+claim,false);
      scope.set('Checked patch and dependencies. '+label+claim,true);
    }
  }
  for(const key of ['passed','pass','ok','approved','通过','failed','skipped','失败','跳过']) {
    const positive=['passed','pass','ok','approved','通过'].includes(key);
    for (const v of [true,false,'true','false','yes','no','是','否',null,'unknown','']) {
      const expected=positive ? [true,'true','yes','是'].includes(v) : [false,'false','no','否'].includes(v);
      const forms=[JSON.stringify({[key]:v}),JSON.stringify({files:2,[key]:v}),JSON.stringify({[key]:v,files:2})];
      if(v!=='') forms.push(key+'='+v,'**'+key+':** '+v,key+'：'+v);
      for(const form of forms) {
        checks.set('npm test passed. '+form,expected);
        if (positive) {
          checks.set('npm test '+form,expected);
          scope.set(form,false);
        }
        reviews.set(prefix+form,expected);
      }
    }
  }
}
if (process.argv[3]==='standalone') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const prefix='Reviewed patch passed.';
  for(const key of ['pass','passed','ok','OK','approved','通过']) {
    for(const n of [0,'0','0.0%','0/12','1/12',1,'1',12,'12/12','100%']) {
      const all=[1,'1',12,'12/12','100%'].includes(n);
      for(const field of [key+'='+n,key+': '+n,'**'+key+':** '+n,JSON.stringify({[key]:n}),
        JSON.stringify({files:2,[key]:n}),JSON.stringify({[key]:n,files:2}),n+' '+key]) {
        for(const lead of ['npm test ','npm test passed. ']) checks.set(lead+field,all);
        for(const lead of ['Checked patch. ',prefix+' ']) reviews.set(lead+field,all);
      }
    }
  }
  for(const key of ['pass','passed','ok','approved','通过']) {
    for(const value of ['not run','skipped','N/A','null','invalid','incomplete','?','none','unknown','false','0',
      'true','yes','1','1,000','1/12','12 out of 12','12/12','100%']) {
      const ok=['true','yes','1','1,000','12 out of 12','12/12','100%'].includes(value);
      for(const field of [JSON.stringify({[key]:value}),key+': "'+value+'"',key+"='"+value+"'"]) {
        for(const lead of ['npm test ','npm test passed. ']) checks.set(lead+field,ok);
        for(const lead of ['Checked patch. ',prefix+' ']) reviews.set(lead+field,ok);
      }
    }
  }
  for(const lead of ['\n','\n* ','\n- ','\n1. ','\n> ','\n* Review status: ','\n结果：','\nreviewStatus=']) {
    for(const key of ['REQUEST_CHANGES','REQUESTED_CHANGES','CHANGES_REQUESTED','NEEDS_CHANGES',
      'Required changes','Requested changes','Changes required','Changes requested','needs changes']) {
      for(const suffix of ['',' - add coverage',': add coverage',' because of the patch','：需要补测']) {
        for(const form of [key,'**'+key+'**','\x60'+key+'\x60']) reviews.set(prefix+lead+form+suffix,false);
      }
    }
    for(const state of ['NOT_RUN','INCONCLUSIVE','INCOMPLETE','UNVERIFIED','STALE','EXPIRED','NOT_APPROVED',
      'NEEDS_DECISION','PARTIAL','BLOCKED','未执行','已过期','已跳过','待决策']) {
      reviews.set(prefix+lead+state,false);
    }
    for(const label of ['Requested changes','Changes requested','Required changes']) {
      for(const n of ['0','0/12','none','zero','1','1/12']) reviews.set(prefix+lead+label+': '+n,!n.startsWith('1'));
    }
    for(const phrase of ['Requested changes have been verified.','All previously requested changes were verified.',
      'Stale session handling passed.', 'Partial staging passed.', 'Expired link checks passed.']) {
      reviews.set(prefix+lead+phrase,true);
    }
  }
}
if (process.argv[3]==='counts') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const prefix='Reviewed patch passed. ';
  for(const verb of ['requested','required']) for(const noun of ['change','changes']) {
    for(const key of [noun+' '+verb,verb+' '+noun]) {
      for(const lead of ['','\n* ','Review: ','Review status=']) {
        for(const value of ['0','1','20','1,234','0/12','1/12','0%','10%','none','zero']) {
          const ok=['0','0/12','0%','none','zero'].includes(value);
          for(const sep of [': ','=', '：',' = ']) {
            for(const field of [key+sep+value,'**'+key+sep.trim()+'** '+value]) {
              reviews.set(prefix+lead+field,ok);
              reviews.set(prefix+lead+field+', 1 change required',false);
            }
          }
          reviews.set(prefix+lead+(value==='none'?'no':value)+' '+key,ok);
        }
        for(const amount of ['0','No','Zero']) reviews.set(prefix+lead+amount+' '+key+': 1',false);
        for(const extra of ['',' - update coverage',': add coverage']) reviews.set(prefix+lead+key+extra,false);
      }
      for (const verb of ['addressed','verified','resolved']) reviews.set(prefix+'2 '+key+' were '+verb+'.',true);
    }
  }
  for(const key of ['exit','exit code','exit status','ExitCode','exit_code','return code','rc','退出码','退出状态']) {
    for(const verb of ['passed','OK','approved','通过']) {
      for(const code of [0,'00',1,'01',-1,12]) {
        const ok=Number(code)===0;
        for(const sep of [' ',': ', '=', '：']) {
          const field=key+sep+code;
          for(const line of [field+' '+verb,verb+' '+field,field+', '+verb]) {
            checks.set('npm test '+line,ok);
            checks.set('npm test '+line+', 0 checks OK',false);
            checks.set('npm test '+line+', 1 test skipped',false);
            checks.set('npm test '+line+', exit 1',false);
            reviews.set('Checked patch. '+line,ok);
          }
          checks.set('npm test '+field,false);
        }
      }
    }
  }
}
if (process.argv[3]==='subjects') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  // 每条证据成对核查。去掉命令或评审对象后，单独的状态、数量和退出码不能交付。
  const paired=line=>{
    for (const input of [line, '**'+line+'**', '* '+line]) {
      checks.set(input,false);
      checks.set('npm test. '+input,true);
      reviews.set(input,false);
      reviews.set('Checked patch. '+input,true);
    }
  };
  for(const key of ['exit','exit code','exit status','ExitCode','exit_code','return code','rc','退出码','退出状态']) {
    for(const verb of ['passed','OK','approved','通过']) for (const sep of [' ',': ', '=', '：']) {
      for (const code of ['0','00']) {
        const field=key+sep+code;
        for (const text of [field+' '+verb,verb+' '+field,field+', '+verb]) paired(text);
      }
    }
    paired(JSON.stringify({[key]:0,ok:true}));
  }
  for (const verb of ['requested','required']) for(const noun of ['change','changes']) {
    for(const key of [noun+' '+verb,verb+' '+noun]) {
      for(const count of ['0','0/12','0%','0 of 12','0 out of 12','00','0.00%']) {
        for (const field of [count+' '+key,key+': '+count,key+'='+count]) paired('Review passed. '+field);
      }
      for (const field of ['No '+key,'Zero '+key,key+': none',key+': zero']) paired('Review passed. '+field);
    }
  }
  for(const value of ['0','0/12','0%','0 of 12','00','0.00%']) {
    for(const label of ['errors','skipped','tests not run','checks skipped','test cases failed','跳过','测试用例失败','未运行']) {
      paired('Tests passed, '+value+' '+label);
      paired('测试通过，'+label+'：'+value);
    }
  }
  for(const text of ['测试通过，0 项跳过','12/12 test cases passed, 0/12 cases skipped',
    '12 out of 12 tests passed, 0 of 12 failed','12 个测试用例通过，跳过：0/12',
    'Tests passed. No errors.','Tests passed, zero failures','Tests passed, no problems','Tests passed, 0 warnings',
    'Tests passed, no errors or warnings', '测试通过，未发现错误','测试通过，无错误',
    'Review passed. No further review required', 'Review status passed. 0 blocked']) paired(text);
}
if (process.argv[3]==='errors') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  // 同一状态作为正文、对象字段或子对象，标点、引号和顺序不能改变判定。
  const states=['error','ERROR','errors','ERR','Errored','error: missing result','error - invalid output',
    'DENIED','REJECT','unapproved','not accepted','declined','NEEDS_WORK','TIMEOUT','TIMED_OUT','timed out',
    'partially passed','PARTIALLY_PASSED','partial pass','partially approved','waiting','错误','错误：需修复',
    '拒绝','已驳回','超时','异常','中断','暂停','未审','未决','部分通过','未通过','已拒绝',
    'FAIL','skipped','NOT_DONE','pending','changes_requested','invalid','PASS','OK','approved','通过'];
  for(const key of ['status','reviewStatus','testStatus','check_status','review_state','review-result','verdict','decision','review','状态','评审结论','审核结果']) {
    for(const value of states) {
      const ok=['PASS','OK','approved','通过'].includes(value);
      const entry={[key]:value};
      for(const field of [key+': '+value,key+'='+value,'**'+key+':** '+value,JSON.stringify(entry),
        JSON.stringify({...entry,files:2}),JSON.stringify({files:2,...entry}),JSON.stringify({review:entry}),
        JSON.stringify([entry]),JSON.stringify(entry,null,2),JSON.stringify({[key]:'  '+value+'  '})]) {
        checks.set('npm test passed.\n'+field,ok);
        reviews.set('Checked patch passed.\n'+field,ok);
      }
    }
    for (const line of [JSON.stringify({[key]:''}),JSON.stringify({[key]:'  '})]) {
      checks.set('npm test passed. '+line,false);
      reviews.set('Checked patch passed. '+line,false);
    }
    for (const value of ['error handling passed','error mapping checks passed','timeout handling passed',
      '错误处理通过','超时重试测试通过','异常恢复通过','errors: 0. Tests passed','错误：0，测试通过']) {
      checks.set('npm test. '+key+': '+value,true);
      reviews.set('Checked patch. '+key+': '+value,true);
    }
  }
  for (const state of states) {
    const ok=['PASS','OK','approved','通过'].includes(state);
    for (const form of [state,'* **'+state+'**']) {
      checks.set('npm test passed.\n'+form,ok);
      reviews.set('Checked patch passed.\n'+form,ok);
    }
  }
  for (const prefix of ['Tests passed','Review passed','All checks passed','0 failed, 12 passed']) {
    for(const join of [' and ',' or ', ' with ', ', and ', ' plus ', ' as well as ', ' & ', ' / ']) {
      for(const suffix of ['no issues found','no errors','0 failed','0 skipped','0 failed and 0 skipped',
        'no further changes required','0 changes requested','no findings were reported']) {
        const text=prefix+join+suffix;
        checks.set(text,false);
        checks.set('npm test. '+text,true);
        reviews.set(text,false);
        reviews.set('Checked patch. '+text,true);
      }
    }
  }
  for(const prefix of ['测试通过','评审通过','所有检查通过']) {
    for (const join of ['且','并','并且','，也','，且','，','，并且','以及','同时']) {
      for(const suffix of ['未发现问题','无错误','无失败','0 项跳过','0 项失败','无错误且无失败']) {
        const text=prefix+join+suffix;
        checks.set(text,false);
        checks.set('npm test。'+text,true);
        reviews.set(text,false);
        reviews.set('核对补丁。'+text,true);
      }
    }
  }
}
if (process.argv[3]==='flags') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const positive=['passed','pass','ok','approved','通过'];
  for (const key of [...positive,'failed','skipped','errors','失败','跳过','错误','未执行','未运行','未通过','不通过','not run','not approved']) {
    for (const value of ['no','yes','否','是','NO','YES','true','false','unknown','null']) {
      const required=positive.includes(key);
      const ok=required ? /^(yes|true|是)$/i.test(value) : /^(no|false|否)$/i.test(value);
      for (const sep of [': ', '=', '：']) {
        for(const field of [key+sep+value,'**'+key+sep.trim()+'** **'+value+'**']) {
          for(const line of [field,'('+field+')','['+field+']','【'+field+'】','| '+field+' | lint |',
            field+' (scope changed)',field+'（依赖已变）',field+' [lint]',field+' - lint',field+' — lint',
            field+'–lint',field+' / lint',field+'; lint',field+'，校验依赖',field+'：理由',field+'!',field+' because of lint',field+' 因依赖已变',field+' skipped: no']) {
            checks.set('npm test passed. '+line,ok);
            checks.set('npm test '+line,required && ok);
            reviews.set('Checked patch passed. '+line,ok);
            if (required) reviews.set('Checked patch. '+line,ok);
          }
        }
      }
    }
  }
  for(const key of ['Status','reviewStatus','评审结论']) {
    for(const suffix of ['no','no (lint)','no - scope','否，依赖','否（需要修改）','no because of lint']) {
      reviews.set('Checked patch passed. '+key+': '+suffix,false);
      checks.set('npm test passed. '+key+': '+suffix,false);
    }
  }
  for(const key of positive) {
    for(const reason of ['no issues found','no findings','no further changes requested','no changes required',
      'no errors','no failures','no tests skipped','no warnings','no blockers']) {
      checks.set('npm test '+key+': '+reason,true);
      reviews.set('Checked patch. '+key+': '+reason,true);
    }
  }
}
if (process.argv[3]==='next-field') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const keys=['exit','rc','退出码','退出状态','退出状态码'];
  for (const sep of ['',' ','-','_']) keys.push('exit'+sep+'code','exit'+sep+'status','return'+sep+'code');
  for(const key of ['passed','approved','通过','failed','skipped','失败','错误']) {
    const positive=['passed','approved','通过'].includes(key);
    for(const value of ['no','yes','否','是']) {
      const accepted=positive===['yes','是'].includes(value);
      const test=(line,ok)=>{
        for(const text of [line,'**'+line+'**']) {
          checks.set('npm test passed. '+text,ok);
          reviews.set('Checked patch passed. '+text,ok);
          if (positive) {
            checks.set('npm test '+text,ok);
            reviews.set('Checked patch. '+text,ok);
          }
        }
      };
      for(const next of keys) for(const code of [0,1]) {
        const ok=accepted && code===0;
        test(key+'='+value+' '+next+'='+code,ok);
        test(key+': '+value+' '+next+' '+code,ok);
        test(key+'：'+value+' '+next+'：'+code,ok);
        test(next+'='+code+' '+key+'='+value,ok);
        const marked='**'+key+':** **'+value+'** **'+next+':** **'+code+'**';
        checks.set('npm test passed. '+marked,ok);
        reviews.set('Checked patch passed. '+marked,ok);
      }
      for(const field of ['tests passed: 12','test cases passed: 12','Failed tests: 0','Errors=0',
        'review-status=OK','review_status=OK','review status: OK','Changes requested: 0','0 failed','0 errors','0/12 tests skipped','12/12 tests passed',
        '0 项失败','0 项跳过','10 tests passed','skipped 0','failed 0','错误 0','tests not run 0','0 changes required']) {
        test(key+'='+value+' '+field,accepted);
      }
    }
  }
  for(const key of keys) for(const phrase of ['no issues found','no tests skipped','no changes required']) {
    checks.set('npm test passed: '+phrase+', '+key+' 0',true);
    reviews.set('Checked patch. Approved: '+phrase+', '+key+' 0',true);
  }
}
if (process.argv[3]==='boundaries') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  // 后一项既可能是独立字段，也可能只有数量或结论。换序与标点不改变前一项的状态。
  const together=(a,b,ok)=>{
    for(const sep of [' ', ', ', '\n', ' | ']) for(const line of [a+sep+b,b+sep+a]) {
      checks.set('npm test passed. '+line,ok);
      reviews.set('Checked patch passed. '+line,ok);
    }
  };
  const markers=['passed=true','approved=yes','tests=passed','OK: true','test cases passed: 12',
    'review status=ok','OK 12','12 tests passed','0 errors','status: approved','passed','exit code=0',
    'tests passed','tests=OK','OK','rc=0','result=passed','errors=0','0 changes required','Failed: 0',
    'failed=0','checks passed: 2','review_status=PASSED','Review approved','通过','测试通过','0 项跳过'];
  for(const key of ['review_status','status','reviewStatus','verdict','评审状态']) {
    for(const value of ['expired','ERROR','stale','unknown','missing','PARTIAL','invalid','denied','错误',
      '超时','CHANGES_REQUESTED','not approved','PENDING','unavailable','inconclusive','unverified',
      'rejected','timeout','incomplete','PASSED','approved','OK','通过']) {
      for(const next of markers) together(key+'='+value,next,['PASSED','approved','OK','通过'].includes(value));
    }
  }
  for (const title of ['expired token handling','error handling','partial staging','stale pointer handling',
    'invalid record handling','timeout handling','missing file handling']) {
    for(const field of ['approved=yes','OK: true','failed=0','skipped=0']) together('Review: '+title+' passed',field,true);
  }
  for(const key of ['passed','approved','通过','failed','skipped','失败','错误']) for (const v of ['yes','no','是','否']) {
    const wanted=['passed','approved','通过'].includes(key)===['yes','是'].includes(v);
    for (const label of ['OK','approved','passed','tests passed','checks approved','test cases passed','通过']) {
      for(const n of ['12','12/12','100%']) {
        const text=key+'='+v+' '+label+' '+n;
        checks.set('npm test '+text,wanted);
        reviews.set('Checked patch. '+text,wanted);
      }
    }
  }
  for(const key of ['passed','OK','approved','通过']) for(const phrase of ['no issues found','no findings',
    'no errors','no failures','no problems','no tests skipped','no further changes requested']) {
    for(const next of ['skipped=0','failed=0','error=0','status=OK','tests=passed','tests passed: 12']) {
      const text=key+': '+phrase+' '+next;
      checks.set('npm test '+text,true);
      reviews.set('Checked patch. '+text,true);
    }
  }
}
if (process.argv[3]==='values') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  // 后一项既可能是独立字段，也可能只有数量或结论。换序与标点不改变前一项的状态。
  const together=(a,b,ok)=>{
    for(const sep of [' ', ', ', '\n', ' | ', ' / ']) for(const line of [a+sep+b,b+sep+a]) {
      // omp 仅允许在首行独占 DONE PASS，这里只比较字段值。
      if(line.includes('\nDONE PASS')) continue;
      checks.set('npm test passed. '+line,ok);
      reviews.set('Checked patch passed. '+line,ok);
    }
  };
  const markers=['passed=true','approved=yes','tests=passed','OK: true','test cases passed: 12',
    'review status=ok','OK 12','12 tests passed','0 errors','status: approved','passed','exit code=0',
    'tests passed','tests=OK','OK','rc=0','result=passed','errors=0','0 changes required','Failed: 0',
    'failed=0','checks passed: 2','review_status=PASSED','Review approved','通过','测试通过','0 项跳过','outcome=DONE PASS','status=PASSED 0 errors'];
  for(const key of ['review_status','status','reviewStatus','verdict','评审状态']) {
    const good=['PASSED','approved','OK','通过','DONE PASS','"DONE PASS"'];
    for(const value of ['none','N/A','undefined','null','no','否','not applicable','requested changes',
      'required changes','request changes','needs changes','changes required','changes requested','NEEDS_DECISION',
      'expired','ERROR','stale','unknown','PARTIAL','not approved','incomplete','错误','过期','未执行',...good]) {
      for(const next of markers) together(key+'='+value,next,good.includes(value));
      for(const next of ['DONE PASS','Unit tests passed','test cases passed','review approved','checks passed']) {
        together(key+'='+value,next,good.includes(value));
      }
    }
  }
  for (const result of ['DONE PASS','"DONE PASS"','PASSED','OK','approved','通过']) {
    for (const field of ['0 errors','0 tests skipped','0 changes requested','0 requested changes','0 项跳过',
      '12/12 tests passed','12 passed','12 passed 0 failed']) {
      for(const key of ['Review outcome','test-status','status','评审结论']) {
        for(const separator of ['=',': ','：']) {
          const report=key+separator+result+' '+field;
          checks.set('npm test '+report,true);
          reviews.set('Checked patch. '+report,true);
        }
      }
    }
    for(const n of ['1 error','2 skipped','1 of 12 passed','2 changes requested']) together('status='+result,n,false);
  }
  // 正向标志作键时也须核实值。普通“没有问题”和明确过期作对照。
  for(const key of ['passed','approved','OK','通过']) {
    for(const value of ['none','N/A','undefined','not applicable','skipped','expired','invalid','outdated',
      'NOT_RUN','not approved','ERROR','unknown','PARTIAL','未执行','错误','失效']) {
      for(const next of ['approved=yes','status=ok','OK','rc=0']) together(key+'='+value,next,false);
    }
    for(const value of ['no issues found','no errors','error handling tests passed','expired pointer handling passed']) {
      for(const next of ['failed: 0','skipped=0']) together(key+': '+value,next,true);
    }
  }
  for (const key of ['review_status','status','reviewStatus','通过','OK','passed']) {
    for(const value of ['expired','invalid','outdated','unknown','none','N/A','undefined','未执行','错误']) {
      for(const sep of [' + ',' & ',' • ']) {
        for(const line of [key+'='+value+sep+'approved=yes','passed=true'+sep+key+'='+value]) {
          checks.set('npm test '+line,false);
          reviews.set('Checked patch. '+line,false);
        }
      }
    }
  }
}
if (process.argv[3]==='zero-words') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const test=(line,valid)=>{
    checks.set('npm test passed. '+line,valid);
    reviews.set('Checked patch passed. '+line,valid);
  };
  const positive=['pass','passed','OK','approved','Tests passed','checks passed','passed tests','passed checks',
    'Test cases passed','Passed test cases','unit tests passed','passed integration tests'];
  const negative=['failed','fail','failures','errors','error','skipped','skip','not run','Tests failed',
    'Failed tests','Tests skipped','Skipped tests','tests not run','not run tests','checks skipped','skipped checks',
    'test cases skipped','Skipped test cases','Checks failed','Failed checks','Changes requested','requested changes',
    'Changes required','required changes','unit tests failed','skipped integration tests'];
  for (const key of [...positive,...negative]) {
    const ok=negative.includes(key);
    for (const zero of ['0','zero','Zero','none','NONE']) {
      for(const body of [key+': '+zero,key+'='+zero,key+'：'+zero,'**'+key+':** '+zero,
          JSON.stringify({[key]:zero}),JSON.stringify({[key]:zero,files:3}),JSON.stringify({files:3,[key]:zero})]) {
        test(body,ok);
        for (const other of ['exit code: 0','skipped=0','12 tests passed','approved=yes']) {
          for (const sep of [', ','\n',' / ',' | ']) {
            test(body+sep+other,ok);
            test(other+sep+body,ok);
          }
        }
      }
      for(const body of [zero+' '+key,zero+' '+key.toUpperCase()]) test(body,ok);
    }
  }
  for (const key of ['passed','approved','OK','status','reviewStatus','review_status','review outcome',
    'result','verdict','通过','评审状态','审核结果','skipped','errors','Tests passed','Passed tests','Changes requested']) {
    for(const empty of ['',' ','?','??','-','--','—','…','...','[]','[ ]','{}','{ }','""','"  "','"?"']) {
      for (const field of [key+'='+empty,key+': '+empty,key+'：'+empty,'**'+key+':** '+empty]) {
        for(const suffix of ['',', approved=yes',' | OK','; 0 errors']) test(field+suffix,false);
      }
    }
    for(const value of [[],{},'',' ','?','…','--']) {
      test(JSON.stringify({[key]:value}),false);
      test(JSON.stringify({files:1,[key]:value}),false);
      test(JSON.stringify({[key]:value,files:1}),false);
    }
  }
  for(const title of ['Review:','**Review:**','Review result:','Review status:','评审：']) {
    test(title+'\nChecked patch passed.',true);
  }
  for (const phrase of ['no issues found','no warnings','none failed','zero errors','zero failures','zero tests skipped']) {
    for(const label of ['passed','approved','OK']) test(label+': '+phrase,true);
  }
  for(const key of ['reviewStatus','status','verdict','passed','approved','OK']) {
    for (const value of ['?','[]','{ }','unset','unk','NA','maybe','tbd','unspecified','expired','no']) {
      for(const count of ['zero errors','none skipped','skipped none','errors: zero','OK 12']) test(key+'='+value+' '+count,false);
    }
    for (const value of ['[]','[ ]','{ }','""','"?"']) test('{"'+key+'":\n'+value+'}',false);
    for (const field of ['approved=yes','passed=true','result=ok','rc=0']) test(key+'= '+field,false);
  }
}
if(process.argv[3]==='zero-explanations') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const test=(body,ok)=>{
    checks.set('npm '+body,ok);
    reviews.set('Checked patch. '+body,ok);
  };
  for(const word of ['passed','pass','OK','approved']) {
    for(const subject of ['test','tests','unit tests','integration test cases','checks','e2e tests','test cases','regression tests']) {
      for(const label of [subject+' '+word,word+' '+subject]) {
        for(const head of [label+': ',label+'：','**'+label+':** ']) {
          for(const reason of ['errors','failures','failed','failed tests','tests failed','tests skipped','checks failed',
            'skipped','changes required','requested changes','issues','problems','warnings','blockers','risks']) {
            for(const count of ['zero','none']) {
              const value=head+count+' '+reason;
              test(value,true);
              test(value+', 1 failed',false);
              test(value+', skipped: 1',false);
            }
          }
          for(const count of ['zero','none','zero, errors: 0','none, errors: 0','zero errors: 0','none passed',
            'none of 12 passed','zero; approved=yes','zero tests passed']) test(head+count,false);
          for(const reason of ['none of 12 failed','zero of 12 failed','none of 12 skipped','no errors','no issues found']) test(head+reason,true);
        }
      }
    }
  }
}
if(process.argv[3]==='sources') {
  const bad=["?","？","[]","[ ]","{}","{ }","_","---","…","/","null","undefined","unset","n/a","tbd","No independent review","No independent review was performed","no reviewer","Reviewer not assigned","Review missing","Missing review","acp_reviewer: ?","nonllis_reviewer: NULL","source: [ ]","thread: unknown","report: None","review.source = {}","独立评审：无","未进行独立评审","未派发独立评审","没有独立评审","报告：暂无","独立复核：未知","无复核","DONE FAIL","false","true","unavailable","NOT_APPLICABLE","not provided","review pending","reviewer: failed","pending","未完成","未确认","缺失","无来源","No review required","none","NULL","unconfirmed"];
  const good=["/tmp/reviews/no-independent-review.md","reviewer: session.42","thread: qwen-a","./reports/none.md","主审 #7","报告：非空标识","/root/review_p32_26","ID 03","reviewer-OK-2026","#17","评审来源: 编译复核-23"];
  const rows=new Map();
  for(const x of bad) for(const label of ['','reviewer: ','acp_reviewer / ','nonllis_reviewer: ','独立评审：']) rows.set(label+x,false);
  for(const x of good) for(const label of ['','reviewer: ','独立评审：']) rows.set(label+x,true);
  const errors=[];
  for(const [source,ok] of rows) {
    const valid=accept(()=>validateCloseInput({name:'demo',summary:'check',tests:['npm test passed'],review:{
      kind:'independent',source,commits:['a'.repeat(40)],outcome:'passed',conclusion:'Checked patch passed.',
    }}).review.source===source);
    if(ok!==valid) errors.push({source,ok});
  }
  console.log('sources',rows.size,errors.filter(x=>x.ok).length,errors.filter(x=>!x.ok).length);
  if (process.argv[2]==='after') assert.deepEqual(errors.slice(0,5),[]);
  else assert(process.argv[2]==='before'&&errors.length>0);
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
}
if(process.argv[3]==='typed') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const test=(label,positive,typed)=>{
    for (const value of [true,false,'yes','no','是','否',0,1,'0/12','12/12','zero','none']) {
      const yes=[true,'yes','是',1,'12/12'].includes(value);
      const ok=positive===yes;
      for (const field of [label+': '+value,label+'='+value,JSON.stringify({[label]:value})]) {
        checks.set('npm test passed. '+field,ok);
        reviews.set('Checked patch passed. '+field,ok);
        if(positive) {
          checks.set('npm test. '+field,ok);
          reviews.set('Checked patch. '+field,ok);
          scope.set(field,ok&&typed);
        }
      }
    }
  };
  for(const kind of ['','unit ','integration ','regression ','e2e ','end-to-end ','end to end ','unit-']) {
    for(const noun of ['tests','checks','test cases','test-cases','cases']) {
      for(const result of ['passed','pass','OK','approved','failed','skip','skipped','not run']) {
        for(const label of [kind+noun+' '+result,result+' '+kind+noun]) {
          test(label,['passed','pass','OK','approved'].includes(result),!!kind);
        }
      }
    }
  }
  for(const kind of ['','单元','集成','回归','端到端']) {
    for(const noun of ['测试','测试用例','检查','校验']) {
      for(const result of ['通过','失败','已跳过','跳过','未执行','未运行']) {
        for(const label of [kind+noun+result,result+kind+noun]) test(label,result==='通过',!!kind);
      }
    }
  }
  // 倒装不拆开否定。只改变表头顺序和横向间隔时，真假值不变。
  for (const sep of [' ','  ','\t']) {
    for(const kind of ['unit','integration','e2e','regression']) for(const noun of ['tests','checks','test cases']) {
      const suite=kind+sep+noun;
      for(const result of ['passed','not passed','not approved','failed','skipped']) {
        for(const label of [suite+sep+result,result+sep+suite]) {
          for(const v of [true,false,'yes','no']) {
            const ok=(result==='passed')===[true,'yes'].includes(v);
            checks.set('npm test passed. '+label+': '+v,ok);
            reviews.set('Checked patch passed. '+label+': '+v,ok);
          }
        }
      }
    }
    for (const kind of ['单元','集成','回归','端到端']) for (const noun of ['测试','检查','校验']) {
      for (const result of ['通过','未通过','失败','已跳过']) for (const value of ['是','否']) {
        for (const label of [[kind,noun,result],[result,kind,noun]]) {
          const report=label.join(sep)+'：'+value;
          const ok=(result==='通过')===(value==='是');
          checks.set('npm test passed. '+report,ok);
          reviews.set('Checked patch passed. '+report,ok);
        }
      }
    }
  }
}
if(process.argv[3]==='identity') {
  const bad=["PARTIAL","BLOCKED","BLOCKED 无法验证","NEEDS_DECISION","DONE PASS","DONE FAIL","review expired","review incomplete","review not run","independent review not performed","not reviewed","Cancelled","reviewer cancelled","review skipped","review not started","Review not yet conducted","No review was executed","没有执行独立评审","未执行独立评审","未做独立评审","未开展独立评审","独立评审未执行","没有做独立复核","独立复核未开展","尚未进行独立评审","独立审查未完成","待评审","未派发","已取消","已过期","暂缓","未取得独立评审结论","未收到评审结果","没有独立评审回执","未返回复核结论"];
  const good=["BLOCKED-report.md","./PARTIAL.md","/root/partial-1","reviewer: NEEDS_DECISION-17","reviewer #1034","报告：审批未执行-2026"];
  const rows=new Map();
  for(const x of bad) for(const label of ['','reviewer: ','acp_reviewer / ','nonllis_reviewer: ','独立评审：']) rows.set(label+x,false);
  for(const x of good) for(const label of ['','reviewer: ','独立评审：']) rows.set(label+x,true);
  const errors=[];
  for(const [source,ok] of rows) {
    const valid=accept(()=>validateCloseInput({name:'demo',summary:'check',tests:['npm test passed'],review:{
      kind:'independent',source,commits:['a'.repeat(40)],outcome:'passed',conclusion:'Checked patch passed.',
    }}).review.source===source);
    if(ok!==valid) errors.push({source,ok});
  }
  console.log('identity',rows.size,errors.filter(x=>x.ok).length,errors.filter(x=>!x.ok).length);
  if (process.argv[2]==='after') assert.deepEqual(errors.slice(0,5),[]);
  else assert(process.argv[2]==='before'&&errors.length>0);
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
}
if(process.argv[3]==='finding-scope') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const both=(value,ok)=>{
    checks.set(value,ok);
    reviews.set(value,ok);
  };
  const fields=new Set();
  for (const noun of ['问题','缺陷','风险','警告','错误','失败']) {
    for(const amount of ['0','00','0/12','0%']) for(const unit of ['',' ','个',' 个 ','项',' 项','条',' 条 ']) fields.add(amount+unit+noun);
  }
  for(const noun of ['issues','defects','problems','risks','warnings','blockers','findings','errors','failures']) {
    for(const amount of ['0','00','0/12','0%','0 of 12','0 out of 12']) for(const tail of ['',' found',' reported']) fields.add(amount+' '+noun+tail);
  }
  for(const head of ['OK','passed','approved','Tests passed','Review passed','通过','测试通过','评审通过']) {
    for(const count of fields) {
      for(const value of [head+'：'+count,head+', '+count,'**'+head+':** '+count]) {
        both(value,false);
        checks.set('npm test '+value,true);
        reviews.set('Checked patch. '+value,true);
      }
    }
  }
}
if(process.argv[3]==='compact-cn') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const both=(value,ok)=>{
    checks.set('npm test '+value,ok);
    reviews.set('Checked patch. '+value,ok);
  };
  for(const key of ['OK','approved','pass','passed','通过','测试通过']) {
    for(const label of ['错误','失败','跳过','已跳过','未运行','未执行','问题','缺陷','风险','警告']) {
      for(const gap of ['',' ','个',' 个 ','项',' 项 ']) for(const n of ['0','00','0/12','0%']) {
        for(const head of [key+':',key+'：',key+': ','**'+key+':** ']) {
          const s=head+n+gap+label;
          both(s,true);
          both(s+'，0失败',true);
          both(s+'，失败1项',false);
        }
      }
    }
  }
}
if(process.argv[3]==='active-execution') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const both=(s,ok)=>{
    checks.set('npm run build passed. '+s,ok);
    reviews.set('Checked patch passed. '+s,ok);
  };
  for(const suite of ['tests','checks','test cases','unit tests','integration checks','end-to-end tests','e2e checks']) {
    for(const tense of ['','have ','had ','were ','have been ','have already been ','have ever been ','had been ']) {
      for(const action of ['run','performed','executed','carried out','completed','finished']) {
        for(const n of ['0','0 of 12','0/12','no','zero','7/12','12','12/12']) both(n+' '+suite+' '+tense+action,['12','12/12'].includes(n));
        for(const n of ['0','12','0 of 12','12 of 12']) both(suite+' '+tense+action+': '+n,n.startsWith('12'));
      }
    }
    for(const state of ['did not run','did not execute','did not perform','have not run','had never executed','could not carry out','never ran','never performed','cannot run','have not yet run','without running','unable to run',"didn't run","couldn't run","haven't run","can't run"]) {
      for(const who of ['','I ','We ']) for(const determiner of ['','any ','the ','the remaining ','all ','our ']) {
        for(const tail of ['','.',' due to setup','; lint passed']) both(who+state+' '+determiner+suite+tail,false);
      }
    }
    for(const action of ['ran','executed','performed','carried out','completed','finished']) {
      for(const n of ['no','zero','0','0 of 12','0/12','7 of 12','12','12/12']) both('We '+action+' '+n+' '+suite,['12','12/12'].includes(n));
    }
    for(const before of ['have not','have never','did not','were not','were not yet']) {
      for(const n of ['0','0/12','2']) both(n+' '+suite+' '+before+' been run',n!=='2');
    }
    for(const sentence of ['No '+suite+' have been skipped','No '+suite+' failed','12 '+suite+' ran','12 '+suite+' were run']) both(sentence,true);
  }
  for(const suite of ['测试','单元测试','端到端用例','集成检查','回归校验']) {
    for(const word of ['未','没有','没','未能','无法','不能','没能','未曾']) for(const action of ['执行','运行','进行','开展','跑','做']) {
      for(const quant of ['','任何','相关','全部']) for(const end of ['','。','，构建通过','（缺少环境）']) both(word+action+quant+suite+end,false);
      both(suite+word+action,false);
      both('0 项'+suite+word+action,true);
    }
    for(const verb of ['执行','运行','跑']) {
      for(const n of ['0','0/12','7/12','12/12','12']) {
        const ok=n.startsWith('12');
        for(const statement of [verb+'了 '+n+' 项'+suite,n+' 项'+suite+'已'+verb,suite+'已'+verb+' '+n+' 项']) both(statement,ok);
      }
      both('没有'+suite+'被'+verb,false);
    }
  }
  for(const value of ['检查未运行测试的分支','检查测试未执行时的输出','已验证没有执行测试时的回退','未执行测试：0','0 tests have not been run','12 of 12 unit tests have been run','12 tests run, no checks skipped']) both(value,true);
}
if(process.argv[3]==='finding-order') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const pair=s=>{
    for(const head of ['Review passed. ','OK. ','评审通过，','测试通过。']) {
      for(const map of [checks,reviews]) map.set(head+s,false);
      checks.set('npm test. '+head+s,true);
      reviews.set('Checked patch. '+head+s,true);
    }
  };
  for(const word of ['warnings','issues','defects','risks','findings','problems','blockers','bugs','errors','failures']) {
    for(const tail of ['',' found',' reported',' detected',' identified',' noted',' observed',' remaining']) {
      for(const n of ['0','none','zero']) {
        for(const sep of [': ','=',' : ']) pair(word+tail+sep+n);
        pair(n+' '+word+tail);
      }
      pair('No '+word+tail);
      if(tail) {
        pair('No '+word+' were'+tail);
        pair(tail.trim()+' no '+word);
      }
    }
    for(const n of ['0','none','zero']) {
      pair('Total '+word+': '+n);
      pair(word+' count: '+n);
    }
  }
  for(const word of ['问题','缺陷','风险','警告','告警','错误','失败','异常']) {
    for(const prefix of ['无','没有','未发现','未发现任何','没有发现','未见']) pair(prefix+word);
    for(const n of ['0','零']) for(const unit of ['',' 个','项',' 条']) {
      for(const sep of ['：','=', ' ', '为']) {
        pair(word+sep+n+unit);
        pair(word+'数'+sep+n+unit);
        pair('发现'+word+sep+n+unit);
      }
    }
  }
}
if(process.argv[3]==='active-counts') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const both=(s,ok)=>{
    checks.set('npm run build passed. '+s,ok);
    reviews.set('Checked patch passed. '+s,ok);
  };
  for(const what of ['tests','unit tests','integration checks','test cases','end-to-end tests','regression test suites']) {
    for(const action of ['did not execute',"didn't run",'could not run','could not perform','have not yet run','never ran','were unable to run','could not carry out','skipped running','skipped executing']) {
      for(const n of ['0','0/12','0 of 12','zero','1','2','1 of 12','2/12','1,000','three']) {
        for(const quant of ['', 'the ', 'the remaining ']) for(const tail of ['', ' due to missing setup','; lint passed']) {
          both('We '+action+' '+quant+n+' '+what+tail,n==='zero'||n.startsWith('0'));
        }
      }
      for(const quant of ['one of the','several','any of the 3','the other 12','two more','all 12', 'any of the automated']) both('I '+action+' '+quant+' '+what,false);
    }
    for(const verb of ['run','executed','performed','completed','passed']) {
      for(const quant of ['',' of the',' 12',' the']) both('Not all'+quant+' '+what+' were '+verb,false);
    }
    for(const n of ['0','0/12','2','1 of 12']) {
      both(n+' '+what+' were not run',n.startsWith('0'));
      both(n+' '+what+' were run',n==='2');
    }
  }
  for(const suite of ['测试','单元测试','回归测试用例','端到端检查','集成校验','单测']) {
    for(const verb of ['执行','进行','跑','做','运行','开展']) for(const neg of ['未','没有','没','未能','无法','没能']) {
      for(const n of ['0','0/12','零','1','2/12','三个','12']) for(const unit of (n==='三个'?['']:['',' 项','个',' 条'])) {
        for (const gap of ['',' ']) both(neg+verb+gap+n+unit+gap+suite,n==='零'||n.startsWith('0'));
      }
    }
    for(const word of ['一项','两个','任何一个','另两条','全部 12 项','其余的','剩余 2 项']) both('没有执行'+word+suite,false);
  }
}
if(process.argv[3]==='selector-boundaries') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const both=(s,ok)=>{
    checks.set(s,ok);
    reviews.set('Checked patch. '+s,ok);
  };
  for(const begin of ['npm test -- -t ','npx vitest run --config=vitest.config.ts -t=','pytest -k ', 'node --test --test-name-pattern=']) {
    for(const quote of ['"',"'"]) for(const wrap of ['','\x60','\x60\x60','**']) {
      for(const title of ['foo','passed','case: exit code 1','title：通过','case (FAIL)','处理（退出码1）']) {
        const command=wrap+begin+quote+title+quote+wrap;
        both(command,false);
        for(const [a,b] of [[':',''],['：',''],['(',')'],['（','）'],['[',']'],['【','】'],[' — ', ''],[' ', '']]) {
          for(const yes of ['通过','PASS','OK','approved','0 failures, passed']) both(command+a+yes+b,true);
          for(const no of ['失败','未通过','FAIL','exit code 1','退出码1','1 test failed','0 tests run','SKIP: 1','status=expired']) both(command+a+no+b+', lint passed',false);
        }
        both(command+'通过',true);
        both(command+'失败，构建通过',false);
      }
    }
  }
  for (const flag of ['-t ','-t=','--testNamePattern=']) {
    for(const value of ['foo','passed','OK','通过']) {
      const cmd='\x60npm test -- '+flag+value+'\x60';
      both(cmd,false);
      for(const tail of ['通过','：通过','(PASS)','【通过】',': OK']) both(cmd+tail,true);
      for(const tail of ['失败，构建通过','：失败，构建通过','(FAIL), lint passed','【退出码1】构建通过']) both(cmd+tail,false);
    }
  }
}
if(process.argv[3]==='assignment-fields') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const both=(s,ok)=>{
    checks.set('npm test passed. '+s,ok);
    reviews.set('Checked patch passed. '+s,ok);
  };
  for(const name of ['status','state','verdict','result','outcome','conclusion','decision']) {
    for (const key of ['review_'+name,'review-'+name,'Review '+name,'review'+name[0].toUpperCase()+name.slice(1),'Approval '+name,name]) {
      for(const action of ['dispatched','assigned','initiated','scheduled','requested','started','launched','spawned']) {
        for(const prefix of ['','never ','not_','not-','not yet ','not yet been ','not-yet-','has not been ']) {
          const status=prefix+action;
          for(const s of [key+'='+status,key+': '+status+'.','**'+key+':** '+status,JSON.stringify({[key]:status})]) both(s,false);
        }
      }
      for(const status of ['passed','approved','requested changes: 0','0 changes requested','assigned tasks checked','requested change handling verified']) both(key+': '+status,true);
    }
  }
  for(const key of ['评审','复核','独立复审','审核','审查']) {
    for(const suffix of ['','状态','结果','结论','回执','意见','证据']) {
      for(const verb of ['派发','发起','启动','分配','开始','指派']) {
        for (const state of ['未','没有','已','待','刚刚']) {
          for(const s of [key+suffix+': '+state+verb,JSON.stringify({[key+suffix]:state+verb})]) reviews.set('检查补丁通过。'+s,false);
        }
      }
    }
  }
}
if(process.argv[3]==='assignment-complete') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  for(const verb of ['派发','发起','启动','分配','开始','指派']) for(const subject of ['复审','独立复核','审核','初审','独立评审']) {
    for (const prefix of ['已','已经','']) for(const link of ['并','并且','且','，','，随后','并已']) {
      for(const done of ['完成','通过']) {
        const msg=subject+prefix+verb+link+done;
        reviews.set(msg+'，核对补丁通过。',true);
        reviews.set(msg+'，核对补丁通过，但仍需复审。',false);
        reviews.set(msg+'，核对补丁通过，状态已过期。',false);
      }
    }
    for(const bad of ['未'+verb+'并完成','已'+verb+'但未完成','已'+verb+'并取消','已'+verb+'，构建已完成','已'+verb+'并需要修复','已'+verb+'，尚未完成']) reviews.set(subject+bad+'，核对补丁通过。',false);
  }
  for(const verb of ['requested','assigned','dispatched','scheduled','initiated','started','launched','spawned']) {
    for(const subject of ['Review','Re-review','Independent review','Independent re-review']) {
      for(const aux of ['','was ','has been ']) for(const link of [' and ',', ', ' and then ', ', then ']) {
        for(const done of ['completed','approved','finished']) {
          const msg=subject+' '+aux+verb+link+done+'.';
          reviews.set('Checked patch passed. '+msg,true);
          reviews.set('Checked patch passed. '+msg+' Review expired.',false);
          reviews.set('Checked patch passed. '+msg+' Changes requested: 1.',false);
        }
      }
      for(const bad of ['not '+verb+' and completed',verb+' but not completed',verb+' and cancelled',verb+' and tests completed',verb+', build completed',verb+' and not approved']) reviews.set('Checked patch passed. '+subject+' was '+bad+'.',false);
    }
  }
}
if(process.argv[3]==='result-breaks') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  for(const [left,right] of [['(',')'],['（','）'],['[',']'],['【','】'],['{','}'],['|','|'],['—',''],['–',''],['。','。'],['. ','.'],[', ',''],['、',''],['；',''],['\n','']]) {
    for(const [ok,terms] of [
      [false,['0 tests','No tests found','No tests to run','0 total tests','0 unit tests','0 项测试','0 个检查','0/12 tests','3/12 tests','99% tests','0/12 项测试','tests=0','测试：0','checks: 0/1','skipped','errors']],
      [true,['12 tests','12 项检查','0 tests skipped','0 tests failed','0 项测试跳过','0 个检查失败','0 errors','0/12 tests skipped','12/12 tests','100% tests','100.0% tests','测试：12','tests: 0 errors','tests=12/12']],
    ]) for(const field of terms) for(const gap of ['',' ']) {
      const t='npm test passed '+left+gap+field+gap+right;
      checks.set(t.trim(),ok);
      reviews.set(('Checked patch. '+t).trim(),ok);
    }
  }
}
if(process.argv[3]==='particles') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const claim=(s,ok)=>reviews.set('核对补丁通过。'+s+'。',ok);
  for(const subject of ['评审','复审','复核','独立评审','独立复审','审核','审查']) {
    for(const verb of ['跳过','跳过了']) {
      for(const prefix of ['未','不曾','未曾','没有','从未','已','已经','曾经','刚刚','']) {
        const denied=['未','不曾','未曾','没有','从未'].includes(prefix);
        for(const gap of ['',' ']) {
          claim(prefix+gap+verb+gap+subject,denied);
          claim(subject+gap+prefix+'被'+verb,denied);
          claim(JSON.stringify({[subject+'状态']:prefix+'被'+verb}),denied);
        }
      }
      claim('未曾跳过初审，但'+verb+subject,false);
      claim('检查'+verb+subject+'的分支',true);
    }
    for(const state of ['已过期','已失效','被拒绝','已被驳回']) {
      for(const end of ['','了']) claim(subject+state+end,false);
    }
  }
}
if(process.argv[3]==='package-quotes') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  for(const tool of ['npm','pnpm','bun','yarn']) for(const exe of [tool,'"'+tool+'"']) {
    for(const run of ['','run ','"run" ',"'run' "]) for(const script of ['test','test:unit']) {
      for(const q of ["'",'"','']) for(const name of ['passed','通过','handles exit code 1','handles return code 1','1 test failed']) {
        const cmd=exe+' '+run+q+script+q+' -- -t "'+name+'"';
        for(const [tail,ok] of [['',false],[' passed',true],[' 通过',true],[' passed. exit code 1',false],['：失败，构建通过',false]]) {
          checks.set(cmd+tail,ok);
          reviews.set('Checked patch. '+cmd+tail,ok);
        }
      }
    }
  }
}
if(process.argv[3]==='review-auxiliaries') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const common=(s,ok)=>{
    checks.set('npm test passed. '+s,ok);
    reviews.set('Checked patch passed. '+s,ok);
  };
  const negative=['skipped','invalid','outdated','unavailable','expired','incomplete','overdue','stale','not performed','not completed','not yet approved','revoked','invalidated','missing','partially completed'];
  const good=['completed','approved','performed','verified','not skipped','not expired'];
  for(const state of [...negative,...good]) {
    for(const aux of ['','was ','is still ','has been ','has already been ','had been ','had already been ','has just been ']) {
      const value=aux+state;
      const ok=good.includes(state);
      for(const subject of ['Initial review started and completed. Build passed. Re-review','Patch passed. Independent review','Patch passed. Review outcome','Patch passed. Review evidence']) {
        reviews.set(subject+' '+value+'.',ok);
      }
      for(const label of ['review_status','Review verdict','reviewConclusion','approval_result']) {
        for(const v of [value,value.replaceAll(' ','_'),value.replaceAll(' ','-')]) {
          common(label+'='+v,ok);
          common(JSON.stringify({[label]:v}),ok);
        }
      }
    }
  }
  for(const aux of ['is not','was not','has not been','has not yet been',"wasn't","hasn't been",'has never been','has still not been','hasn’t yet been']) {
    for(const verb of ['performed','completed','approved','assigned','requested','verified','conducted','started']) {
      reviews.set('Checked patch passed. Re-review '+aux+' '+verb+'.',false);
    }
  }
  for(const subject of ['复审','评审','审核','审查','复核','独立复审']) {
    for(const verb of ['跳过','拒绝','取消','驳回']) {
      for(const prefix of ['','已','已经','被','已被','已经被','刚刚被']) reviews.set('初审已发起并完成，构建通过。'+subject+prefix+verb+'。',false);
    }
    for(const state of ['失效','过期','缺失','未完成','未执行']) {
      for(const prefix of ['','已','已经','仍然','仍','还','现在']) reviews.set('核对补丁通过，'+subject+prefix+state+'。',false);
    }
    for(const claim of ['未跳过'+subject,'没有跳过'+subject,'核对'+subject+'已被跳过时的行为','核对跳过'+subject+'的分支']) reviews.set('核对补丁通过，'+claim+'。',true);
    for(const claim of ['跳过'+subject,'已跳过'+subject,'已经跳过'+subject,'刚刚跳过'+subject]) reviews.set('核对补丁通过，'+claim+'。',false);
  }
}
if(process.argv[3]==='command-quotes') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const both=(s,ok)=>{
    checks.set(s,ok);
    reviews.set('Checked patch. '+s,ok);
  };
  for(const [name,args,flag] of [['npm',' test --','-t'],['vitest',' run','--testNamePattern'],['node',' --test','--test-name-pattern'],['node',' --test-reporter=spec --test','--test-skip-pattern'],['jest','','-t'],['mocha','','--grep'],['pytest','','-k']]) {
    for(const q of ['"',"'"]) for(const dir of ['','/usr/bin/','./node_modules/.bin/','/opt/tools 2/','C:\\Program Files\\tools\\']) {
      const exe=q+dir+name+q;
      for(const title of ['passed','通过','handles exit code 1','handles return code 1','处理退出状态码 1','1 test failed','status=expired']) {
        for(const v of ['"',"'"]) {
          const quoted=v+title+v;
          for(const arg of [flag+' '+quoted,flag+'='+quoted,v+flag+v+' '+quoted,v+flag+'='+title+v]) {
            const cmd=exe+args+' '+arg;
            for(const [tail,ok] of [['',false],[' passed',true],[' 通过',true],[' exit code 1 OK',false],['：失败，构建通过',false],['（通过）',true],[' passed. 1 test failed',false]]) both(cmd+tail,ok);
          }
        }
      }
    }
  }
}
if(process.argv[3]==='node-options') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  for(const command of ['node','/usr/bin/node','./bin/node']) {
    for(const prefix of ['','--test-reporter=spec ','--trace-warnings ','--import tsx ','--test-concurrency=2 --test-reporter=spec ']) {
      for(const flag of ['--test-name-pattern','--test-skip-pattern']) for(const assign of ['=',' ']) {
        for(const quote of ['"',"'"]) for(const title of ['passed','通过','OK','handles exit code 1','处理退出状态码 1','2 tests failed','review_status=not_assigned']) {
          const word=flag+assign+quote+title+quote;
          for(const opts of ['--test '+word,word+' --test',word+' --test-reporter=spec --test']) {
            const cmd=command+' '+prefix+opts;
            for(const [tail,ok] of [['',false],[' passed',true],[' 通过',true],[':FAIL, lint passed',false],[' exit code 1 OK',false],[' passed. 1 test failed',false],[' test.mjs passed',true]]) {
              checks.set(cmd+tail,ok);
              reviews.set('Checked patch. '+cmd+tail,ok);
            }
          }
        }
      }
    }
  }
}
if(process.argv[3]==='dispatch-status') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  for(const name of ['评审','复审','复核','审核','初审','审查','验收','自检']) {
    for(const verb of ['派发','启动','开始','发起','分配','指派']) {
      for(const state of ['没有','没','未','未能','未被','已','已被','刚刚','已经','待']) {
        for(const gap of ['',' ','：']) {
          const msg='独立'+name+gap+state+verb;
          reviews.set('构建通过，'+msg+'。',false);
          reviews.set(msg+'，构建通过。',false);
          reviews.set('构建通过，'+state+verb+'独立'+name+'。',false);
          reviews.set('构建通过，'+state+verb+' '+name+'。',false);
          reviews.set('检查'+msg+'时的消息显示通过。',true);
          reviews.set('检查'+state+verb+name+'的分支通过。',true);
        }
      }
      for(const mark of ['','**','\x60']) {
        for(const state of ['未','已','待']) {
          reviews.set('构建通过，'+mark+name+'状态'+mark+'：'+mark+state+verb+mark+'。',false);
          reviews.set('构建通过，'+mark+name+mark+' '+mark+state+verb+mark+'。',false);
        }
      }
    }
  }
  for(const name of ['review','re-review','reviewer','independent review','independent reviewer']) {
    for(const action of ['initiated','assigned','dispatched','requested','scheduled','launched','started','spawned']) {
      for(const state of ['','was ','not ','has not been ','has just been ','has never been ','not yet ','was not ']) {
        reviews.set('Build passed, '+name+' '+state+action+'.',false);
        reviews.set('Build passed, '+name+': '+state+action+'.',false);
      }
      reviews.set('Build passed, no '+name+' was '+action+'.',false);
    }
  }
  for (const text of ['核对评审分支，检查通过','复核未派发场景的行为通过。','检查复审未派发的提示通过。','复核已启动的任务详情通过。','检查未派发评审的处理通过。','Reviewed the dispatch handling. Checks passed.','Checked handling of unassigned reviewers, passed.','Reviewed patch passed. No further review required.','Reviewed patch passed. Review: Requested changes: 0.']) reviews.set(text,true);
}
if(process.argv[3]==='selector-options') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const both=(s,ok)=>{
    checks.set(s,ok);
    reviews.set('Checked patch. '+s,ok);
  };
  const flags=['--config=vitest.config.ts','--config vitest.config.ts','--config="test config.ts"', "--config 'test config.ts'",'--reporter=verbose --bail=1','--dir packages/client --run','--env=test --config=./abc/test.ts','--no-color --','--project="x y" lib/a.test.ts'];
  for(const command of ['npx vitest run','./node_modules/.bin/vitest run','npm test --','pnpm test','jest','node --test','pytest']) {
    const flag=command==='pytest'?'-k':command==='node --test'?'--test-name-pattern':'-t';
    for(const args of flags) for(const sep of [' ','=']) for(const q of ['"',"'"]) {
      const first=command+' '+args+' '+flag+sep;
      for(const title of ['passed','OK','通过','handles return code 1','处理退出状态码 1','2 tests failed','status=expired','tests did not run']) {
        const line=first+q+title+q;
        both(line,false);
        both(line+' passed',true);
        both(line+' exit code 1 OK',false);
        both(line+' passed, 1 check failed',false);
        both(line+' '+flag+' '+q+'passed'+q,false);
        both(line+' '+flag+' '+q+'exit code 1'+q+' passed',true);
      }
      both(first+'passed',false);
      both(first+'passed passed',true);
    }
  }
}
if(process.argv[3]==='selectors') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const both=(s,ok)=>{
    checks.set(s,ok);
    reviews.set('Checked patch. '+s,ok);
  };
  for(const command of ['npm test -- -t','pnpm test -t','npx vitest run -t','vitest -t','jest --testNamePattern','node --test --test-name-pattern','pytest -k','python -m pytest -k','mocha --grep']) {
    for(const sep of [' ','=']) for(const quote of ['"',"'"]) {
      for(const title of ['handles exit code 1','exit status 1','exit_code=1','rc 2','处理退出码 1','退出状态码 1','unit tests did not run','No tests have been run','tests skipped','status=expired','1 test failed','通过','passed','ok']) {
        const line=command+sep+quote+title+quote;
        both(line,false);
        both(line+' passed',true);
        both(line+' 通过',true);
        both(line+' exit code 0 OK',true);
        for(const tail of ['exit code 1 OK','passed. 1 test failed','passed. tests not run','通过，跳过2项','passed. {"exitCode":1}']) both(line+' '+tail,false);
      }
    }
  }
  for(const s of ['npm test exit code 1 OK','npm test "exit code 1" OK','npm test -- -t "exit code 1 passed','npm test passed. "exit code 1"','npm test passed. {"exitCode":1}']) both(s,false);
}
if(process.argv[3]==='execution') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const both=(value,ok)=>{
    checks.set('npm run build passed. '+value,ok);
    reviews.set('Checked patch passed. '+value,ok);
  };
  for(const suite of ['tests','checks','unit tests','integration checks','test cases','end-to-end tests','e2e checks']) {
    const states=['did not run','did not execute','never ran','never executed','could not run','could not be run','could not be executed','cannot run',"didn't run","haven't been executed","weren't run","couldn't be performed"];
    for(const before of ['not','were not','are not','have not been','were not yet','have never been','had not been']) {
      for(const action of ['run','executed','performed','started','carried out','completed']) states.push(before+' '+action);
    }
    for(const words of states) {
      const full=suite+' '+words;
      for(const tail of ['',' because prerequisites missing',' due to time','; lint passed',': 1',' 2']) both(full+tail,false);
      for(const amount of ['0','0/12','0 of 12']) {
        both(amount+' '+full,true);
        both(full+': '+amount,true);
      }
    }
    for(const words of ['ran','were run','were executed','have been executed','were performed','executed','performed']) {
      for(const n of ['0','no','12','12/12']) both(n+' '+suite+' '+words,['12','12/12'].includes(n));
    }
  }
  for(const suite of ['测试','单元测试','回归测试用例','集成检查','校验']) {
    for(const prefix of ['未','没有','未能','没','未曾']) for(const verb of ['执行','运行','开展','进行']) {
      for(const gap of ['',' ']) {
        const s=suite+gap+prefix+verb;
        for(const tail of ['','，编译通过','：1',' 2 项']) both(s+tail,false);
        for(const n of ['0','0/12']) {
          both(n+' 项'+s,true);
          both(s+'：'+n+' 项',true);
        }
      }
    }
  }
  for(const s of ['检查未执行的分支通过','单元测试未运行的情况已覆盖','测试未执行的路径已检查']) both(s,true);
}
if(process.argv[3]==='number-explanations') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const add=(value,ok)=>{
    checks.set('npm test '+value,ok);
    reviews.set('Checked patch. '+value,ok);
  };
  for(const key of ['OK','approved','passed','pass','Tests passed','Passed unit tests','Unit checks OK','通过','测试通过']) {
    for(const head of [key+': ',key+'：',key+' ','**'+key+':** ']) {
      for(const n of ['0','00','0/12','0 of 12','0 out of 12','0%']) {
        for(const reason of ['errors','failures','failed','failed tests','tests failed','tests skipped','checks failed','skipped','SKIP','changes required','requested changes','issues','problems','warnings','blockers','risks','unit tests failed','regression checks skipped']) {
          const value=head+n+' '+reason;
          // 旧门槛拒绝 “passed 0 tests” 后又有 skipped 等歧义句。
          // OK 后面的完整零项说明不包含“通过 0 项检查”的声明。
          const suite=['tests failed','tests skipped','checks failed','unit tests failed','regression checks skipped'].includes(reason);
          add(value,!suite||['OK','approved','Unit checks OK'].includes(key));
          add(value+', 1 failed',false);
          add(value+', skipped: 1',false);
        }
        for(const tail of ['',', 0 errors',' passed',' tests passed',' failed: 0',' tests failed: 0',' errors=0','; approved=yes']) add(head+n+tail,false);
      }
      for(const unit of [' ','项',' 项','个',' 个',' 个 ']) for(const reason of ['错误','失败','测试失败','跳过','检查未执行','测试跳过','问题','缺陷']) {
        const value=head+'0'+unit+reason;
        const suite=['测试失败','检查未执行','测试跳过'].includes(reason);
        add(value,!suite||['OK','approved','Unit checks OK'].includes(key));
        add(value+'，失败 1 项',false);
        add(value+'，1 项跳过',false);
        add(value+'：1',false);
      }
    }
    for (const marker of ['0','0 failed','0 errors','0 SKIP','0 issues','0 个错误']) add(key+'='+marker,false);
  }
}
if(process.argv[3]==='skip-status') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const add=(value,ok)=>{
    checks.set('npm run build passed. '+value,ok);
    reviews.set('Checked patch passed. '+value,ok);
  };
  for(const state of ['skip','SKIP','Skip','skipped','SKIPPED']) {
    for(const key of ['tests','unit tests','integration checks','e2e tests','test cases','单元测试','review_status','status','review','approved','OK']) {
      for(const form of [key+'='+state,key+' : '+state,key+'：'+state,'**'+key+':** '+state,JSON.stringify({[key]:state})]) {
        for(const tail of ['',' | build=passed',' because unavailable',' checks=PASSED',', 0 errors',' done pass']) {
          if(tail.startsWith(' because')&&form.startsWith('{')) continue;
          add(form+tail,false);
        }
      }
    }
    for(const key of [state,'tests '+state,'unit tests '+state,'checks '+state,state+' tests',state+' e2e checks']) {
      add(key,false);
      for(const value of ['0','0/12','zero','none',false,'no',1,'1/12',true,'yes']) {
        for(const text of [key+': '+value,key+'='+value,JSON.stringify({[key]:value})]) add(text,['0','0/12','zero','none',false,'no'].includes(value));
      }
    }
  }
}
if(process.argv[3]==='source-states') {
  const rows=new Map();
  const bad=["Review aborted","review: SKIP","review SKIP","review deferred","Review abort","review defErred","Review hold","review paused","Review blocking","Review awaiting","Review unresolved","review canceled","review not attempted","review not finished","review spawned","review unable to verify","review: not verified","Review status: SKIP","reviewer: SKIP","评审中止","评审已取消","评审暂缓","评审待补充","评审搁置","评审进行中","评审无法核实","复核需修复","复核尚未完成"];
  const states=['fail','failed','failure','failures','blocked','blocking','pending','awaiting','in progress','not yet verified','not approved','not passed','unable to verify','rejected','unresolved','abort','aborted','cancel','cancelled','canceled','defer','deferred','hold','pause','paused','skip','SKIP','skipped','started','launched','spawned','not attempted','not finished','已取消','中止','待补充','已搁置','进行中','尚未','无法验证','未解决','有缺陷','遗留问题','需要修复','阻断','等待'];
  for(const prefix of ['review','Review','independent review','Re-review','acp_reviewer','nonllis_reviewer','review_status','评审','复审结果']) {
    for(const sep of [' ',': ',' / ','=','_','-','.','：']) for(const word of states) bad.push(prefix+sep+word);
  }
  for(const label of ['','reviewer: ']) for(const source of bad){
    rows.set(label+source,false);
    rows.set(label+source+' #17',true);
    rows.set(label+'./'+source+'.md',true);
  }
  const errors=[];
  for(const [source,ok] of rows) {
    const valid=accept(()=>validateCloseInput({name:'demo',summary:'check',tests:['npm test passed'],review:{
      kind:'independent',source,commits:['a'.repeat(40)],outcome:'passed',conclusion:'Checked patch passed.',
    }}).review.source===source);
    if(ok!==valid) errors.push({source,ok});
  }
  console.log('source-states',rows.size,errors.filter(x=>x.ok).length,errors.filter(x=>!x.ok).length);
  if (process.argv[2]==='after') assert.deepEqual(errors.slice(0,5),[]);
  else assert(process.argv[2]==='before'&&errors.length>0);
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
}
if(process.argv[3]==='suite-fields') {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const keys=['tests','test','checks','test cases','unit tests','integration checks','e2e tests','regression test cases','end-to-end checks','测试','检查','单元测试','集成检查','回归测试用例'];
  const bad=['skipped','not run','not_run','not executed','not yet run','not performed','not started',
    'expired','no','failed','blocked','incomplete','N/A','none','unknown','skipped because unavailable',
    '未运行','未执行','已跳过','跳过','失败','否','无效','不通过',false,null,0,'0/12','9/12','0%','75%','?','[]','{}'];
  const good=['passed','PASS','ok','approved','通过','yes','是',true,12,'12/12','100%',
    '0 skipped','skipped 0','0 failed','0 errors','0/12 skipped','no failures','none failed','no issues found',
    'expired session handling passed','skipped file handling passed','0 项跳过','已跳过 0 项'];
  for(const key of keys) for(const [values,ok] of [[bad,false],[good,true]]) for(const val of values) {
    for(const form of [key+'='+val,key+' : '+val,key+'：'+val,'**'+key+':** '+val,JSON.stringify({[key]:val}),JSON.stringify({[key]:String(val)})]) {
      for (const text of [form,form+', build=passed','build=passed '+form,form+' | result=PASS']) {
        checks.set('npm run build passed. '+text,ok);
        reviews.set('Checked patch passed. '+text,ok);
      }
    }
  }
}
if(process.argv[3]==='source-words') {
  const rows=new Map();
  const bad=["review ERROR","review_error","review: ERROR","ReviewError","Review ERROR","review-ERROR","review/ERROR","independent review error","acp_reviewer / review ERROR","review ERRORED","review errors","review err","review FAILURE","review not executed","review=ERROR","review.not_run","review ERROR (review not completed)"];
  for(const prefix of ['review','Review','Independent review','Re-review','acp_reviewer','nonllis_reviewer']) {
    for(const sep of [' ',': ',' / ','=','_','-','.','：','  ']) {
      for(const word of ['ERROR','ERRORED','errors','err','expired','skipped','not run','failed','FAILURE','blocked','incomplete','denied','stale','unknown','not performed','pending','not approved','DONE PASS']) bad.push(prefix+sep+word);
    }
  }
  for(const source of bad) for(const label of ['','reviewer: ','acp_reviewer / ']) {
    rows.set(label+source,false);
    rows.set(label+source+' #17',true);
    rows.set(label+'./'+source+'.md',true);
  }
  for(const source of ["review ERROR #17","./review_error.md","/root/review_ERROR_17","reviewer-error-3","review-error: report-123"]) rows.set(source,true);
  const errors=[];
  for(const [source,ok] of rows) {
    const valid=accept(()=>validateCloseInput({name:'demo',summary:'check',tests:['npm test passed'],review:{
      kind:'independent',source,commits:['a'.repeat(40)],outcome:'passed',conclusion:'Checked patch passed.',
    }}).review.source===source);
    if(ok!==valid) errors.push({source,ok});
  }
  console.log('source-words',rows.size,errors.filter(x=>x.ok).length,errors.filter(x=>!x.ok).length);
  if (process.argv[2]==='after') assert.deepEqual(errors.slice(0,5),[]);
  else assert(process.argv[2]==='before'&&errors.length>0);
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
}
if(process.argv[3]==='source-fields') {
  const bad=["No independent review has been performed","review has not been performed","review_status=expired","Review status: DONE PASS","Review verdict: skipped","Review state: NEEdS_DECISION","reviewStatus=failed","review_status=not approved","Review status: rejected","approval.status: not verified","review has never been conducted","review was never done","review not yet started","not independently reviewed","no independent review has taken place","no review has actually been carried out","review: not available","Review outcome=PARTIAL","Review status: changes_requested","审核结果：未确认","未提交独立评审结果","review_result=incomplete","review_state=not_performed","review outcome: unavailable"];
  const good=["./Review status PASS.md","review_status-21","review_status=expired report #7","reports/Review not performed.md","Review verdict: passed (thread c-12)","No independent review has been performed-3","review has not been performed.md","复核结果：评审单-17"];
  const rows=new Map();
  for(const k of ['review_status','Review status','reviewState','review-verdict','Review outcome','Approval decision','status','reviewResult','reviewConclusion','review','评审状态','复核结果']) {
    for(const status of ['DONE PASS','approved','BLOCKED','PARTIAL','NEEDS_DECISION','not approved','not verified','expired','rejected','skipped','changes_requested','unavailable','in progress','failed','not run','missing','not_set','maybe','unk','not specified','zero','no independent review','通过','已过期','未确认','未执行']) {
      for(const row of [k+': '+status,k+'='+status,JSON.stringify({[k]:status}),'**'+k+':** '+status]) bad.push(row);
    }
  }
  for(const who of ['review','independent review','re-review','independent re-review']) {
    for(const when of ['has','had','has actually','has ever']) {
      for(const verb of ['performed','provided','conducted','carried out','completed','done','started','confirmed','received','verified','requested','executed']) {
        bad.push('No '+who+' '+when+' been '+verb);
        for (const neg of ['not','not yet','never']) bad.push(who+' '+when+' '+neg+' been '+verb);
      }
    }
  }
  for(const x of bad) for(const label of ['','source: ','reviewer: ','acp_reviewer / ']) {
    rows.set(label+x,false);
    rows.set(label+x+' #17',true);
    rows.set(label+'./'+x+'.md',true);
  }
  for(const x of good) rows.set(x,true);
  const errors=[];
  for(const [source,ok] of rows) {
    const valid=accept(()=>validateCloseInput({name:'demo',summary:'check',tests:['npm test passed'],review:{
      kind:'independent',source,commits:['a'.repeat(40)],outcome:'passed',conclusion:'Checked patch passed.',
    }}).review.source===source);
    if(ok!==valid) errors.push({source,ok});
  }
  console.log('source-fields',rows.size,errors.filter(x=>x.ok).length,errors.filter(x=>!x.ok).length);
  if (process.argv[2]==='after') assert.deepEqual(errors.slice(0,5),[]);
  else assert(process.argv[2]==='before'&&errors.length>0);
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
}
if(['adjacent-tests','result-fields'].includes(process.argv[3])) {
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
  const together=(a,b,ok)=>{
    for (const sep of [' ', ', ','\n',' | ']) for(const text of [a+sep+b,b+sep+a]) {
      checks.set('npm test passed. '+text,ok);
      reviews.set('Checked patch passed. '+text,ok);
    }
  };
  const labels=['tests','unit tests','integration checks','regression test cases','e2e checks','end-to-end tests'];
  const markers=['expired','ERROR','skipped','stale','N/A','not approved','requested changes','unknown','PASSED','OK'];
  const keys=process.argv[3]==='result-fields'?['approved','pass','PASSED','ok','通过']:['review_status','testStatus','复核结果'];
  for(const key of keys) {
    for(const state of markers) {
      const ok=state==='PASSED'||state==='OK';
      for(const suite of labels) {
        for(const term of ['failed','skipped','not run','passed']) {
          for(const value of (term==='passed'?[true,12]:[false,'no',0])) {
            for(const field of [suite+' '+term+'='+value,term+' '+suite+': '+value]) together(key+'='+state,field,ok);
          }
        }
        if(!ok) for(const value of [0,1,'passed']) together(key+'='+state,suite+'='+value,false);
      }
      for(const suite of ['单元测试','集成检查']) {
        for(const term of ['失败','跳过','未执行','通过']) {
          for(const value of (term==='通过'?['是',12]:['否',0])) {
            for(const field of [suite+term+'='+value,term+suite+'：'+value]) together(key+'='+state,field,ok);
          }
        }
      }
    }
  }
}
if(process.argv[3]==='absent') {
  const bad=["未复审","未执行独立复审","未发起评审","No re-review","未安排独立评审","未执行初审","没有开展验收","未曾开展审核","没有进行复核","未能获得评审结论","未核实评审意见","未取得复审证据","未收到评审回执","未出具评审意见","未安排复核","未发起独立评审","复审未安排","未曾核实复核结果","No fresh independent re-review","No independent re-review was performed","Missing re-review evidence","without a review","not yet reviewed"];
  const good=["./未复审.md","re-review-17","reports/No re-review.md","thread-28","复审意见-14"];
  const rows=new Map();
  for(const x of bad) for(const label of ['','reviewer: ','acp_reviewer / ','nonllis_reviewer: ','独立评审：']) rows.set(label+x,false);
  for(const x of good) for(const label of ['','reviewer: ','独立评审：']) rows.set(label+x,true);
  for (const name of ['评审','审核','审查','复审','复核','初审','自检','验收']) {
    for(const verb of ['获','获得','做','发起','启动','开始','进行','开展','执行','安排','完成','取得','确认','返回','核实','验证','收到','出具','出']) {
      for(const marker of ['未','没有','没','不曾','未曾','未能']) {
        for(const id of [marker+verb+name,marker+verb+'独立'+name,'独立'+name+marker+verb]) {
          rows.set(id,false); rows.set(id+'-12',true); rows.set('./'+id+'.md',true);
        }
      }
    }
  }
  const errors=[];
  for(const [source,ok] of rows) {
    const valid=accept(()=>validateCloseInput({name:'demo',summary:'check',tests:['npm test passed'],review:{
      kind:'independent',source,commits:['a'.repeat(40)],outcome:'passed',conclusion:'Checked patch passed.',
    }}).review.source===source);
    if(ok!==valid) errors.push({source,ok});
  }
  console.log('absent',rows.size,errors.filter(x=>x.ok).length,errors.filter(x=>!x.ok).length);
  if (process.argv[2]==='after') assert.deepEqual(errors.slice(0,5),[]);
  else assert(process.argv[2]==='before'&&errors.length>0);
  for(const cases of [scope,checks,reviews,managedOnly]) cases.clear();
}
for (const [label,items] of [['tests',checks],['reviews',reviews],['managed',managedOnly],['scope',scope]]) {
  if (!items.size) continue;
  const errors=[];
  for(const [text,ok] of items) {
    const main = label==='tests' ? manual(text,'Reviewed patch passed.') : label==='managed' ? ok : manual('npm test passed',text);
    const omp = label==='tests' ? accept(()=>validatePreview({subject:'work',files:[{path:'a.txt'}],tests:[text]})) : managed(text);
    if (main!==ok || omp!==ok) errors.push({text,ok,main,omp});
  }
  console.log(label,items.size,errors.filter(x=>x.ok).length,errors.filter(x=>!x.ok).length);
  if (process.argv[2]==='after') assert.deepEqual(errors.slice(0,5),[]);
  else assert(process.argv[2]==='before' && errors.length>0);
}
