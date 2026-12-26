import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { loadReposConfig } from '../extensions/nonllis/repos-config.ts';
import { checkedPath } from '../extensions/nonllis/close-files.ts';
import { renderDelegateContext } from '../delegate/context.ts';
import { git, paths as draftPaths } from './draft.mjs';
import { dispatchPolicy, roleGuidelines } from '../delegate/guidance.ts';

export const guidance = [
  'Delegation: on. 以下分工只适用于本检出内的规划或实施任务，无活动任务时自行调查。', ...roleGuidelines('nonllis_'), dispatchPolicy,
  '用原生 task 单项派发，等待结果。nonllis_reviewer 只按 /nonllis-finish 派发。其余角色的 task 写目标，solutionSpace 填 JSON 字符串，含 acceptance 验收说明和 read 绝对文件名数组。仅获批 nonllis_worker 加 approvedTask 当前任务目录名和 write 绝对文件名数组。只给必要文件，主会话负责验证和检查 diff。模型遵循项目和宿主配置。',
].join('\n');

// omp advertises every installed agent in the task description, even when
// the managed dispatch policy disallows it. Leave unrelated entries intact.
export function visibleRoster(payload, mode) {
  if (mode === 'on' || !Array.isArray(payload?.tools)) return;
  const tools = payload.tools.map(tool => {
    const spec = tool.function ?? tool;
    if (spec.name !== 'task' || typeof spec.description !== 'string') return tool;
    const description = spec.description.split('\n').filter(line => {
      const match = /^- `nonllis_(researcher|planner|oracle|worker|reviewer)`/.exec(line);
      return !match || (match[1] === 'reviewer' && mode === 'review');
    }).join('\n');
    return tool.function ? { ...tool, function: { ...spec, description } } : { ...tool, description };
  });
  return { ...payload, tools };
}

export function allowedFile(path, write = false) {
  // Native tools interpret range suffixes, hashline headers and URL selectors.
  if (typeof path !== 'string' || !path.isWellFormed() || /[^\S ]/u.test(path) || /[:#?*\[\]\\\x00-\x1f]/.test(path) || path.trim() !== path ||
      realpathSync(dirname(path)) !== dirname(path)) return false;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  return stat ? stat.isFile() && stat.nlink === 1 && realpathSync(path) === path : write;
}

// A shared member may be the discipline root itself. Resolve the most
// specific owner before granting access through any enclosing member.
function memberAccess(info) {
  const under = (file, root) => file.startsWith(root + sep);
  if (!info.repos) return file => under(file, info.root);
  const manifest = loadReposConfig(info.root);
  if (!manifest.ok) throw Error('Cannot verify dispatch members');
  const { root, repos, lines } = manifest.config;
  const container = lines && resolve(info.root, lines.dir);
  const owners = info.repos.map(repo => {
    const main = repos.find(r => r.id === repo.id);
    if (!main) throw Error('Unknown member');
    const original = resolve(info.root, root, main.path);
    const line = info.line && lines?.repos.find(r => r.id === repo.id);
    const selected = line ? resolve(container, info.line, line.path) : original;
    if (!info.worktreePath && !repo.fallback && repo.root !== selected) throw Error('Unverified member location');
    return { ...repo, original, line };
  });
  return file => {
    const matching = owners.filter(r => under(file, r.root));
    if (!matching.length || matching.some(r => r.fallback)) return false;
    if (info.worktreePath) return true; // taskTreeRepos already checked ownership and line
    if (container && under(file, container)) return matching.some(r => r.line);
    return !owners.some(r => r.original !== r.root && under(file, r.original));
  };
}

// Selective review and commit operate on this checkout only. Check both Git
// ownership and visibility before dispatch and before each child operation.
export async function verifyTargets(binding, write) {
  if (!write?.length) return;
  const cwd = binding.ws.checkoutRoot;
  const files = write.map(path => relative(cwd, path));
  const dirs = new Set(write.map(dirname));
  for (const dir of dirs) {
    const top = await git(binding, '-C', dir, 'rev-parse', '--show-toplevel');
    if (top.trimEnd() !== cwd) throw Error('Worker files must belong to the selective commit checkout');
  }
  const flags = await git(binding, 'ls-files', '-v', '-z', '--', ...files);
  if (flags.split('\0').some(row => row && !row.startsWith('H '))) throw Error('Unverified worker index flags');
  const result = await binding.exec('git', ['check-ignore', '--', ...files], { cwd, timeout: 3000 });
  if (result.code !== 1 || result.killed || result.truncated) throw Error('Ignored or unverified worker path');
}

export function handoff(info, item) {
  const worker = item.agent === 'nonllis_worker';
  const paths = renderDelegateContext(info);
  if (!paths.startsWith('Active task:')) throw Error(paths);
  const scope = JSON.parse(item.solutionSpace);
  const { read, write = [], acceptance } = scope;
  if (!item.task?.trim() || !Array.isArray(read) || !Array.isArray(write) ||
      typeof acceptance !== 'string' || !acceptance.trim() ||
      (worker ? info.task.status !== 'in_progress' || scope.approvedTask !== info.task.name || !write.length : write.length)) {
    throw Error('Require goal, acceptance, read list and approved worker scope');
  }
  const withinMember = memberAccess(info);
  const roots = (info.repos ?? [info]).map(repo => repo.root).sort((a, b) => b.length - a.length);
  function check(path, writable) {
    if (typeof path !== 'string' || !withinMember(path) || !allowedFile(path, writable)) {
      throw Error('Unsafe or out-of-scope dispatch path');
    }
    const rel = relative(info.root, path).split(sep).join('/');
    if (writable) draftPaths([{ path: rel }]);
    if (checkedPath(info.root, rel) !== path || rel.split('/').some(part => /^\.(git|nonllis|omp|pi|codex|agents)$/i.test(part))) {
      throw Error('Protected dispatch path');
    }
    // Worktrees can be provisioned outside the line container. Never grant
    // access to a nested checkout through an enclosing shared member.
    const owner = roots.find(root => path.startsWith(root + sep));
    for (let dir = dirname(path); dir !== owner; dir = dirname(dir)) {
      if (dir === dirname(dir) || ['.git', '.nonllis'].some(marker => lstatSync(join(dir, marker), { throwIfNoEntry: false }))) {
        throw Error('Unverified nested checkout');
      }
    }
  }
  function checkScope() {
    for (const path of read) check(path, false);
    for (const path of write) check(path, true);
  }
  checkScope();
  const ticket = 'nonllis-' + randomUUID();
  const files = [...read, ...write, join(info.root, '.nonllis/spec/index.md'), join(info.dir, 'prd.md'), join(info.dir, 'design.md')];
  const brief = [ticket, paths, 'Only this assignment. No further delegation.', item.task,
    JSON.stringify({ read, write, acceptance })].join('\n');
  return { ticket, root: info.root, files, write, brief, name: item.agent, checkScope };
}
