import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { request } from 'node:http';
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
      const req = request({ socketPath: b.socket, path: '/v1/chat/completions', method: 'POST' }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end(JSON.stringify({ ...body, ...input }));
    });
    assert.equal(code, 400);
    assert.equal(p.fault, fault);
    assert.equal(p.events.length, 0);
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
test('inspect never exposes raw effort values from rejected requests', async () => {
  const { inspect } = await import('../provider.mjs');
  for (const input of [
    { messages: [], reasoning_effort: { apiKey: 'PRIVATE_OBJECT' } },
    { input: [], reasoning: { effort: 'PRIVATE_STRING' } },
    { messages: [], reasoning_effort: 'high' },
    { input: [], reasoning: { effort: 'low' } },
  ]) {
    const obs = inspect(input);
    assert.ok(obs.effort === 'low' || obs.effort === null);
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
