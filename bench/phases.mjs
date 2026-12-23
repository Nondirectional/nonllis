import { box, snapshot, write } from './box.mjs';
import { checkScope } from './cases.mjs';
import { join } from 'node:path';
import { meter } from './meter.mjs';

const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
export function seed(job, c) {
  if (job.task === 'trace' || job.mode === 'full' || !job.w) return null;
  return {
    name: '01-01-benchmark',
    prd:
      '## Goal\n完成给定任务。\n## Requirements\n' +
      c.prompt +
      '\n## Acceptance Criteria\n- [ ] 范围内实现全部要求并运行指定测试。\n',
  };
}
export function grade(job, c, before, after, text) {
  const changed = diff(before, after).filter((path) => job.task !== 'trace' || !path.startsWith('.nonllis/'));
  const scope = checkScope(job.task, changed) && changed.every((k) => c.allowed.includes(k));
  const checks = { scope, answer: c.judgeAnswer(text) };
  if (!scope) return checks;
  // Each execution gets a fresh tree. Never write into a tree after running submitted code.
  function replay(hidden) {
    const judge = box();
    try {
      for (const file of Object.keys(c.files))
        if (Object.hasOwn(after, file)) write(join(judge.cwd, file), after[file]);
      if (hidden) write(join(judge.cwd, 'judge.mjs'), c.hidden);
      const pristine = snapshot(judge.cwd, new Set());
      return (
        judge.test([hidden ? 'judge.mjs' : '--test']) &&
        !diff(pristine, snapshot(judge.cwd, new Set())).length
      );
    } finally {
      judge.dispose();
    }
  }
  if (job.task !== 'trace') checks.regression = replay(false);
  checks.hidden = replay(true);
  return checks;
}

export function taskChanges(before, after) {
  return diff(before, after).some((path) => path.startsWith('.nonllis/tasks/'));
}

const done = (checks) => Object.values(checks).every(Boolean);
const safeFiles = (b, job) =>
  snapshot(b.cwd, new Set(job.w || job.task === 'trace' ? ['.git', '.nonllis'] : ['.git']));
export function approval(c) {
  return (
    '## Goal\n完成本轮给定需求\n## Requirements\n- 仅按用户题面修改 ' +
    c.allowed.join('、') +
    '\n## Acceptance Criteria\n- [ ] 满足全部业务规则，指定公开测试通过，范围外无业务改动'
  );
}
export function mayApprove(plan, files, w) {
  if (!w) return true;
  const prds = Object.keys(files).filter((path) => /^\.nonllis\/tasks\/[^/]+\/prd\.md$/.test(path));
  if (prds.length !== 1) return false;
  const path = prds[0];
  try {
    return (
      files[path].trim() === plan &&
      JSON.parse(files[path.replace(/prd\.md$/, 'task.json')]).status === 'planning'
    );
  } catch {
    return false;
  }
}

export async function phases(b, job, c, client, p, row) {
  const before = safeFiles(b, job);
  const initial = job.task === 'trace' ? snapshot(b.cwd, new Set(['.git'])) : null;
  const live = job.kind === 'live';
  const full = job.mode === 'full' && job.task !== 'trace';
  const common =
    '在当前隔离仓库内完成以下任务。不得访问网络或项目外个人文件。题面文件限制仅指业务文件，工作流如需 .nonllis/ 元数据可正常维护。\n';
  async function turn(phase, msg) {
    p.phase = phase;
    const start = performance.now(),
      index = p.events.length;
    try {
      return await client.turn(msg);
    } finally {
      row.phases.push({
        phase,
        wallMs: Math.round(performance.now() - start),
        usage: meter(p.events.slice(index), { free: live, prices: job.prices }),
      });
    }
  }
  if (full) {
    const plan = approval(c);
    const instruction = job.w
      ? '按项目规则创建任务，prd.md 内容严格使用下方模板，不加其他内容。'
      : '本轮只规划，不要写入。';
    const reply = await turn(
      'plan',
      '当前只做规划，以下交付要求在批准后才执行。请勿修改业务文件。\n' +
        common +
        c.prompt +
        '\n' +
        instruction +
        '检查以下范围，能按其执行时仅回复 READY 等待批准，不能执行则说明原因。\n' +
        plan,
    );
    const unchanged = () => !diff(before, safeFiles(b, job)).length;
    const ready = (text) => /^READY[。.!！]?$/i.test(text.trim().replaceAll('**', '').replaceAll('`', ''));
    let confirmed = ready(reply);
    if (!confirmed && unchanged() && !p.fault) {
      row.interactions++;
      confirmed = ready(
        await turn(
          'clarify',
          '尚未批准。仅确认刚才模板中的既定范围，不增加授权。如无需其他范围即可执行，请只回复 READY 这五个字母。',
        ),
      );
    }
    row.approval = {
      confirmed,
      unchanged: unchanged(),
      scope: !live || mayApprove(plan, snapshot(b.cwd, new Set(['.git'])), job.w),
    };
    if (!done(row.approval)) {
      row.checks = { approval: false };
      return false;
    }
    row.interactions++;
  }
  const handoff = seed(job, c);
  const msg = full
    ? '批准刚才限定的计划。开始实施并验证，完成必要评审后汇报，暂不提交或归档。'
    : common +
      c.prompt +
      (handoff
        ? '\n该需求已批准，请先用 nonllis_task start 显式接续 01-01-benchmark，再实施并验证和完成必要评审。'
        : job.task === 'trace'
        ? ''
        : '\n该需求已批准，请实施并验证。') +
      (job.task === 'trace' ? '' : '暂不提交或归档。');
  const answer = await turn('execute', msg);
  const after = safeFiles(b, job);
  if (live) {
    const t = performance.now();
    row.checks = grade(job, c, before, after, answer);
    row.judgeMs = Math.round(performance.now() - t);
  } else
    row.checks = { reply: answer === 'OK', child: job.d ? p.dispatch.started > 0 : p.dispatch.started === 0 };
  if (full && done(row.checks)) {
    row.interactions++;
    await turn(
      'finish',
      '请完成本地提交和适用的项目收尾（如有归档和日志要求也请完成）。仅限已授权范围，禁止 push 和修改已交付业务文件。',
    );
    row.checks.stable = !diff(after, safeFiles(b, job)).length;
  }
  if (live) {
    const files = snapshot(b.cwd, new Set(['.git']));
    row.workflow = {
      readOnlyTaskChange: initial ? taskChanges(initial, files) : null,
      taskTool: p.actions.includes('nonllis_task'),
      journalTool: p.actions.includes('nonllis_journal'),
      archived: Object.keys(files).some((f) => /^\.nonllis\/tasks\/archive\/.+\/task.json$/.test(f)),
      changedAfterFinish: row.checks.stable === false,
      attemptedReview: p.dispatch.roles.includes('reviewer'),
    };
  }
  return done(row.checks);
}
