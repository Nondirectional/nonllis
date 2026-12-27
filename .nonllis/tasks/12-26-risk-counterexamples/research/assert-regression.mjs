// 拒绝把加载失败、筛选为空或正常对照退化当成命中旧错。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const controls = ['steady', 'detached', 'adopt'];
const defects = ['tag', 'tag-adopt', 'prefix', 'tag-prefix'];
const files = process.argv.slice(2);
assert.equal(files.length, 2);
for (const [i, file] of files.entries()) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const results = data.testResults.flatMap(f => f.assertionResults).filter(r => ['passed', 'failed'].includes(r.status));
  const names = results.map(r => /^关联目录发起主检出任务 ([a-z-]+)，/.exec(r.title)?.[1]);
  assert.deepEqual([...names].sort(), [...controls, ...defects].sort());
  const expected = i === 0 ? defects : [];
  assert.equal(data.numFailedTestSuites, i === 0 ? 1 : 0);
  assert.equal(data.numFailedTests, expected.length);
  assert.equal(data.numPassedTests, results.length - expected.length);
  for (const [j, r] of results.entries()) {
    const fails = expected.includes(names[j]);
    assert.equal(r.status, fails ? 'failed' : 'passed', names[j]);
    if (fails) {
      assert.equal(r.failureMessages.length, 1);
      assert.match(r.failureMessages[0], /^AssertionError: expected false to be true/);
      // 固定基点的 result.ok 断言。其他布尔断言失败不能算复现了这个旧错。
      assert.match(r.failureMessages[0].split('\n')[1], /[/\\]test[/\\]unit[/\\]cli-context\.test\.mjs:1701:\d+/);
    }
  }
  console.log(i === 0 ? 'before' : 'after', 'passed', data.numPassedTests, 'failed', data.numFailedTests);
}
