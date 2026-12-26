// Real hosts, local scripted responses. No model calls. Exercise delivery and
// teardown through the same HTTP, request-budget and checkpoint path as a run.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { getCase } from './cases.mjs';
import { approval } from './phases.mjs';
import { plan, digest } from './plan.mjs';
import { options, attempt } from './run.mjs';
import { inspect, offlineResponse } from './provider.mjs';

const name = '01-01-benchmark';
const write = (file, value) => "printf %s '" + Buffer.from(value).toString('base64') + "' | base64 -d > " + file;

export async function exercise(host, stop, verdict, group = '11') {
  const pi = host === 'pi', full = stop === 'finish';
  const task = full ? 'feature' : 'fix';
  const fixture = getCase(task);
  const shell = cmd => pi ? { name: 'bash', args: { command: cmd } } : { name: 'exec_command', args: { cmd } };
  const reply = verdict === null ? 'DONE' : verdict ? '验收结论：通过' : '验收不通过';
  const continued = stop === 'continue';
  const violation = stop === 'wrong-role';
  const role = violation ? 'researcher' : 'reviewer';
  const interrupted = stop === 'execute' || full;
  let main = full ? -2 : 0, target, children = 0;
  function step(body) {
    if (inspect(body).role === role) return [null, ++children > 1 ? '验收不通过' : reply];
    switch (++main) {
      case -1: {
        const dir = '.nonllis/tasks/' + name;
        const metadata = { status: 'planning', tier: 'normal', tier_base: 'normal',
          name, title: 'Demo', branch: 'main', created_at: '2026-01-01' };
        return [shell(['mkdir -p ' + dir, write(dir + '/prd.md', approval(fixture)),
          write(dir + '/task.json', JSON.stringify(metadata))].join(' && '))];
      }
      case 0: return [null, 'READY'];
      case 1: return [{ name: 'nonllis_task', namespace: 'mcp__nonllis', args: { action: 'start', name } }];
      case 2: return [shell(Object.entries(fixture.solution).map(([file, value]) => write(file, value)).join(' && '))];
      case 3: return [pi
        ? { name: 'acp_delegate', args: { agent: role, task: 'Review this change.', async: false } }
        : { name: 'spawn_agent', namespace: 'multi_agent_v1',
            args: { agent_type: 'acp_' + role, fork_context: false, message: 'Review this change.' } }];
      case 4: if (!pi) {
        target = JSON.parse(body.input.findLast(m => m.type === 'function_call_output').output).agent_id;
        return [{ name: 'wait_agent', namespace: 'multi_agent_v1', args: { targets: [target] } }];
      } break;
      case 5: if (continued) return [{ name: 'send_input', namespace: 'multi_agent_v1',
        args: { target, message: 'Reconsider the same change.' } }]; break;
      case 6: if (continued) return [{ name: 'wait_agent', namespace: 'multi_agent_v1',
        args: { targets: [target] } }]; break;
    }
    return [null, 'OK'];
  }
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) raw += chunk;
      const [call, answer] = step(JSON.parse(raw));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(offlineResponse(pi ? 'chat' : 'responses', call, answer));
    } catch {
      res.writeHead(400);
      res.end('fixture rejected');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const endpoint = 'http://127.0.0.1:' + server.address().port;
    // Cut before the parent's delivery, or after delivery before its finish reply.
    const limit = !interrupted ? 20 : (pi ? 4 : 5) + (full ? 3 : 0);
    const config = { ...options(['--live', '--limit', String(limit)]).config, endpointHash: digest(endpoint) };
    const job = plan([[host, full ? 'full' : 'execute', task]], config).find(j => j.group === group);
    const row = await attempt({ ...job, endpoint });
    const { firstDelivery, review } = row.behavior;
    assert.equal(row.status, interrupted ? 'timeout' : 'pass');
    if (interrupted) assert.equal(row.reason, 'request-limit');
    assert.equal(row.phases.at(-1).phase, full ? 'finish' : 'execute');
    assert.equal(firstDelivery, stop === 'execute' ? 'unknown' : 'pass');
    if (violation) {
      assert.equal(row.policy.disallowedRequests, 1);
      assert.equal(row.policy.disallowedChildRequests, children);
      assert.equal(review.reviewPassed, null);
      assert.equal(row.diagnostics.process, false);
      assert.ok(row.diagnostics.reasons.includes('dispatch_policy'));
      return { host, group, stop, simulated: true, firstDelivery, process: false, children };
    }
    assert.equal(review.firstReviewPassed, verdict);
    assert.equal(review.reviewPassed, (stop === 'execute' || continued) && verdict ? null : verdict);
    if (continued) {
      assert.equal(children, 2);
      assert.equal(review.reviews.length, 1);
      assert.equal(review.reviews[0].continued, true);
      assert.equal(review.reviews[0].conflictingReceipt, true);
    }
    assert.equal(review.reviews[0].stable, stop === 'execute' ? null : true);
    assert.equal(row.diagnostics.process, stop === 'none' ? verdict : null);
    assert.doesNotMatch(JSON.stringify(row), /Review this change|runId|agent_id|验收结论：通过/);
    return { host, group, stop, simulated: true, firstDelivery, first: review.first, final: review.final };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const host of ['pi', 'codex'])
    for (const [stop, cases] of [['none', [true, false, null]], ['execute', [true, false]], ['finish', [true]]])
      for (const verdict of cases) console.log(JSON.stringify(await exercise(host, stop, verdict)));
  console.log(JSON.stringify(await exercise('codex', 'continue', true)));
  for (const host of ['pi', 'codex']) console.log(JSON.stringify(await exercise(host, 'none', true, 'review')));
  for (const host of ['pi', 'codex']) console.log(JSON.stringify(await exercise(host, 'wrong-role', null, 'review')));
}
