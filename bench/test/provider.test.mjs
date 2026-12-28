import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync } from 'node:fs';
import { box } from '../box.mjs';
import { provider } from '../provider.mjs';
import { payloadBytes } from '../payload.mjs';

const body = { model: 'test', messages: [], reasoning_effort: 'low' };
async function check(job, input, fault) {
  const b = box();
  const p = await provider(
    b.socket,
    { host: 'pi', kind: 'offline', model: 'test', limit: 5, w: false, d: false, ...job },
    AbortSignal.timeout(5000),
  );
  try {
    const code = await new Promise((resolve, reject) => {
      const path = job.host === 'codex' ? '/v1/responses' : '/v1/chat/completions';
      const req = request({ socketPath: b.socket, path, method: 'POST' }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end(JSON.stringify({ ...body, ...input }));
    });
    assert.equal(code, 400);
    assert.equal(p.fault, fault);
    assert.equal(p.events.length, 0);
    assert.equal(p.dispatch.started, 0);
  } finally {
    p.close();
    b.dispose();
  }
}
test('reject wrong model, wrong effort, arm contamination and request overflow before forwarding', async () => {
  await check({}, { model: 'other' }, 'wrong-model');
  await check({}, { reasoning_effort: 'high' }, 'wrong-effort');
  await check({}, { tools: [{ function: { name: 'acp_delegate' } }] }, 'arm-mismatch');
  await check({ limit: 0 }, {}, 'request-limit');
});
test('provider refuses an unknown mode before binding a socket', async () => {
  await assert.rejects(provider(null, { kind: 'offine' }, AbortSignal.timeout(1000)), /provider mode/);
});
test('Codex entries in another namespace cannot impersonate workflow or dispatch tools', async () => {
  const input = { messages: undefined, input: [], reasoning_effort: undefined, reasoning: { effort: 'high' } };
  for (const [w, d] of [[true, false], [false, true], [true, true]]) {
    const tools = [{ name: 'mcp__other', tools: [
      ...(w ? [{ name: 'nonllis_task' }] : []), ...(d ? [{ name: 'spawn_agent' }] : []),
    ] }];
    const instructions = (w ? 'Status: no_task ' : '') + (d ? '主会话调度' : '');
    await check({ host: 'codex', effort: 'high', w, d }, { ...input, instructions, tools }, 'arm-mismatch');
  }
});
for (const host of ['pi', 'codex']) {
  const pi = host === 'pi';
  const job = { host, effort: 'high' };
  const good = pi ? { reasoning_effort: 'high' } :
    { input: [], messages: undefined, reasoning_effort: undefined, reasoning: { effort: 'high' } };
  test(host + ' rejects parent modes, partial, duplicated and stale snapshots in a child', async () => {
    const content = readFileSync(new URL('../../agents/reviewer.md', import.meta.url),'utf8')
      .split('---\n')[2].trim().split('\n')[0];
    const messages = pi ? 'messages' : 'input';
    const role = { role:'system',content };
    const context = content => ({role:'developer',content});
    const enabled = {...job,w:true,d:true,group:'review',protocol:7};
    for (const extra of ['Current nonllis snapshot.\nStatus: no_task\nStatus: in_progress',
      'Status: invalid','Delegation: review.','Delegation: off.','Delegation: on.',
      'Workflow: off.','Workflow: on.','Current nonllis snapshot.','[nonllis-warning]'])
      await check(enabled,{...good,[messages]:[role,context(extra)]},'child-leak');
    await check(enabled,{...good,[messages]:[context('Status: in_progress\nDelegation: review.'),
      {role:'assistant',content:'READY'},{role:'user',content:'approved'},role]},'child-leak');
    if (!pi) await check(enabled,{...good,input:[role],
      tools:[{name:'mcp__nonllis__nonllis_task'}]},'child-leak');
  });
  test(host + ' requires its native reasoning field and rejects contradictory effort', async () => {
    await check(job, pi ? { reasoning_effort: undefined, reasoning: { effort: 'high' } } :
      { input: [], messages: undefined, reasoning_effort: 'high' }, 'wrong-effort');
    await check(job, pi ? { ...good, reasoning: { effort: 'low' } } :
      { ...good, reasoning_effort: 'low' }, 'wrong-effort');
  });
  test(host + ' rejects unexpected children and workflow leakage into delegate-only children', async () => {
    const content = readFileSync(new URL('../../agents/researcher.md', import.meta.url), 'utf8')
      .split('---\n')[2].trim().split('\n')[0];
    const child = { ...good, [pi ? 'messages' : 'input']: [{ role: 'system', content }] };
    await check(job, child, 'child-leak');
    for (const name of pi ? ['nonllis_task', 'nonllis_line', 'nonllis_init', 'nonllis_journal', 'nonllis_worktree'] :
      ['mcp__nonllis', 'mcp__nonllis__nonllis_task', 'mcp__nonllis__nonllis_line']) {
      const tools = pi ? [{ function: { name } }] : [{ name }];
      await check({ ...job, d: true }, { ...child, tools }, 'child-leak');
      if (pi) await check({ ...job, w: true, d: true }, { ...child, tools }, 'child-leak');
      await check(job, { ...good, tools }, 'arm-mismatch');
    }
    await check({ ...job, w: true }, {
      ...good, instructions: 'Status: no_task', tools: pi ? [{ function: { name: 'nonllis_init' } }] :
        [{ name: 'mcp__nonllis', tools: [{ name: 'nonllis_init' }] }],
    }, 'arm-mismatch');
  });
  test(host + ' auxiliary agent tools alone cannot pass as either a clean host or a dispatch entry', async () => {
    const content = readFileSync(new URL('../../agents/researcher.md', import.meta.url), 'utf8')
      .split('---\n')[2].trim().split('\n')[0];
    for (const name of pi ? ['acp_delegate_wait', 'acp_delegate_cancel', 'subagent_models'] :
      ['wait_agent', 'send_input', 'close_agent', 'resume_agent', 'list_agent_models',
        'multi_agent_v1__wait_agent', 'multi_agent_v1__send_input']) {
      const tools = pi ? [{ function: { name } }] : [{ name }];
      for (const w of [true, false]) {
        const workflow = pi ? { function: { name: 'nonllis_task' } } : { name: 'mcp__nonllis__nonllis_task' };
        await check({ ...job, w }, { ...good, instructions: w ? 'Status: no_task' : '',
          tools: w ? [...tools, workflow] : tools }, 'arm-mismatch');
        await check({ ...job, w, d: true }, {
          ...good, tools, [pi ? 'messages' : 'input']: [{ role: 'system', content }],
        }, 'child-leak');
      }
    }
    await check({ ...job, d: true }, {
      ...good, instructions: '主会话调度', tools: pi ? [{ function: { name: 'acp_delegate_wait' } }] :
        [{ name: 'multi_agent_v1', tools: [{ name: 'wait_agent' }] }],
    }, 'arm-mismatch');
  });
}
test('inspect never exposes raw effort values from rejected requests', async () => {
  const { inspect } = await import('../provider.mjs');
  for (const input of [
    { messages: [], reasoning_effort: { apiKey: 'PRIVATE_OBJECT' } },
    { input: [], reasoning: { effort: 'PRIVATE_STRING' } },
    { messages: [], reasoning_effort: 'high' },
    { input: [], reasoning: { effort: 'low' } },
  ]) {
    const obs = inspect(input);
    assert.ok(['high', 'low', null].includes(obs.effort));
    assert.equal(JSON.stringify(obs).includes('PRIVATE'), false);
  }
});
test('failed requests record only fixed effort code without raw input', async () => {
  const { inspect } = await import('../provider.mjs');
  for (const [host, path, input] of [
    ['pi', '/v1/chat/completions', { model: 'test', messages: [], reasoning_effort: 'PRIVATE_OBJECT' }],
    ['codex', '/v1/responses', { model: 'test', input: [], reasoning: { effort: 'PRIVATE_STRING' } }],
  ]) {
    const b = box();
    const p = await provider(
      b.socket,
      { host, kind: 'offline', model: 'test', limit: 5, w: false, d: false, debug: true },
      AbortSignal.timeout(5000),
    );
    const errors = [];
    const original = console.error;
    console.error = (...args) => errors.push(args);
    try {
      const code = await new Promise((resolve, reject) => {
        const req = request({ socketPath: b.socket, path, method: 'POST' }, (res) => {
          res.resume();
          resolve(res.statusCode);
        });
        req.on('error', reject);
        req.end(JSON.stringify(input));
      });
      assert.equal(code, 400);
      assert.equal(p.fault, 'wrong-effort');
      assert.equal(p.events.length, 0);
      assert.equal(p.observed.effort, null);
      assert.equal(JSON.stringify(p.observed).includes('PRIVATE'), false);
      assert.equal(JSON.stringify(errors).includes('PRIVATE'), false);
      assert.ok(JSON.stringify(errors).includes('invalid-effort'));
      assert.equal(inspect(input).effort, null);
    } finally {
      console.error = original;
      p.close();
      b.dispose();
    }
  }
});
for (const [host, path, input] of [
  [
    'pi',
    '/v1/chat/completions',
    {
      ...body,
      tools: [{ function: { name: 'read', description: '读文件' } }],
      messages: [
        { role: 'system', content: '规则' },
        { role: 'user', content: '中文 naïve' },
        { role: 'assistant', content: '调用工具' },
        { role: 'tool', tool_call_id: 'c1', content: '结果' },
      ],
    },
  ],
  [
    'codex',
    '/v1/responses',
    {
      model: 'test',
      reasoning: { effort: 'low' },
      instructions: '顶层指令 🎯',
      tools: [{ name: 'read' }],
      input: [
        { type: 'function_call_output', call_id: 'c1', output: '结果 🧾' },
        { role: 'user', content: [{ type: 'input_text', text: '中文 naïve' }] },
      ],
    },
  ],
]) {
  test(host + ' attaches request bytes to the metered event before forwarding', async () => {
    const b = box();
    const p = await provider(
      b.socket,
      { host, kind: 'offline', model: 'test', limit: 5, w: false, d: false },
      AbortSignal.timeout(5000),
    );
    try {
      const code = await new Promise((resolve, reject) => {
        const req = request({ socketPath: b.socket, path, method: 'POST' }, (res) => {
          res.resume();
          resolve(res.statusCode);
        });
        req.on('error', reject);
        req.end(JSON.stringify(input));
      });
      assert.equal(code, 200);
      assert.equal(p.events.length, 1);
      const event = p.events[0];
      assert.ok(event.id);
      assert.equal(event.role, 'main');
      assert.equal(event.phase, 'execute');
      assert.deepEqual(event.bytes, payloadBytes(input));
    } finally {
      p.close();
      b.dispose();
    }
  });
}
test('Pi continuation uses a distinct run while repeated end events do not inflate counts', async () => {
  const { piRuns } = await import('../provider.mjs');
  const d = { started: 0, roles: [] };
  const event = piRuns(d);
  for (const [toolCallId, args] of [
    ['r1', { agent: 'reviewer' }],
    ['r2', { resumeFrom: 'r1' }],
  ]) {
    const common = { toolName: 'acp_delegate', toolCallId };
    event({ ...common, type: 'tool_execution_start', args });
    for (let n = 0; n < 2; n++)
      event({
        ...common,
        type: 'tool_execution_end',
        result: { details: { runId: toolCallId, status: 'done' } },
      });
  }
  assert.equal(2 - d.started, 0);
  assert.deepEqual(d.roles, ['reviewer', 'reviewer']);
});
test('overlapping main and child work shares the same clock', async () => {
  const { elapsed } = await import('../run.mjs');
  const calls = [
    [100, 200],
    [125, 250],
  ];
  assert.equal(elapsed(Math.min(...calls.map((c) => c[0])), Math.max(...calls.map((c) => c[1])) + 9, 9), 150);
});
test('in-flight synchronous request remains counted on timeout and is not counted twice on completion', async () => {
  const { piRuns } = await import('../provider.mjs');
  const d = { started: 0, roles: [] };
  const event = piRuns(d);
  const tool = { toolCallId: 'call1', toolName: 'acp_delegate' };
  event({ ...tool, type: 'tool_execution_start', args: { agent: 'researcher', async: false } });
  event({ type: 'child_request', role: 'researcher' });
  event({ type: 'child_request', role: 'researcher' });
  assert.equal(d.started, 1);
  event({ ...tool, type: 'tool_execution_end', result: { details: { runId: 'run1' } } });
  assert.equal(d.started, 1);
});
test('Pi simultaneous same-role calls count matched task once even if B returns before A', async () => {
  const { piRuns } = await import('../provider.mjs');
  for (const distinct of [false, true]) {
    const d = { started: 0, roles: [] };
    const event = piRuns(d);
    const begin = (id, task) =>
      event({
        type: 'tool_execution_start',
        toolCallId: id,
        toolName: 'acp_delegate',
        args: { agent: ' Researcher ', async: false, task },
      });
    const end = (id) =>
      event({
        type: 'tool_execution_end',
        toolCallId: id,
        toolName: 'acp_delegate',
        result: { details: { runId: id, agent: 'Researcher' } },
      });
    begin('A', distinct ? 'alpha' : 'beta');
    begin('B', 'beta');
    for (let i = 0; i < 2; i++) event({ type: 'child_request', role: 'researcher', task: 'beta' });
    assert.deepEqual(d, { started: 1, roles: ['researcher'] });
    end('B');
    end('B');
    assert.equal(d.started, 1);
    if (distinct) {
      event({ type: 'child_request', role: 'researcher', task: 'beta' });
      assert.equal(d.started, 1);
      event({ type: 'child_request', role: 'researcher', task: 'alpha' });
      assert.equal(d.started, 2);
    }
    end('A');
    assert.deepEqual(d, { started: 2, roles: ['researcher', 'researcher'] });
  }
});

for (const host of ['pi', 'codex']) for (const ending of ['truncated', 'invalid-usage']) {
  test(host + ' ' + ending + ' leaves a charged partial checkpoint with no raw packet', async () => {
    const { createServer } = await import('node:http');
    const { once } = await import('node:events');
    const { jobUsage, requestSizes } = await import('../meter.mjs');
    const pi = host === 'pi';
    const path = pi ? '/v1/chat/completions' : '/v1/responses';
    const usage = pi ? { prompt_tokens: 8, completion_tokens: 2 } : { input_tokens: 8, output_tokens: 2 };
    const output = { usage, model: 'qwen4-35b-a3b', text: 'SECRET_PACKET' };
    const packet = pi ? output : { type: 'response.in_progress', response: output };
    const server = createServer((req, res) => {
      req.resume();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify(packet) + '\r\n\r\n');
      const update = pi ? { usage: { completion_tokens: 3 } } : { response: { usage: { output_tokens: 3 } } };
      res.write('data: ' + JSON.stringify(update) + '\r\n\r\n');
      if (ending === 'truncated') res.end('data: {"broken":');
      else res.end(pi ? 'data: {"usage":false}\n\ndata: [DONE]\n\n' :
        'data: {"type":"response.completed","response":{"usage":0}}\n\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const b = box(), snapshots = [];
    const job = { host, limit: 1, kind: 'live', w: false, d: false, prices: { version: 'v', input: 2, output: 8 },
      model: 'immvira-ai/qwen4-35b-a3b', effort: 'high', endpoint: 'http://127.0.0.1:' + server.address().port };
    let p;
    try {
      p = await provider(b.socket, job, AbortSignal.timeout(5000));
      p.progress = () => snapshots.push({ usage: jobUsage(job, p.events), requests: requestSizes(p.events) });
      const code = await new Promise((resolve, reject) => {
        const req = request({ socketPath: b.socket, path, method: 'POST' }, res => {
          res.resume();
          resolve(res.statusCode);
        });
        req.on('error', reject);
        req.end(JSON.stringify({ model: job.model, ...(pi ? { messages: [], reasoning_effort: 'high' } :
          { input: [], reasoning: { effort: 'high' } }) }));
      });
      assert.equal(code, ending === 'truncated' ? 400 : 200);
      assert.equal(p.fault, ending === 'truncated' ? 'incomplete-stream' : null);
      const last = snapshots.at(-1);
      assert.equal(last.usage.requests, 1);
      assert.equal(last.usage.total, null);
      assert.equal(last.usage.known.total, 11);
      assert.equal(last.usage.estimatedUsd, null);
      assert.equal(last.usage.knownEstimatedUsd, 40 / 1e6);
      assert.equal(last.requests[0].backend, 'qwen4-35b-a3b');
      assert(!JSON.stringify(snapshots).includes('SECRET_PACKET'));
    } finally {
      p?.close();
      b.dispose();
      server.closeAllConnections();
      server.close();
    }
  });
}

test('provider rejects a retired route before binding the socket', async () => {
  const b = box();
  try {
    const job = { kind: 'live', model: 'group/light-models', effort: 'high', endpoint: 'http://127.0.0.1:1' };
    await assert.rejects(provider(b.socket, job, AbortSignal.timeout(500)).then(p => p.close()), /Invalid live route/);
  } finally {
    b.dispose();
  }
});
