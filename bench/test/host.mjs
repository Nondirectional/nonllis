import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { attempt, options } from '../run.mjs';
import { plan } from '../plan.mjs';
import { inspect } from '../provider.mjs';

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
  for (const job of plan([[host, 'execute', 'fix']], options(['--offline']).config)) {
    test(host + ' offline ' + job.group, async () => {
      const row = await attempt(job);
      assert.equal(row.status, 'pass', row.reason);
      assert.equal(row.observed.state, job.w);
      assert.equal(row.dispatch.started, Number(job.d));
      assert.equal(row.usage.complete, true);
      assert.equal(row.usage.total, 25 * row.usage.requests);
    });
  }
}
