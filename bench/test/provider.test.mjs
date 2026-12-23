import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { box } from '../box.mjs';
import { provider } from '../provider.mjs';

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
