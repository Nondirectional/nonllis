import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { attempt, options } from '../run.mjs';
import { digest, plan } from '../plan.mjs';
import { inspect, offlineResponse } from '../provider.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { probe } from '../probe.mjs';

export function hostTests(host) {
  test(host + ' validates actual tool exposure', () => {
    const body =
      host === 'pi'
        ? {
            messages: [{ role: 'system', content: '主会话调度' }],
            tools: [{ function: { name: 'acp_delegate' } }],
          }
        : { input: [{ role: 'developer', content: '主会话调度' }],
            tools: [{ name: 'multi_agent_v1', tools: [{ name: 'spawn_agent' }] }] };
    const obs = inspect(body);
    assert.ok(obs.agents && obs.agentEntry && obs.guidance && !obs.state && !obs.workflow);
  });
  if (process.env.VITEST) return;
  test(host + ' main and child reach the same simulated self-hosted model with high effort', async () => {
    const pi = host === 'pi';
    const requests = [];
    const server = createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const obs = inspect(body);
      requests.push([req.url, body.model, pi ? body.reasoning_effort : body.reasoning?.effort, obs.role]);
      const spawn = pi
        ? { name: 'acp_delegate', args: { agent: 'researcher', task: 'Reply OK', async: false } }
        : { name: 'spawn_agent', namespace: 'multi_agent_v1',
            args: { agent_type: 'acp_researcher', fork_context: false, message: 'Reply OK' } };
      const call = requests.length === 1 ? spawn : null;
      if (!call && obs.role === 'main') {
        for (let i = 0; i < 100 && requests.length < 3; i++) await new Promise(r => setTimeout(r, 50));
      }
      const sse = offlineResponse(pi ? 'chat' : 'responses', call, 'OK')
        .replace('"usage":', '"model":"qwen4-35b-a3b","usage":');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const endpoint = 'http://127.0.0.1:' + server.address().port;
      const config = { ...options(['--live', '--timeout', '30000']).config, endpointHash: digest(endpoint) };
      const job = plan([[host, 'execute', 'trace']], config).find(j => j.group === '01');
      const row = await attempt({ ...job, endpoint });
      // The simulated reply is deliberately not a correct solution.
      assert.equal(row.status, 'fail', JSON.stringify({ requests, reason: row.reason }));
      assert(requests.some(r => r[3] === 'researcher'));
      assert(requests.some(r => r[3] === 'main'));
      for (const [path, model, effort] of requests) {
        assert.equal(path, pi ? '/v1/chat/completions' : '/v1/responses');
        assert.equal(model, 'immvira-ai/qwen4-35b-a3b');
        assert.equal(effort, 'high');
      }
      assert.equal(row.usage.actualUsd, 0);
      assert(row.requests.every(r => r.backend === 'qwen4-35b-a3b'));
    } finally {
      server.close();
    }
  });
  if (host === 'codex')
    test('offline probe isolates native Codex tool overhead', async () => {
      const base = await probe('codex', '00');
      const native = await probe('codex', 'native');
      assert.ok(native.bytes.tools > base.bytes.tools);
      assert.equal(native.bytes.user, base.bytes.user);
      await assert.rejects(probe('pi', 'native'), /Invalid probe arm/);
    });
  for (const job of plan([[host, 'execute', 'fix']], options(['--offline']).config)) {
    test(host + ' offline ' + job.group, async () => {
      const row = await attempt(job);
      assert.equal(row.status, 'pass', row.reason);
      assert.equal(row.observed.state, job.w || job.group === 'core');
      assert.equal(row.observed.projectTools, job.w ? 'full' : job.group === 'core' ? 'core' : 'none');
      assert.equal(row.observed.dispatchTools, job.d ? 'full' : 'none');
      assert.equal(row.observed.reviewOnly, job.group === 'review');
      assert.equal(row.observed.workflowOff, job.group === 'core');
      assert.equal(row.policy.disallowedRequests + row.policy.disallowedChildRequests, 0);
      if (job.group === 'core') {
        assert.equal(row.policy.statusReceipt,true);
        assert.equal(row.project[0].action,'status');
        assert.equal(row.project[0].result,'success');
      }
      if (job.group === 'review') assert.deepEqual(row.dispatch.roles, ['reviewer']);
      assert.equal(row.dispatch.started, Number(job.d));
      assert.equal(row.usage.complete, true);
      assert.equal(row.usage.total, 25 * row.usage.requests);
      assert.equal(row.requests.length, row.usage.requests);
      assert.ok(row.requests.every((r) => r.bytes?.total > 0 && r.bytes.tools > 0));
      assert.equal(row.requests[0].role, 'main');
    });
  }
}
