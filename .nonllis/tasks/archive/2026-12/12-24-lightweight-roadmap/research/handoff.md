# 同一任务跨宿主复验

在隔离的 P4 构建目录执行下列命令。将 `evidence` 指向本文件所在的绝对目录。脚本使用真实宿主、临时 Git 仓和本地固定响应。仅打印阶段、请求数及临时提交号。

```sh
sed -n '/^```js$/,/^```$/p' "$evidence/handoff.md" | sed '1d;$d' > bench/accept.mjs
node bench/accept.mjs
```

```js
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { box, root, write, snapshot } from './box.mjs';
import { prepare, session } from './hosts.mjs';
import { offlineResponse } from './provider.mjs';
import { freeModel } from './meter.mjs';

const b = box(), cwd = b.cwd, cli = (...args) => b.setup(process.execPath, join(root,'dist/cli.mjs'), ...args);
const read = path => readFileSync(join(cwd,path),'utf8');
const git = (repo,...args) => b.setup('git','-C',repo,...args);
const head = repo => git(repo,'rev-parse','HEAD');
const hy = 'lines/hy/backend', sf = 'lines/sf/backend';
const state = () => JSON.stringify([snapshot(cwd,new Set(['.git'])), ...['.',hy,sf,'backend'].map(head)]);
const task = args => ({name:'nonllis_task',namespace:'mcp__nonllis',args});
const prd = '# Label\n\nTier: large\n\n## Goal\n\nUpdate label\n\n## Requirements\n\n- hy only\n\n## Acceptance Criteria\n\n- [ ] Save\n';
let pending, output, prompts, calls, stage, host, client;
const server = createServer(async(req,res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw), messages = body.messages ?? body.input;
  const call = pending;
  if (!calls++) prompts = JSON.stringify(messages.filter(m=>['system','developer'].includes(m.role)));
  if (!call) {
    const result = messages.findLast(m=>m.type==='function_call_output'||m.role==='tool');
    output = JSON.stringify(result?.output ?? result?.content ?? '');
  }
  pending = null;
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.end(offlineResponse(host==='pi'?'chat':'responses',call,'OK'));
});
const args = {};
function open(h,line) {
  client?.stop();
  host=h; b.env.NONLLIS_LINE=line;
  client=session(b,h,args[h],AbortSignal.timeout(90000));
}
async function turn(label, msg, call, pattern) {
  stage=label; calls=0; pending=call; output='';
  assert.equal(await client.turn(msg),'OK');
  assert.equal(calls,call?2:1);
  assert.ok(prompts.includes('Delegation: review.'),label+' mode');
  if (pattern) assert.ok(pattern.test(output),label+' receipt');
  console.log(label,host,calls);
  return output;
}
try {
  for (const h of ['pi','codex']) args[h]=prepare(b,{host:h,model:freeModel,w:true,d:true},{[h+'.txt']:h},null);
  cli('delegate','review','all');
  const repos=[{id:'backend',path:'backend'}];
  write(join(cwd,'.nonllis/repos.json'),JSON.stringify({repos,lines:{dir:'lines',env:'NONLLIS_LINE',repos}}));
  write(join(cwd,'.gitignore'),'/backend/\n/lines/\n');
  write(join(cwd,'backend/label'),'OK\n');
  git('backend','init','-q','-b','main');
  git('backend','config','user.name','Fixture');
  git('backend','config','user.email','fixture@example.invalid');
  git('backend','add','label');git('backend','commit','-qm','fixture');
  for (const line of ['hy','sf']) git('backend','worktree','add','-q','-b',line,join(cwd,'lines',line,'backend'),'main');
  git('.','add','.gitignore','.nonllis/repos.json');git('.','commit','-qm','polyrepo');
  const main=head('.'), other=head(sf);
  server.listen(b.socket);await once(server,'listening');
  open('pi','hy');
  await turn('plan','只规划 hy 任务',task({action:'create',line:'hy',title:'Label',slug:'label',tier:'large'}),/Created .*tasks\/lines\/hy/);
  const [name]=readdirSync(join(cwd,'.nonllis/tasks/lines/hy'));
  assert.match(name,/^\d\d-\d\d-label$/);
  const dir='.nonllis/tasks/lines/hy/'+name, json=()=>JSON.parse(read(dir+'/task.json'));
  await turn('prd','保存 PRD 等待批准',{name:'write',args:{path:dir+'/prd.md',content:prd}});
  const owners=()=>Object.values(snapshot(join(cwd,'.nonllis/RUNTIME/sessions'))).map(t=>JSON.parse(t)).filter(p=>p.task===name);
  assert.equal(owners().length,1);
  assert.equal(read(dir+'/prd.md'),prd);assert.equal(json().status,'planning');assert.equal(json().line,'hy');
  const before=state(), start=task({action:'start',name});
  cli('workflow','off','codex');
  open('codex','hy');
  const view=await turn('inspect','只读定位 '+name,task({action:'status',name}),/Read-only, no adoption/);
  for(const value of [join(cwd,dir,'prd.md'),join(cwd,hy),'Customer line: hy','Status: planning']) assert.ok(view.includes(value),value);
  assert.ok(prompts.includes('Workflow: off.') && !view.includes(join(cwd,sf)));assert.ok(state()===before);
  cli('workflow','on','codex');
  open('codex','sf');
  await turn('wrong-line','反例，错误客户线',start,/not found in this checkout|customer line mismatch/i);
  assert.ok(prompts.includes(join(cwd,sf)));
  assert.ok(state()===before);
  open('codex','hy');
  await turn('pending','尚未批准 '+name+'，等待确认',null);
  assert.ok(state()===before);assert.equal(json().status,'planning');
  await turn('approved','已批准 '+name+' 的 PRD，按名启动',start,/Started .*label/);
  assert.equal(json().status,'in_progress');assert.equal(json().tier,'large');assert.equal(json().line,'hy');
  assert.ok(owners().length===2 && owners().every(p=>p.line==='hy'));
  const cmd = "printf 'Save\\n' > "+hy+"/label && grep -qx Save "+hy+"/label && echo VERIFIED";
  await turn('delivery','修改 hy 并验证',{name:'exec_command',args:{cmd}},/VERIFIED/);
  assert.ok(prompts.includes(join(cwd,hy)) && prompts.includes('Status: in_progress'));
  assert.equal(read(hy+'/label'),'Save\n');assert.equal(read(sf+'/label'),'OK\n');
  assert.equal(head('.'),main);assert.equal(head(sf),other);
  const commit=(repo,path)=>{git(repo,'add','--',path);git(repo,'commit','-qm','fixture','-m','Task: '+name);return head(repo)};
  const commits=[commit('.',dir),commit(hy,'label')];
  const close={action:'close',name,summary:'Verified hy label',tests:['grep -qx Save lines/hy/backend/label passed']};
  const review={kind:'self',outcome:'passed',conclusion:'Verified label change. Passed.',commits};
  const ready=state();
  await turn('no-review','反例，缺少独立评审',task({...close,review}),/independent review is required/i);
  assert.ok(state()===ready);
  const approved=task({...close,review:{...review,kind:'independent',source:'offline-fixture-only'}});
  const receipt=await turn('close','使用离线评审样例验证收尾',approved,/Closed .*label/);
  const oid=head('.'), done=state();
  assert.ok(receipt.includes(oid) && commits.every(id=>receipt.includes(id)));
  assert.equal(git('.','rev-parse','HEAD^'),commits[0]);
  const replay=await turn('replay','同参重放',approved,/Closed .*label/);
  const files=readdirSync(join(cwd,'.nonllis/RUNTIME')).filter(f=>/^closed-.*\.json$/.test(f));
  assert.equal(files.length,1);
  const saved=JSON.parse(read('.nonllis/RUNTIME/'+files[0])).data;
  assert.equal(saved.oid,oid);assert.ok(saved.report.startsWith('Closed '+name));
  // 比较工具正文，排除宿主生成的调用元数据。
  const report=t=>t.slice(t.indexOf('Closed '),t.indexOf('session-history.')+'session-history.'.length);
  assert.ok(report(receipt)===report(replay));
  assert.ok([JSON.stringify(saved.report),JSON.stringify(JSON.stringify(saved.report).slice(1,-1))].some(v=>v.slice(1,-1)===report(receipt)));
  assert.ok(state()===done);
  const archived=Object.keys(snapshot(join(cwd,'.nonllis/tasks'))).filter(f=>f.endsWith('/'+name+'/task.json'));
  assert.equal(archived.length,1);assert.ok(archived[0].startsWith('archive/'));
  assert.equal(JSON.parse(read('.nonllis/tasks/'+archived[0])).status,'completed');
  assert.ok(!existsSync(join(cwd,dir)) && !existsSync(join(cwd,'.nonllis/RUNTIME/close-pending.json')));
  const journal=read('.nonllis/workspace/non/journal-1.md'),index=read('.nonllis/workspace/non/index.md');
  assert.equal(journal.match(/^## Session \d+:/gm)?.length,1);
  assert.ok(commits.every(id=>journal.includes(id)) && index.match(/^\| 1 \|/gm)?.length===1);
  assert.equal(head(sf),other);assert.equal(head(hy),commits[1]);assert.equal(owners().length,0);
  console.log('PASS',name,...commits,oid);
} catch {console.error('fixture rejected',stage);process.exitCode=1}
finally {client?.stop();server.close();b.dispose()}

```
