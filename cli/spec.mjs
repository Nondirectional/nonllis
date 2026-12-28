/** 按同一宿主解析客户线和会话归属。未选会话时只在当前检出匹配显式计划。 */
import { readDelegateContext } from '../delegate/context.ts';
import { sameSessionView } from '../extensions/nonllis/session-line.ts';
import { specAdvice, specPathResolver } from '../extensions/nonllis/spec-advice.ts';
import { checkoutStamp } from '../extensions/nonllis/workspace.ts';
import { health, historyFor, printDiagnosis } from './doctor.mjs';
import { localStat } from './local-files.mjs';
import { inspectWorkspace } from './inspect.mjs';

export async function matchSpecs(root, cmd, cwd, env) {
  const { inspected, binding, warnings } = await inspectWorkspace(root, cmd, cwd, env);
  if (!inspected || binding.repair) throw Error('请先确认 nonllis 项目、客户线和会话状态。');
  const { ws, active } = inspected;
  if (cmd.session && !active) throw Error('未找到此会话的活动任务，请核对宿主和会话 ID。');
  const scope = cmd.session ? active : { root: ws.checkoutRoot, line: ws.line, repos: ws.repos };
  const doctor = cmd.kind === 'specDoctor';
  const stamp = doctor && checkoutStamp(scope.root, scope.repos);
  if (doctor && !scope.repos && localStat(scope.root, '.nonllis/spec/lines', true)) {
    throw Error('请先核实客户线配置，恢复 repos.json 后重试。');
  }
  const result = await specAdvice(scope, cmd.session && !doctor ? binding.exec : undefined, cmd.paths, true);
  const resolver = doctor && specPathResolver(scope);
  const diagnosis = doctor ? {
    issues: health(scope, result, resolver),
    history: await historyFor(scope, ws.repoRoot, result.planned, binding.exec, warnings, resolver.locate),
  } : undefined;
  if (await inspected.guard?.changed() || (doctor && stamp !== checkoutStamp(scope.root, scope.repos)) ||
      !sameSessionView(binding.ws, inspected.view, true) ||
      (cmd.session && JSON.stringify(readDelegateContext(ws)) !== JSON.stringify(active))) {
    throw Error('任务或检出已切换，请重新查询。');
  }
  return {
    version: 1, host: cmd.host, root: scope.root, line: scope.line ?? null, task: scope.task?.name ?? null,
    ...diagnosis, planned: result.planned, matches: result.matches, warnings: [...warnings, ...result.warnings],
  };
}

export function printMatches(result, json) {
  if (json) return JSON.stringify(result, null, 2);
  const lines = [result.root + ' · ' + (result.task ?? '显式路径') + (result.line ? ' · ' + result.line : ''),
    ...result.warnings.map(w => '[!] ' + w)];
  const source = { planned: '计划', changed: '改动', both: '计划及改动' };
  const kind = { exact: '精确', directory: '目录', glob: '通配' };
  if (!result.matches.length && (!result.issues || result.planned.length)) lines.push('未命中规范，请核对 .nonllis/spec/index.md。');
  for (const { file, hits } of result.matches) {
    lines.push(file);
    for (const hit of hits) {
      const via = hit.memberPath ? '（成员内 ' + JSON.stringify(hit.memberPath) + '）' : '';
      lines.push('  ' + source[hit.source] + ' ' + JSON.stringify(hit.path) + via +
        ' → ' + kind[hit.kind] + ' ' + JSON.stringify(hit.rule));
    }
  }
  if (result.issues) lines.push(...printDiagnosis(result));
  return lines.join('\n').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029]/g, '?');
}
