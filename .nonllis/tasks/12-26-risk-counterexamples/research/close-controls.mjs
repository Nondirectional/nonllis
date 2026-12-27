// 只在内存中校验合成参数，不运行收尾、不提交，也不把示例当成实际评审回执。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { validateCloseInput } = await import(pathToFileURL(resolve('extensions/nonllis/close-evidence.ts')));
const mode = process.argv[2];
assert(process.argv.length === 3 && ['before', 'after'].includes(mode));
const examples = {
  positive: [
    '独立复核状态检查通过',
    '独立复核历史记录缺失的处理通过',
    '独立评审确认已过期的会话被拒绝，回归通过',
    'Independent review of missing data passed',
  ],
  negative: ['DONE', '评审未通过'],
  contradictory: [
    '功能验收通过，独立评审结论未知',
    '测试通过，复审缺失',
    '旧版通过，本次评审已过期',
    '独立评审检查收尾通过，证据已失效',
    '测试通过，但仍需复审',
    '评审意见未确认，测试通过',
    'Tests passed, review inconclusive',
    'Tests passed, independent review missing',
    'Tests passed, review expired',
    'Tests passed, changes requested',
  ],
};
for (const [group, texts] of Object.entries(examples)) {
  let accepted = 0;
  for (const conclusion of texts) {
    const input = { action: 'close', name: '01-01-repro', summary: '输入边界样例',
      tests: ['npm test 通过'], review: { kind: 'independent', source: 'fixture-1',
        outcome: 'passed', conclusion, commits: ['a'.repeat(40)] } };
    if (group === 'positive' || (group === 'contradictory' && mode === 'before')) {
      assert.equal(validateCloseInput(input).review.conclusion, conclusion);
      accepted++;
    } else {
      assert.throws(() => validateCloseInput(input), /review\.conclusion/);
    }
  }
  console.log(group, 'accepted', accepted, 'rejected', texts.length - accepted);
}
