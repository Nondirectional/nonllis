// 在隔离克隆根执行，真实宿主连接本地模拟服务，不发往模型。
import { request } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const load = file => import(pathToFileURL(resolve('bench', file + '.mjs')));
const { box } = await load('box');
const { provider } = await load('provider');
const { exercise } = await load('behavior-probe');
const { liveRoute } = await load('plan');
assert.equal(liveRoute.effort,'xhigh');
const content = readFileSync('agents/reviewer.md','utf8').split('---\n')[2].trim().split('\n')[0];
for (const host of ['pi','codex']) {
  const pi = host === 'pi';
  for (const child of [false,true]) for (const bad of ['missing','high','conflict','model']) {
    const b = box();
    const p = await provider(b.socket,{host,kind:'offline',limit:2,w:false,d:child,...liveRoute},AbortSignal.timeout(5000));
    try {
      const body = { model:bad === 'model' ? 'other' : liveRoute.model,
        [pi?'messages':'input']:child ? [{role:'system',content}] : [] };
      const level = bad === 'high' ? 'high' : 'xhigh';
      if (bad !== 'missing') Object.assign(body,pi ? {reasoning_effort:level} : {reasoning:{effort:level}});
      if (bad === 'conflict') Object.assign(body,pi ? {reasoning:{effort:'high'}} : {reasoning_effort:'high'});
      const status = await new Promise((ok,fail) => {
        const req = request({socketPath:b.socket,path:pi?'/v1/chat/completions':'/v1/responses',method:'POST'},res => {
          res.resume();
          ok(res.statusCode);
        });
        req.on('error',fail);
        req.end(JSON.stringify(body));
      });
      assert.equal(status,400);
      assert.equal(p.fault,bad === 'model'?'wrong-model':'wrong-effort');
      assert.equal(p.events.length,0);
    } finally { p.close(); b.dispose(); }
  }
  console.log(host,'8 negative checks passed');
  // 独立读取发往回环模拟上游的原始 JSON，不依赖 provider 的 effort 解析器。
  const original = globalThis.fetch;
  const seen = new Set();
  try {
    globalThis.fetch = (url, options) => {
      const { hostname, pathname } = new URL(url);
      assert.equal(hostname, '127.0.0.1');
      assert.equal(pathname, pi ? '/v1/chat/completions' : '/v1/responses');
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'immvira-ai/qwen4-35b-a3b');
      assert.equal(pi ? body.reasoning_effort : body.reasoning?.effort, 'xhigh');
      seen.add(options.body.includes(content) ? 'reviewer' : 'main');
      return original(url, options);
    };
    console.log(await exercise(host,'none',true,'review'));
    assert.deepEqual(seen, new Set(['main','reviewer']));
  } finally {
    globalThis.fetch = original;
  }
}
