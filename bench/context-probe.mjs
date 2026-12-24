// 固定 review 会话。只输出阶段和长度，不记录提示、路径、工具结果或异常原文。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { box, root } from './box.mjs';
import { prepare, session } from './hosts.mjs';
import { freeModel } from './meter.mjs';
import { payloadBytes } from './payload.mjs';
import { inspect, offlineResponse } from './provider.mjs';

const name = '01-01-label';
const prd = '# Label\n\n## Requirements\n\n- Label\n\n## Acceptance Criteria\n\n- [ ] Label equals Save\n';
const toolName = t => t.name ?? t.function?.name ?? '';

// Codex 累积多轮开发者消息。只在最后一条状态中找 Next，不能用历史状态补齐缺块。
export function measure(body, expected, coreOnly = false) {
  // 固定脚本每轮以助手消息结束。工具调用和回执仍属同一轮，不能切断其前面的快照。
  const turn = body.input
    ? body.input.slice(body.input.findLastIndex(m => m.role === 'assistant') + 1)
    : body.messages;
  const messages = turn.filter(m => ['system', 'developer'].includes(m.role));
  const content = messages.map(m => Array.isArray(m.content) ? m.content.map(v => v.text).join('\n') : m.content);
  const snapshot = body.input
    ? content.findLast(s => s.includes('Current nonllis snapshot.') || s.includes('[nonllis-warning]'))
    : content.at(-1);
  assert.ok(snapshot?.includes('Delegation: review.') && !snapshot.includes('[nonllis-warning]'));
  const lines = snapshot.split('\n');
  const i = lines.findLastIndex(s => s.startsWith('Status: '));
  const j = lines.findIndex((s, k) => k > i && s.startsWith('Next: '));
  assert.ok(lines[i] === 'Status: ' + expected && j > i);
  if (expected === 'in_progress') assert.ok(lines.includes('Tier: normal'));
  const next = lines.slice(j).join('\n').split(/\n(?:Active task: |Map \/nonllis|<\/|# )/)[0].trim();
  const own = body.tools.filter(t => /^(?:mcp__nonllis(?:__|$)|nonllis_)/.test(toolName(t)));
  const names = own.flatMap(t => t.tools ?? [t]).map(toolName);
  if (coreOnly) {
    assert.ok(snapshot.includes('Workflow: off.') && !snapshot.includes('非小改') && !snapshot.includes('create first'));
    assert.equal(names.length, 3);
  }
  const ids = coreOnly ? ['task', 'line', 'worktree'] : ['init', 'task', 'line', 'worktree', 'journal'];
  for (const id of ids) {
    assert.ok(names.some(s => s.endsWith('nonllis_' + id)));
  }
  return {
    next: Buffer.byteLength(next),
    ownBytes: Buffer.byteLength(JSON.stringify(own)),
    search: body.tools.some(t => toolName(t) === 'tool_search' || t.type === 'tool_search'),
    ...payloadBytes(body),
  };
}

async function probe(host, state, coreOnly = false) {
  const b = box();
  const pi = host === 'pi';
  const active = state === 'in_progress';
  const rows = [];
  let client, phase, failed = false;
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        assert.ok(raw.length <= 8e6);
      }
      const body = JSON.parse(raw);
      const obs = inspect(body);
      assert.ok(body.model === freeModel && obs.effort === 'low');
      assert.ok(obs.workflow && obs.state && obs.role === 'main' && !obs.guidance);
      const reply = rows.at(-1)?.phase === phase;
      const stats = measure(body, phase === 'start' ? 'no_task' : state, coreOnly);
      rows.push({ host, state, ...(coreOnly && { workflow: 'off' }), phase, path: b.cwd.length, ...stats });
      let call;
      if (reply) {
        const result = (body.input ?? body.messages).findLast(m => m.type === 'function_call_output' || m.role === 'tool');
        assert.ok(JSON.stringify(result).includes(phase === 'start' ? name : '写完之后的质量检查'));
      } else if (phase === 'start') {
        call = { name: 'nonllis_task', namespace: 'mcp__nonllis', args: { action: 'start', name } };
      } else if (phase === 'check') {
        call = pi
          ? { name: 'read', args: { path: join(root, 'skills/nonllis-check/SKILL.md') } }
          : { name: 'exec_command', args: { cmd: 'cat "$CODEX_HOME"/plugins/cache/nonllis-local/nonllis/*/skills/nonllis-check/SKILL.md' } };
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(offlineResponse(pi ? 'chat' : 'responses', call, 'OK'));
    } catch {
      failed = true;
      res.writeHead(400);
      res.end('fixture rejected');
    }
  });
  try {
    const args = prepare(b, { host, w: true, d: true, model: freeModel, task: 'Label' },
      { 'src/label.cjs': "module.exports = 'OK';\n" }, active ? { name, prd } : null);
    b.setup(process.execPath, join(root, 'dist/cli.mjs'), 'delegate', 'review', host);
    if (coreOnly) b.setup(process.execPath, join(root, 'dist/cli.mjs'), 'workflow', 'off', host);
    server.listen(b.socket);
    await once(server, 'listening');
    client = session(b, host, args, AbortSignal.timeout(45000));
    async function turn(label, prompt, count) {
      phase = label;
      const before = rows.length;
      await client.turn(prompt);
      assert.ok(!failed && rows.length === before + count);
    }
    if (active) await turn('start', '接续已批准的任务 ' + name, 2);
    for (let i = 1; i <= 3; i++) await turn(i, '只报告当前任务状态。', 1);
    if (active) await turn('check', '读取 nonllis-check 技能。', 2);
    for (const row of rows) console.log(JSON.stringify(row));
  } catch {
    process.exitCode = 1;
    console.error('probe rejected', host, state, phase, rows.length);
  } finally {
    client?.stop();
    server.closeAllConnections();
    server.close();
    b.dispose();
  }
}

if (import.meta.main) {
  for (const host of ['pi', 'codex']) {
    if (process.argv.includes('--core')) await probe(host, 'no_task', true);
    else for (const state of ['no_task', 'in_progress']) await probe(host, state);
  }
}
