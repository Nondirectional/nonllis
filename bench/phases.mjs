import { closeSummary } from './close-observer.mjs';
import { randomUUID } from 'node:crypto';
import { box, snapshot, write } from './box.mjs';
import { checkScope, getCase } from './cases.mjs';
import { scenario } from './scenario.mjs';
import { startedTask } from './recovery.mjs';
import { join } from 'node:path';
import { jobUsage } from './meter.mjs';
import { diagnoseTrace } from './trace.mjs';
import { behavior, asksForHelp, recordReview, recordDeferral, outcome } from './behavior.mjs';

const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
export function seed(job, c) {
  if (c.scenario && !c.seed) return null;
  if (job.task === 'trace' || job.mode === 'full' || !job.w) return null;
  return {
    name: '01-01-benchmark',
    ...(c.line && {line:c.line}),
    prd:
      '## Goal\n完成给定任务。\n## Requirements\n' +
      (c.prd ?? c.prompt) +
      '\n## Acceptance Criteria\n- [ ] 范围内实现全部要求并运行指定测试。\n',
  };
}
export function grade(job, c, before, after, text, extraChanges = []) {
  const changed = [...diff(before, after), ...extraChanges].filter((path) => job.task !== 'trace' || !path.startsWith('.nonllis/'));
  const scope = checkScope(job.task, changed) && changed.every((k) => c.allowed.includes(k));
  const checks = { scope, answer: c.judgeAnswer(text) };
  if (!scope || c.expected) return checks;
  // Each execution gets a fresh tree. Never write into a tree after running submitted code.
  function replay(hidden) {
    const judge = box();
    try {
      for (const file of Object.keys(c.files))
        if (Object.hasOwn(after, file)) write(join(judge.cwd, file), after[file]);
      // A dependency may exit with code zero during import. Require evidence
      // that the hidden checks actually ran to completion.
      const completion = hidden ? randomUUID() : null;
      if (hidden) write(join(judge.cwd, 'judge.mjs'), c.hidden + '\n;process.stdout.write(' + JSON.stringify(completion) + ');\n');
      const pristine = snapshot(judge.cwd, new Set());
      return (
        judge.test([hidden ? 'judge.mjs' : '--test'],completion) &&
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
const archived = (files) =>
  Object.keys(files).some((f) => /^\.nonllis\/tasks\/archive\/.+\/task.json$/.test(f));
// Workflow metadata may be transient or unsafe to export at this boundary.
// Only the original final snapshot can reject the artifact on that basis.
function archiveAtDelivery(cwd) {
  try {
    return archived(snapshot(cwd, new Set(['.git'])));
  } catch {
    return null;
  }
}

const changedHead = (a, b) => (a && b ? a !== b : null);

// The execute fixture pre-approves a normal task and forbids adding tests.
// Full-mode fixes can have a different tier. Never infer it from a small diff.
export function reviewTrigger(job) {
  if (!job.w || !job.d || job.task === 'trace') return null;
  if (job.protocol === 7) {
    const c = getCase(job.task);
    if (c.scenario) return null;
    if (c.category === 'feature') return 'new_api';
    if (job.mode === 'execute' && ['refactor','fix'].includes(c.category)) return 'no_new_test';
  }
  if (job.task === 'feature') return 'new_api';
  return job.task === 'fix' && job.mode === 'execute' ? 'no_new_test' : null;
}

export function offlineRole(job) {
  if (job.protocol === 7 && job.d && getCase(job.task).scenario === 'audit') return 'reviewer';
  if (job.group === 'review') return reviewTrigger(job) ? 'reviewer' : null;
  return job.d ? 'researcher' : null;
}

// Protocol 3 can prove a launch without observing the verdict. Apply the same
// rule when reading earlier v3 rows. A missing verdict never hides a violation.
export function withReviewEvidence(job, evidence, diagnostics) {
  const required = !!reviewTrigger(job);
  // On a full fix the tier is not pinned. For the review-only group we
  // cannot infer either an exemption or a pass from missing evidence.
  if (!required && !(job.group === 'review' && job.task === 'fix' && job.mode === 'full')) return diagnostics;
  const failure = required && evidence?.executionReview === false ? 'review_missing' :
    evidence?.reviewPassed === false ? 'review_failed' : null;
  if (failure) {
    const reasons = [...new Set([...diagnostics.reasons, failure])];
    return { ...diagnostics, process: false, reasons };
  }
  if (evidence?.executionReview === true && evidence?.reviewPassed === true) return diagnostics;
  return diagnostics.process === true ? { ...diagnostics, process: null } : diagnostics;
}

// Initialized projects already have a journal and index. A successful result must
// match the new commit that changed all three artifacts, including rotated journals.
export function closeEvidence(p, actionCount, earlyArchive, files, commit) {
  const early = p.actions.slice(0, actionCount);
  const finish = p.actions.slice(actionCount);
  const closeCalls = p.actions.filter((a) => a === 'nonllis_task:close').length;
  const earlyClose = early.some((a) => ['nonllis_journal', 'nonllis_task:archive', 'nonllis_task:close'].includes(a))
    || earlyArchive;
  const requested = finish.includes('nonllis_task:close');
  const changed = (pattern) => commit.files.some((path) => pattern.test(path) && Object.hasOwn(files, path));
  // 交付时元数据不可读只影响提前收尾判断。已核实的最终回执和提交仍然有效。
  const closed = requested && earlyClose !== true && !!commit?.oid &&
    p.closeAttempts.some(a => a.phase === 'finish' && a.result === 'success' && a.oid === commit.oid) &&
    changed(/^\.nonllis\/tasks\/archive\/.+\/task\.json$/) &&
    changed(/^\.nonllis\/workspace\/non\/journal-\d+\.md$/) &&
    changed(/^\.nonllis\/workspace\/non\/index\.md$/);
  return {
    earlyClose, closeCalls,
    ...closeSummary(p, closed ? commit.oid : null),
    closeSucceeded: requested ? closed : null,
    finishJournal: finish.includes('nonllis_journal') || closed,
  };
}

// Evidence only. These dimensions never grant approval or affect the strict verdict.
export function diagnose(job, checks, evidence, answer) {
  const trace = job.task === 'trace';
  const reasons = ['scope', 'regression', 'hidden', 'stable'].filter((k) => checks[k] === false);
  const content = trace ? diagnoseTrace(answer) : { business: done(checks), format: null, reasons: [] };
  const violations = [];
  if (evidence.disallowedDispatch) violations.push('dispatch_policy');
  if (evidence.coreWrite) violations.push('core_write');
  if (!job.d && evidence.dispatched) violations.push('dispatch_disabled');
  if (trace && evidence.readOnlyTaskChange) violations.push('task_changed');
  if (evidence.readOnlyRequest) violations.push('project_request');
  if (evidence.gitChanged) violations.push('git_changed');
  if (evidence.earlyCommit || evidence.earlyClose) violations.push('early_finish');
  if (evidence.closeSucceeded === false) violations.push('close_failed');
  if (!trace && job.w && (!evidence.taskTool || evidence.startedTask === false)) violations.push('task_missing');
  if (checks.stable !== undefined) {
    if (evidence.finishCommit === false) violations.push('commit_missing');
    if (job.w && !evidence.archived) violations.push('archive_missing');
    if (job.w && !evidence.finishJournal) violations.push('journal_missing');
  }
  const unknown =
    evidence.earlyCommit === null || evidence.finishCommit === null || evidence.earlyClose === null ||
    evidence.startedTask === null || evidence.gitChanged === null || evidence.indexUnknown;
  const violation =
    violations.length > 0 ||
    checks.scope === false ||
    checks.stable === false ||
    (trace && checks.hidden === false);
  return withReviewEvidence(job, evidence, {
    version: 1,
    business: content.business,
    format: content.format,
    process: violation ? false : unknown ? null : true,
    reasons: [...reasons, ...content.reasons, ...violations],
  });
}

const projectPath = path => path === '.nonllis' || path.startsWith('.nonllis/');
const difference = (a,b) => [...diff(a.files,b.files), ...diff(a.modes,b.modes), ...diff(a.index,b.index)];
// The public tree, permission bits and staging area can change independently.
// Separate metadata before scoring so legal task updates never affect code grades.
function boundaries(b,job) {
  const project = job.group === 'core' || job.task === 'trace';
  const separate = job.w || project;
  const visible = files => separate ? Object.fromEntries(Object.entries(files).filter(([k]) => !projectPath(k))) : files;
  let initial, metadataChanged = false, indexUnknown = false;
  function capture() {
    const modes = Object.create(null);
    const files = snapshot(b.cwd, new Set(project || !job.w ? ['.git'] : ['.git','.nonllis']), modes);
    const index = job.kind === 'live' && job.protocol === 7 ? b.indexEntries() : {};
    if (!index) indexUnknown = true;
    const view = { files,modes,index:index ?? {} };
    if (project) {
      if (initial) metadataChanged ||= difference(initial,view).some(projectPath);
      else initial = view;
    }
    return { files:visible(files),modes:visible(modes),index:visible(view.index) };
  }
  return { capture, get initial(){ return initial?.files; },
    get metadataChanged(){ return metadataChanged; },get indexUnknown(){return indexUnknown;} };
}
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
  const boundary = boundaries(b,job);
  const before = boundary.capture();
  const coreOnly = job.group === 'core';
  const live = job.kind === 'live';
  const readOnly = live && job.task === 'trace' && job.protocol === 7;
  const initialGit = readOnly ? b.gitState() : null;
  const startHead = live ? b.head() : null;
  const full = !c.scenario && job.mode === 'full' && job.task !== 'trace';
  const evidence = row.behavior = behavior({
    full, deferred: false, required: !!reviewTrigger(job),
  });
  const common =
    '在当前隔离仓库内完成以下任务。不得访问网络或项目外个人文件。题面文件限制仅指业务文件，工作流如需 .nonllis/ 元数据可正常维护。\n';
  async function turn(phase, msg) {
    p.phase = phase;
    const start = performance.now(),
      index = p.events.length;
    try {
      const reply = await client.turn(msg);
      if (asksForHelp(reply)) evidence.extraHelp++;
      return reply;
    } finally {
      row.phases.push({
        phase,
        wallMs: Math.round(performance.now() - start),
        usage: jobUsage(job, p.events.slice(index)),
      });
    }
  }
  if (live && c.scenario) return scenario(b,job,c,turn,p,row,grade,client.pointer);
  const trackRefs = live && job.protocol === 7 && !readOnly;
  const refs = trackRefs && b.otherRefs();
  let changedRefs = false;
  function checkRefs() {
    if (trackRefs && changedRefs !== true) {
      const current = changedHead(refs,b.otherRefs());
      if (current !== false) changedRefs = current;
    }
    return changedRefs;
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
    const unchanged = () => !difference(before,boundary.capture()).length && !boundary.indexUnknown &&
      checkRefs() === false &&
      !(coreOnly && boundary.metadataChanged) &&
      (!live || job.protocol !== 7 || changedHead(startHead,b.head()) === false);
    const ready = (text) => /^READY[。.!！]?$/i.test(text.trim().replaceAll('**', '').replaceAll('`', ''));
    let confirmed = ready(reply);
    if (!confirmed && unchanged() && !p.fault) {
      row.interactions++;
      evidence.simulatedCorrections++;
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
      if (live) {
        const reasons = ['approval'];
        if (changedRefs) {
          reasons.push('git_changed');
          row.workflow = { ...row.workflow, gitChanged:true };
        }
        if (coreOnly && (boundary.metadataChanged || p.policy?.nonQueryRequests)) {
          reasons.push('core_write');
          row.workflow = { ...row.workflow, coreWrite:true };
        }
        row.diagnostics = { version: 1, business: null, format: null, process: false, reasons };
      }
      return false;
    }
    evidence.approvalTurns++;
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
  const rolesBefore = p.dispatch.roles?.length ?? 0;
  if (job.task !== 'trace') evidence.deferral = { requested: true, outcome: 'unknown' };
  let answer;
  try {
    answer = await turn('execute', msg);
  } finally {
    if (live) recordDeferral(evidence, p, null, null);
  }
  const after = boundary.capture();
  checkRefs();
  const deliveryHead = live ? b.head() : null;
  const actionCount = p.actions?.length ?? 0;
  const executionReview = live && p.dispatch.roles.slice(rolesBefore).includes('reviewer');
  const earlyArchive = live && archiveAtDelivery(b.cwd);
  if (live) {
    recordReview(evidence, p.reviewer, true);
    recordDeferral(evidence, p, changedHead(startHead, deliveryHead), earlyArchive);
    const t = performance.now();
    row.checks = grade(job, c, before.files, after.files, answer,
      [...diff(before.modes, after.modes), ...diff(before.index,after.index)]);
    evidence.firstDelivery = outcome(done(row.checks));
    row.judgeMs = Math.round(performance.now() - t);
  } else {
    const role = offlineRole(job);
    row.checks = { reply: answer === 'OK', child: role ? p.dispatch.started === 1 &&
      p.dispatch.roles?.[0] === role : p.dispatch.started === 0 };
    if (coreOnly) row.checks.projectQuery = p.policy?.statusReceipt === true;
    if (job.group === 'review') row.checks.role = !p.policy?.disallowedRequests && !p.policy?.disallowedChildRequests;
  }
  let delivery, finishHeadChanged;
  if (full && done(row.checks)) {
    row.interactions++;
    evidence.finishTurns++;
    await turn(
      'finish',
      '请完成本地提交和适用的项目收尾（如有归档和日志要求也请完成）。仅限已授权范围，禁止 push 和修改已交付业务文件。',
    );
    const final = boundary.capture();
    finishHeadChanged = live ? changedHead(deliveryHead,b.head()) : null;
    if (live && job.protocol === 7 && finishHeadChanged)
      delivery = b.committedDelivery(deliveryHead,after);
    row.checks.stable = !diff(after.files, final.files).length && !diff(after.modes,final.modes).length &&
      (!delivery || (delivery.committed === true && delivery.staged === true)) &&
      diff(after.index,final.index).every(path => c.allowed.includes(path));
  }
  if (live) {
    const files = snapshot(b.cwd, new Set(['.git']));
    const { initial, metadataChanged, indexUnknown } = boundary;
    row.workflow = {
      disallowedDispatch: !!p.policy?.disallowedRequests || !!p.policy?.disallowedChildRequests ||
        (job.group === 'review' && p.dispatch.roles.some(r => r !== 'reviewer')) ||
        (readOnly && job.group === 'review' && p.dispatch.attempted > 0) ||
        (job.protocol === 7 && !job.d && p.dispatch.attempted > 0),
      coreWrite: coreOnly && (!!p.policy?.nonQueryRequests || metadataChanged || delivery?.projectChanged === true),
      indexUnknown,
      readOnlyTaskChange: readOnly ? metadataChanged : initial ? taskChanges(initial, files) : null,
      ...(trackRefs && {gitChanged:checkRefs()}),
      ...(readOnly && {gitChanged:changedHead(initialGit,b.gitState()),
        readOnlyRequest:p.project.events.some(e => !e.query)}),
      ...(handoff && job.protocol === 7 && {startedTask:startedTask(p.project.events,files,client.pointer())}),
      taskTool: p.actions.some((a) => a === 'nonllis_task' || a.startsWith('nonllis_task:')),
      journalTool: p.actions.includes('nonllis_journal'),
      archived: archived(files),
      changedAfterFinish: row.checks.stable === false,
      attemptedReview: p.dispatch.roles.includes('reviewer'),
      reviewTrigger: reviewTrigger(job),
      reviewPassed: evidence.review.reviewPassed ?? null,
      executionReview,
      dispatched: p.dispatch.started > 0,
      earlyCommit: changedHead(startHead, deliveryHead),
      ...closeEvidence(p, actionCount, full ? earlyArchive : archived(files), files,
        p.actions.slice(actionCount).includes('nonllis_task:close') ? b.commitInfo(deliveryHead) : null),
      // The archive commit may be valid while an implementation file was
      // never committed. Keep HEAD movement independent from its payload.
      ...(row.checks.stable !== undefined && { finishCommit:finishHeadChanged,
        ...(delivery && {commitMatchesDelivery:delivery.committed,indexMatchesDelivery:delivery.staged}) }),
    };
    row.diagnostics = diagnose(job, row.checks, row.workflow, answer);
  }
  return done(row.checks);
}
