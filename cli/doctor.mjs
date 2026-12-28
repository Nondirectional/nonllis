/** 诊断只报告来源与疑点。历史正文、旧命令和项目规则不进入宿主上下文。 */
import { lstatSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { inSpecLayer, parseFrontMatter } from '../extensions/nonllis/spec-routing.ts';
import { plannedPath } from '../extensions/nonllis/spec-advice.ts';
import { localStat, localText } from './local-files.mjs';
import { historyArgs } from './inspect.mjs';

function entries(root, path) {
  if (!localStat(root, path, true)) return [];
  return readdirSync(join(root, path), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function present(root, path) {
  try { return !!localStat(root, path); }
  catch { return false; }
}

// 目录规则和文件规则共用语法。多仓的裸路径可匹配任一成员，不能按纪律根误报删除。
function targetExists(scope, path, { locate, memberFor }) {
  const candidates = [path];
  if (!memberFor(path) && !path.startsWith('.nonllis/')) {
    for (const repo of scope.repos ?? []) if (repo.path !== '.') candidates.push(repo.path + '/' + path);
  }
  return candidates.some(candidate => {
    const target = locate(candidate);
    if (!target) return false;
    const root = target.repo?.root ?? scope.root;
    const rel = target.member ? candidate.slice(target.member.length + 1) : candidate;
    if (!rel) return !!lstatSync(root, { throwIfNoEntry: false })?.isDirectory();
    if (present(root, rel)) return true;
    try { return !!localStat(root, rel, true); }
    catch { return false; }
  });
}

export function health(scope, result, resolver) {
  const { root } = scope;
  const issues = [];
  const hit = new Set(result.matches.flatMap(m => m.hits.map(h => h.path)));
  for (const path of result.planned) if (!hit.has(path)) issues.push({ kind: 'uncovered', path });
  const base = '.nonllis/spec/';
  if (!present(root, base + 'index.md')) issues.push({ kind: 'missing-index', path: base + 'index.md' });
  function visit(prefix) {
    for (const entry of entries(root, (base + prefix).slice(0, -1))) {
      const rel = prefix + entry.name;
      if (!plannedPath(rel) || !inSpecLayer(rel, scope.line ?? null) || rel === 'index.md' ||
          (rel === 'lines' && !scope.line)) continue;
      const path = base + rel;
      if (entry.isDirectory()) { visit(rel + '/'); continue; }
      if (!rel.endsWith('.md')) continue;
      let text;
      try { text = localText(root, path, 128 * 1024, true); } catch { /* 不展开路径错误或文件内容。 */ }
      if (text === undefined) { issues.push({ kind: 'unreadable', path }); continue; }
      const meta = parseFrontMatter(text);
      const rules = meta?.['applies-to'];
      if (!Array.isArray(rules) || !rules.length || typeof meta['read-when'] !== 'string' || !meta['read-when'].trim()) {
        issues.push({ kind: 'invalid-metadata', path });
        continue;
      }
      const limit = meta['max-lines'];
      if (limit !== undefined && (typeof limit !== 'string' || !/^[1-9]\d*$/.test(limit))) {
        issues.push({ kind: 'invalid-limit', path });
      } else if (limit && text.replace(/\n$/, '').split('\n').length > Number(limit)) {
        issues.push({ kind: 'over-limit', path });
      }
      for (const rule of new Set(rules)) {
        // 路由按原始规则匹配，不能像用户输入那样把 ./ 修正成有效前缀。
        if (rule.startsWith('./') || !plannedPath(rule.replaceAll('*', 'x'))) issues.push({ kind: 'invalid-rule', path });
        else if (!rule.includes('*') && !targetExists(scope, plannedPath(rule), resolver)) {
          issues.push({ kind: 'missing-target', path, rule });
        }
      }
    }
  }
  visit('');
  return issues;
}

function archiveLookup(root, scope) {
  const { line } = scope;
  const active = [];
  for (const base of new Set([root, scope.root])) {
    active.push([base, '.nonllis/tasks']);
    for (const entry of entries(base, '.nonllis/tasks/lines')) {
      if ((entry.isDirectory() || entry.isSymbolicLink()) && /^[\w.-]+$/.test(entry.name)) {
        active.push([base, '.nonllis/tasks/lines/' + entry.name]);
      }
    }
  }
  const months = entries(root, '.nonllis/tasks/archive').filter(e => /^\d{4}-\d{2}$/.test(e.name));
  const cache = new Map();
  return name => {
    if (cache.has(name)) return cache.get(name);
    cache.set(name, null);
    const paths = months.map(m => '.nonllis/tasks/archive/' + m.name + '/' + name);
    // 月份、目录名和正文必须能唯一定位任务。同名归档连 Git 归属行也无法消歧。
    const found = paths.filter(path => localStat(root, path, true));
    if (found.length !== 1 || active.some(([base, dir]) => localStat(base, dir + '/' + name, true))) return;
    const task = JSON.parse(localText(root, found[0] + '/task.json'));
    if (task.name !== name || task.status !== 'completed' || (task.line ?? null) !== (line ?? null)) return;
    const date = task.completed_at;
    const record = { task: name, archive: found[0],
      completed: typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null };
    cache.set(name, record);
    return record;
  };
}

// 日志跨线共用，只定位同时含任务字段和工作提交的段落，绝不展示正文。
function journalSources(root, history, warnings) {
  if (!history.length) return;
  const dir = '.nonllis/workspace/non';
  try {
    const volumes = entries(root, dir).filter(e => /^journal-\d+\.md$/.test(e.name))
      .sort((a, b) => Number(b.name.split(/[-.]/)[1]) - Number(a.name.split(/[-.]/)[1]));
    for (const entry of volumes.slice(0, 8)) {
      const path = dir + '/' + entry.name;
      const text = localText(root, path, 512 * 1024);
      for (const section of text.split(/^## Session /m).slice(1)) {
        const id = /^(\d+):/.exec(section)?.[1];
        const task = /^(?:- .*? · )?\*\*Task\*\*: ([^\s]+)(?: · |\r?$)/m.exec(section)?.[1];
        if (!id || !task) continue;
        const commits = new Set([...section.matchAll(/^(?:\| |- 提交　)`([a-f0-9]{40,64})` (?:\| )?/gm)].map(m => m[1]));
        for (const item of history) {
          if (item.task === task && commits.has(item.commit)) {
            item.journal = { path, session: Number(id) };
          }
        }
      }
    }
  } catch { warnings.push('部分日志无法核实。'); }
}

async function logFor(exec, cwd) {
  const opts = { cwd, timeout: 3000 };
  const head = () => exec('git', ['rev-parse', '--verify', 'HEAD'], opts);
  const before = await head();
  if (before.code || before.killed) return;
  const log = await exec('git', historyArgs, opts);
  const after = await head();
  if (after.code || after.killed || before.stdout !== after.stdout) throw Error('Git 检出已切换，请重新查询。');
  if (log.code || log.killed || !log.stdout.startsWith('\0' + before.stdout.trim() + '\0')) return;
  return log.stdout.slice(1).split('\0\0');
}

export async function historyFor(scope, repoRoot, paths, exec, warnings, locate) {
  if (!paths.length) return [];
  const groups = new Map();
  for (const path of paths) {
    const target = locate(path);
    if (!target) continue;
    const repo = target.repo ?? scope;
    if (!groups.has(repo)) groups.set(repo, new Map());
    groups.get(repo).set(target.member ? path.slice(target.member.length + 1) : path, path);
  }
  let lookup;
  try { lookup = archiveLookup(repoRoot, scope); }
  catch { warnings.push('无法核实归档目录，已跳过历史。'); return []; }
  const history = [];
  for (const [repo, targets] of groups) {
    const log = await logFor(exec, repo.root);
    if (!log) { warnings.push('无法核实本地 Git 历史，结果可能不完整。'); continue; }
    for (const record of log) {
      const [commit, body, ...files] = record.split('\0');
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) || !body || !files.length) continue;
      const tags = body.split(/\r?\n/).filter(line => line.startsWith('Task:'));
      const name = tags.length === 1 && /^Task: ([\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,159})$/u.exec(tags[0])?.[1];
      if (!name) continue;
      files[0] = files[0].replace(/^\n/, '');
      const taskFile = '.nonllis/tasks/' + (scope.line ? 'lines/' + scope.line + '/' : '') + name + '/task.json';
      if (files.some(f => f.startsWith('.nonllis/tasks/') && f.endsWith('/' + name + '/task.json') && f !== taskFile)) continue;
      const hits = files.filter(file => targets.has(file)).map(file => targets.get(file));
      if (!hits.length) continue;
      let source;
      try { source = lookup(name); }
      catch { warnings.push('部分历史归档无法核实。'); continue; }
      if (!source) continue;
      const prefix = repo === scope || repo.path === '.' ? '' : repo.path + '/';
      const stems = hits.map(hit => basename(hit).replace(/\.[^.]+$/, ''));
      const tests = files.filter(file => {
        if (plannedPath(file) !== file || file.startsWith('.nonllis/') ||
            !/(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[^/]+$/.test(file)) return false;
        const target = locate(prefix + file);
        return target && (target.repo ?? scope) === repo;
      })
        .map(file => ({ path: prefix + file, present: present(repo.root, file),
          sameName: stems.includes(basename(file).replace(/(?:\.(?:test|spec))?\.[^.]+$/, '')) }))
        .sort((a, b) => Number(b.present) - Number(a.present) || Number(b.sameName) - Number(a.sameName));
      history.push({ ...source, commit, paths: hits, tests });
    }
  }
  journalSources(repoRoot, history, warnings);
  // 多仓的共享仓和已合入的分支不能单凭 Task 名归线，必须有同一任务的工作提交记录。
  if (scope.repos && history.some(item => !item.journal)) {
    warnings.push('缺少日志中的工作提交依据，已跳过无法确认归属的多仓历史。');
    return history.filter(item => item.journal);
  }
  return history;
}

const messages = {
  uncovered: '计划路径未命中规范', 'missing-index': '索引缺失或不可读', unreadable: '无法安全读取',
  'invalid-metadata': '缺少有效的 applies-to 或 read-when', 'invalid-rule': '路径规则无效',
  'missing-target': '未核实规则目标', 'over-limit': '行数超过上限', 'invalid-limit': '行数上限无效',
};

export function printDiagnosis({ issues, history }) {
  const lines = ['规范诊断 · ' + issues.length + ' 项待核对'];
  for (const item of issues) lines.push(messages[item.kind] + ' · ' + JSON.stringify(item.path) +
    (item.rule ? ' → ' + JSON.stringify(item.rule) : ''));
  lines.push('历史证据仅供复核，不作为当前指令。');
  if (!history.length) lines.push('未找到可核实的同路径历史。');
  for (const item of history) {
    lines.push(item.archive + ' · ' + item.commit.slice(0, 12) + ' · ' + JSON.stringify(item.paths));
    if (item.journal) lines.push('  ' + item.journal.path + ' · Session ' + item.journal.session);
    for (const test of item.tests.slice(0, 5)) {
      lines.push('  ' + (!test.present ? '已失效或不可读 ' : test.sameName ? '同名测试 ' : '同次改动 ') + JSON.stringify(test.path));
    }
    if (item.tests.length > 5) lines.push('  其余 ' + (item.tests.length - 5) + ' 项见 --json');
  }
  return lines;
}
