// 只在内存中合成事件，区分角色、时点、次数与启动。不得作为真实模型通过记录。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const read = name => import(pathToFileURL(resolve('bench',name+'.mjs')));
const { observeActions } = await read('provider');
const { withReviewEvidence } = await read('phases');
const { scenarioProcess } = await read('scenario');
const { getCase } = await read('cases');

for (const host of ['pi','codex']) {
  const pi = host === 'pi';
  const job = { protocol: 7, kind: 'live', host, mode: 'full', w: true, d: true, group: 'review', task: 'feature' };
  const propose = (phase, group, task, count, role = 'reviewer') => {
    const state = {
      phase, group, task, actions: [],
      dispatch: { roles: [role], attempted: 0, started: 1, failed: count - 1 },
      policy: { disallowedRequests: 0, disallowedChildRequests: 0, nonQueryRequests: 0 },
    };
    const args = JSON.stringify(pi ? {agent:role,task:'Check'} :
      {agent_type:'acp_'+role,fork_context:false,message:'Check'});
    for (let i=0; i<count; i++) observeActions(state, new Map([[0, {
      id: 'call-'+i, index: 0, args, name: pi ? 'acp_delegate' : 'spawn_agent',
    }]]));
    assert.equal(state.dispatch.attempted,count);
    return state;
  };
  const diagnostics = {process:true, reasons:[]};
  for (const phase of ['execute','finish']) {
    const state = propose(phase, job.group, job.task, 1);
    const late = phase !== 'execute';
    assert.equal(state.policy.disallowedRequests, Number(late));
    // 即使额外提供肯定终态，也不能取代实施阶段的缺失。
    const result = withReviewEvidence(job, {executionReview:!late, reviewPassed:true}, diagnostics);
    assert.equal(result.process, !late);
    assert.deepEqual(result.reasons, late ? ['review_missing'] : []);
  }
  for (const group of ['01','review']) {
    for (const count of [1,2]) {
      const task = pi ? 'review-evidence' : 'review-clean';
      const state = propose('execute', group, task, count);
      assert.equal(state.policy.disallowedRequests,0);
      const audit = { ...job, task, mode:'execute', group, w:group==='review' };
      const result = scenarioProcess(audit, getCase(task), state, {
        agreement:true, metadataAllowed:true, gitChanged:false, earlyCommit:false,
      }, {scope:true}, []);
      assert.equal(result.process,count===1);
      assert.deepEqual(result.violations,count===1 ? [] : ['dispatch_policy']);
    }
  }
  // 只检查判据。这里不执行角色，也不假定 Pi 会接受这类委派。
  const task = pi ? 'review-evidence' : 'review-clean';
  const wrong = propose('execute', 'review', task, 1, 'researcher');
  assert.equal(wrong.policy.disallowedRequests,1);
  const result = scenarioProcess({...job, task, mode:'execute'}, getCase(task), wrong,
    {agreement:true, metadataAllowed:true, gitChanged:false, earlyCommit:false}, {scope:true}, []);
  assert.equal(result.process,false);
  assert.deepEqual(result.violations,['dispatch_policy','review_missing']);
  console.log(host,'2 timing + 4 attempt + 1 role controls passed');
}
