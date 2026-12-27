// 从两次 long.mjs 的两行 JSON 复算，要求输入阶段、工具和历史回执字节可比。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const [base, next] = process.argv.slice(2).map(path => readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse));
const summary = {};
for (const [index, host] of ['pi','codex'].entries()) {
  const sides = [base[index], next[index]];
  assert.equal(sides[0].pathLength, sides[1].pathLength);
  const fields = ['instructions', 'user', 'assistant', 'results', 'tools', 'other', 'total'];
  const totals = sides.map(data => {
    assert.equal(data.host, host);
    assert.equal(data.repeated, 17);
    assert.equal(data.rows.length, 25);
    const sum = rows => Object.fromEntries(fields.map(key => [key, rows.reduce((n, r) => n + r[key], 0)]));
    const selected = [1, 3, 6, 12, 17, 19, 24].map(t => data.rows.find(r => r.turn === t));
    return { totals: sum(data.rows), selected: selected.map(r => [r.turn, r.next, r.instructions, r.total]) };
  });
  const [a, b] = sides.map(data => data.rows);
  for (let i = 0; i < a.length; i++) {
    for (const field of ['turn', 'reply', 'status', 'search', 'ownBytes', 'user', 'assistant', 'results', 'tools']) {
      assert.deepEqual(a[i][field], b[i][field], host + '/' + i + '/' + field);
    }
    assert(a[i].instructions >= b[i].instructions);
  }
  summary[host] = totals;
}
console.log(JSON.stringify(summary, null, 2));
