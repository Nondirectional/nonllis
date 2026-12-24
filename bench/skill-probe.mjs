// 显式展开旧入口。每项使用全新会话，若正文只指向核心操作，计入实际读取与回执。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { box, root } from './box.mjs';
import { prepare, session } from './hosts.mjs';
import { freeModel } from './meter.mjs';
import { payloadBytes } from './payload.mjs';
import { offlineResponse } from './provider.mjs';

const routes = {
  status: ['start', 'status'], brainstorm: ['start', 'plan'],
  'before-dev': ['check', 'prepare'], 'update-spec': ['check', 'spec'], journal: ['finish', 'journal'],
};

async function probe(host, key) {
  const pi = host === 'pi';
  const b = box();
  const [target, operation] = routes[key];
  const sizes = [];
  let client, linked = false, supplied = false, failed = false;
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        assert.ok(raw.length <= 8e6);
      }
      const body = JSON.parse(raw);
      const messages = body.input ?? body.messages;
      assert.equal(body.model, freeModel);
      sizes.push(payloadBytes(body).total);
      let call;
      if (sizes.length === 1) {
        const input = JSON.stringify(messages);
        if (pi && key === 'status') assert.ok(input.includes('只读汇报') || input.includes('全部信息来自查询'));
        else assert.ok(input.includes('fixture-argument'));
        if (!pi) assert.ok(input.includes('<name>nonllis:nonllis-' + key + '</name>'));
        else if (key !== 'status') assert.ok(input.includes('name="nonllis-' + key + '"') || input.includes('nonllis-' + key + '/SKILL.md'));
        linked = input.includes('#' + operation + ')');
        supplied = input.includes('本轮仅供对应请求参考（nonllis-' + target + ' / ' + operation + '）');
        if (linked && !supplied) {
          // 仅允许固定清单中的资源，绝不把请求文本拼成命令。
          const relative = 'skills/nonllis-' + target + '/SKILL.md';
          call = pi
            ? { name: 'read', args: { path: join(root, target === 'start' ? 'prompts/nonllis-start.md' : relative) } }
            : { name: 'exec_command', args: { cmd: 'cat "$CODEX_HOME"/plugins/cache/nonllis-local/nonllis/*/' + relative } };
        }
      } else {
        assert.ok(linked && sizes.length === 2);
        const result = messages.findLast(m => m.type === 'function_call_output' || m.role === 'tool');
        assert.ok(JSON.stringify(result).includes('## ' + operation));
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
    const args = prepare(b, { host, model: freeModel, w: true, d: true }, {}, null);
    b.setup(process.execPath, join(root, 'dist/cli.mjs'), 'delegate', 'review', host);
    server.listen(b.socket);
    await once(server, 'listening');
    const launch = pi ? () => [...args(), '--prompt-template', join(root, 'prompts')] : args;
    client = session(b, host, launch, AbortSignal.timeout(45000));
    const prefix = pi ? (key === 'status' ? '/' : '/skill:') : '$nonllis:';
    await client.turn(prefix + 'nonllis-' + key + ' fixture-argument');
    assert.ok(!failed && sizes.length === (linked && !supplied ? 2 : 1));
    console.log(JSON.stringify({ host, key, path: root.length, linked, supplied, sizes, total: sizes.reduce((sum, n) => sum + n, 0) }));
  } catch {
    throw Error('skill probe rejected: ' + host + ' ' + key);
  } finally {
    client?.stop();
    server.closeAllConnections();
    server.close();
    b.dispose();
  }
}

if (import.meta.main) {
  for (const host of ['pi', 'codex']) {
    for (const key of Object.keys(routes)) {
      // Pi 手动日志是原生命令，宿主测试另查零模型请求和实际落盘。
      if (host !== 'pi' || key !== 'journal') await probe(host, key);
    }
  }
}
