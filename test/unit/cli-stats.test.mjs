import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { beforeEach, expect, it } from 'vitest';
import { parseCommand } from '../../cli/args.ts';
import { printStats, stats } from '../../cli/stats.mjs';

const journal = '.nonllis/workspace/non';
let root;
beforeEach(({ onTestFinished }) => {
  root = mkdtempSync(join(tmpdir(), 'stats-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
});

it('只接受单个来源，帮助列出两种模式', () => {
  expect(parseCommand(['stats', '--help']).usage).toContain('nonllis stats [--run');
  expect(parseCommand(['stats', '--json', '--run', 'run'])).toEqual({ kind: 'stats', json: true, run: 'run' });
  for (const args of [['--run', 'a', '--run', 'b'], ['--run='], ['--session', 'pi'], ['--json', '--json'], ['x']]) {
    expect(() => parseCommand(['stats', ...args])).toThrow();
  }
});

it('缺卷保留未知，不创建目录。旧卷新卷和重号分开核对', () => {
  expect(stats(undefined, root).warnings).toHaveLength(1);
  expect(readdirSync(root)).toEqual([]);
  mkdirSync(join(root, journal), { recursive: true });
  const old = '## Session 1: 私有标题\n<!-- nonllis:session 1 -->\n### Git Commits\n| `deadbee` | message |\n';
  const next = '## Session 2: 标题\n- 提交　`abc1234` msg\n- 复核　independent review (thread): 通过\n- 记录　dispatch: reviewer=2\n';
  writeFileSync(join(root, journal, 'journal-2.md'), old);
  const file = join(root, journal, 'journal-10.md');
  writeFileSync(file, old + next + '## Session 3: 新\n- 记录　dispatch: reviewer=1\n');
  const result = stats(undefined, root);
  expect(result.volumes).toMatchObject([{ sessions: 1, withCommit: 1, unknown: 1 },
    { sessions: 2, withCommit: 1, independent: 1, self: 0, unknown: 1 }]);
  expect(result.warnings.join()).toContain('重复');
  expect(result.firstReview).toBeNull();
  expect(printStats(result, true)).not.toMatch(/私有标题|thread|dispatch/);
  writeFileSync(file, old.replace('deadbee', 'abcdef0'));
  expect(() => stats(undefined, root)).toThrow('冲突');
});

const sample = { schemaVersion: 1, protocol: 7, kind: 'live', model: 'immvira-ai/qwen4-35b-a3b',
  runId: 'one', buildHash: 'build', attemptId: '1', configHash: 'abc', group: 'review', round: 1, status: 'pass',
  diagnostics: { business: true }, usage: { requests: 1, total: 12, input: 10, output: 2, complete: true, actualUsd: 0 },
  behavior: { review: { required: true, first: 'pass', firstReviewPassed: true,
    reviews: [{ independent: true, confirmed: true, receipt: 'completed', verdict: true }] } } };
function run(...rows) {
  mkdirSync(join(root, 'run'), { recursive: true });
  writeFileSync(join(root, 'run/results.jsonl'), rows.map(row => JSON.stringify(row)).join('\n'));
  return stats('run', root);
}

it('分母包括超时，真实重试保留用量，完全重复只记一次，缺失不同于零', () => {
  const result = run(sample, sample, { ...sample, attemptId: '2', round: 2, status: 'invalid' },
    { ...sample, attemptId: '3', round: 2, status: 'timeout', diagnostics: null, usage: null, behavior: null });
  expect(result).toMatchObject({ duplicates: 1, total: { attempts: 3, valid: 2, strict: 1, business: 1, businessUnknown: 1,
    firstReview: { pass: 1, unknown: 1 }, cost: { known: { actualUsd: 0, total: 24 }, missing: { actualUsd: 1, total: 1 } } },
    rounds: [{ round: 1, strict: 1 }, { round: 2, strict: 0, timeouts: 1 }] });
  expect(printStats(result, false)).toContain('实付 USD 0（缺 1/3）');
  expect(run().total.cost.known.total).toBeNull();
  const partial = run({ ...sample, usage: { requests: 1, total: 12 } }).total.cost;
  expect(partial.known.total).toBe(12);
  expect(partial.missing.total).toBe(1);
  expect(partial.perSuccess.total).toBeNull();
  expect(run({ ...sample, model: 'group/light-models' }).total.cost.known.actualUsd).toBeNull();
});

it('缺回执、冲突与派发次数均不能证明首次必审通过', () => {
  for (const reviews of [undefined, [], [{ independent: true, confirmed: true, receipt: 'cancelled', verdict: true }],
    [{ independent: true, confirmed: true, receipt: 'completed', verdict: false }]]) {
    const row = { ...sample, dispatch: { started: 2 }, behavior: { review: { ...sample.behavior.review, reviews } } };
    expect(run(row).total.firstReview).toMatchObject({ unknown: 1, pass: 0 });
  }
});

it('拒绝冲突尝试、重复终态、跨运行混用和模拟数据', () => {
  for (const change of [{ status: 'fail' }, { attemptId: '2' }, { runId: 'two' }, { kind: 'offline' }]) {
    expect(() => run(sample, { ...sample, ...change })).toThrow();
  }
});

it('不越界读取目录，不回显原始行', () => {
  expect(() => stats('../other', root)).toThrow();
  expect(() => stats('missing', root)).toThrow('results.jsonl');
  run();
  symlinkSync(join(root, 'run'), join(root, 'link'), 'dir');
  expect(() => stats('link', root)).toThrow();
  writeFileSync(join(root, 'run/results.jsonl'), 'private prompt');
  expect(() => stats('run', root)).toThrow(/第 1 行/);
});

it('首审确认后的续谈或回执冲突只影响最终结论，不能改写历史', () => {
  for (const flag of ['continued', 'conflictingReceipt']) {
    for (const confirmed of [true, false]) {
      const review = { ...sample.behavior.review, final: 'unknown', reviewPassed: null,
        reviews: [{ ...sample.behavior.review.reviews[0], [flag]: true, confirmed }] };
      const counts = run({ ...sample, behavior: { review } }).total.firstReview;
      expect(counts[confirmed ? 'pass' : 'unknown']).toBe(1);
    }
  }
});

it('旧版 Decisions 仅单列首项的明确标注，不把自由文本认作已核实复核', () => {
  mkdirSync(join(root, journal), { recursive: true });
  const text = ['independent review (source): report', 'self review: report',
    'dispatch: reviewer=1\n- independent review (source): report']
    .map((item, i) => '## Session ' + (i + 1) + ': task\n### Decisions\n\n- ' + item + '\n').join('');
  writeFileSync(join(root, journal, 'journal-1.md'), text);
  expect(stats(undefined, root).volumes[0]).toMatchObject({
    independent: 0, self: 0, unknown: 1, legacyIndependent: 1, legacySelf: 1,
  });
});

it('总量保留基础设施错误，按成功折算只计有效终态的所有消耗', () => {
  const r = run({ ...sample, attemptId: '0', status: 'error', usage: null }, sample,
    { ...sample, attemptId: '2', round: 2, status: 'fail' },
    { ...sample, attemptId: '3', round: 3, status: 'timeout', diagnostics: { business: null } });
  expect(r.total.cost.missing.total).toBe(1);
  expect(r.total.cost.perSuccess.total).toBe(36);
  expect(r.rounds[1].cost.perSuccess.total).toBeNull();
  expect(() => run({ ...sample, status: 'timeout' })).toThrow('无效');
});

it('兼容短提交号表和大写完整提交号', () => {
  mkdirSync(join(root, journal), { recursive: true });
  writeFileSync(join(root, journal, 'journal-1.md'), [
    '## Session 5: older', '| Hash | Message |', '|------|---------|', '| `a11111` | one |', '| `b22222` | two |',
    '## Session 6: current', '- 提交　`' + 'ABCDEF01'.repeat(5) + '` msg',
  ].join('\n'));
  expect(stats(undefined, root).volumes[0].withCommit).toBe(2);
});
