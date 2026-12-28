// 只对固定提交的两卷日志核实可拆出的验收文字，不输出来源或正文。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
const {hasDetail,passed,conclusionProblem}=await import(pathToFileURL(resolve('extensions/nonllis/close-evidence.ts')));
const base='4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8';
for(const part of [1,2]) {
  const file='.nonllis/workspace/non/journal-'+part+'.md';
  const data=execFileSync('git',['show',base+':'+file],{encoding:'utf8'});
  const rows=data.split('\n');
  let tests=0, review=0, invalid=0;
  for(const [index,line] of rows.entries()) {
    const test=/^- 验证　(.+)$/.exec(line);
    const r=/^- 复核　(independent|self) review(?: \(.+?\))?: (.+)$/.exec(line);
    if(test||r) assert(!/^    /.test(rows[index+1]??''), '续行须单独核对');
    if(test)tests++;
    if(r)review++;
    if(test&&(!hasDetail(test[1])||!passed(test[1])) || r&&conclusionProblem(r[2],r[1])) {
      invalid++;
      console.log(part,index+1,test?'test':'review');
    }
  }
  assert.deepEqual([tests,review],part===1?[28,6]:[66,16]);
  assert.equal(invalid,0);
  console.log({part,tests,review,invalid,all:rows.filter(s=>/^- (?:验证|复核)　/.test(s)).length});
}
