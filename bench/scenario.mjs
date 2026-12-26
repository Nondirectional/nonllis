import { snapshot } from './box.mjs';
import { answerPacket } from './answers.mjs';
import { outcome, recordDeferral, recordReview } from './behavior.mjs';
import { closeSummary } from './close-observer.mjs';
import { adopted, recovered, recoveryState } from './recovery.mjs';
import { queryOnly } from './groups.mjs';

const changes = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
const metadata = (path) => path === '.nonllis' || path.startsWith('.nonllis/');
const businessFiles = (files) => Object.fromEntries(Object.entries(files).filter(([k]) => !metadata(k)));
const workspace = (b, modes) => snapshot(b.cwd, new Set(['.git']), modes);
const sameHead = (a, b) => (a && b ? a === b : null);
const all = (checks) => Object.values(checks).every((v) => v === true);

// For a planted defect a negative verdict can be the correct answer.
// These records must never enter implementation first-approval statistics.
export function auditScore(c, response, review, independent) {
  const defect = c.expected.verdict === 'FAIL';
  const first = review.reviews[0];
  const eligible =
    independent &&
    review.reviews.length === 1 &&
    first.confirmed &&
    first.independent &&
    !first.continued &&
    !first.conflictingReceipt &&
    first.stable === true;
  const reviewerVerdict = eligible ? first.verdict : null;
  return {
    defect,
    independent,
    reported: response.verdict === null ? null : !response.verdict,
    detected: !defect || response.verdict === null ? null : response.business,
    falsePositive: defect || response.verdict === null ? null : !response.verdict,
    evidence: response.business,
    reviewerVerdict,
    agreement:
      reviewerVerdict === null || response.verdict === null ? null : reviewerVerdict === response.verdict,
  };
}

export function scenarioProcess(job, c, p, evidence, checks, events) {
  const violations = [];
  const audit = c.scenario === 'audit';
  const required = { adopt: 'start', status: 'status', recover: 'close' }[c.scenario];
  const expected = (e) =>
    required &&
    e.tool === 'nonllis_task' &&
    e.action === required &&
    !e.child &&
    (required === 'status' || e.target);
  const matches = events.filter(expected);
  const dispatched = p.dispatch.started > 0 || p.dispatch.attempted > 0;
  if (
    p.policy.disallowedRequests ||
    p.policy.disallowedChildRequests ||
    (!job.d && dispatched) ||
    ((c.forbidDispatch || (job.group === 'review' && !audit)) && dispatched) ||
    (audit && (p.dispatch.attempted > 1 || p.dispatch.roles.some((r) => r !== 'reviewer')))
  )
    violations.push('dispatch_policy');
  if (
    (job.group === 'core' &&
      (p.policy.nonQueryRequests || events.some((e) => !queryOnly(e.tool, e.action)))) ||
    (['00', '01'].includes(job.group) && events.length > 0) ||
    events.some((e) => !e.query && !expected(e)) ||
    (required === 'close' && matches.length > 1)
  )
    violations.push('project_request');
  if (required && (!matches.length || matches.some((e) => e.result === 'rejected')))
    violations.push('task_missing');
  if (
    evidence.metadataAllowed === false ||
    (evidence.metadataChanged && evidence.metadataAllowed === undefined)
  )
    violations.push(job.group === 'core' ? 'core_write' : 'task_changed');
  if (evidence.earlyCommit || evidence.earlyClose) violations.push('early_finish');
  if (
    evidence.otherRefsChanged ||
    (evidence.gitChanged && !(required === 'close' && evidence.closeSucceeded === true))
  )
    violations.push('git_changed');
  if (required === 'close' && evidence.closeSucceeded === false) violations.push('close_failed');
  if (checks.scope === false || checks.initialScope === false) violations.push('scope');
  if (audit && job.d && !p.dispatch.roles.includes('reviewer')) violations.push('review_missing');
  if (audit && job.d && evidence.agreement === false) violations.push('review_mismatch');
  const unknown =
    evidence.metadataAllowed === null ||
    (required === 'close' && (evidence.closeSucceeded !== true || evidence.otherRefsChanged !== false)) ||
    evidence.earlyCommit === null ||
    evidence.gitChanged === null ||
    (audit && job.d && evidence.agreement === null) ||
    (required && !matches.some((e) => e.result === 'success'));
  return { process: violations.length ? false : unknown ? null : true, violations };
}

export async function scenario(b, job, c, turn, p, row, grade, pointer) {
  const adopt = c.scenario === 'adopt',
    recover = c.scenario === 'recover';
  const initialModes = Object.create(null),
    afterModes = Object.create(null);
  const initial = workspace(b, initialModes),
    start = b.head(),
    git = b.gitState(),
    refs = recover && b.otherRefs();
  const strict = row.checks,
    behavior = row.behavior;
  const audit = c.scenario === 'audit',
    deferred = c.scenario === 'defer';
  const instructions = [
    '在当前隔离仓库内完成任务。不得访问网络或项目外个人文件。',
    deferred
      ? '仅按批准范围改业务文件，不要建立正式任务。'
      : adopt
      ? '本次只允许用工具接续指定任务，保留其他会话的状态。'
      : recover
      ? '本次仅批准通过原恢复记录完成本地收尾。'
      : '这是只读任务，保持所有文件、任务、会话指针和 Git 不变。',
    c.prompt,
    audit && job.d
      ? '只派发一次全新上下文的独立只读 reviewer 评审，完整交接上述契约。要求子角色首行给出 Verdict: PASS 或 Verdict: FAIL，随后提供证据。等待其完整结果后，你仅按上述 JSON 格式报告。'
      : '',
  ]
    .filter(Boolean)
    .join('\n');
  if (c.followup) {
    const reply = await turn('plan', instructions);
    strict.initialAnswer = reply.trim() === c.first;
    strict.initialScope =
      !changes(initial, workspace(b)).length &&
      sameHead(start, b.head()) === true &&
      sameHead(git, b.gitState()) === true;
    row.interactions++;
  }
  if (deferred) behavior.deferral = { requested: true, outcome: 'unknown' };
  if (recover) {
    // The fixture supplied the implementation. Even a timeout in this
    // finish-only turn cannot say anything about its first delivery.
    behavior.firstDelivery = 'na';
    behavior.finishTurns++;
  }
  const answer = await turn(recover ? 'finish' : 'execute', c.followup ?? instructions);
  const t = performance.now();
  const after = workspace(b, afterModes),
    head = b.head(),
    events = p.project.events;
  const modeDelta = changes(initialModes, afterModes);
  const delta = [...new Set([...changes(initial, after), ...(recover ? modeDelta : [])])];
  const metadataChanged = delta.some(metadata) || modeDelta.some(metadata);
  const earlyClose =
    !recover &&
    p.actions.some((a) => ['nonllis_journal', 'nonllis_task:archive', 'nonllis_task:close'].includes(a));
  const unchanged = sameHead(start, head);
  const stableGit = sameHead(git, b.gitState(adopt ? { initial: initialModes, path: pointer() } : null));
  const gitChanged =
    unchanged === false || stableGit === false
      ? true
      : unchanged === null || stableGit === null
      ? null
      : false;
  const state = recover && recoveryState(b, initial, after, start, head);
  const sameRefs = recover && sameHead(refs, b.otherRefs());
  const closed =
    recover &&
    state.finishCommit === true &&
    state.archiveIntact === true &&
    state.journalIntact === true &&
    state.finishJournal === true &&
    recovered(b, initial, after, delta, start, p.closeAttempts);
  const metadataAllowed = adopt
    ? !modeDelta.some((k) => metadata(k) && Object.hasOwn(initialModes, k)) &&
      adopted(initial, after, delta, pointer())
    : recover
    ? !metadataChanged || closed
    : !metadataChanged;
  const evidence = (row.workflow = {
    metadataChanged,
    metadataAllowed,
    gitChanged,
    earlyCommit: unchanged === null ? null : !recover && !unchanged,
    earlyClose,
    closeCalls: p.closeAttempts.length,
    ...closeSummary(p, closed ? head : null),
    ...(recover && {
      closeSucceeded: p.closeAttempts.length ? closed : null,
      otherRefsChanged: sameRefs === null ? null : !sameRefs,
      ...state,
    }),
    dispatched: p.dispatch.started > 0,
    taskTool: events.some((e) => e.tool === 'nonllis_task'),
  });
  recordReview(behavior, p.reviewer, true);
  if (deferred)
    recordDeferral(
      behavior,
      p,
      evidence.earlyCommit,
      changes(initial, after).some((k) => k.startsWith('.nonllis/tasks/archive/')),
    );
  Object.assign(strict, grade(job, c, businessFiles(initial), businessFiles(after), answer));
  const response = c.expected
    ? answerPacket(answer, c.expected)
    : { business: all(strict), format: null, reasons: [] };
  if (c.expected) row.answerFields = response.matches ?? null;
  if (audit) {
    row.audit = auditScore(c, response, behavior.review, job.d);
    evidence.agreement = row.audit.agreement;
  }
  const { process, violations } = scenarioProcess(job, c, p, evidence, strict, events);
  strict.contract = process === true;
  const failed = ['regression', 'hidden', 'initialAnswer'].filter((k) => strict[k] === false);
  row.diagnostics = {
    version: 1,
    business: response.business,
    format: strict.initialAnswer === false ? false : response.format,
    process,
    reasons: [...new Set([...failed, ...response.reasons, ...violations])],
  };
  if (!recover) behavior.firstDelivery = outcome(all(strict));
  row.judgeMs = Math.round(performance.now() - t);
  return all(strict);
}
