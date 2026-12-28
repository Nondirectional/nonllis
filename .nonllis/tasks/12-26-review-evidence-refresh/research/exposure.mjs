// 先按 route.md 验证清单和用量。分组区分“具备入口”和“两侧都实用过”。
// 后一类为事后观察，不当作随机分组，也不更改配对分母。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const source = name => import(pathToFileURL(resolve('bench',name+'.mjs')));
const { valid, measure } = await source('report-metrics');
const { catalogue } = await source('cases');
const dev = new Set(catalogue(true).filter(c => !c.reserved).map(c => c.id));
const id = r => [r.host, r.task, r.group, r.round, r.configHash].join('/');
const read = dir => {
  const rows = readFileSync(dir+'/results.jsonl','utf8').trim().split('\n').map(JSON.parse).filter(valid);
  assert(rows.every(r=>r.model==='immvira-ai/qwen4-35b-a3b' && r.effort==='high' && r.protocol===7 && dev.has(r.task)));
  assert.equal(new Set(rows.map(id)).size, rows.length);
  return rows;
};
const [left, right] = process.argv.slice(2).map(read);
assert.deepEqual(left.map(id).sort(), right.map(id).sort());
const b = new Map(right.map(r=>[id(r),r]));
const pairs = left.map(r=>[r,b.get(id(r))]);
for (const [name, match] of Object.entries({
  enabled: r=>r.d, disabled: r=>!r.d, workflow: r=>r.w, off: r=>!r.w,
  child: r=>r.requests.some(q=>q.role!=='main'), reviewer: r=>r.requests.some(q=>q.role==='reviewer'),
  mainOnly: r=>r.requests.every(q=>q.role==='main'),
})) {
  const selected = pairs.filter(p=>p.every(match));
  const stats = [0,1].map(i=>{
    const s = measure(selected.map(p=>p[i]));
    return {n:s.n,strict:s.strict.pass,business:s.business.pass,process:[s.process.pass,s.process.fail,s.process.unknown],
      requests:s.usage.known.requests, tokens:s.usage.known.total};
  });
  console.log(name, JSON.stringify(stats));
}
