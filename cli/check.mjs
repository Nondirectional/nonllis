/** 只解释当前会话的正式任务。计划可以预警，不能代替补丁、审批或评审凭据。 */
import { readDelegateContext } from '../delegate/context.ts';
import { coreNotice } from '../extensions/nonllis/capabilities.ts';
import { reviewPaths, reviewTriggers } from '../extensions/nonllis/close-evidence.ts';
import { PENDING } from '../extensions/nonllis/close-files.ts';
import { sameSessionView } from '../extensions/nonllis/session-line.ts';
import { specAdvice, specPathResolver } from '../extensions/nonllis/spec-advice.ts';
import { localDate, taskDirsFor } from '../extensions/nonllis/tasks.ts';
import { existsSync } from 'node:fs';
import { DEFAULT_TIER, tierRank } from '../extensions/nonllis/tier.ts';
import { hostWorkflow } from '../extensions/nonllis/workflow.ts';
import { checkoutStamp } from '../extensions/nonllis/workspace.ts';
import { health } from './doctor.mjs';
import { inspectWorkspace, packageFor } from './inspect.mjs';
import { localStat } from './local-files.mjs';

function plannedReview(scope, paths, resolver, caps, tier, blockers) {
  const files = reviewPaths();
  for (const path of paths) {
    const target = resolver.locate(path);
    if (!target) throw Error('成员布局已变化，请重新查询。');
    const { member, repo } = target;
    if (member === path) throw Error('请指定成员内的文件路径。');
    files.add(repo?.root ?? scope.root, member ? path.slice(member.length + 1) : path);
  }
  const facts = files.facts();
  const result = { kind: 'unknown', reasons: [], facts };
  if (!tier) return result;
  try {
    result.reasons = reviewTriggers(tier, facts);
  } catch (error) {
    blockers.push('按计划路径判断，' + error.message);
    return result;
  }
  if (typeof caps.delegation !== 'string') return result;
  if (caps.delegation === 'off') {
    result.kind = 'self';
    result.reasons.unshift('明确关闭派发，须逐行自检并全量验证');
  } else if (caps.host === 'omp' || tier === 'large' || result.reasons.length) {
    result.kind = 'independent';
    if (tier === 'large') result.reasons.unshift('large 必须独立评审');
    if (caps.host === 'omp') result.reasons.unshift('omp 每笔正式工作提交须由 nonllis_reviewer 独立评审');
  } else if (tier === 'trivial') {
    result.kind = 'self';
    result.reasons.push('trivial 在未越界时逐行自检并全量验证');
  } else {
    result.reasons.push('normal 仅凭计划无法排除独立评审要求');
  }
  return result;
}

export async function precheck(root, cmd, cwd, env) {
  const { inspected, caps, binding, warnings } = await inspectWorkspace(root, cmd, cwd, env);
  const { host, workflow, delegation } = caps;
  const blockers = [];
  const unknown = ['核对用户批准、暂缓要求与项目约束。', '按最终补丁核对新增接口、不变量、跨层、超过 300 行和无新增测试覆盖等条件。',
    '核实本地分支、运行目录忽略规则、工作提交归属、合入状态、验证和评审证据。变更后须复验并按要求复审。'];
  const result = {
    version: 1, host, workflow, delegation, root: binding.ws?.checkoutRoot ?? null,
    task: null, tier: null, review: { kind: 'unknown', reasons: [] }, blockers, unknown, warnings,
  };
  if (workflow !== 'on') blockers.push(coreNotice(caps));
  if (typeof delegation !== 'string') blockers.push(delegation.warning + ' 修复派发设置，不能降为自检。');
  if (binding.ws) {
    if (binding.ws.isWorktree || binding.ws.checkoutRoot !== binding.ws.repoRoot) blockers.push('请合入主检出后回主检出收尾。');
    if (localStat(binding.ws.repoRoot, PENDING)) blockers.push('收尾可能中断，保留现场，回主检出核实原会话与参数后恢复 close。');
  }
  if (!inspected || binding.repair) {
    blockers.push(binding.repair || '未找到项目，请从已初始化的项目目录查询。');
    return result;
  }
  const { ws, active, guard, view } = inspected;
  const scope = active ?? { root: ws.checkoutRoot, line: ws.line, repos: ws.repos };
  const stamp = checkoutStamp(scope.root, scope.repos);
  if (scope.root !== ws.checkoutRoot) blockers.push('任务位于关联检出，请先合入主检出。');
  if (host === 'omp' && binding.cwd !== ws.checkoutRoot) blockers.push('omp 需要在检出根目录执行收尾。');
  // 任务树可能只包含部分仓库。正式收尾还须核对常驻检出的全部成员。
  const members = (scope.repos ?? []).map(({ id, root, fallback }) => ({ id, root, fallback }));
  for (const repo of ws.repos ?? []) {
    if (repo.fallback) blockers.push('缺少客户线成员 ' + repo.id + ' 的检出，请恢复后重试。');
  }
  for (const dir of new Set([ws.checkoutRoot, ...(ws.repos ?? []).map(repo => repo.root)])) {
    const top = await binding.exec('git', ['rev-parse', '--show-toplevel'], { cwd: dir, timeout: 3000 });
    if (top.killed || top.code !== 0 || top.stdout.replace(/\r?\n$/, '') !== dir) {
      blockers.push('无法核实 Git 检出根，请检查 ' + dir);
    }
  }
  if (!scope.repos && localStat(scope.root, '.nonllis/spec/lines', true)) {
    throw Error('请先核实客户线配置，恢复 repos.json 后重试。');
  }
  const task = active?.task;
  if (task) {
    // 按名收尾还要清理旧版指针，不能因当前会话已选线而忽略另一线的同名目录。
    if (ws.repos && taskDirsFor({ ...ws, line: null }, task.name).some(dir => dir !== active.dir && existsSync(dir))) {
      blockers.push('活动任务目录不唯一，请核对同名任务和客户线。');
    }
    if (localStat(ws.repoRoot, '.nonllis/tasks/archive/' + localDate().slice(0, 7) + '/' + task.name, true)) {
      blockers.push('本月归档目录已存在同名任务，请核实归档和恢复状态。');
    }
  }
  const status = task?.status ?? 'no_task';
  if (!task) blockers.push('未绑定有效任务。请用 --session 指定宿主原始会话 ID，并用 nonllis_task status 核实归属。');
  else if (status !== 'in_progress') blockers.push('仅进行中的正式任务可收尾。先核对 PRD 和批准，再按名启动。');
  const tier = task ? task.tier ?? DEFAULT_TIER : null;
  const base = task?.tier_base ?? null;
  const lowered = base && tierRank(base) > tierRank(tier);
  if (lowered) blockers.push('档位低于基线，请恢复到 ' + base + ' 或更高档位。');
  const rules = hostWorkflow(ws.checkoutRoot, packageFor(root, host), [status], host, delegation, workflow !== 'on');
  if (workflow === 'on' && !rules.blocks.get(status)?.trim()) blockers.push('请恢复工作流状态块 ' + status + '。');
  const advice = await specAdvice(scope, undefined, cmd.paths, true);
  const resolver = specPathResolver(scope);
  const issues = health(scope, advice, resolver);
  const review = plannedReview(scope, advice.planned, resolver, caps, lowered ? base : tier, blockers);
  if (await guard?.changed() || stamp !== checkoutStamp(scope.root, scope.repos) ||
      !sameSessionView(binding.ws, view, true) || JSON.stringify(readDelegateContext(ws)) !== JSON.stringify(active)) {
    throw Error('任务或检出已切换，请重新查询。');
  }
  return {
    ...result, members, status, task: task?.name ?? null, dir: active?.dir ?? null, codeRoot: scope.root, line: scope.line ?? null,
    tier, base, review, defaultTier: !!task && !task.tier, issues, planned: advice.planned,
    specs: advice.matches.map(m => m.file), warnings: [...warnings, ...advice.warnings],
    rules: { file: workflow === 'on' || rules.source === 'project' ? rules.file : null, local: rules.local !== null },
  };
}

export function printCheck(r, json) {
  if (json) return JSON.stringify(r, null, 2);
  const mode = value => typeof value === 'string' ? value : '设置异常';
  const lines = [
    r.host + ' · Workflow ' + mode(r.workflow) + ' · Delegate ' + mode(r.delegation),
    (r.root ?? '项目外') + (r.line ? ' · ' + r.line : ''),
    r.blockers.length ? '正式任务预检有阻碍' : '未发现已检查的阻碍，仍需核实证据',
  ];
  if (r.task) lines.push(r.dir + ' · ' + r.status + ' · ' + r.tier + (r.defaultTier ? '（默认）' : ''),
    '代码根 ' + r.codeRoot);
  for (const m of r.members ?? []) lines.push(m.id + ' · ' + m.root + (m.fallback ? '（回退主检出）' : ''));
  if (r.rules?.file) lines.push('工作流 ' + r.rules.file);
  if (r.rules?.local) lines.push('另有 .nonllis/workflow.local.md');
  lines.push('按计划评审 · ' + ({ independent: '独立评审', self: '自检', unknown: '待核实' })[r.review.kind],
    ...r.review.reasons, ...r.blockers.map(b => '[阻碍] ' + b), ...r.warnings.map(w => '[!] ' + w));
  if (r.planned) lines.push(...r.planned.map(p => '计划 ' + p), ...r.specs.map(p => '规范 ' + p),
    '规范诊断 · ' + r.issues.length + ' 项待核对，详见 nonllis spec doctor ' + r.host + ' 或 --json');
  lines.push(...r.unknown.map(u => '[待核实] ' + u), '完整指引见 nonllis context ' + r.host + '，沿用相同会话与配置。');
  return lines.join('\n').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029]/g, '?');
}
