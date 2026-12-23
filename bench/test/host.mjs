import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { attempt, options } from '../run.mjs';
import { plan } from '../plan.mjs';
import { inspect } from '../provider.mjs';
import { probe } from '../probe.mjs';

export function hostTests(host) {
  test(host + ' validates actual tool exposure', () => {
    const body =
      host === 'pi'
        ? {
            messages: [{ role: 'system', content: '主会话调度' }],
            tools: [{ function: { name: 'acp_delegate' } }],
          }
        : { input: [{ role: 'developer', content: '主会话调度' }], tools: [{ name: 'multi_agent_v1' }] };
    const obs = inspect(body);
    assert.ok(obs.agents && obs.guidance && !obs.state && !obs.workflow);
  });
  if (process.env.VITEST) return;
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
      assert.equal(row.observed.state, job.w);
      assert.equal(row.dispatch.started, Number(job.d));
      assert.equal(row.usage.complete, true);
      assert.equal(row.usage.total, 25 * row.usage.requests);
      assert.equal(row.requests.length, row.usage.requests);
      assert.ok(row.requests.every((r) => r.bytes?.total > 0 && r.bytes.tools > 0));
      assert.equal(row.requests[0].role, 'main');
    });
  }
}
