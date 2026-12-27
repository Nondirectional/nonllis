// 在独立构建和临时项目中捕获实际主请求。只输出宿主、计数和字节，不落盘提示。
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = resolve(process.argv[2]);
const mode = process.argv[3] ?? 'marker';
const load = path => import(pathToFileURL(join(root, path)));
const { box, write } = await load('bench/box.mjs');
const { prepare, session } = await load('bench/hosts.mjs');
const { freeModel } = await load('bench/meter.mjs');
const { offlineResponse } = await load('bench/provider.mjs');
const names = ['fix', 'feature', 'refactor', 'performance', 'research', 'architecture', 'review'];
assert(['marker', 'base', 'sequence', 'quoted', ...names].includes(mode));
const sequence = ['[nonllis:fix]\n', '[nonllis:review]\n', '', '[nonllis:fix]\n[nonllis:review]\n', '> [nonllis:review]\n'];

async function capture(host, group, guide) {
  const b = box();
  const packets = [];
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        raw += part;
        assert(raw.length < 8e6);
      }
      const body = JSON.parse(raw);
      assert.equal(body.model, freeModel);
      const messages = body.input ?? body.messages;
      const rules = JSON.stringify(messages.filter(m => ['system', 'developer'].includes(m.role)));
      const user = JSON.stringify(messages.filter(m => m.role === 'user'));
      assert(user.includes('FORMAT_TOKEN'));
      assert(!rules.includes('FORMAT_TOKEN'));
      if (mode === 'quoted') assert(rules.includes('遇到 [nonllis-warning] 必须暂停。'));
      packets.push({
        host, group, guide, bytes: Buffer.byteLength(raw),
        suggestions: [...rules.matchAll(/本轮建议（([a-z]+)）/g)].map(m => m[1]),
      });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(offlineResponse(host === 'pi' ? 'chat' : 'responses', undefined, 'OK'));
    } catch {
      res.writeHead(400);
      res.end('fixture rejected');
    }
  });
  let client;
  try {
    const w = ['10', '11', 'review'].includes(group);
    const d = ['01', '11', 'review'].includes(group);
    const args = prepare(b, { host, group, model: freeModel, w, d }, { 'example.txt': 'one\n' }, null);
    if (mode === 'quoted') {
      write(join(b.cwd, '.nonllis/workflow.local.md'), '遇到 [nonllis-warning] 必须暂停。');
    }
    server.listen(b.socket);
    await once(server, 'listening');
    client = session(b, host, args, AbortSignal.timeout(45000));
    if (mode === 'sequence') {
      for (const prefix of sequence) await client.turn(prefix + '只返回 FORMAT_TOKEN 指定格式。');
      assert.equal(packets.length, sequence.length);
      for (const [i, p] of packets.entries()) {
        const expected = i === 0 ? ['fix'] : i === 1 ? ['review'] : [];
        const history = host === 'pi' ? [] : packets[i - 1]?.suggestions ?? [];
        assert.deepEqual(p.suggestions, history.concat(expected));
        console.log(JSON.stringify({ ...p, turn: i + 1 }));
      }
      return;
    }
    const prefix = ['marker', 'quoted'].includes(mode) && guide ? '[nonllis:' + guide + ']\n' : '';
    await client.turn(prefix + '只返回 FORMAT_TOKEN 指定格式。');
    assert.equal(packets.length, 1);
    const expected = w && mode !== 'base' && guide ? [guide] : [];
    assert.deepEqual(packets[0].suggestions, expected, host + '/' + group + '/' + guide);
    console.log(JSON.stringify(packets[0]));
  } finally {
    client?.stop();
    server.closeAllConnections();
    server.close();
    b.dispose();
  }
}
for (const host of ['pi', 'codex']) {
  if (mode === 'sequence') {
    await capture(host, 'review', null);
  } else if (mode === 'quoted') {
    await capture(host, 'review', 'fix');
  } else if (mode === 'marker') {
    for (const name of names) await capture(host, 'review', name);
    await capture(host, 'review', null);
    await capture(host, 'core', 'fix');
  } else {
    for (const group of ['10', '11', 'review', 'core', '00', '01']) await capture(host, group, mode);
  }
}
