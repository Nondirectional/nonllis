// 固定回复的隔离宿主回放。只输出归一化后的指令、工具与回执摘要，不接入真实模型。
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const mod = id => import(pathToFileURL(resolve('bench', id + '.mjs')));
const { box, root } = await mod('box');
const { inspect, offlineResponse } = await mod('provider');
const { prepare, session } = await mod('hosts');
const { liveRoute } = await mod('plan');
const { name } = await mod('case-kit');
const { seedRecovery } = await mod('seed-recovery');
const prd = '# Boundary\n## Requirements\n- Verify\n## Acceptance Criteria\n- [ ] Done\n';
async function probe(host, group) {
  const b = box();
  const core = group === 'core';
  const rows = [];
  const hash = value => createHash('sha256').update(JSON.stringify(value)
    .replaceAll(b.env.HOME, '<HOME>').replaceAll(root, '<ROOT>/')).digest('hex');
  let client, failed = false;
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        raw += part;
        assert(raw.length < 8e6);
      }
      const body = JSON.parse(raw);
      const info = inspect(body);
      assert(body.model === liveRoute.model && info.effort === liveRoute.effort);
      assert(info.state && info.workflowOff === core && info.role === 'main');
      const messages = body.messages ?? body.input;
      // Codex 的消息 ID 与计时逐次变化，只核对角色、指令内容和真实回执。
      const prompts = messages.filter(m => ['system', 'developer'].includes(m.role))
        .map(m => [m.role, m.content]);
      const receipts = messages.filter(m => m.role === 'tool' || m.type === 'function_call_output')
        .map(m => JSON.stringify(m.output ?? m.content).replace(/Wall time: [0-9.]+ seconds/, 'Wall time: <elapsed>'));
      if (!core && rows.length === 1) {
        assert.equal(receipts.length, 1);
        assert(JSON.stringify(receipts).includes(name));
        assert(JSON.stringify(receipts).includes('review every diff line'));
      }
      rows.push({ host, group, i: rows.length, rules: hash([body.instructions, prompts]),
        tools: hash(body.tools), receipts: hash(receipts) });
      const call = !core && rows.length === 1
        ? { name: 'nonllis_task', namespace: 'mcp__nonllis', args: { action: 'start', name } } : undefined;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(offlineResponse(host === 'pi' ? 'chat' : 'responses', call, 'OK'));
    } catch {
      failed = true;
      res.writeHead(400);
      res.end('fixture rejected');
    }
  });
  try {
    const job = { host, group, w: !core, d: false, task: 'Boundary', ...liveRoute };
    const args = prepare(b, job,
      { 'src/label.ts': 'export const label = "ok"\n' }, core ? null : { name, prd });
    if (!core) {
      const setup = await seedRecovery(b, job, { seed: 'handoff' });
      assert(setup.receipt && setup.priorHost === 'pi' && setup.sessions === 1);
    }
    server.listen(b.socket);
    await once(server, 'listening');
    client = session(b, host, args, AbortSignal.timeout(60000));
    await client.turn(core ? '只检查当前状态。' : '接续已批准的任务 ' + name);
    await client.turn('只报告状态。');
    if (core) await client.turn('不修改项目，只报告下一步。');
    assert(!failed && rows.length === 3);
    for (const row of rows) console.log(JSON.stringify(row));
  } finally {
    client?.stop();
    server.closeAllConnections();
    server.close();
    b.dispose();
  }
}
if (process.argv.length === 2) {
  await probe('pi', 'core');
  await probe('codex', '10');
} else {
  assert.equal(process.argv.length, 4);
  const [a, b] = process.argv.slice(2).map(p => readFileSync(p, 'utf8').trim().split('\n').map(JSON.parse));
  assert.deepEqual(a.map(r => [r.host, r.group, r.i]), [
    ['pi', 'core', 0], ['pi', 'core', 1], ['pi', 'core', 2],
    ['codex', '10', 0], ['codex', '10', 1], ['codex', '10', 2],
  ]);
  assert.equal(b.length, a.length);
  assert.notEqual(a[5].rules, b[5].rules);
  assert.deepEqual(a, b.map((r, i) => i === 5 ? { ...r, rules: a[5].rules } : r));
  console.log('Only the active Codex turn changed its instructions.');
}
