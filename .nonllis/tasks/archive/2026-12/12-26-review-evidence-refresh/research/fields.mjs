// 固定的字段组合检查。用评测前后的两个隔离检出分别运行，不触发评测器或真实宿主。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const source = path => import(pathToFileURL(resolve(path)));
const { validateCloseInput } = await source('extensions/nonllis/close-evidence.ts');
const { validatePreview } = await source('omp/draft.mjs');
const checks = new Map();
const expand = process.argv[3]==='both';
const merge = (positive, negative, sep, valid) => {
  for(const pass of positive) for (const fail of negative) {
    const commands = process.argv[3]==='summary' ? ['npm test ','pytest: '] : ['npm test '];
    for (const command of commands) {
      checks.set(command+pass+sep+fail,valid);
      checks.set(command+fail+sep+pass,valid);
    }
  }
};
for (const ok of [0,1,10]) for (const failed of [0,1,10]) {
  for (const sep of [' ', ', ', '\n', '\r\n']) {
    if (expand) {
      for (const label of ['tests failed','tests skipped','checks not run']) {
        merge(['tests passed: '+ok,ok+' tests passed'], [label+': '+failed,failed+' '+label],sep,ok>0 && !failed);
      }
      for (const label of ['测试失败','测试未执行','校验未运行','检查已跳过']) {
        merge(['测试通过：'+ok+' 项',ok+' 项测试通过'], [label+'：'+failed+' 项',failed+' 项'+label],sep,ok>0 && !failed);
      }
      continue;
    }
    for (const label of ['tests failed','tests skipped','checks not run']) {
      checks.set('npm test passed: '+ok+sep+label+': '+failed,ok>0 && !failed);
      checks.set('npm test passed: '+ok+sep+failed+' '+label,ok>0 && !failed);
    }
    for (const label of ['测试未执行','校验未运行','检查已跳过']) {
      checks.set('npm test 通过：'+ok+' 项'+sep+label+'：'+failed+' 项',ok>0 && !failed);
      checks.set('npm test 通过：'+ok+' 项'+sep+failed+' 项'+label,ok>0 && !failed);
    }
  }
}
if (process.argv[3]==='front') {
  checks.clear();
  for (const count of [0,1,10]) {
    for (const noun of ['test','tests','checks']) {
      for (const phrase of ['Skipped '+count+' '+noun,count+' skipped '+noun,noun+' skipped: '+count]) {
        checks.set('lint passed. '+phrase+'.', count===0);
      }
    }
    for (const noun of ['校验','测试','检查']) {
      for (const state of ['未执行','未运行','跳过','已跳过']) {
        for (const phrase of [state+' '+count+' 项'+noun,count+' 项'+state+noun,noun+state+'：'+count]) {
          checks.set('构建通过，'+phrase+'。', count===0);
        }
      }
    }
    checks.set('pytest: 3 passed, '+count+' skipped',count===0);
    checks.set('构建通过，跳过：'+count,count===0);
    checks.set('lint passed. Skipped '+count+' files',true);
    checks.set('构建通过，跳过 '+count+' 个目录',true);
  }
}
if (process.argv[3]==='summary') {
  checks.clear();
  for (const pass of [0,1,10]) for (const count of [0,1,10]) {
    for (const sep of [' ', ', ', '\n', '\r\n']) {
      const valid = pass>0 && !count;
      for (const label of ['skipped','not run','failed','failures','errors']) {
        merge(['passed: '+pass,'passed '+pass,pass+' passed'],
          [label+': '+count,label+' '+count,count+' '+label],sep,valid);
      }
      for (const label of ['跳过','已跳过','未运行','未执行','失败','错误']) {
        merge(['通过：'+pass+' 项','通过 '+pass+' 项',pass+' 项通过'],
          [label+'：'+count+' 项',label+' '+count+' 项',count+' 项'+label],sep,valid);
      }
    }
  }
}
if (process.argv[3]==='files') {
  checks.clear();
  for (const count of [0,1,10]) {
    for (const noun of ['tests','checks','files','directories','generated files','lines']) {
      for (const phrase of ['Skipped '+count+' '+noun,count+' skipped '+noun]) {
        const ok = !count || !['tests','checks'].includes(noun);
        checks.set('lint passed. '+phrase+'.',ok);
        checks.set('lint passed. '+phrase+'. 1 test failed',false);
      }
    }
    for (const noun of ['校验','测试','检查','目录','文件','临时文件']) {
      for (const phrase of ['已跳过 '+count+' 个'+noun,count+' 个已跳过的'+noun]) {
        const ok = !count || !['校验','测试','检查'].includes(noun);
        checks.set('构建通过，'+phrase+'。',ok);
        checks.set('构建通过，'+phrase+'。1 项失败',false);
      }
    }
  }
}
if (process.argv[3]==='triple') {
  checks.clear();
  // 六种排列同时核对三种状态。不能从省略分隔符的另一个字段借数。
  const fields=(label,n)=>[label+': '+n,label+' '+n,n+' '+label];
  const labels=[['passed','failed','skipped'],['通过','失败','跳过'],
    ['tests passed','tests failed','checks skipped'],['测试通过','测试失败','检查未执行']];
  for (const pass of [0,2]) for (const err of [0,1]) for (const skip of [0,1]) {
    for (const sep of [' ', ', ', '\n', '\r\n']) for (const [p,e,s] of labels) {
      for (const x of fields(p,pass)) for (const y of fields(e,err)) for (const z of fields(s,skip)) {
        for (const row of [[x,y,z],[x,z,y],[y,x,z],[y,z,x],[z,x,y],[z,y,x]]) {
          for (const name of ['pytest: ','npm test ']) checks.set(name+row.join(sep),pass>0&&!err&&!skip);
        }
      }
    }
  }
}
if (process.argv[3]==='grouping') {
  checks.clear();
  for(const val of ['1,000','10,000','1 000','100','1000','1_000','1,000,000','1\u202f000','1.000',"1'000","1’000","１，０００","1٬000"]) {
   for(const [a,b] of [['0','0'],[val,'0'],['0',val],[val,val],['1',val],[val,'1']])for(const sep of [' ',', ',',','\n']) {
      for(const [positive,negative] of [['passed','skipped'],['passed','errors'],['通过','错误'],['passed','failed'],['tests passed','tests skipped'],['tests passed','tests failed'],['通过','失败'],['通过','跳过'],['测试通过','测试未执行']]){
       const pos=[a+' '+positive,positive+': '+a],neg=[b+' '+negative,negative+': '+b]
       for(const good of pos)for(const bad of neg)for(const v of [bad+sep+good,good+sep+bad]){
           const check='pytest: '+v
           const want=a!=='0'&&b==='0'
           checks.set(check,want)
       }
      }
   }
  }
}
if (process.argv[3]==='negations') {
  checks.clear();
  for (const noun of ['tests','checks']) {
    for (const prefix of ['No ','Zero ','Without ','Without any ','']) {
      checks.set('lint passed. '+prefix+'skipped '+noun+'.',!!prefix);
      checks.set('lint passed. '+prefix+'skipped '+noun+'. 1 failed',false);
      checks.set('lint passed. '+prefix+'skipped '+noun+'. 1 skipped',false);
    }
  }
  for (const noun of ['校验','测试','检查']) {
    for (const prefix of ['未','没有','无','']) {
      checks.set('构建通过，'+prefix+'跳过'+noun,!!prefix);
      checks.set('构建通过，'+prefix+'跳过'+noun+'，1 项失败',false);
      checks.set('构建通过，'+prefix+'跳过'+noun+'，跳过 1 项检查',false);
    }
  }
}
if (process.argv[3]==='gap') {
  checks.clear();
  for (const sep of [',',' ','.',', ', '\n','，']) {
    for (const end of ['',' in 2s',' found',' (slow)',': run again',' due to a dependency']) {
      for (const state of ['skipped','errors','not run','failed','tests skipped','checks not run']) {
        checks.set('pytest: passed: 100'+sep+'100 '+state+end,false);
        // “passed.0” 可能是文件名，不满足独立通过词边界。句号后留空格。
        checks.set('pytest: 100,100 passed'+(sep==='.' ? '. ' : sep)+'0 '+state+end,true);
      }
    }
    for (const end of ['','，耗时 2 秒',' 耗时 3 秒','（需重试）','因依赖变化','已记录']) {
      for (const state of ['错误','跳过','未执行','未运行','失败','测试已跳过','检查未运行']) {
        checks.set('校验通过：100'+sep+'100 项'+state+end,false);
        checks.set('100,100 项测试通过'+sep+'0 项'+state+end+'。npm',true);
      }
    }
  }
}
const errors = [];
for (const [test, ok] of checks) {
  const tests = [test];
  const params = { name:'12-23-demo',summary:'校验计数',tests, review:{
    kind:'independent', outcome:'passed', conclusion:'核对候选补丁通过', source:'thread-17', commits:['a'.repeat(40)]
  }};
  const accept = op => { try { op(); return true; } catch { return false; } };
  const manual = accept(()=>validateCloseInput(params));
  const managed = accept(()=>validatePreview({files:[{path:'a.txt'}],subject:'work',tests}));
  assert.equal(manual,managed);
  if (manual!==ok) errors.push({test,ok});
}
console.log(checks.size, errors.filter(x=>x.ok).length, errors.filter(x=>!x.ok).length);
if (process.argv[2]==='after') assert.deepEqual(errors,[]);
else assert(process.argv[2]==='before' && errors.some(x=>(expand || ['files','negations'].includes(process.argv[3])) ? x.ok : !x.ok));
