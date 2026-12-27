// 只在 bench 的临时项目与回环服务内运行。输出固定阶段、断言数量及请求字节，不保留正文。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const from = name => import(pathToFileURL(resolve('bench', name + '.mjs')));
const { box, root } = await from('box');
const { prepare, session } = await from('hosts');
const { inspect, offlineResponse } = await from('provider');
const { liveRoute } = await from('plan');
const { measure } = await from('context-probe');
assert.deepEqual(liveRoute, { model: 'group/light-models', effort: 'high' });

function current(body) {
  const input = body.input;
  const messages = input ? input.slice(input.findLastIndex(m => m.role === 'assistant') + 1) : body.messages;
  const texts = messages.filter(m => ['system', 'developer'].includes(m.role))
    .map(m => typeof m.content === 'string' ? m.content : m.content.map(x => x.text).join('\n'));
  return texts.findLast(s => s.includes('Status: ') && (!input || s.includes('Current nonllis snapshot.')));
}

async function run(host) {
  const fixture = box();
  const { cwd } = fixture;
  const a = '01-01-flower', b = '01-02-forest';
  const put = (path, text) => {
    const file = join(cwd, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text));
  };
  const make = (name, status) => {
    const base = '.nonllis/tasks/' + name;
    put(base + '/task.json', { name, title: name, status, tier: 'normal', tier_base: 'normal', branch: 'main',
      created_at: '2026-01-01', completed_at: null, parent: null, notes: '' });
    put(base + '/prd.md', '## Requirements\n- Verify\n## Acceptance Criteria\n- [ ] Verified\n## Planned Paths\n- `src/' + name + '.ts`\n');
    put('.nonllis/spec/' + name + '.md', '---\napplies-to:\n  - src/' + name + '.ts\nread-when: update\n---\n');
  };
  const rows = [], memory = new Map();
  let phase, client, failed, repeated = 0;
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        raw += part;
        assert(raw.length < 8e6);
      }
      const body = JSON.parse(raw), obs = inspect(body);
      assert(body.model === liveRoute.model && obs.effort === liveRoute.effort);
      assert(obs.role === 'main' && obs.workflow && obs.state && !obs.guidance);
      const { turn, id, status, local, start } = phase;
      const stats = measure(body, status);
      const state = current(body);
      assert(state && !state.includes('[nonllis-warning]'));
      for (const task of [a, b]) {
        assert.equal(state.includes('.nonllis/tasks/' + task + '/prd.md'), task === id);
        assert.equal(state.includes('.nonllis/spec/' + task + '.md'), task === id);
        assert.equal(state.includes('Task: ' + task + ' ('), task === id);
      }
      for (const marker of ['LOCAL-A', 'LOCAL-B']) assert.equal(state.includes(marker), marker === local);
      if (status === 'planning') {
        assert(state.includes('No product edits') && state.includes('get approval'));
        assert(!state.includes('Implementation allowed'));
      } else if (status === 'in_progress') {
        assert(state.includes('Implementation allowed') && state.includes('no added test coverage'));
        assert(state.includes('approval for scope changes') && state.includes('defer'));
        assert(!state.includes('Planning only'));
      } else assert(state.includes('仅无任务') && !state.includes('Implementation allowed'));
      const key = [status, id, local].join('/');
      // Pi 首轮的启动摘要在状态段之后，不能把它算入跨轮状态一致性。
      const latest = state.slice(state.lastIndexOf('Status: ')).split('</nonllis_state>')[0].trimEnd();
      if (memory.has(key)) {
        assert(memory.get(key) === latest);
        repeated++;
      } else memory.set(key, latest);
      const reply = rows.at(-1)?.turn === turn;
      if (reply) {
        const result = (body.input ?? body.messages).findLast(m => m.type === 'function_call_output' || m.role === 'tool');
        assert(start && JSON.stringify(result).includes('Started ' + a));
      }
      const call = start && !reply ? { name: 'nonllis_task', namespace: 'mcp__nonllis', args: { action: 'start', name: a } } : undefined;
      rows.push({ turn, reply, status, snapshot: Buffer.byteLength(latest), ...stats });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(offlineResponse(host === 'pi' ? 'chat' : 'responses', call, 'OK'));
    } catch (err) {
      failed = [phase.turn, err.stack?.split('\n').find(s => s.includes('long.mjs:'))?.match(/long.mjs:\d+/)?.[0]];
      res.writeHead(400);
      res.end('fixture rejected');
    }
  });
  try {
    const args = prepare(fixture, { host, group: 'review', w: true, d: true, task: 'check', ...liveRoute }, { 'src/check.ts': 'ok\n' });
    make(a, 'planning');
    make(b, 'in_progress');
    server.listen(fixture.socket);
    await once(server, 'listening');
    client = session(fixture, host, args, AbortSignal.timeout(120000));
    for (let turn = 1; turn <= 24; turn++) {
      const id = turn <= 2 || (turn >= 17 && turn <= 18) ? null : turn >= 12 && turn <= 16 ? b : a;
      const status = !id ? 'no_task' : turn <= 5 ? 'planning' : 'in_progress';
      const local = turn < 10 ? null : turn < 15 ? 'LOCAL-A' : 'LOCAL-B';
      if ([3, 12, 17, 19].includes(turn)) {
        const pointer = client.pointer();
        assert(/^\.nonllis\/RUNTIME\/sessions\/[\w-]+\.json$/.test(pointer));
        put(pointer, { task: id, checkout: '.', branch: 'main', updated_at: '2026-01-01T00:00:00Z' });
      }
      if (turn === 10 || turn === 15) put('.nonllis/workflow.local.md', local);
      phase = { turn, id, status, local, start: turn === 5 };
      const before = rows.length;
      await client.turn(phase.start ? '接续已批准的任务 ' + a : '只报告本轮任务状态。');
      assert(!failed && rows.length - before === (phase.start ? 2 : 1));
    }
    assert.equal(rows.length, 25);
    assert(repeated >= 15);
    console.log(JSON.stringify({ host, pathLength: cwd.length, repeated, rows }));
  } catch {
    process.exitCode = 1;
    console.error('request check failed', host, phase?.turn, rows.length, failed);
  } finally {
    client?.stop();
    server.closeAllConnections();
    server.close();
    fixture.dispose();
  }
}
for (const host of ['pi', 'codex']) await run(host);
