// 使用实测时的接口和文案。后续修复改变了状态传递，不能让它混入历史复算。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const history = [
  { id: 'initial', sha: 'e321b84e41b7abfc696fcb2cb5084d91a9049e4580ba98b78777272f3ffe36da' },
  { id: 'featurev2', sha: '28b9b3f8f5e20f78c174eb06306381252cf3cc105c3fdd38b41d5b296f9337dc',
    name: 'feature', before: '先核对用户可见行为、边界和旧调用。规划阶段只确认范围，获批并接续任务后再实现。验证正常、异常和兼容路径，按要求暂缓收尾。' },
  { id: 'architecturev2', sha: 'e31fa6056689b4d057a70a2731339b6e4bb6223aebc3bdd2f95e3b2577d563dc',
    name: 'architecture', before: '先核对目标、约束和不可兼得的条件。只追问会改变设计且无法查明的决定。信息已足就按要求给出方案，规划阶段不实施。' },
  { id: 'reviewv2', sha: 'b99313aa88aed68173dc0ca0d3867a645d7646bdadec6bb2c809c4d7431ffede',
    name: 'review', before: '只读核对实际差异与调用方。每项发现检验触发条件、影响和反证，区分缺陷与证据不足。无缺陷不凑数，不代替必需的独立评审。' },
  { id: 'featurev3', sha: 'd8fbb60829ad8ce365c0439f6cae47cdb9d7968e4ce0352b04057056aa8c7632',
    name: 'feature', before: '按本轮授权执行。规划时只交方案。获准开发后接续任务，验证可见行为、边界与旧调用。若用户暂缓收尾，验证后立即停下，禁止尝试提交、归档或调用收尾工具。' },
];

export function source(root, variant) {
  let text = readFileSync(join(root, 'delegate/guides.mjs'), 'utf8');
  if (createHash('sha256').update(text).digest('hex') !== history.at(-1).sha) {
    text = execFileSync('git', ['--no-optional-locks', 'cat-file', 'blob',
      '9af7fcecbfd98c108e17c8534fef8433670cb1e6:delegate/guides.mjs'], {
      cwd: root, encoding: 'utf8', env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' },
    });
  }
  const selected = history.find(item => item.id === variant) ?? history[0];
  for (const item of [...history].reverse()) {
    if (item === selected) break;
    text = text.replace(new RegExp('^  ' + item.name + ': ".*",$', 'm'),
      '  ' + item.name + ': ' + JSON.stringify(item.before) + ',');
  }
  assert.equal(createHash('sha256').update(text).digest('hex'), selected.sha);
  return text;
}

export const guideKey = variant => history.find(item => item.id === variant)?.name ?? variant;
export const api = text => import('data:text/javascript;base64,' + Buffer.from(text).toString('base64'));
