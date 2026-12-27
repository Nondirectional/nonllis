// 只向 stdout 输出单变量试验源码。须在产品检出读取，将结果重定向到独立实验构建。
import assert from 'node:assert/strict';
import { source, api, guideKey } from './versions.mjs';
const [root, variant] = process.argv.slice(2);
const src = source(root, variant);
if (variant === 'initial') {
  process.stdout.write(src);
} else {
  await build();
}

async function build() {
  const name = guideKey(variant);
  const { guideNames, taskGuide } = await api(src);
  assert(guideNames.includes(name));
  const original = 'if (!first) return null;';
  assert.equal(src.split(original).length, 2);
  const next = src.replace(original, 'if (!first) return ' + JSON.stringify(name) + ';');
  const test = await api(next);
  for (const host of ['pi', 'codex', 'omp']) {
    for (const workflow of ['on', 'off']) {
      for (const delegation of ['on', 'review', 'off']) {
        const caps = { host, workflow, delegation };
        const expected = taskGuide('[nonllis:' + name + ']\n请求', caps, 'Status: no_task');
        assert.equal(Boolean(expected), workflow === 'on');
        assert.equal(test.taskGuide('请求', caps, 'Status: no_task'), expected);
        assert.equal(taskGuide('请求', caps, 'Status: no_task'), '');
        assert.equal(test.taskGuide(undefined, caps, 'Status: no_task'), '');
      }
    }
  }
  process.stdout.write(next);
}
