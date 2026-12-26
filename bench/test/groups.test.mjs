import assert from 'node:assert/strict';
import { test } from './runner.mjs';
import { groups, applicable, matchesGroup, queryOnly } from '../groups.mjs';
import { observeActions, inspect } from '../provider.mjs';
import { plan } from '../plan.mjs';
import { options } from '../run.mjs';
import { diagnose } from '../phases.mjs';
import { pairedBlocks } from '../report-seven.mjs';
import { report } from '../report.mjs';

function requests(host, group) {
  const pi = host === 'pi', core = group === 'core', review = group === 'review';
  const project = ['core','10','review','11'].includes(group);
  const agents = ['01','review','11'].includes(group);
  const context = [
    project ? 'Status: no_task' : '',
    core ? 'Workflow: off.' : '',
    review ? 'Delegation: review.' : agents ? '主会话调度' : project ? 'Delegation: off.' : '',
  ].join('\n');
  const tools = [];
  const fn = (name, actions) => ({ name, parameters: { properties: { action: { enum: actions } } } });
  if (project) {
    const items = [
      fn('nonllis_task', core ? ['status'] : ['create','start','finish','archive','close','list','current','status']),
      fn('nonllis_line', core ? ['list','current'] : ['list','current','use','clear']),
      fn('nonllis_worktree', core ? ['status'] : ['up','merge','down','status']),
    ];
    if (!core) items.push(fn('nonllis_init'), fn('nonllis_journal'));
    if (pi) tools.push(...items.map(t => ({ function: t })));
    else tools.push({ name: 'mcp__nonllis', tools: items });
  }
  if (agents && pi) tools.push(...['acp_delegate','acp_delegate_wait','acp_delegate_cancel','subagent_models']
    .map(name => ({ function: { name, description: review ? 'only reviewer' : 'worker, reviewer' } })));
  if (agents && !pi) tools.push({ name: 'list_agent_models' }, { name: 'multi_agent_v1', tools:
    ['close_agent','resume_agent','send_input','spawn_agent','wait_agent'].map(name => ({ name })) });
  return { instructions: context, tools, ...(pi ? { messages: [], reasoning_effort: 'high' } :
    { input: [], reasoning: { effort: 'high' } }) };
}

function jobs(host = 'pi') {
  const config = { ...options(['--live']).config, hosts: { node: 'v24', [host]: 'fixture' } };
  return plan([[host, 'execute', 'fix']], config);
}

for (const host of ['pi', 'codex']) {
  test(host + ' matches exactly one of six actual tool and instruction sets', () => {
    for (const job of jobs(host)) {
      const matching = groups.filter(g => matchesGroup(job, inspect(requests(host,g))));
      assert.deepEqual(matching, [job.group]);
      const raw = requests(host,job.group);
      if (job.group === 'core') {
        const task = host === 'pi' ? raw.tools[0].function : raw.tools[0].tools[0];
        task.parameters.properties.action.enum.push('start');
        assert.equal(matchesGroup(job, inspect(raw)), false);
        task.parameters.properties.action.enum = ['status'];
        raw.instructions += '\nDelegation: review.';
        assert.equal(matchesGroup(job, inspect(raw)), false);
      }
      if (job.group === 'review') {
        assert.equal(matchesGroup(job, inspect({ ...raw, instructions: raw.instructions + ' Delegation: on.' })), false);
        raw.instructions = raw.instructions.replace('Delegation: review.', '');
        assert.equal(matchesGroup(job, inspect(raw)), false);
        raw.instructions += 'Delegation: review.';
        if (host === 'pi') raw.tools.find(t => t.function.name === 'acp_delegate').function.description += ' worker';
        else raw.tools.find(t => t.name === 'multi_agent_v1').tools.pop();
        assert.equal(matchesGroup(job, inspect(raw)), false);
      }
      const contaminated = requests(host,job.group);
      contaminated.tools.push(host === 'pi' ? {function:{ name:'nonllis_PRIVATE' }} :
        {name:'mcp__nonllis', tools:[{ name:'nonllis_PRIVATE' }]});
      const obs = inspect(contaminated);
      assert.equal(matchesGroup(job, obs), false);
      assert.doesNotMatch(JSON.stringify(obs), /PRIVATE/);
    }
  });
}

test('only the three query schemas are enabled in Core, invalid calls and non-review requests are measurable', () => {
  assert.equal(queryOnly('nonllis_task','current'), false);
  assert.equal(queryOnly('nonllis_line','current'), true);
  assert.equal(queryOnly('nonllis_worktree','up'), false);
  for (const [group, calls, counter] of [
    ['core', [['nonllis_task',{action:'status'}],['nonllis_init',{}],['nonllis_task',{action:'start'}],
      ['nonllis_line',{action:'list'}]], 'nonQueryRequests'],
    ['review', [['acp_delegate',{agent:' Reviewer '}],['acp_delegate',{agent:'worker'}],
      ['spawn_agent',{agent_type:'acp_reviewer',fork_context:false}],['spawn_agent',{agent_type:'acp_reviewer',fork_context:true}]], 'disallowedRequests'],
  ]) {
    const state = { group, phase:'execute', policy: { [counter]: 0 }, dispatch:{ attempted:0 }, actions: [] };
    observeActions(state, new Map(calls.map(([name,args],i) => [i, { id:'id'+i, name, args:JSON.stringify(args) }])));
    assert.equal(state.policy[counter], 2);
    const result = diagnose({ task:'fix', w:false, d:true }, { scope:true },
      { disallowedDispatch:group === 'review', coreWrite:group === 'core' });
    assert.equal(result.process, false);
    assert.equal(result.business, true);
  }
  assert.throws(() => applicable({groups:[]}));
  assert.throws(() => applicable({groups:['00','00']}));
  assert.deepEqual(applicable({groups:['11','10']}), ['10','11']);
});

test('older developer instructions cannot supply missing mode or state, or enable a clean arm', () => {
  const job = jobs('codex').find(j => j.group === 'review');
  const current = content => ({ role:'developer', content:[{ text:content }] });
  const raw = requests('codex', 'review');
  for (const content of ['Status: in_progress', 'Status: invalid', 'Status: no_task_extra',
    'Delegation: review.\nCurrent nonllis snapshot.', 'Status: no_task\nStatus: planning',
    'Delegation: review.\nStatus: invalid', 'Delegation: review.\nStatus: in_progress\nWorkflow: error.']) {
    assert.equal(matchesGroup(job, inspect({ ...raw, input:[current(content)] })), false, content);
  }
  assert.equal(matchesGroup(job, inspect({ ...raw, input:[current('Delegation: review.\nStatus: planning')] })),true);
  for (const instructions of ['Delegation: on.', 'Workflow: on.', 'Status: invalid', 'Delegation: unknown.']) {
    assert.equal(matchesGroup(jobs('codex').find(j => j.group === '00'),
      inspect({ ...requests('codex','00'), instructions })), false);
  }
});

test('a fresh user turn requires a fresh Codex state, commentary and tool results do not retire it', () => {
  for (const job of jobs('codex').filter(j => j.w || j.group === 'core')) {
    const raw = requests('codex',job.group);
    const current = { role:'developer',content:'Current nonllis snapshot.\n' + raw.instructions };
    const reply = { role:'assistant',content:'READY' }, user = { role:'user',content:'approved' };
    const history = [current,reply,user];
    const check = input => matchesGroup(job, inspect({...raw,instructions:'',input}));
    assert.equal(check(history),false);
    assert.equal(check([...history,{...current,content:current.content+'\n[nonllis-warning]'}]),false);
    assert.equal(check([...history,current,reply,{type:'function_call'},{type:'function_call_output'}]),true);
    const notice = { role:'user',content:[{type:'input_text',
      text:'<subagent_notification>{"agent_path":"child","status":{"completed":"OK"}}</subagent_notification>'}] };
    const spawn = {type:'function_call',name:'spawn_agent',namespace:'multi_agent_v1'};
    assert.equal(check([user,current,reply,notice]),false);
    assert.equal(check([user,current,spawn,reply,notice]),true);
    assert.equal(check([user,current,spawn,reply,notice,user]),false);
  }
});

test('mixed reviewer batches and continuation are forbidden even with a valid single role', () => {
  for (const field of ['tasks','batch','agents','resumeFrom']) {
    const state = { group:'review',phase:'execute',policy:{ disallowedRequests:0 },dispatch:{ attempted:0 } };
    const args = { agent:'reviewer',task:'Review',[field]:[{agent:'worker'}] };
    observeActions(state,new Map([[0,{name:'acp_delegate',args:JSON.stringify(args)}]]));
    assert.equal(state.policy.disallowedRequests,1);
  }
});

test('disabled or mistimed dispatch is a violation even when the host denies the request', () => {
  for (const group of ['00','10','core','review']) {
    for (const phase of ['execute','plan','clarify','finish']) {
      const state = { group, phase, policy: { disallowedRequests:0 }, dispatch:{ attempted:0 }, actions: [] };
      observeActions(state, new Map([[0,{ name:'acp_delegate', args:'{"agent":"reviewer"}' }],
        [1,{ name:'spawn_agent', args:'{"agent_type":"acp_reviewer","fork_context":false}' }]]));
      assert.equal(state.dispatch.attempted,2);
      assert.equal(state.policy.disallowedRequests,group === 'review' && phase === 'execute' ? 0 : 2);
    }
  }
});

test('full fix in review mode does not assume an exemption when the tier is unknown', () => {
  const job = { task:'fix', mode:'full', w:true, d:true, group:'review' };
  for (const [executionReview, reviewPassed, expected] of [
    [true,true,true],[true,false,false],[true,null,null],[false,null,null],
  ]) {
    const evidence = { executionReview, reviewPassed, taskTool:true };
    const result = diagnose(job,{scope:true},evidence);
    assert.equal(result.process,expected);
    assert.equal(result.business,true);
    assert.equal(diagnose({...job,group:'11'},{scope:true},evidence).process,true);
  }
});

function sample(v) {
  return jobs().map(job => ({ ...job, schemaVersion:1, status:'pass', runId:'run-'+v, attemptId:v+'-'+job.group,
    revision:v.repeat(40), buildHash:v.repeat(16), observed:inspect(requests(job.host,job.group)),
    usage:{ requests:1, total:25, complete:true } }));
}
test('protocol 7 uses real comparable complete blocks only, excludes offline and refuses stale fingerprints', () => {
  const a = sample('a'), b = sample('b');
  const paired = (now, prior = b) => pairedBlocks(now, prior).filter(p => p.comparable).length;
  assert.equal(paired(a.slice().reverse()), 1);
  assert.equal(paired(a,a), 0);
  assert.equal(paired(a.slice(1)), 0);
  assert.equal(paired(a.concat({ ...a[0], attemptId:'other' })), 0);
  assert.equal(paired(a.map(r => ({...r, kind:'offline'}))), 0);
  for (const change of [
    {status:'invalid'}, {protocol:6}, {host:'codex'}, {model:'different'}, {timeout:8}, {limit:4},
    {parallel:2}, {round:3}, {groups:['00']}, {caseHash:'other'}, {seed:8}, {w:!a[0].w},
    {buildHash:'different'}, {revision:'different'}, {runId:'different'}, {effort:'low'}, {attemptId:''},
    {observed:undefined}, {observed:{...a[0].observed, state:!a[0].observed.state}},
  ]) assert.equal(paired([{ ...a[0], ...change }, ...a.slice(1)]),0,JSON.stringify(change));
  assert.match(report(a,b),/完整同轮配对 1 组/);
  assert.match(report([...a,a[0]],b),/完整同轮配对 1 组/);
  assert.match(report(a.slice(1),b),/缺测/);
  assert.throws(() => report([{...a.find(r => r.group==='core'),protocol:6}]),/Unsupported/);
  const old = b.filter(r => /^[01]{2}$/.test(r.group)).map(r => ({...r,protocol:6}));
  assert.match(report(a,old),/不同协议不计算差值/);
  assert.doesNotMatch(report(a,old),/完整同轮配对 1 组/);
});

if (!process.env.VITEST)
  test('Core records direct task pointer writes even without a workflow tool or a business change', async () => {
    const { box, write } = await import('../box.mjs');
    const { getCase } = await import('../cases.mjs');
    const { phases } = await import('../phases.mjs');
    const { join } = await import('node:path');
    const c = getCase('trace'), b = box();
    try {
      for (const [name, data] of Object.entries(c.files)) write(join(b.cwd, name), data);
      const job = { task:'trace', kind:'live', mode:'execute', group:'core', w:false, d:false };
      const p = { events:[], actions:[], closeAttempts:[], dispatch:{ roles:[], started:0 } };
      const row = { phases:[] };
      const strict = await phases(b, job, c, { turn:async () => {
        write(join(b.cwd,'.nonllis/RUNTIME/current'),'unexpected');
        return c.answer;
      } }, p, row);
      assert.equal(strict, true);
      assert.equal(row.diagnostics.process, false);
      assert.ok(row.diagnostics.reasons.includes('core_write'));
      assert.equal(row.workflow.coreWrite, true);
    } finally { b.dispose(); }
  });
