import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from './runner.mjs';
import { fileURLToPath } from 'node:url';
import { report } from '../report.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const LAYER = 'codex|execute|fix|cfg-a|v1|b1|qwen-local';

let sequence = 0;
function makeRow(overrides = {}) {
  return {
    schemaVersion: 1,
    runId: 'run-1',
    attemptId: 'sample-' + ++sequence,
    kind: 'live',
    host: 'codex',
    mode: 'execute',
    task: 'fix',
    round: 1,
    group: '00',
    seed: 42,
    configHash: 'cfg-a',
    revision: 'v1',
    buildHash: 'b1',
    model: 'qwen-local',
    status: 'pass',
    reason: '',
    wallMs: 1000,
    interactions: 1,
    waitMs: 100,
    phases: [],
    checks: {},
    dispatch: { attempted: 0, started: 0, failed: 0, roles: [] },
    usage: {
      input: 100,
      cached: 20,
      output: 50,
      reasoning: 10,
      total: 150,
      requests: 2,
      complete: true,
      actualUsd: 0,
      estimatedUsd: 0.01,
    },
    ...overrides,
  };
}

test('request detail keeps missing bytes and actual review conclusions unknown', () => {
  const bytes = { total: 15, tools: 3, instructions: 2, user: 2, results: 1, assistant: 4, other: 3 };
  const row = makeRow({
    requests: [{ bytes }, { bytes: { ...bytes, total: 60, other: 48 } }],
    workflow: { reviewTrigger: 'no_new_test', executionReview: true, reviewPassed: null },
  });
  assert.match(
    report([row]),
    /00 \| 1 \| 2 \| 15 \| 3 \| 2 \| 2 \| 4 \| 1 \| 3 \| 60 \| 无新增覆盖 \| 是 \| 未知/,
  );
  assert.match(report([{ ...row, requests: [{ bytes }, { bytes: null }] }]), /未知 \| 无新增覆盖/);
  assert.doesNotMatch(report([makeRow()]), /请求体积与评审证据/);
});

function fourGroups(overrides = {}) {
  return ['00', '01', '10', '11'].map((group) =>
    makeRow({
      group,
      ...(overrides[group] ?? {}),
    }),
  );
}

test('phase totals include cached inputs exactly once and preserve small charges', () => {
  const usage = { ...makeRow().usage, estimatedUsd: 0.01578, byRole: { main: { total: 150 } } };
  const phase = { phase: 'execute', wallMs: 30, usage };
  const row = makeRow({ phases: [phase] });
  assert.match(report([row]), /execute \| 30 \| 2 \| 100 \| 20 \| 80 \| 50 \| 150 \| 0.01578 \| main 150/);
  usage.cached = null;
  assert.match(report([row]), /execute \| 30 \| 2 \| 100 \| 未知 \| 未知/);
});

test('pilot budget uses complete paired rounds, includes failures and does not credit missing finish', () => {
  const suite = (buildHash, costs) =>
    costs.flatMap((total, i) =>
      ['fix', 'trace', 'feature'].flatMap((task) =>
        fourGroups().map((row) => ({
          ...row,
          protocol: 3,
          buildHash,
          task,
          round: i + 1,
          rounds: costs.length,
          status: row.group === '11' ? 'fail' : 'pass',
          host: task === 'fix' ? 'codex' : 'pi',
          mode: task === 'feature' ? 'full' : 'execute',
          usage: { ...row.usage, total, estimatedUsd: total / 1000 },
          phases: task === 'feature' ? [{ phase: 'finish', usage: { total, requests: 6 } }] : [],
        })),
      ),
    );
  const base = suite('old', [100, 100, 100]);
  const now = suite('new', [110, 50, 70]);
  const copied = base.map((r) => ({ ...r, usage: { ...r.usage, total: 25 } }));
  assert.throws(() => report(copied, base), /Conflicting benchmark attempt/);
  assert.doesNotMatch(report(base, base), /降幅中位数 0%/);
  assert.match(
    report(now, base),
    /11 \| 0\/9 → 0\/9 \| 18 → 18 \| 900 → 690 \| 0.90000 → 0.69000 \| 30% \| 30%/,
  );
  assert.match(report(now, base), /收尾请求中位数 6 → 6，收尾 Token 降幅中位数 30%/);
  assert.match(report(now.slice(1), base), /不计算跨版本预算/);
  assert.equal(report([...now, now[0]], base), report(now, base));
  assert.throws(() => report([...now, { ...now[0], status: 'fail' }], base), /Conflicting benchmark attempt/);
  assert.match(report([...now, { ...now[0], attemptId: 'retry' }], base), /不计算跨版本预算/);
  for (const key of ['configHash', 'seed', 'runId', 'buildHash', 'revision', 'attemptId']) {
    const missingId = (rows) => rows.map((r) => ({ ...r, [key]: undefined }));
    const invalid = report(missingId(now), missingId(base));
    assert.match(invalid, /身份不完整或混用，不计算跨版本预算/);
    assert.match(invalid, /身份不完整或混用，跨版本差值不可比/);
    assert.match(invalid, /_无四组齐全的配对。_/);
    assert.doesNotMatch(invalid, /降幅中位数 30%/);
  }
  const mixed = now.map((r,i) => i ? r : { ...r, runId: 'other' });
  assert.match(report(mixed, base), /身份不完整或混用，不计算跨版本预算/);
  assert.match(
    report(
      now.map((r) => ({ ...r, configHash: 'different' })),
      base,
    ),
    /不计算跨版本预算/,
  );
  assert.match(report(now.slice(0, 24), base.slice(0, 24)), /轮次与计划不符/);
  assert.match(
    report(
      now.filter((r) => r.task !== 'trace'),
      base,
    ),
    /不计算跨版本预算/,
  );
  const partial = now.map((r) => ({ ...r, usage: { ...r.usage, complete: false, estimatedUsd: null } }));
  assert.match(report(partial, base), /900 → 未知 .*0.90000 → 未知 .*未知 .*未知/);
  const split = (rows) => rows.map((r, i) => (i ? r : { ...r, configHash: 'split' }));
  assert.match(report(split(now), split(base)), /不计算跨版本预算/);
  now.find((r) => r.group === '11' && r.task === 'feature').phases = [];
  assert.match(report(now, base), /收尾 Token 降幅中位数 未知/);
});

test('repeated samples keep raw costs but cannot contribute to paired deltas', () => {
  const rows = fourGroups();
  const duplicate = [...rows, { ...rows[0], attemptId: 'repeat' }];
  const md = report(duplicate, rows.map((r) => ({ ...r, runId: 'baseline' })));
  assert.match(md, /同组重复，不做配对差值/);
  assert.match(md, /同组重复，跨版本差值不可比/);
  assert.match(md, /_无四组齐全的配对。_/);
  assert.match(md, /repeat/);
});

function section(md, heading) {
  const start = md.indexOf(heading);
  assert.notEqual(start, -1, `缺少段落：${heading}`);
  const rest = md.slice(start + heading.length);
  const next = rest.search(/\n## /);
  return next === -1 ? rest : rest.slice(0, next);
}

function detailHead(md) {
  return section(md, '## 单次运行明细')
    .split('\n')
    .find((line) => line.startsWith('| 分层 |'));
}

function rowValues(line) {
  return line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim());
}

function layerSection(md, layer = LAYER) {
  return section(md, `## 分层：${layer}`);
}

test('有效组含失败消耗，不同 attemptId 保留成本，离线和无效状态不进基线', () => {
  const rows = [
    makeRow({
      group: '00',
      attemptId: 'a-ok',
      usage: {
        input: 100,
        cached: 20,
        output: 50,
        reasoning: 10,
        total: 150,
        requests: 2,
        complete: true,
        actualUsd: 0,
        estimatedUsd: 0.02,
      },
    }),
    makeRow({
      group: '00',
      attemptId: 'a-fail',
      status: 'fail',
      reason: '检查失败',
      wallMs: 500,
      interactions: 0,
      usage: {
        input: 50,
        cached: 10,
        output: 30,
        reasoning: 5,
        total: 80,
        requests: 1,
        complete: true,
        actualUsd: 0,
        estimatedUsd: 0.01,
      },
    }),
    makeRow({
      group: '00',
      attemptId: 'a-offline',
      kind: 'offline',
      status: 'pass',
      usage: {
        input: 9999,
        cached: 0,
        output: 9999,
        reasoning: 0,
        total: 19998,
        requests: 9,
        complete: true,
        actualUsd: 99,
        estimatedUsd: 99,
      },
    }),
    makeRow({
      group: '00',
      attemptId: 'a-interrupted',
      status: 'interrupted',
      usage: {
        input: 9999,
        cached: 0,
        output: 9999,
        reasoning: 0,
        total: 19998,
        requests: 9,
        complete: true,
        actualUsd: 99,
        estimatedUsd: 99,
      },
    }),
  ];
  const md = report(rows);
  const table = layerSection(md);
  const line = table.split('\n').find((entry) => entry.startsWith('| 00 '));
  const cells = rowValues(line);
  assert.equal(cells[1], '2');
  assert.equal(cells[2], '1');
  assert.equal(cells[3], '1/0');
  assert.equal(cells[5], '750');
  assert.equal(cells[7], '0');
  assert.equal(cells[8], '0.03');
  assert.match(md, /已排除离线自测 1 条/);
  assert.match(md, /已排除无效状态 1 条：interrupted\(/);
  assert.match(table, /检查失败×1/);
  const detail = section(md, '## 单次运行明细');
  assert.match(detail, /a-ok/);
  assert.match(detail, /a-fail/);
  assert.doesNotMatch(detail, /a-offline/);
  assert.doesNotMatch(detail, /a-interrupted/);
});

test('配对差值、交互项、派发与交互统计按四组原值计算', () => {
  const rows = fourGroups({
    '00': { wallMs: 1000, interactions: 1 },
    '01': {
      wallMs: 900,
      interactions: 2,
      dispatch: { attempted: 2, started: 1, failed: 1, roles: ['worker', 'reviewer'] },
      usage: {
        input: 120,
        cached: 10,
        output: 60,
        reasoning: 20,
        total: 180,
        requests: 3,
        complete: true,
        actualUsd: 0,
        estimatedUsd: 0.03,
      },
    },
    10: { wallMs: 800, interactions: 3 },
    11: {
      wallMs: 500,
      interactions: 6,
      dispatch: { attempted: 1, started: 1, failed: 0, roles: ['worker'] },
      usage: {
        input: 110,
        cached: 5,
        output: 55,
        reasoning: 15,
        total: 165,
        requests: 3,
        complete: true,
        actualUsd: 0,
        estimatedUsd: 0.025,
      },
    },
  });
  const md = report(rows);
  const summary = layerSection(md);
  const summaryLine = summary.split('\n').find((line) => line.startsWith('| 耗时中位数'));
  assert.deepEqual(rowValues(summaryLine).slice(1, 5), ['1000', '900', '800', '500']);
  assert.deepEqual(rowValues(summaryLine).slice(5), ['-200ms', '-400ms', '-100ms', '-300ms', '-200ms']);
  const rateLine = summary.split('\n').find((line) => line.startsWith('| 通过率'));
  assert.deepEqual(rowValues(rateLine).slice(5), ['0pp', '0pp', '0pp', '0pp', '0pp']);
  assert.match(
    summary,
    /\| 01 \| 1 \| 1 \| 0\/0 \| 100 \| 900 \| 180 \| 0 \| 0\.03 \| 2 \| 100 \| 2\/1\/1 \| reviewer, worker \|/,
  );
  const pairLines = section(md, '### 完整可比区组配对')
    .split('\n')
    .filter((line) => line.includes('耗时中位数'));
  assert.deepEqual(rowValues(pairLines[0]).slice(-5), ['-200ms', '-400ms', '-100ms', '-300ms', '-200ms']);
});

test('缺失子用量、未知价格、零成功与缺组都明示且不给虚假数值', () => {
  const rows = [
    makeRow({
      group: '00',
      status: 'fail',
      reason: '断言失败',
      usage: {
        input: 50,
        cached: null,
        output: 30,
        reasoning: null,
        total: 80,
        requests: 1,
        complete: false,
        actualUsd: null,
        estimatedUsd: null,
      },
    }),
    makeRow({
      group: '01',
      status: 'pass',
      usage: {
        input: 100,
        cached: null,
        output: 50,
        reasoning: null,
        total: 150,
        requests: 2,
        complete: false,
        actualUsd: null,
        estimatedUsd: null,
      },
    }),
    makeRow({
      group: '10',
      status: 'timeout',
      reason: '超过8分钟',
      usage: {
        input: 200,
        cached: 10,
        output: 60,
        reasoning: 10,
        total: 260,
        requests: 3,
        complete: true,
        actualUsd: null,
        estimatedUsd: 0.04,
      },
    }),
  ];
  const md = report(rows);
  const summary = layerSection(md);
  assert.match(summary, /部分价格未知/);
  assert.match(summary, /Token 不完整/);
  assert.match(summary, /缓存明细缺失/);
  assert.match(summary, /推理明细缺失/);
  assert.match(summary, /\| 00 \| 1 \| 0 \| 1\/0 \| 0 \| 1000 \| 未知 \| 未知 \| 未知 \| 1 \| 0 \|/);
  assert.match(summary, /\| 01 \| 1 \| 1 \| 0\/0 \| 100 \| 1000 \| 未知 \| 未知 \| 未知 \| 1 \| 0 \|/);
  assert.match(summary, /断言失败×1/);
  assert.match(summary, /超过8分钟×1/);
  assert.match(md, /缺组 11，不做配对差值/);
  assert.match(section(md, '### 完整可比区组配对'), /_无四组齐全的配对。_/);
});

test('同题同轮跨版本展示原值、相对 00 的变化并定位退化', () => {
  const baseline = fourGroups({
    '00': {
      wallMs: 1000,
      usage: {
        input: 100,
        cached: 10,
        output: 50,
        reasoning: 10,
        total: 150,
        requests: 2,
        complete: true,
        actualUsd: 0,
        estimatedUsd: 0.01,
      },
    },
    '01': { wallMs: 900, dispatch: { attempted: 1, started: 1, failed: 0, roles: ['worker'] } },
    10: { wallMs: 800 },
    11: { wallMs: 700, dispatch: { attempted: 1, started: 1, failed: 0, roles: ['worker'] } },
  });
  const current = baseline.map((row) => ({
    ...row,
    runId: 'run-2',
    attemptId: `b-${row.group}`,
    revision: 'v2',
    buildHash: 'b2',
    wallMs: row.group === '10' ? 1400 : row.wallMs,
    status: row.group === '10' ? 'fail' : row.status,
    reason: row.group === '10' ? '回归' : '',
    usage:
      row.group === '10'
        ? {
            input: 300,
            cached: 20,
            output: 100,
            reasoning: 30,
            total: 400,
            requests: 4,
            complete: true,
            actualUsd: 0,
            estimatedUsd: 0.05,
          }
        : row.usage,
  }));
  const md = report(current, baseline);
  const baselineSectionText = section(md, '## 跨版本复测');
  assert.match(baselineSectionText, /共同 1，仅当前 0，仅基线 0/);
  assert.match(baselineSectionText, /v2\/b2 → v1\/b1/);
  assert.match(
    baselineSectionText,
    /\| 10 \| 0 \| 100 \| -100pp \| 1400 \| 800 \| \+600ms \| 未知 \| 150 \| 未知 \| 通过率退化、耗时退化/,
  );
  assert.match(baselineSectionText, /### 退化定位\n- v2\/b2 → v1\/b1 .*组 10：通过率退化、耗时退化/);
  assert.match(layerSection(md, 'codex|execute|fix|cfg-a|v2|b2|qwen-local'), /-100pp/);
  assert.match(layerSection(md, 'codex|execute|fix|cfg-a|v2|b2|qwen-local'), /\+400ms/);
});

test('相同 configHash 的跨版本基线定位具体题目与组的退化', () => {
  const baseline = fourGroups({
    '00': { wallMs: 1000 },
    '01': { wallMs: 900 },
    10: { wallMs: 800 },
    11: { wallMs: 700 },
  });
  const current = baseline.map((row) => ({
    ...row,
    runId: 'run-2',
    attemptId: `b-${row.group}`,
    wallMs: row.group === '10' ? 1400 : row.wallMs,
    status: row.group === '10' ? 'fail' : row.status,
    reason: row.group === '10' ? '回归' : '',
    usage:
      row.group === '10'
        ? {
            input: 300,
            cached: 20,
            output: 100,
            reasoning: 30,
            total: 400,
            requests: 4,
            complete: true,
            actualUsd: 0,
            estimatedUsd: 0.05,
          }
        : row.usage,
  }));
  const md = report(current, baseline);
  const text = section(md, '## 跨版本复测');
  assert.match(text, /共同 1，仅当前 0，仅基线 0/);
  assert.match(
    text,
    /\| v1\/b1 \| v1\/b1 \| 10 \| 0 \| 100 \| -100pp \| 1400 \| 800 \| \+600ms \| 未知 \| 150 \| 未知 \| 通过率退化、耗时退化/,
  );
  assert.match(text, /### 退化定位\n- v1\/b1 → v1\/b1 .*组 10：通过率退化、耗时退化/);
});

test('配置变化不混入跨版本配对键，且含 | 的文本被转义', () => {
  const base = fourGroups({ '00': { configHash: 'cfg-a' } });
  const current = fourGroups().map((row) => ({ ...row, configHash: 'cfg-b|draft' }));
  const md = report(current, base);
  const text = section(md, '## 跨版本复测');
  assert.match(text, /共同 0，仅当前 1，仅基线 1/);
  assert.match(text, /cfg-b\\\|draft/);
  assert.equal(
    layerSection(md, 'codex|execute|fix|cfg-b\\|draft|v1|b1|qwen-local').includes('| 00 | 1'),
    true,
  );
  const escaping = report([
    makeRow({ reason: 'a|b', dispatch: { attempted: 1, started: 1, failed: 0, roles: ['lead|dev'] } }),
  ]);
  assert.match(escaping, /a\\\|b/);
  assert.match(escaping, /lead\\\|dev/);
});

test('分层汇总不跨宿主、模式、题目或版本合并，同层多轮聚合', () => {
  const roundGroups = (round, seed, overrides = {}) =>
    fourGroups(
      Object.fromEntries(
        ['00', '01', '10', '11'].map((group) => [
          group,
          { round, seed, attemptId: `r${round}-${seed}-${group}`, ...(overrides[group] ?? {}) },
        ]),
      ),
    );
  const rows = [
    ...fourGroups(),
    ...roundGroups(
      2,
      42,
      Object.fromEntries(['00', '01', '10', '11'].map((group) => [group, { host: 'pi', wallMs: 2000 }])),
    ),
    ...roundGroups(2, 43),
  ];
  const md = report(rows);
  assert.equal((md.match(/^## 分层：/gm) ?? []).length, 2);
  assert.equal(
    rowValues(
      layerSection(md)
        .split('\n')
        .find((line) => line.startsWith('| 00 ')),
    )[1],
    '2',
  );
  assert.equal(
    rowValues(
      layerSection(md, 'pi|execute|fix|cfg-a|v1|b1|qwen-local')
        .split('\n')
        .find((line) => line.startsWith('| 00 ')),
    )[1],
    '1',
  );
  assert.equal(
    (section(md, '### 完整可比区组配对').match(/\| 样本数 \| 1 \| 1 \| 1 \| 1 \|/g) ?? []).length,
    3,
  );
});

test('同层不同版本不作为完整区组，基线跨版本仍可比较', () => {
  const mixed = [
    ...fourGroups(),
    makeRow({ group: '00', attemptId: 'v2-00', revision: 'v2', buildHash: 'b2' }),
    makeRow({ group: '01', attemptId: 'v2-01', revision: 'v2', buildHash: 'b2' }),
    makeRow({ group: '10', attemptId: 'v2-10', revision: 'v2', buildHash: 'b2' }),
    makeRow({ group: '11', attemptId: 'v2-11', revision: 'v2', buildHash: 'b2' }),
  ];
  const md = report(mixed);
  assert.equal((md.match(/^## 分层：/gm) ?? []).length, 2);
  assert.match(section(md, '### 同层版本混合提示'), /同一区组含不同 revision\/buildHash，不作为完整区组/);
  assert.doesNotMatch(section(md, '### 完整可比区组配对'), /\| 样本数 \| 2 \| 2 \| 2 \| 2 \|/);
  assert.equal(
    rowValues(
      layerSection(md)
        .split('\n')
        .find((line) => line.startsWith('| 00 ')),
    )[1],
    '1',
  );
  assert.equal(
    rowValues(
      layerSection(md, 'codex|execute|fix|cfg-a|v2|b2|qwen-local')
        .split('\n')
        .find((line) => line.startsWith('| 00 ')),
    )[1],
    '1',
  );
  const baseline = fourGroups();
  const current = baseline.map((row) => ({
    ...row,
    revision: 'v2',
    buildHash: 'b2',
    attemptId: `cur-${row.group}`,
    wallMs: row.group === '10' ? 1400 : row.wallMs,
    status: row.group === '10' ? 'fail' : row.status,
    reason: row.group === '10' ? '回归' : '',
  }));
  assert.match(
    section(report(current, baseline), '## 跨版本复测'),
    /v2\/b2 \| v1\/b1 \| 10 \| 0 \| 100 \| -100pp/,
  );
});

test('零调用费压缩重复费用列，未知价格仍明示', () => {
  const zero = fourGroups().map((row) => ({
    ...row,
    usage: { ...row.usage, actualUsd: 0, estimatedUsd: null },
  }));
  const md = report(zero);
  assert.doesNotMatch(layerSection(md), /实付 .* USD/);
  assert.match(layerSection(md), /调用费为 0，未提供估算价表/);
  assert.doesNotMatch(detailHead(md), /实际USD/);
  const priced = report(fourGroups());
  assert.match(layerSection(priced), /实付 0 USD，估算 0\.01 USD/);
  assert.match(detailHead(priced), /实际USD/);
});

test('CLI 从 results.jsonl 读取并输出到 stdout，缺基线文件时报错', () => {
  const temp = mkdtempSync(join(tmpdir(), 'nonllis-report-'));
  try {
    const runDir = join(temp, 'run');
    const baseDir = join(temp, 'base');
    mkdirSync(runDir);
    mkdirSync(baseDir);
    const lines = fourGroups();
    writeFileSync(join(runDir, 'results.jsonl'), `${lines.map((row) => JSON.stringify(row)).join('\n')}\n`);
    writeFileSync(
      join(baseDir, 'results.jsonl'),
      `${lines.map((row) => JSON.stringify({ ...row, runId: 'old' })).join('\n')}\n`,
    );
    const stdout = execFileSync(process.execPath, [join(root, 'report.mjs'), runDir, '--baseline', baseDir], {
      encoding: 'utf8',
    });
    assert.match(stdout, /# 工作流与派发基准报告/);
    assert.match(stdout, /## 跨版本复测/);
    const expected = lines.map((row) => ({ ...row, runId: 'old' }));
    assert.equal(stdout, report(lines, expected));
    assert.throws(() =>
      execFileSync(
        process.execPath,
        [join(root, 'report.mjs'), runDir, '--baseline', join(temp, 'missing')],
        { encoding: 'utf8', stdio: 'pipe' },
      ),
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
test('incomplete rounds never bias within-layer effects', () => {
  const first = fourGroups({ 11: { wallMs: 1300 } });
  const other = first.map((row) => ({
    ...row,
    round: 2,
    attemptId: `second-${row.group}`,
    wallMs: row.wallMs + 1000,
    status: row.group === '11' ? 'invalid' : 'pass',
  }));
  const md = report([...first, ...other]);
  const summary = layerSection(md)
    .split('\n')
    .find((line) => line.startsWith('| 耗时中位数'));
  assert.equal(rowValues(summary).at(-1), '+300ms');
  assert.match(md, /缺组 11/);
});
test('relative-to-control differences cancel a common slowdown', () => {
  const cur = fourGroups({ 11: { wallMs: 1300 } });
  const base = cur.map((r) => ({ ...r, runId: 'previous', wallMs: r.wallMs + 5000, revision: 'previous' }));
  assert.match(report(cur, base), /11 \| 耗时中位数\(ms\) \| \+300ms \| \+300ms \| 0ms/);
  for (const [a, b] of [
    [cur, base.slice(1)],
    [cur.slice(0, 3), base],
    [cur, base.slice(0, 3)],
  ]) {
    const section = report(a, b).split('## 跨版本复测')[1];
    assert.match(section, /缺组 .*不可比/);
    assert.doesNotMatch(section, /5000ms|耗时退化|300ms/);
  }
});

function diag(version, business, format, process, reasons) {
  return { version, business, format, process, reasons };
}

test('分项诊断按组输出严格、业务、格式、流程比例及固定原因码，旧记录不反推', () => {
  const rows = [
    makeRow({ group: '00', task: 'trace', diagnostics: diag(1, true, true, false, ['timeout']) }),
    makeRow({ group: '00', task: 'trace', status: 'fail', reason: 'answer', diagnostics: diag(1, false, false, null, ['format', 'cause.detail']) }),
    makeRow({ group: '00', task: 'trace' }),
    makeRow({ group: '01', task: 'trace', diagnostics: diag(1, null, null, true, ['commit_missing', 'task_missing']) }),
  ];
  const md = report(rows);
  const table = section(md, '### 分项诊断');
  assert.equal((md.match(/^### 分项诊断$/gm) ?? []).length, 1);
  assert.match(table, /\| 00 \| 2\/3 \(66\.67%\) \| 1\/2 \(50%\) \| 1\/2 \(50%\) \| 0\/1 \(0%\) \| 1\/1\/2 \| cause\.detail×1、format×1、timeout×1 \|/);
  assert.match(table, /\| 01 \| 1\/1 \(100%\) \| 未知 \| 未知 \| 1\/1 \(100%\) \| 1\/1\/0 \| commit_missing×1、task_missing×1 \|/);
  assert.match(table, /\| 10 \| 未知 \| 未知 \| 未知 \| 未知 \| 0\/0\/0 \| — \|/);
  assert.match(table, /\| 11 \| 未知 \| 未知 \| 未知 \| 未知 \| 0\/0\/0 \| — \|/);
  assert.equal(report(rows.slice(0, 3).map((row) => ({ ...row, diagnostics: undefined }))).includes('### 分项诊断'), false);
});

test('格式仅适用于 trace，代码题显示不适用且未知不计入分母', () => {
  const rows = [
    makeRow({ group: '00', task: 'fix', status: 'fail', diagnostics: diag(1, false, null, true, ['scope']) }),
    makeRow({ group: '00', task: 'fix', diagnostics: diag(1, true, null, false, ['approval']) }),
  ];
  const table = section(report(rows), '### 分项诊断');
  assert.match(table, /\| 00 \| 1\/2 \(50%\) \| 1\/2 \(50%\) \| 不适用 \| 1\/2 \(50%\) \| 0\/0\/0 \| approval×1、scope×1 \|/);
});

test('拒绝未知版本诊断和非白名单原因码', () => {
  for (const diagnostics of [
    diag(2, true, null, null, []),
    diag(1, true, null, null, ['模型原文']),
    { ...diag(1, true, null, null, []), business: 'yes' },
  ])
    assert.throws(() => report([makeRow({ diagnostics })]), /Unsupported benchmark diagnostics/);
  assert.throws(
    () => report([], [makeRow({ diagnostics: diag(2, true, null, null, []) })]),
    /Unsupported benchmark diagnostics/,
  );
});

test('frozen protocol 3 rows with launch evidence alone keep review compliance unknown', () => {
  const row = makeRow({
    protocol: 3, group: '11', diagnostics: diag(1, true, null, true, []),
    workflow: { executionReview: true, reviewPassed: null, reviewTrigger: 'no_new_test' },
  });
  assert.match(section(report([row]), '### 分项诊断'), /不适用 \| 未知 \| 0\/0\/1/);
  assert.equal(row.diagnostics.process, true);
  const failed = { ...row, workflow: { ...row.workflow, reviewPassed: false } };
  assert.match(report([failed]), /review_failed×1/);
  assert.match(section(report([{ ...row, protocol: 2 }]), '### 分项诊断'), /不适用 \| 1\/1/);
});

test('missing usage and dispatch never read as zero or comparable, invalid cache has no delta', () => {
  const rows = fourGroups().map(row => ({
    ...row, usage: undefined, dispatch: undefined,
    phases: [{ phase: 'execute', wallMs: 100, usage: { requests: 3, input: 5, cached: 6 } }],
  }));
  const md = report(rows, rows.map((r) => ({ ...r, runId: 'baseline' })));
  assert.match(md, /总 Token 未知（有效 未知）/);
  assert.match(md, /未知\/未知\/未知/);
  assert.match(md, /execute \| 100 \| 3 \| 5 \| 未知 \| 未知/);
  assert.match(md, /每成功任务 Token不可比/);
  assert.doesNotMatch(md, /未发现通过率、Token 或耗时退化/);
  assert.match(section(md, '## 单次运行明细'), /未知 \| 未知\/未知\/未知/);
});

test('protocol 5 close detail separates model and tool requests and preserves ordered enums', () => {
  const base = makeRow();
  const row = makeRow({
    protocol: 5,
    host: 'pi',
    mode: 'full',
    task: 'feature',
    group: '11',
    usage: { ...base.usage, requests: 6 },
    phases: [
      { phase: 'plan', usage: { requests: 2 } },
      { phase: 'execute', usage: { requests: 4 } },
    ],
    workflow: {
      closeCalls: 3,
      closeSucceeded: true,
      firstCloseSucceeded: false,
      closeAttempts: [
        { phase: 'finish', result: 'rejected', reason: 'arguments' },
        { phase: 'finish', result: 'unknown', reason: 'unknown' },
        { phase: 'finish', result: 'success', reason: 'none' },
      ],
    },
  });
  const md = report([row]);
  const table = section(md, '### 收尾调用与请求计量');
  assert.match(table, /模型请求取 `usage\.requests`，收尾模型请求取 `finish` 阶段/);
  assert.match(table, /close 工具请求取 `workflow\.closeCalls`/);
  assert.match(
    table,
    /\| 11 \| 1 \| 6 \| 未知 \| 3 \| 2 \| 是1\/否0\/未知0 \| 是0\/否1\/未知0 \| arguments×1 \| 1:finish\/rejected\/arguments → 2:finish\/unknown\/unknown → 3:finish\/success\/none \|/,
  );
  assert.doesNotMatch(table, /unknown×1/);
  assert.match(
    report([
      {
        ...row,
        phases: [{ phase: 'finish', usage: { requests: 5 } }],
      },
    ]),
    /\| 11 \| 1 \| 6 \| 5 \| 3 \| 2 \|/,
  );
});

test('close table skips zero-close fix and read-only layers and keeps legacy details unknown', () => {
  const zero = {
    closeCalls: 0,
    closeSucceeded: null,
    firstCloseSucceeded: null,
    closeAttempts: [],
  };
  for (const task of ['fix', 'trace'])
    assert.doesNotMatch(
      report([makeRow({ protocol: 5, task, workflow: zero })]),
      /收尾调用与请求计量/,
    );
  assert.doesNotMatch(
    report([makeRow({ protocol: 4, task: 'fix', workflow: { closeCalls: 0, closeSucceeded: null } })]),
    /收尾调用与请求计量/,
  );
  for (const protocol of [3, 4]) {
    const legacy = makeRow({
      protocol,
      workflow: { closeCalls: 2, closeSucceeded: true },
    });
    const legacyTable = section(report([legacy]), '### 收尾调用与请求计量');
    assert.match(
      legacyTable.split('\n').find((line) => line.startsWith('| 00 ')),
      /\| 2 \| 1 \| 是1\/否0\/未知0 \| 未知 \| 未知 \| 未知 \|/,
    );
  }
  const mixed = report([
    makeRow({ protocol: 5, host: 'pi', mode: 'full', task: 'feature', group: '00', workflow: zero }),
    makeRow({
      protocol: 5,
      host: 'pi',
      mode: 'full',
      task: 'feature',
      group: '11',
      workflow: {
        closeCalls: 1,
        closeSucceeded: true,
        firstCloseSucceeded: true,
        closeAttempts: [{ phase: 'finish', result: 'success', reason: 'none' }],
      },
    }),
  ]);
  assert.match(section(mixed, '### 收尾调用与请求计量'), /\| 00 \| 1 \|/);
});

test('repeat requests sum max(0, calls-1) per sample and stay unknown without calls', () => {
  const attempts = (count) => [
    ...Array.from({ length: count - 1 }, () => ({
      phase: 'finish',
      result: 'rejected',
      reason: 'arguments',
    })),
    { phase: 'finish', result: 'success', reason: 'none' },
  ];
  const row = (closeCalls) =>
    makeRow({
      protocol: 5,
      host: 'pi',
      mode: 'full',
      task: 'feature',
      group: '11',
      workflow: {
        closeCalls,
        closeSucceeded: true,
        firstCloseSucceeded: false,
        closeAttempts: attempts(closeCalls),
      },
    });
  const table = section(report([row(4), row(2)]), '### 收尾调用与请求计量');
  assert.match(table, /\| 11 \| 2 \| 4 \| 未知 \| 6 \| 4 \| 是2\/否0\/未知0 \|/);

  const noCalls = makeRow({
    protocol: 5,
    host: 'pi',
    mode: 'full',
    task: 'feature',
    workflow: {
      closeSucceeded: true,
      firstCloseSucceeded: true,
      closeAttempts: [{ phase: 'finish', result: 'success', reason: 'none' }],
    },
  });
  assert.match(
    section(report([noCalls]), '### 收尾调用与请求计量'),
    /\| 00 \| 1 \| 2 \| 未知 \| 未知 \| 未知 \| 是1\/否0\/未知0 \|/,
  );
});

test('protocol 5 close details reject count, attempt and success receipt contradictions', () => {
  const valid = () =>
    makeRow({
      protocol: 5,
      host: 'pi',
      mode: 'full',
      task: 'feature',
      group: '11',
      workflow: {
        closeCalls: 2,
        closeSucceeded: true,
        firstCloseSucceeded: false,
        closeAttempts: [
          { phase: 'finish', result: 'rejected', reason: 'arguments' },
          { phase: 'finish', result: 'success', reason: 'none' },
        ],
      },
    });
  const contradictions = [
    (row) => ({ ...row, workflow: { ...row.workflow, closeCalls: 3 } }),
    (row) => ({
      ...row,
      workflow: {
        ...row.workflow,
        closeAttempts: [{ phase: 'finish', result: 'rejected', reason: 'arguments' }],
      },
    }),
    (row) => ({
      ...row,
      workflow: {
        ...row.workflow,
        closeSucceeded: true,
        closeAttempts: [
          { phase: 'finish', result: 'rejected', reason: 'arguments' },
          { phase: 'finish', result: 'rejected', reason: 'tests' },
        ],
      },
    }),
    (row) => ({ ...row, workflow: { ...row.workflow, firstCloseSucceeded: true } }),
    (row) => ({ ...row, workflow: { ...row.workflow, firstCloseSucceeded: null } }),
    (row) => ({
      ...row,
      workflow: {
        ...row.workflow,
        closeCalls: 1,
        closeSucceeded: false,
        firstCloseSucceeded: true,
        closeAttempts: [{ phase: 'finish', result: 'success', reason: 'none' }],
      },
    }),
    (row) => ({ ...row, workflow: { ...row.workflow, finishJournal: false } }),
    (row) => ({ ...row, workflow: { ...row.workflow, earlyClose: true } }),
  ];
  for (const closeAttempts of [undefined, [{ phase: 'finish', result: 'success', reason: 'none' }]]) {
    for (const firstCloseSucceeded of [true, false]) {
      const workflow = { closeCalls: 1, closeAttempts, firstCloseSucceeded, closeSucceeded: !firstCloseSucceeded };
      assert.throws(() => report([{ ...valid(), workflow }]), /Unsupported benchmark close evidence/);
    }
  }
  for (const mutate of contradictions)
    assert.throws(() => report([mutate(valid())]), /Unsupported benchmark close evidence/);

  const interrupted = makeRow({
    protocol: 5,
    status: 'interrupted',
    reason: 'unfinished-attempt',
    workflow: {
      closeCalls: 1,
      closeSucceeded: null,
      firstCloseSucceeded: null,
      closeAttempts: [{ phase: 'finish', result: 'success', reason: 'none' }],
    },
  });
  for (const status of ['invalid', 'error', 'interrupted'])
    assert.match(report([{ ...interrupted, status }]), /已排除无效状态 1 条/);
  const md = report([interrupted]);
  assert.match(md, /已排除无效状态 1 条：interrupted/);
  assert.doesNotMatch(md, /收尾调用与请求计量/);
});

test('protocol 5 reports strict status independently from close outcome', () => {
  const failedWithClose = makeRow({
    protocol: 5,
    host: 'pi',
    mode: 'full',
    task: 'feature',
    group: '11',
    status: 'fail',
    workflow: {
      closeCalls: 1,
      closeSucceeded: true,
      firstCloseSucceeded: true,
      closeAttempts: [{ phase: 'finish', result: 'success', reason: 'none' }],
    },
  });
  const failedMd = report([failedWithClose]);
  assert.match(failedMd, /^\| 11 \| 1 \| 0 \| 1\/0 \|/m);
  assert.match(
    section(failedMd, '### 收尾调用与请求计量'),
    /\| 11 \| 1 \| 2 \| 未知 \| 1 \| 0 \| 是1\/否0\/未知0 \| 是1\/否0\/未知0 \| — \|/,
  );

  const passedWithoutClose = makeRow({
    protocol: 5,
    host: 'pi',
    mode: 'full',
    task: 'feature',
    group: '11',
    status: 'pass',
    workflow: {
      closeCalls: 1,
      closeSucceeded: false,
      firstCloseSucceeded: false,
      closeAttempts: [{ phase: 'finish', result: 'rejected', reason: 'tests' }],
    },
  });
  const passedMd = report([passedWithoutClose]);
  assert.match(passedMd, /^\| 11 \| 1 \| 1 \| 0\/0 \| 100 \|/m);
  assert.match(
    section(passedMd, '### 收尾调用与请求计量'),
    /\| 11 \| 1 \| 2 \| 未知 \| 1 \| 0 \| 是0\/否1\/未知0 \| 是0\/否1\/未知0 \| tests×1 \|/,
  );
});

test('close detail rejects raw or non-enum values instead of rendering them', () => {
  const base = makeRow({
    protocol: 5,
    workflow: {
      closeCalls: 1,
      closeSucceeded: true,
      firstCloseSucceeded: true,
      closeAttempts: [{ phase: 'finish', result: 'success', reason: 'none' }],
    },
  });
  for (const workflow of [
    { ...base.workflow, closeAttempts: [{ phase: 'finish', result: 'rejected', reason: 'SECRET ERROR' }] },
    { ...base.workflow, closeAttempts: [{ phase: 'finish', result: 'rejected', reason: 'arguments', raw: 'SECRET' }] },
    { ...base.workflow, closeAttempts: [{ phase: 'finish', result: 'rejected', reason: 'none' }] },
    { ...base.workflow, closeCalls: 'SECRET' },
    { ...base.workflow, closeSucceeded: 'SECRET' },
    { ...base.workflow, firstCloseSucceeded: 'SECRET' },
  ])
    assert.throws(() => report([{ ...base, workflow }]), /Unsupported benchmark close/);
});

function protocolSuite(protocol, buildHash, tasks = ['fix', 'trace', 'feature']) {
  return tasks.flatMap((task) => {
    const host = task === 'fix' ? 'codex' : 'pi';
    const mode = task === 'feature' ? 'full' : 'execute';
    return fourGroups().map((row) => ({
      ...row,
      protocol,
      buildHash,
      task,
      host,
      mode,
      rounds: 1,
      usage: { ...row.usage, total: task === 'feature' ? 300 : 150 },
      phases:
        task === 'feature'
          ? [{ phase: 'finish', usage: { requests: 6, total: 300 } }]
          : [{ phase: 'execute', usage: { requests: 2, total: 150 } }],
    }));
  });
}

test('protocol 3 and 4 stay independently readable and never compare across protocols', () => {
  const legacy = protocolSuite(4, 'old');
  const current = protocolSuite(5, 'new');
  assert.match(report(legacy), /测量协议：4/);
  assert.match(report(legacy), /## 分层：codex\|execute\|fix\|/);
  const md = report(current, legacy);
  assert.match(section(md, '## 跨版本复测'), /协议不同或混用，不计算跨协议差值/);
  assert.match(md, /协议不同或混用，不计算跨版本预算/);
  assert.doesNotMatch(md, /Δ通过率|通过率退化|未发现通过率、Token 或耗时退化/);
  assert.match(report(current), /测量协议：5/);
  assert.match(report(protocolSuite(5, 'new'), protocolSuite(5, 'old')), /## 三题配对预算/);
});

test('two-task protocol 5 runs compare per task without inventing a three-task budget', () => {
  const base = protocolSuite(5, 'old', ['fix', 'feature']);
  const current = protocolSuite(5, 'new', ['fix', 'feature']).map((row) => ({
    ...row,
    revision: 'v2',
  }));
  const md = report(current, base);
  assert.doesNotMatch(md, /三题配对预算/);
  const baseline = section(md, '## 跨版本复测');
  assert.match(baseline, /共同 2，仅当前 0，仅基线 0/);
  assert.match(baseline, /codex\\\|execute\\\|fix\\\|cfg-a\\\|qwen-local/);
  assert.match(baseline, /pi\\\|full\\\|feature\\\|cfg-a\\\|qwen-local/);
  assert.match(md, /## 分层：codex\|execute\|fix\|/);
  assert.match(md, /## 分层：pi\|full\|feature\|/);
});

test('routed evidence is counted once per request, excluding unknown fields and other protocols', () => {
  const row = makeRow({ protocol: 6, model: 'group/light-models',
    requests: [{ backend: 'echo' }, { backend: 'PRIVATE_TOKEN' }] });
  const second = makeRow({ protocol: 6, model: row.model, group: '10',
    requests: [{ backend: 'deepseek-v4.1-flash' }, { backend: 'qwen4-35b-a3b' }] });
  const md = report([row, row, second]);
  assert.match(md, /echo × 1/);
  assert.match(md, /qwen4-35b-a3b × 1/);
  assert.match(md, /deepseek-v4.1-flash × 1/);
  assert.match(md, /redacted × 1/);
  assert.doesNotMatch(md, /PRIVATE_TOKEN/);
  assert.throws(() => report([{ ...row, workflow: { closeCalls: 0, closeSucceeded: true } }]));
});

test('routed batch totals count interruptions and retries once with missing cost disclosed', () => {
  const job = { protocol: 6, model: 'group/light-models' };
  const a = makeRow({ ...job, status: 'interrupted',
    usage: { requests: 2, complete: false, known: { input: 3, output: 4 } } });
  const b = makeRow({ ...job, status: 'fail',
    usage: { requests: 3, complete: true, total: 10, estimatedUsd: 0.015 } });
  const c = makeRow({ ...job, status: 'pass', runId: 'new-run', attemptId: b.attemptId,
    usage: { requests: 4, complete: true, total: 8, estimatedUsd: 0.025 } });
  const text = report([a, a, b, c, makeRow({ ...job, kind: 'offline' })]);
  assert.match(text, /全部真实尝试 3 次.*请求 9.*Token 25（缺失或不全 1 次）/);
  assert.match(text, /实付 USD 未知（缺失或不全 3 次）.*估算 USD 0\.04（缺失或不全 1 次）/);
});

test('an incomplete historical estimate stays visible but is excluded from per-success estimates', () => {
  const usage = { total: 10, complete: false, requests: 1, estimatedUsd: 0.000032 };
  const md = report([makeRow({ protocol: 6, model: 'group/light-models', usage })]);
  assert.match(md, /估算 USD 0\.000032（缺失或不全 1 次）/);
  const summary = md.split('\n').find(line => line.startsWith('| 00 |'));
  assert.ok(summary && !summary.includes('0.000032'));
});
