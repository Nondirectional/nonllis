/** 只读预览使用独立宿主绑定。不能写轮次凭据，也不能沿用另一窗口的镜像。 */
import { randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bind as codexBind, makeExec, sessionKey } from '../codex/session.ts';
import { inspectionGuard, readDelegateContext } from '../delegate/context.ts';
import { delegateMode, ompSetting, workflowMode } from '../delegate/toggle.ts';
import { readMetadataText } from '../extensions/nonllis/atomic.ts';
import { checkedPath } from '../extensions/nonllis/close-files.ts';
import { isCodexSessionKey, readSessionPointer } from '../extensions/nonllis/pointers.ts';
import { WORKTREES_SUBDIR } from '../extensions/nonllis/provision.ts';
import { findRoot } from '../extensions/nonllis/runtime.ts';
import { sessionView } from '../extensions/nonllis/session-line.ts';
import { checkoutLocationMatches, isValidLineName, projectWorktrees, resolvePolyWorkspace,
  resolveWorkspace, sanitizeSessionKey } from '../extensions/nonllis/workspace.ts';
import { bind as ompBind, identity as ompIdentity } from '../omp/session.ts';
import { ompHome } from './home.ts';

// 不接收用户路径或修订参数。NUL 分隔能区分带换行的文件名和提交正文。
export const historyArgs = Object.freeze(['log', '-128', '--no-notes', '--no-show-signature', '--no-color',
  '--no-decorate', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', '--format=%x00%H%x00%B', 'HEAD', '--']);

// 多仓和关联工作树可能有各自的过滤器。预览只允许当前渲染器用到的只读查询，
// 禁止刷新索引、递归启动子模块内的 Git、执行监视器或调用外部内容转换。
export function inspectionExec(cwd, warnings = []) {
  // GIT_CONFIG 只影响 config 子命令，会让枚举到的过滤器与 status 实际采用的配置不一致。
  // trace2 的文件目标还可能来自系统和全局配置，须用环境值显式关闭。
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_(CONFIG$|TRACE|(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$)/i.test(name)));
  const run = makeExec(cwd, {
    ...env, GIT_TRACE2: '0', GIT_TRACE2_PERF: '0', GIT_TRACE2_EVENT: '0',
    // 部分克隆会因 diff 自动取对象。旧 Git 可能忽略 NO_LAZY_FETCH，同时拒绝全部传输协议。
    GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0',
  });
  return async (command, args, opts) => {
    const [name, op] = args;
    const flags = ['--no-optional-locks', '-c', 'core.fsmonitor=false'];
    if (command !== 'git') throw Error('Unexpected command during inspection');
    const history = name === 'log' && args.length === historyArgs.length && historyArgs.every((a, i) => args[i] === a);
    if (history || ['status', 'ls-files', 'diff'].includes(name)) {
      // 仅仅读取分离索引也会刷新 sharedindex 的时间戳。不能通过读取索引本身判断是否启用。
      const location = await run('git', [...flags, 'rev-parse', '--absolute-git-dir', '--show-toplevel'], opts);
      if (location.killed || location.code !== 0) return location;
      const [gitDir, top, extra] = location.stdout.replace(/\r?\n$/, '').split(/\r?\n/);
      if (!gitDir || !top || extra !== undefined || resolve(top) !== resolve(opts?.cwd ?? cwd)) {
        return { code: 1, stdout: '', stderr: 'Git checkout changed or unverified.' };
      }
      if (readdirSync(gitDir).some(file => /^sharedindex\.[0-9a-f]+$/i.test(file))) {
        const reason = '检测到分离索引文件，跳过索引和差异查询。脏文件数不可用，规范命中可能不完整。';
        if (!warnings.includes(reason)) warnings.push(reason);
        return { code: 1, stdout: '', stderr: reason };
      }
    }
    if (name === 'status' && op === '--porcelain' && args.slice(2).every(a => a === '--untracked-files=all' || a === '-z')) {
      const filters = await run('git', [...flags, 'config', '-z', '--name-only', '--list'], opts);
      if (filters.killed || filters.code !== 0) {
        throw Error('Cannot verify Git filters');
      }
      for (const key of new Set(filters.stdout.split('\0').filter(Boolean))) {
        if (!/^filter\.[\s\S]*\.(clean|process|required)$/.test(key)) continue;
        if (!/^filter\.[\w./-]+\.(clean|process|required)$/.test(key)) throw Error('Invalid filter name');
        flags.push('-c', key + (key.endsWith('.required') ? '=false' : '='));
      }
      args = [...args, '--ignore-submodules=dirty'];
    } else if (name === 'diff' && op === '--name-only' && !args.at(-1).startsWith('-') &&
        (args.length === 3 || (args.length === 4 && args[2] === '-z'))) {
      args = [name, '--no-ext-diff', '--no-textconv', ...args.slice(1), '--'];
    } else if (!history && !(name === 'worktree' && op === 'list' ||
        ['rev-parse', 'for-each-ref', 'ls-files'].includes(name))) {
      throw Error('Unexpected command during inspection');
    }
    const result = await run('git', [...flags, ...args], opts);
    if (name === 'diff' && result.code) warnings.push('离线 Git 差异不可用，规范命中可能不完整。');
    return result;
  };
}

function regular(root, path) {
  const file = checkedPath(root, '.nonllis/' + path);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && stat.nlink !== 1) throw Error('Unexpected linked metadata: ' + path);
  return !!stat;
}

function capabilities(cmd, env) {
  const { host } = cmd;
  if (host !== 'omp') return { host, workflow: workflowMode(host, env), delegation: delegateMode(host, env) };
  try {
    const { agent } = ompHome(undefined, cmd.profile, env);
    return { host, workflow: ompSetting(agent, 'workflow').mode, delegation: ompSetting(agent, 'delegate').mode };
  } catch (error) {
    const warning = String(error);
    return { host, workflow: { warning }, delegation: { warning } };
  }
}

// CLI 可先构建，Codex 插件还可能单独重建。只从本包清单读取经校验的名字。
function codexLineKeys(pkg) {
  const file = checkedPath(pkg, 'dist/codex/plugins/nonllis/.mcp.json');
  const keys = JSON.parse(readMetadataText(file))?.mcpServers?.nonllis?.env_vars;
  if (!Array.isArray(keys) || keys[0] !== 'CODEX_HOME' || keys[1] !== 'NONLLIS_LINE' ||
      new Set(keys).size !== keys.length || keys.some(k => typeof k !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k))) {
    throw Error('Invalid Codex line environment configuration');
  }
  return keys.slice(1);
}

function inspectionKey(host, id, ctx) {
  if (host === 'omp') return ompIdentity(ctx).key;
  if (host === 'codex') return sessionKey(id);
  const key = sanitizeSessionKey(id);
  const folded = key.toLowerCase();
  if (key !== id || folded === 'default' || isCodexSessionKey(folded) || /^omp-[a-f0-9]{64}$/.test(folded)) {
    throw Error('Invalid Pi session');
  }
  return key;
}

// 宿主会在绑定阶段按目录和任务记录核实客户线。先查所有可能命中的路径，避免读取链接目标后才报错。
function checkTaskFiles(root, repoRoot, pointer) {
  const name = pointer.task;
  try {
    for (const base of new Set([root, repoRoot, resolve(repoRoot, pointer.checkout)])) {
      regular(base, 'tasks/' + name + '/task.json');
    }
    function candidates(rel, include) {
      const dir = checkedPath(root, '.nonllis/' + rel, true);
      if (!lstatSync(dir, { throwIfNoEntry: false })) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if ((!entry.isDirectory() && !entry.isSymbolicLink()) || !include(entry.name)) continue;
        regular(root, rel + '/' + entry.name + '/' + name + '/task.json');
      }
    }
    candidates('tasks/lines', isValidLineName);
    // 仅在中断收尾且任务已移入归档时，客户线绑定才可能读取旧卷。
    if (regular(root, 'RUNTIME/close-pending.json')) candidates('tasks/archive', () => true);
  } catch {
    throw Error('Verify task directory and document paths before inspection.');
  }
}

// 先于宿主绑定确认主检出和指针目标。完成态也必须受同一读取边界约束。
async function preflight(root, key, exec) {
  if (!checkoutLocationMatches(root)) throw Error('Invalid project checkout');
  const ws = await resolveWorkspace(exec, root, key);
  const { repoRoot } = ws;
  const roots = new Set([root, ...(await projectWorktrees(exec, ws)).map(entry => resolve(entry.path))]);
  if (!roots.has(repoRoot)) throw Error('Unverified main checkout');
  for (const name of ['repos.json', 'workflow.md', 'workflow.local.md']) regular(root, name);
  const rel = 'RUNTIME/sessions/' + key + '.json';
  const present = regular(repoRoot, rel);
  regular(repoRoot, 'RUNTIME/lines/' + key + '.json');
  const pointer = present ? readSessionPointer(repoRoot, key) : null;
  if (present && !pointer) throw Error('Invalid session pointer');
  if (pointer?.task) {
    const raw = JSON.parse(readMetadataText(join(repoRoot, '.nonllis', rel)));
    if ((raw.checkout !== undefined && raw.checkout !== pointer.checkout) ||
        !roots.has(resolve(repoRoot, pointer.checkout))) throw Error('Unregistered task checkout');
    if (raw.line != null && (typeof raw.line !== 'string' || !isValidLineName(raw.line))) throw Error('Invalid task line');
    checkTaskFiles(root, repoRoot, pointer);
    regular(repoRoot, 'repos.json');
    regular(repoRoot, 'worktree.json');
    regular(repoRoot, 'RUNTIME/' + WORKTREES_SUBDIR + '/' + pointer.task + '.json');
  }
  return { repoRoot, roots, pointer };
}

export async function inspectWorkspace(pkg, cmd, cwd = process.cwd(), env = process.env) {
  cwd = realpathSync(cwd);
  const { host } = cmd;
  const id = cmd.session ?? randomUUID();
  const warnings = [];
  const exec = inspectionExec(cwd, warnings);
  const root = findRoot(cwd);
  let caps = host === 'codex' ? undefined : capabilities(cmd, env);
  const ctx = { cwd, agent: { kind: 'main' }, sessionManager: { getSessionId: () => id } };
  const key = inspectionKey(host, id, ctx);
  const checked = root ? await preflight(root, key, exec) : null;
  let binding, inspected;
  if (host === 'omp') binding = await ompBind(ctx, exec, caps);
  else if (host === 'codex') {
    binding = await codexBind(cwd, key, env, { exec, lineKeys: codexLineKeys(pkg) });
    caps = { host, delegation: binding.delegation, workflow: binding.workflow };
  } else {
    const ws = root ? await resolvePolyWorkspace(exec, root, cwd, key, env) : null;
    if (ws) ws.sessionOnly = true;
    binding = { cwd, ws, exec };
  }
  const { ws } = binding;
  if ((ws?.checkoutRoot ?? null) !== root) throw Error('Workspace changed during preview');
  if (!ws) warnings.push('当前目录不在 nonllis 项目中。');
  else {
    if (ws.configError) throw Error('Invalid repos.json: ' + ws.configError);
    if (ws.lineWarning) throw Error('Invalid customer line. Check the configured environment variable.');
    if (ws.repoRoot !== checked?.repoRoot || ws.sessionKey !== key ||
        JSON.stringify(readSessionPointer(ws.repoRoot, key)) !== JSON.stringify(checked.pointer)) {
      throw Error('Workspace changed during preview');
    }
    ws.inspectionRoots = checked.roots;
    if (cmd.session && !checked.pointer) warnings.push('此会话没有任务指针，未采用共享镜像。');
    const view = sessionView(ws, undefined, true);
    if (view && !view.ok) {
      if (!binding.repair) throw Error(view.error);
      warnings.push(view.error);
    } else {
      const effective = view?.ws ?? ws;
      const active = readDelegateContext(effective);
      inspected = { ws: effective, active, view };
      if (active) {
        if ('warning' in active) throw Error(active.warning);
        inspected.guard = await inspectionGuard(effective, active, exec);
        if (inspected.guard.warning) throw Error(inspected.guard.warning);
        checkedPath(active.root, '.nonllis/spec', true);
      }
    }
  }
  return { binding, caps, ctx, warnings, inspected };
}

export function packageFor(root, host) {
  if (host === 'omp') return join(root, 'dist/omp/nonllis');
  if (host === 'codex') return join(root, 'dist/codex/plugins/nonllis');
  return root;
}
