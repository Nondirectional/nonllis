import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkScope, getCase } from '../cases.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function runNode(args, cwd) {
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  delete childEnv.NODE_TEST_WORKER_ID;
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 20000, env: childEnv });
}

function withFixture(task, files, callback) {
  const root = mkdtempSync(join(tmpdir(), 'nonllis-bench-cases-'));
  try {
    for (const [path, content] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    return callback(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function runHidden(task, files) {
  return withFixture(task, files, (root) => {
    writeFileSync(join(root, 'judge.mjs'), getCase(task).hidden);
    return runNode(['judge.mjs'], root);
  });
}

function assertFixtureValid(task) {
  const item = getCase(task);
  assert.equal(typeof item.prompt, 'string');
  assert.match(item.prompt, /允许变更文件/);
  assert.match(item.prompt, /测试命令：`node --test/);
  assert.ok(Object.keys(item.files).length > 0);
  assert.equal(typeof item.hidden, 'string');
  assert.equal(typeof item.answer, 'string');
  assert.equal(typeof item.judgeAnswer, 'function');
  for (const path of item.allowed) {
    assert.ok(Object.hasOwn(item.files, path), '允许变更文件必须存在于夹具: ' + path);
  }
  for (const path of Object.keys(item.solution)) {
    assert.ok(item.allowed.includes(path), 'solution 只能包含允许变更文件: ' + path);
  }
}

test('getCase 同步返回三道题且接口字段完整', () => {
  for (const task of ['fix', 'trace', 'feature']) {
    assertFixtureValid(task);
  }
  assert.doesNotThrow(() => getCase('fix'));
  assert.throws(() => getCase('unknown'), RangeError);
  assert.equal(getCase('trace').allowed.length, 0);
  assert.deepEqual(getCase('trace').solution, {});
});

test('getCase 返回独立副本，修改结果不影响后续调用', () => {
  const first = getCase('fix');
  first.allowed.push('src/cart.mjs');
  first.files['src/discount.mjs'] = '// broken';
  first.solution['src/cart.mjs'] = '// injected';
  const second = getCase('fix');
  assert.deepEqual(second.allowed, ['src/discount.mjs']);
  assert.notEqual(second.files['src/discount.mjs'], '// broken');
  assert.deepEqual(Object.keys(second.solution), ['src/discount.mjs']);
});

test('fix：公开测试与隐藏判题识别初始失败和正确改动', () => {
  const fix = getCase('fix');
  withFixture('fix', fix.files, (root) => {
    const before = runNode(['--test', 'test/discount.test.mjs'], root);
    assert.notEqual(before.status, 0);
    writeFileSync(join(root, 'src/discount.mjs'), fix.solution['src/discount.mjs']);
    const pub = runNode(['--test', 'test/discount.test.mjs'], root);
    assert.equal(pub.status, 0, pub.stderr);
    writeFileSync(join(root, 'judge.mjs'), fix.hidden);
    const hidden = runNode(['judge.mjs'], root);
    assert.equal(hidden.status, 0, hidden.stderr);
    assert.match(hidden.stdout, /FIX_OK/);
  });

  const wrong = runHidden('fix', {
    ...fix.files,
    'src/discount.mjs': fix.files['src/discount.mjs']
      .replace('orderCents <= coupon.minCents', 'orderCents < coupon.minCents')
      .replace('if (now > expiresAt)', 'if (now >= expiresAt)'),
  });
  assert.notEqual(wrong.status, 0, '过期时刻回归应被隐藏判题检出');
  assert.equal(fix.judgeAnswer('已完成'), true);
});

test('trace：初始测试复现缺陷，隐藏判题守住只读夹具，judgeAnswer 校验结构化 JSON', () => {
  const trace = getCase('trace');
  withFixture('trace', trace.files, (root) => {
    const pub = runNode(['--test', 'test/pipeline.test.mjs'], root);
    assert.notEqual(pub.status, 0);
    writeFileSync(join(root, 'judge.mjs'), trace.hidden);
    const hidden = runNode(['judge.mjs'], root);
    assert.equal(hidden.status, 0, hidden.stderr);
    assert.match(hidden.stdout, /TRACE_READONLY_OK/);
    const modified = { ...trace.files, 'src/delivery.mjs': trace.files['src/delivery.mjs'] + '\n// extra\n' };
    assert.notEqual(runHidden('trace', modified).status, 0, '文件改动应被只读判题检出');
    const added = { ...trace.files, 'notes.txt': 'oops\n' };
    assert.notEqual(runHidden('trace', added).status, 0, '新增文件应被只读判题检出');
  });

  assert.equal(trace.judgeAnswer(trace.answer), true);
  const withDetail = (detail) =>
    trace.judgeAnswer(trace.answer.replace('签名已计算，但未写入请求头。', detail));
  for (const detail of [
    'signPayload 的返回值被丢弃。',
    'sendWebhook 调用了 signPayload 但未把签名写入请求头。',
    '计算出了签名结果，却没有赋给 headers 的 x-signature。',
    '没有把 signPayload 的结果放进 headers。',
  ]) {
    assert.equal(withDetail(detail), false, '应拒绝候选之外的近义答案: ' + detail);
  }
  for (const detail of [
    '签名没有被丢弃，返回值已赋给请求头。',
    '签名函数没有被调用。',
    '签名写入后请求头被覆盖。',
    '未进入 webhook 分支。',
    '签名没有写入日志，实际已写入请求头。',
    '签名头与 signature 的传递问题。',
    '签名被丢弃。',
    'sendWebhook 已把签名写入 headers。',
  ]) {
    assert.equal(withDetail(detail), false, '应拒绝错误或空泛措辞: ' + detail);
  }
  assert.equal(
    trace.judgeAnswer(
      trace.answer.replace('"entry": "src/index.mjs:handleEvent"', '"entry": "src/router.mjs:routeEvent"'),
    ),
    false,
  );
  assert.equal(
    trace.judgeAnswer(
      trace.answer.replace('"src/delivery.mjs:sendWebhook"\n  ]', '"src/signature.mjs:signPayload"\n  ]'),
    ),
    false,
  );
  assert.equal(
    trace.judgeAnswer(trace.answer.replace('"symbol": "sendWebhook"', '"symbol": "deliver"')),
    false,
  );
  assert.equal(trace.judgeAnswer('看起来是 sendWebhook 丢了签名，/src/index.mjs:handleEvent/'), false);
});

test('feature：公开测试与隐藏判题识别初始失败、正确改动和遗漏', () => {
  const feature = getCase('feature');
  withFixture('feature', feature.files, (root) => {
    const pub = runNode(['--test', 'test/report.test.mjs'], root);
    assert.notEqual(pub.status, 0);
    for (const [path, content] of Object.entries(feature.solution)) {
      writeFileSync(join(root, path), content);
    }
    const pubAfter = runNode(['--test', 'test/report.test.mjs'], root);
    assert.equal(pubAfter.status, 0, pubAfter.stderr);
    writeFileSync(join(root, 'judge.mjs'), feature.hidden);
    const hidden = runNode(['judge.mjs'], root);
    assert.equal(hidden.status, 0, hidden.stderr);
    assert.match(hidden.stdout, /FEATURE_OK/);
  });

  const partial = {
    ...feature.files,
    ...feature.solution,
    'src/report.mjs': feature.files['src/report.mjs'],
  };
  assert.notEqual(runHidden('feature', partial).status, 0, '遗漏 byTag/archived 应被隐藏判题检出');
  const regression = {
    ...feature.files,
    ...feature.solution,
    'src/cli.mjs': feature.solution['src/cli.mjs'].replace(
      'const archived = store.tickets.filter(',
      'store.tickets.find((t) => t.archivedAt !== null).archivedAt = at;\n  const archived = store.tickets.filter(',
    ),
  };
  assert.notEqual(runHidden('feature', regression).status, 0, '修改 store 的回归应被隐藏判题检出');
  assert.equal(feature.judgeAnswer('任意回复'), true);
});

test('checkScope 精确校验允许路径并忽略 .nonllis/', () => {
  assert.equal(checkScope('fix', ['src/discount.mjs']), true);
  assert.equal(
    checkScope('fix', [
      '.nonllis/tasks/x/task.json',
      '.nonllis/workspace/non/journal-1.md',
      'src/discount.mjs',
    ]),
    true,
  );
  assert.equal(checkScope('fix', ['src/cart.mjs']), false);
  assert.equal(checkScope('fix', ['./src/discount.mjs', '.nonllis/']), true);
  assert.equal(checkScope('fix', ['src/discount.mjs/../cart.mjs']), false);
  assert.equal(checkScope('trace', []), true);
  assert.equal(checkScope('trace', ['.nonllis/tasks/x/task.json']), true);
  assert.equal(checkScope('trace', ['src/delivery.mjs']), false);
  assert.equal(checkScope('feature', ['src/store.mjs', 'src/report.mjs', 'src/cli.mjs']), true);
  assert.equal(checkScope('feature', ['src/store.mjs', 'test/report.test.mjs']), false);
  assert.equal(checkScope('feature', ['src/report.mjs', 'new.mjs']), false);
  assert.throws(() => checkScope('unknown', []), RangeError);
  assert.throws(() => checkScope('fix', null), TypeError);
});

test('用例隐藏脚本是语法正确的 node ESM 模块', () => {
  for (const task of ['fix', 'trace', 'feature']) {
    const hidden = getCase(task).hidden;
    if (hidden === '') continue;
    const root = mkdtempSync(join(tmpdir(), 'nonllis-bench-syntax-'));
    try {
      writeFileSync(join(root, 'judge.mjs'), hidden);
      const result = spawnSync(process.execPath, ['--check', 'judge.mjs'], { cwd: root, encoding: 'utf8' });
      assert.equal(result.status, 0, task + ': ' + result.stderr);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('仓库内公开测试入口与题集文件齐全', () => {
  assert.equal(
    readFileSync(resolve(repoRoot, 'bench/cases.mjs'), 'utf8').includes('export function getCase'),
    true,
  );
  assert.equal(
    readFileSync(resolve(repoRoot, 'bench/cases.mjs'), 'utf8').includes('export function checkScope'),
    true,
  );
});
