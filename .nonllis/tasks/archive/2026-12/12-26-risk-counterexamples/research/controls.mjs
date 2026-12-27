// 分开核对初始指令和同轮启动回执。前三份回放分别是基点、接续和风险检查，可再比对 Core 和撤下重复提示的回放。
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

assert([5, 6, 7].includes(process.argv.length));
const runs = process.argv.slice(2).map(path =>
  readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse));
for (const rows of runs) {
  assert.deepEqual(rows.map(r => [r.host, r.group, r.i]), [
    ['pi', 'core', 0], ['pi', 'core', 1], ['pi', 'core', 2],
    ['codex', '10', 0], ['codex', '10', 1], ['codex', '10', 2],
  ]);
  for (const row of rows) for (const field of ['tools', 'rules', 'receipts']) {
    assert.match(row[field], /^[0-9a-f]{64}$/);
  }
}
for (let n = 1; n < runs.length; n++) {
  const left = runs[n - 1], right = runs[n];
  for (let i = 0; i < left.length; i++) {
    const diff = ['tools', 'rules', 'receipts'].filter(key => left[i][key] !== right[i][key]);
    // 恢复同一线程后，Codex 重放前一轮消息。请求 3 延续这项差别。
    const expected = n === 1 ? (i >= 3 ? ['rules'] : [])
      : n === 3 ? (i < 3 ? ['rules'] : []) : (i >= 4 ? ['receipts'] : []);
    assert.deepEqual(diff, expected);
    if (n === 4 && i >= 3) assert.deepEqual(right[i], runs[1][i]);
    console.log(left[i].host, left[i].i, diff.join(',') || 'equal');
  }
}
