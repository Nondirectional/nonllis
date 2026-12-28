// 从隔离检出执行。只接收本地套接字中的第一条请求，核实实际送出的字段。
// 无上游。仅输出组别、工具字节与将目标说明统一后算出的摘要。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const read = name => import(pathToFileURL(resolve('bench', name + '.mjs')));
const { box } = await read('box');
const { getCase } = await read('cases');
const { prepare, session } = await read('hosts');
const { inspect } = await read('provider');
const { arm, groups, matchesGroup } = await read('groups');
const { protocol } = await read('plan');
const model = 'immvira-ai/qwen4-35b-a3b';
const cases = { original: 'Command + verified pass', trial: "实测命令 + '通过'" };
const choice = process.argv[2];
assert(Object.hasOwn(cases, choice));
const expected = cases[choice];
for (const value of Object.values(cases)) assert.equal(Buffer.byteLength(value), 23);

function schema(body, job) {
  const seen = inspect(body);
  assert(body.model === model && seen.role === 'main' && seen.effort === 'high' && matchesGroup(job, seen));
  const encoded = JSON.stringify(body.tools);
  const size = Buffer.byteLength(encoded);
  for (const value of Object.values(cases))
    assert.equal(encoded.split(value).length - 1, Number(job.w && value === expected));
  const tools = body.tools.flatMap(t => t.tools ?? [t]).map(t => t.function ?? t);
  const task = tools.filter(t => ['nonllis_task', 'mcp__nonllis__nonllis_task'].includes(t.name));
  assert.equal(task.length, Number(job.w || job.group === 'core'));
  const tests = task[0]?.parameters?.properties?.tests;
  if (job.w) {
    assert.equal(tests.items.description, expected);
    tests.items.description = cases.original;
  } else assert.equal(tests, undefined);
  // 比较整个工具数组，包含顺序、其余说明、参数约束和其他入口。
  return [job.host, job.group, size, createHash('sha256').update(JSON.stringify(body.tools)).digest('hex')];
}

async function verify(host, group) {
  const job = { host, group, protocol, ...arm(group), model, effort: 'high' };
  const fixture = getCase('trace');
  const b = box();
  let client, receipt, error;
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8e6) throw Error('oversize');
      }
      receipt = schema(JSON.parse(raw), job);
    } catch (e) { error = e; }
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end('{"error":{"message":"offline probe"}}');
  });
  try {
    const launch = prepare(b, job, fixture.files, null);
    server.listen(b.socket);
    await once(server, 'listening');
    client = session(b, host, launch, AbortSignal.timeout(30000));
    try { await client.turn(fixture.prompt); }
    catch (e) { if (e.message !== 'host-exit') throw e; }
    if (error) throw error;
    assert(receipt);
    console.log(JSON.stringify(receipt));
  } finally {
    client?.stop();
    server.closeAllConnections();
    server.close();
    b.dispose();
  }
}
for (const host of ['pi', 'codex']) for (const group of groups) await verify(host, group);
