/** 在真实 Git 与隔离的宿主目录中验证预览。源码测试不要求事先生成 dist。 */
import { localDate } from '../../extensions/nonllis/tasks.ts';
import { precheck, printCheck } from '../../cli/check.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_REPOS_JSON, makePolyrepo } from '../fixtures/polyrepo.ts';
import { beforeEach, expect, it, vi } from 'vitest';
import { previewContext, printContext } from '../../cli/context.mjs';
import { matchSpecs, printMatches } from '../../cli/spec.mjs';
import { inspectionExec, packageFor } from '../../cli/inspect.mjs';
import { buildSkills } from '../../codex/skills.mjs';
import { sessionKey } from '../../codex/session.ts';
import { runHook } from '../../codex/hooks.ts';
import { aliases, entries } from '../../delegate/skills.mjs';
import { disabledMarker, reviewMarker, workflowMarker } from '../../delegate/toggle.ts';
import { identity } from '../../omp/session.ts';
import { renderPiSections } from '../../extensions/nonllis/runtime.ts';
import { taskGuide } from '../../delegate/guides.mjs';
import { resolvePolyWorkspace } from '../../extensions/nonllis/workspace.ts';

const src = fileURLToPath(new URL('../../', import.meta.url));
const hosts = ['pi', 'codex', 'omp'];
const name = '12-01-example';
const session = 'my-own-session';
const isBranch = args => args.join(' ') === 'rev-parse --symbolic-full-name HEAD';
let home, root, cwd, dot, keys;
const save = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
};
const preview = (host, opts = {}) => previewContext(root, { host, phase: 'turn', ...opts }, cwd);
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const pointer = host => join(dot, 'RUNTIME/sessions', keys[host] + '.json');
function active(tier) {
  for (const host of hosts) save(pointer(host), { task: name, checkout: '.', line: null });
  save(join(dot, 'tasks', name, 'task.json'), {
    name, title: '专属任务', status: 'in_progress', branch: 'main', tier, tier_base: tier,
  });
  save(join(dot, 'tasks', name, 'prd.md'), '不要展开 PRD 原文');
  save(join(dot, 'RUNTIME/active-task'), name);
}
function tree(path) {
  return readdirSync(path, { recursive: true }).sort().map(p => {
    const file = join(path, p);
    const stat = lstatSync(file, { bigint: true });
    return [p, stat.mtimeNs, stat.isFile() ? readFileSync(file).toString('base64') : ''];
  });
}

beforeEach(({ onTestFinished }) => {
  home = mkdtempSync(join(tmpdir(), 'nonllis preview-'));
  onTestFinished(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(home, 'empty-gitconfig'));
  for (const key of ['PI_CODING_AGENT_DIR', 'CODEX_HOME', 'PI_CONFIG_DIR', 'OMP_PROFILE', 'PI_PROFILE', 'XDG_DATA_HOME']) {
    vi.stubEnv(key, undefined);
  }
  cwd = join(home, 'repo');
  root = join(home, 'package');
  dot = join(cwd, '.nonllis');
  mkdirSync(dot, { recursive: true });
  keys = { codex: sessionKey(session), pi: session,
    omp: identity({ cwd, agent: { kind: 'main' }, sessionManager: { getSessionId: () => session } }).key };
  for (const pkg of [root, packageFor(root, 'omp')]) {
    for (const part of ['skills', 'prompts', 'workflow.md', 'workflow-solo.md']) {
      cpSync(join(src, part), join(pkg, part), { recursive: true });
    }
  }
  buildSkills(src, packageFor(root, 'codex'));
  save(join(packageFor(root, 'codex'), '.mcp.json'), { mcpServers: { nonllis: { env_vars: ['CODEX_HOME', 'NONLLIS_LINE'] } } });
});

it.each(hosts)('%s 新窗口不采用旧镜像，显式会话按档位展开，重复和压缩后稳定', async host => {
  for (const tier of ['trivial', 'normal', 'large']) {
    active(tier);
    for (const selection of [{}, { session: 'another' }]) {
      const text = printContext(await preview(host, selection), false);
      expect(text).toContain('Status: no_task');
      expect(text).not.toContain('专属任务');
    }
    const result = await preview(host, { session });
    const text = printContext(result, false);
    expect(text).toContain('Task: ' + name + ' (专属任务)');
    expect(text).toContain('Tier: ' + tier);
    expect(text).not.toContain('不要展开 PRD 原文');
    expect(result).toEqual(await preview(host, { session }));
    expect(printContext(result, true)).not.toContain(session);
    expect(result.bytes).toBe(Buffer.byteLength(Object.values(result.sections).join('')));
    expect(printContext(await preview(host, { session, phase: 'compact' }), false)).toContain('专属任务');
  }
  expect((await preview('omp', { session })).sections.before_agent_start).toContain('nonllis_reviewer');
});

it.each(hosts)('%s 项目覆盖优先、缺块不回填、本地追加只出现一次', async host => {
  save(join(dot, 'workflow.local.md'), '附加规则\u001b[31m');
  const plain = await preview(host);
  expect(plain.sources.map(s => s.kind)).toEqual(['package', 'local']);
  const file = join(dot, 'workflow.md');
  save(file, '[workflow-state:in_progress]原文 `reviewer` On only: keep[/workflow-state:in_progress]');
  const result = await preview(host);
  expect(result.sources[0]).toEqual({ kind: 'project', file, missing: ['no_task', 'planning'] });
  expect(printContext(result, false)).toContain('missing workflow-state:no_task');
  expect(printContext(result, false)).not.toContain('\u001b');
  active('large');
  const text = Object.values((await preview(host, { session })).sections).join('');
  expect(text).toContain('原文 `reviewer` On only: keep');
  expect(text.match(/附加规则/g)).toHaveLength(1);
});

it.each(hosts)('%s 九个入口均只读取对应资源，兼容章节与开关一致', async host => {
  for (const entry of entries) {
    const result = await preview(host, { entry });
    if (host === 'pi' && entry === 'journal') {
      expect(result.entry).toEqual({ key: entry, native: true, body: '' });
      expect(result.sources.map(s => s.kind)).toEqual(['package']);
      continue;
    }
    const body = result.entry.body;
    expect(body).not.toContain('$ARGUMENTS');
    expect(body.length).toBeGreaterThan(10);
    expect(result.bytes).toBe(Buffer.byteLength(Object.values(result.sections).join('') + body));
    expect(result.sources[0].file.startsWith(packageFor(root, host))).toBe(true);
    if (aliases[entry]) {
      const chapter = result.sources.filter(s => s.section);
      expect(chapter).toHaveLength(1);
      expect(chapter[0].section).toBe(aliases[entry][1]);
    }
  }
});

it.each(hosts)('%s 只在检查和 prepare 兼容入口提供反例选择，保留模式边界', async host => {
  active('normal');
  const prefix = join(home, host === 'omp' ? '.omp/agent/nonllis-omp-'
    : host === 'pi' ? '.pi/agent/nonllis-' : '.codex/nonllis-');
  for (const solo of [false, true]) {
    if (solo) save(prefix + 'delegate.disabled', disabledMarker);
    const view = async entry => {
      const v = await preview(host, { session, entry });
      return [...Object.values(v.sections), v.entry?.body].join('\n');
    };
    const prepare = await view('before-dev');
    const check = await view('check');
    for (const text of [prepare, check]) {
      expect(text).toContain('按风险选反例');
      expect(text).toMatch(/修复.*旧错.*接口.*调用方.*状态.*中断.*重放.*并发/);
    }
    expect(check).toMatch(/能发现旧错.*改前.*改后.*未验证/);
    expect(prepare).not.toContain('能发现旧错');
    expect(prepare).not.toContain('收到回执和提交前');
    const finish = await view('finish');
    if (!solo) {
      expect(check).toContain('收到回执和提交前');
      expect(check).toContain('部分暂存');
    }
    if (host === 'omp') {
      expect(finish).toContain('非选中行');
      expect(finish).not.toContain('review.commits');
      if (solo) expect(finish).not.toContain('nonllis_reviewer');
    } else {
      expect(finish).toContain('结论未知');
      expect(finish).toContain('部分暂存');
    }
    expect(await view('update-spec')).not.toContain('按风险选反例');
    expect(await view(undefined)).not.toContain('按风险选反例');
  }
  save(prefix + 'workflow.disabled', workflowMarker);
  for (const entry of ['before-dev', 'check']) {
    const off = await preview(host, { session, entry });
    expect(off.entry).toBeUndefined();
    expect(Object.values(off.sections).join('')).not.toContain('按风险选反例');
  }
});

it('Codex 复用真正的压缩、启动和普通轮次文本，预算不足不谎报兼容章节', async () => {
  active('normal');
  const host = { packageRoot: packageFor(root, 'codex'), dataDir: join(home, 'turns'), env: process.env };
  for (const phase of ['start', 'compact', 'turn']) {
    const turn = phase === 'turn';
    const name = turn ? 'UserPromptSubmit' : 'SessionStart';
    const result = await preview('codex', { phase, session, entry: turn ? 'status' : undefined });
    const hook = await runHook({ hook_event_name: name, cwd, session_id: session, source: phase,
      turn_id: 'turn', prompt: '$nonllis:nonllis-status' }, host);
    expect(result.sections[name]).toBe(hook.hookSpecificOutput.additionalContext);
  }
  save(join(dot, 'workflow.local.md'), '长'.repeat(11000));
  const result = await preview('codex', { session, entry: 'status' });
  expect(result.sections.UserPromptSubmit).toContain('Long snapshot');
  expect(result.sources.map(s => s.kind)).not.toContain('alias');
  expect(result.warnings.join()).toContain('未附带兼容章节');
});

it.each(hosts)('%s 只读时在无任务、已有任务和收尾时都说明不能代写元数据', async host => {
  const marker = join(home, host === 'omp' ? '.omp/agent/nonllis-omp-workflow.disabled'
    : host === 'pi' ? '.pi/agent/nonllis-workflow.disabled' : '.codex/nonllis-workflow.disabled');
  const notice = /获准提交.*禁止代写.*\.nonllis\/.*任务.*归档.*日志/;
  expect(Object.values((await preview(host)).sections).join('')).not.toMatch(notice);
  save(join(dot, 'workflow.local.md'), '保留项目约束');
  for (const state of [workflowMarker, 'broken']) {
    save(marker, state);
    active('normal');
    const before = tree(dot);
    for (const opts of [{}, { session }, { entry: 'finish', session }]) {
      const result = await preview(host, opts);
      const text = Object.values(result.sections).join('\n');
      expect(text).toMatch(notice);
      expect(text).toContain('保留项目约束');
      expect(text).toContain('Workflow: off.');
      if (state !== workflowMarker) expect(text).toContain('[nonllis-warning]');
      expect(result.entry).toBeUndefined();
    }
    expect(tree(dot)).toEqual(before);
  }
});

it.each(hosts)('%s 关闭或损坏时不展开写入入口，关闭内置流程仍保留项目约束', async host => {
  const omp = host === 'omp';
  const base = join(home, omp ? '.omp/agent' : host === 'pi' ? '.pi/agent' : '.codex');
  const prefix = join(base, omp ? 'nonllis-omp-' : 'nonllis-');
  save(prefix + 'delegate.disabled', disabledMarker);
  expect((await preview(host)).sources[0].file).toBe(join(packageFor(root, host), 'workflow-solo.md'));
  save(prefix + 'delegate.disabled', 'unrecognised');
  active('large');
  const result = await preview(host, { entry: 'finish', session });
  expect(result.entry).toBeUndefined();
  expect(result.delegation.warning).toBeTruthy();
  expect(printContext(result, false)).not.toContain('Delegation: off');
  save(prefix + 'delegate.disabled', disabledMarker);
  save(prefix + 'workflow.disabled', workflowMarker);
  save(join(dot, 'workflow.local.md'), '不能丢的提示');
  const off = await preview(host, { entry: 'finish' });
  expect(off.sources.map(s => s.kind)).toEqual(['local']);
  expect(printContext(off, false)).toContain('不能丢的提示');
  expect(off.entry).toBeUndefined();
});

it('显式 omp profile 隔离。Pi 的 review 与明确关闭不能互换', async () => {
  save(join(home, '.omp/profiles/work/agent/nonllis-omp-delegate.disabled'), disabledMarker);
  save(join(home, '.pi/agent/nonllis-delegate.review'), reviewMarker);
  expect((await preview('omp')).delegation).toBe('review');
  expect((await preview('omp', { profile: 'work' })).delegation).toBe('off');
  expect((await preview('pi')).sections.nonllis_delegation).toContain('Delegation: review');
  for (const key of ['../bad', 'default', keys.omp, keys.codex, 'a'.repeat(81), 'DEFAULT', keys.omp.toUpperCase(), keys.codex.toUpperCase()]) {
    await expect(preview('pi', { session: key })).rejects.toThrow('Invalid Pi session');
  }
});

it('项目外无隐式初始化。异常元数据可诊断，不读取链接正文', async () => {
  rmSync(dot, { recursive: true });
  for (const host of hosts) {
    expect((await preview(host, { entry: 'init' })).root).toBeNull();
    expect((await preview(host, { entry: 'finish' })).entry).toBeUndefined();
  }
  save(join(dot, 'repos.json'), '{');
  for (const host of hosts) await expect(preview(host)).rejects.toThrow();
  rmSync(join(dot, 'repos.json'));
  save(join(home, 'private'), 'sensitive');
  symlinkSync(join(home, 'private'), join(dot, 'workflow.md'));
  for (const host of hosts) await expect(preview(host)).rejects.toThrow(/link/i);
});

it('预览既不执行 Git 外部过滤器，也不刷新索引、目录、用户设置、指针或轮次', async () => {
  git('init', '-q', '-b', 'main');
  save(join(cwd, 'file'), 'one');
  save(join(cwd, '.gitattributes'), 'file filter=trial\n');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
  save(join(cwd, 'file'), 'two');
  git('config', 'filter.trial.clean', 'touch triggered && cat');
  git('config', 'filter.trial.required', 'true');
  git('config', 'core.fsmonitor', 'touch monitor');
  // 文件大小相同但时间戳不同，确保 Git 需要比较内容。GIT_CONFIG 只影响 config 子命令。
  utimesSync(join(cwd, 'file'), 100, 100);
  save(join(home, 'empty'), '');
  vi.stubEnv('GIT_CONFIG', join(home, 'empty'));
  vi.stubEnv('GIT_TRACE', join(home, 'trace'));
  vi.stubEnv('GIT_TRACE2_PERF', join(home, 'perf'));
  save(process.env.GIT_CONFIG_GLOBAL, '[trace2]\n  eventTarget = ' + JSON.stringify(join(home, 'event')) + '\n');
  for (const host of hosts) save(pointer(host), { task: '12-02-stale', checkout: '.' });
  const before = tree(home);
  for (const host of hosts) {
    const result = await preview(host, { session, phase: 'compact' });
    expect(printContext(result, false)).toContain('Stale pointer ignored');
    const guarded = await preview(host, { session, guide: 'feature' });
    expect(guarded.sources.map(s => s.kind)).not.toContain('guide');
    expect(printContext(guarded, false)).not.toContain('本轮建议（');
    const start = await preview(host, { session, phase: 'start' });
    expect(printContext(start, false)).toContain('dirty: 2 paths');
  }
  expect(readdirSync(cwd)).not.toContain('triggered');
  expect(readdirSync(home).filter(s => ['trace', 'perf', 'event'].includes(s))).toEqual([]);
  expect(tree(home)).toEqual(before);
  await expect(inspectionExec(cwd)('git', ['worktree', 'prune'])).rejects.toThrow();
  await expect(inspectionExec(cwd)('git', ['diff', '--name-only', '--output=out'])).rejects.toThrow();
});

it('没有过滤器时也能报告工作目录与新增文件的规范命中', async () => {
  git('init', '-q', '-b', 'main');
  active('normal');
  save(join(dot, 'spec/module.md'), '---\napplies-to:\n  - src\nread-when: 业务文件\n---\n');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
  save(join(cwd, 'src/index.js'), 'export default 0');
  for (const host of hosts) {
    const phase = host === 'pi' ? 'start' : 'compact';
    const text = printContext(await preview(host, { session, phase }), false);
    expect(text).toContain('dirty: 1 paths');
    expect(text).toContain('Specs to read: .nonllis/spec/module.md');
  }
});

it('Codex 启动报告实际摘要的文件来源，同轮有状态时不重复', async () => {
  save(join(dot, 'workflow.md'), '[workflow-state:no_task]custom[/workflow-state:no_task]');
  save(join(dot, 'workflow.local.md'), 'local');
  for (const phase of ['start', 'turn', 'compact']) {
    const result = await preview('codex', { phase });
    expect(result.sources.map(s => s.kind)).toEqual(['project', 'local']);
    expect(result.sources[0].file).toBe(join(dot, 'workflow.md'));
    expect(result.sources[1].file).toBe(join(dot, 'workflow.local.md'));
  }
});

it('Codex 从本包取得自定义客户线变量名，只读查询落到实际成员仓', async () => {
  const fx = makePolyrepo(join(home, 'poly'));
  fx.writeReposJson({ ...DEFAULT_REPOS_JSON, lines: { ...DEFAULT_REPOS_JSON.lines, env: 'CLIENT_NAME' } });
  const display = async () => printContext(await previewContext(root, { host: 'codex', phase: 'start' }, fx.platform), false);
  vi.stubEnv('CLIENT_NAME', 'hy');
  await expect(display()).rejects.toThrow('Custom lines.env');
  const manifest = join(packageFor(root, 'codex'), '.mcp.json');
  save(manifest, { mcpServers: { nonllis: { env_vars: ['CODEX_HOME', 'NONLLIS_LINE', 'CLIENT_NAME'] } } });
  fx.makeDirty(fx.lineRepo('hy', 'backend'));
  const text = await display();
  expect(text).toContain('DMS/HY/main');
  expect(text).toMatch(/backend.*dirty: 1/);
  expect(text).toMatch(/frontend.*dirty: 0/);
  vi.stubEnv('CLIENT_NAME', 'private-value');
  await expect(display()).rejects.toThrow(/^Invalid customer line\. Check the configured environment variable\.$/);
  save(manifest, { mcpServers: { nonllis: { env_vars: ['CODEX_HOME', 'NONLLIS_LINE', 'x=y'] } } });
  await expect(display()).rejects.toThrow('Invalid Codex');
});

it('本地部分克隆缺基线树时不按需下载或写入对象', async () => {
  git('init', '-q', '-b', 'main');
  function commit(value) {
    save(join(cwd, 'file'), value);
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', value);
  }
  commit('base');
  const base = git('rev-parse', 'HEAD^{tree}').trim();
  git('checkout', '-q', '-b', 'topic');
  commit('head');
  git('config', 'uploadpack.allowFilter', 'true');
  const clone = join(home, 'partial');
  git('-c', 'protocol.file.allow=always', 'clone', '--quiet', '--filter=tree:0', '--no-checkout', pathToFileURL(cwd).href, clone);
  git('-C', clone, '-c', 'protocol.file.allow=always', 'checkout', '-q', 'topic');
  git('-C', clone, 'branch', 'main', 'origin/main');
  const objects = () => git('-C', clone, 'cat-file', '--batch-check=%(objectname)', '--batch-all-objects');
  expect(objects()).not.toContain(base);
  const before = tree(clone);
  const warnings = [];
  const result = await inspectionExec(cwd, warnings)('git', ['diff', '--name-only', 'main...HEAD'], { cwd: clone });
  expect(result.code).not.toBe(0);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain('规范命中可能不完整');
  expect(objects()).not.toContain(base);
  expect(tree(clone)).toEqual(before);
});

it('主检出和关联检出的分离索引不能因预览更新时间戳', async () => {
  git('init', '-q', '-b', 'main');
  save(join(dot, 'workflow.local.md'), '项目追加');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
  const linked = join(home, 'linked dir');
  git('worktree', 'add', '--quiet', '-b', 'topic', linked);
  for (const dir of [cwd, linked]) git('-C', dir, 'update-index', '--split-index');
  for (const dir of [cwd, linked]) {
    for (const host of hosts) {
      const before = tree(home);
      const result = await previewContext(root, { host, phase: 'start' }, dir);
      const after = tree(home);
      expect(after.filter(([path]) => path.includes('sharedindex.'))).toEqual(before.filter(([path]) => path.includes('sharedindex.')));
      expect(after).toEqual(before);
      expect(result.warnings.join()).toContain('分离索引');
      expect(printContext(result, false)).toContain('Branch: ' + (dir === cwd ? 'main' : 'topic'));
    }
  }
});

it('omp 客户线偏好悬空时报告完整项目规则来源，不加载内置操作', async () => {
  save(join(dot, 'RUNTIME/lines', keys.omp + '.json'), { line: 'gone' });
  save(join(dot, 'workflow.md'), '项目实体规则');
  save(join(dot, 'workflow.local.md'), '工作区例外');
  const result = await preview('omp', { session, entry: 'finish' });
  expect(result.entry).toBeUndefined();
  expect(result.sections.before_agent_start).toContain('项目实体规则');
  expect(result.sections.before_agent_start).toContain('工作区例外');
  expect(result.sources.map(s => [s.kind, s.file])).toEqual([
    ['project', join(dot, 'workflow.md')], ['local', join(dot, 'workflow.local.md')],
  ]);
});

it.each(['pi', 'codex'])('%s 在项目外及 Workflow 关闭时仍能查看只读 status 模板', async host => {
  const verify = async () => {
    const result = await preview(host, { entry: 'status' });
    expect(result.entry?.body).toContain('只读');
    expect(result.sources.map(s => s.kind)).toEqual(['entry']);
    expect(result.sources[0].file).toContain('nonllis-status');
    expect(Object.values(result.sections).join('')).not.toContain('本轮仅供对应请求参考');
    return result;
  };
  rmSync(dot, { recursive: true });
  expect((await verify()).root).toBeNull();
  mkdirSync(dot);
  save(join(home, host === 'pi' ? '.pi/agent' : '.codex', 'nonllis-workflow.disabled'), workflowMarker);
  expect((await verify()).workflow).toBe('off');
  expect((await preview(host, { entry: 'finish' })).entry).toBeUndefined();
  save(join(home, '.omp/agent/nonllis-omp-workflow.disabled'), workflowMarker);
  const off = await preview('omp', { entry: 'status' });
  expect(off.entry).toBeUndefined();
  expect(off.sections.before_agent_start).toContain('Workflow: off');
});

// 用子进程保证旧版若阻塞也能回收，Vitest 主进程的超时无法打断同步文件读取。
const cli = join(src, 'dist/cli.mjs');
it.skipIf(process.platform === 'win32' || !existsSync(cli)).each([
  ['pi', 'other'], ['codex', 'other'], ['codex', 'own'], ['pi', 'journal'], ['codex', 'journal'],
  ['pi', 'task'], ['codex', 'worktree'],
])('%s 不会因无写端的 %s 管道而挂起', (host, target) => {
  let project = cwd;
  if (target === 'own') project = makePolyrepo(join(home, 'customer')).platform;
  if (target === 'task' || target === 'worktree') active('large');
  const rel = {
    other: 'RUNTIME/sessions/other.json',
    own: 'RUNTIME/sessions/' + keys.codex + '.json',
    journal: 'workspace/non/journal-99.md',
    task: 'tasks/' + name + '/task.json',
    worktree: 'RUNTIME/worktrees/' + name + '.json',
  }[target];
  const file = join(project, '.nonllis', rel);
  mkdirSync(dirname(file), { recursive: true });
  rmSync(file, { force: true });
  execFileSync('mkfifo', [file]);
  const phase = target === 'journal' ? 'start' : 'turn';
  const result = spawnSync(process.execPath, [cli, 'context', host, '--phase', phase, '--session', session, '--json'],
    { cwd: project, timeout: 1800, encoding: 'utf8' });
  expect(result.error).toBeUndefined();
  const data = JSON.parse(result.stdout);
  if (['own', 'worktree', 'task'].includes(target)) {
    expect(result.status).toBe(1);
    expect(data.error).toContain(target === 'task' ? 'Verify task directory' : 'file type');
  } else {
    expect(result.status).toBe(0);
    expect(Object.keys(data.sections).length).toBeGreaterThan(0);
    expect(printContext(data, false)).not.toContain('专属任务');
  }
  expect(lstatSync(file).isFIFO()).toBe(true);
});

it.each(hosts)('%s 不读取未登记的相邻项目，任务完成也不能跳过归属校验', async host => {
  const sibling = join(home, 'other');
  save(join(sibling, '.nonllis/tasks', name, 'task.json'), { name, status: 'completed', title: '其他项目标题' });
  save(pointer(host), { task: name, checkout: '../other' });
  await expect(preview(host, { session })).rejects.toThrow(/checkout/i);
  rmSync(pointer(host));
  save(join(dot, 'RUNTIME/sessions/neighbour.json'), { task: name, checkout: '../other' });
  const text = printContext(await preview(host), false);
  expect(text).not.toContain('其他项目标题');
  expect(text).not.toContain(name);
  expect(text).not.toContain('../other');
});

it('允许已登记的关联检出继续读取自己的任务', async () => {
  git('init', '-q', '-b', 'main');
  save(join(dot, 'spec/index.md'), '# Index');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
  const checkout = join(home, 'topic');
  git('worktree', 'add', '--quiet', '-b', 'topic', checkout);
  save(join(checkout, '.nonllis/tasks', name, 'task.json'), { name, status: 'in_progress', title: '关联任务' });
  save(join(checkout, '.nonllis/tasks', name, 'prd.md'), plan('next.ts'));
  save(join(checkout, '.nonllis/spec/linked.md'), rule('next.ts'));
  save(join(dot, 'spec/main.md'), rule('next.ts'));
  for (const host of hosts) {
    save(pointer(host), { task: name, checkout: '../topic' });
    const text = printContext(await preview(host, { session }), false);
    expect(text).toContain('关联任务');
    expect(text).toContain(checkout);
    const routed = await matchSpecs(root, { host, session }, cwd);
    expect((await precheck(root, { host, session }, cwd)).blockers.join()).toContain('先合入主检出');
    expect(routed.root).toBe(checkout);
    expect(routed.matches.map(m => m.file)).toEqual(['.nonllis/spec/linked.md']);
  }
});

it.skipIf(process.platform === 'win32' || !existsSync(cli)).each(['manifest', 'gitdir'])(
  'omp 在主检出清单或成员回指是命名管道时也能及时返回（%s）', target => {
    const fx = makePolyrepo(join(home, 'platform'));
    let file, project = fx.platform;
    if (target === 'manifest') {
      project = join(dirname(fx.platform), 'linked');
      git('-C', fx.platform, 'worktree', 'add', '-q', '-b', 'linked', project);
      save(join(fx.platform, '.nonllis/RUNTIME/sessions', keys.omp + '.json'), { task: name, checkout: '../linked' });
      save(join(project, '.nonllis/tasks', name, 'task.json'), {
        name, status: 'in_progress', title: '任务', worktree_path: 'trees/example',
      });
      file = fx.reposJson;
    } else {
      const gitLink = join(fx.lineRepo('hy', 'backend'), '.git');
      const admin = readFileSync(gitLink, 'utf8').replace(/^gitdir: /, '').trim();
      file = join(admin, 'gitdir');
    }
    rmSync(file);
    execFileSync('mkfifo', [file]);
    const result = spawnSync(process.execPath, [cli, 'context', 'omp', '--session', session, '--json'],
      { cwd: project, timeout: 1800, encoding: 'utf8' });
    expect(result.error).toBeUndefined();
    const data = JSON.parse(result.stdout);
    if (target === 'manifest') {
      expect(result.status).toBe(1);
      expect(data.error).toMatch(/file type/);
    } else {
      expect(result.status).toBe(0);
      expect(data.sections.before_agent_start).not.toContain('DMS/HY/main');
    }
    expect(lstatSync(file).isFIFO()).toBe(true);
  },
);

it.each(hosts)('%s 完成态的旧指针不再解析成员任务树，合法进行中任务保留代码根', async host => {
  const fx = makePolyrepo(join(home, 'members'));
  const inspect = async () => printContext(await previewContext(root, { host, phase: 'turn', session }, fx.platform), false);
  const file = join(fx.platform, '.nonllis/tasks', name, 'task.json');
  const other = join(fx.platform, 'trees/old/backend');
  git('init', '-q', other);
  const task = { name, title: '旧任务', status: 'completed', worktree_path: 'trees/old', worktree_bases: { backend: 'main' } };
  save(file, task);
  save(join(fx.platform, '.nonllis/RUNTIME/sessions', keys[host] + '.json'), { task: name, checkout: '.' });
  const before = tree(fx.platform);
  const stale = await inspect();
  expect(stale).toContain('Stale pointer');
  expect(stale).toContain('completed');
  expect(stale).not.toContain(other);
  expect(stale).not.toContain('Code root:');
  expect(tree(fx.platform)).toEqual(before);
  const current = join(fx.platform, 'trees/current/backend');
  git('-C', fx.backend, 'worktree', 'add', '-q', '-b', 'work', current);
  save(file, { ...task, status: 'in_progress', worktree_path: 'trees/current', branch: 'work' });
  save(join(dirname(file), 'prd.md'), plan('backend/new.ts', 'frontend/new.ts'));
  save(join(fx.platform, '.nonllis/spec/shared/only.md'), rule('backend/new.ts'));
  save(join(fx.platform, '.nonllis/spec/shared/other.md'), rule('frontend/new.ts'));
  save(join(current, 'new.ts'), 'a');
  const live = tree(fx.platform);
  expect(await inspect()).toContain('Code root: backend=' + current);
  const report = await matchSpecs(root, { host, session }, fx.platform);
  expect(report.planned).toEqual(['backend/new.ts']);
  expect(report.warnings.join()).toContain('部分计划路径');
  expect(report.matches).toEqual([{ file: '.nonllis/spec/shared/only.md', hits: [
    { path: 'backend/new.ts', rule: 'backend/new.ts', source: 'both', kind: 'exact' },
  ] }]);
  expect(tree(fx.platform)).toEqual(live);
});

it.each(hosts)('%s 完成态不再选择旧客户线，进行中仍优先使用任务的客户线', async host => {
  vi.stubEnv('NONLLIS_LINE', 'yt');
  const fx = makePolyrepo(join(home, 'customers'));
  const inspect = async phase => printContext(await previewContext(root, { host, phase, session }, fx.platform), false);
  const file = join(fx.platform, '.nonllis/tasks/lines/hy', name, 'task.json');
  const task = { name, line: 'hy', title: '旧客户任务', status: 'completed' };
  save(file, task);
  save(join(fx.platform, '.nonllis/RUNTIME/sessions', keys[host] + '.json'), { task: name, checkout: '.', line: 'hy' });
  const rules = join(fx.platform, '.nonllis');
  save(join(rules, 'workflow.md'), '[workflow-state:completed]完成任务仅核对记录[/workflow-state:completed]');
  save(join(rules, 'workflow.local.md'), '本项目额外限制');
  const before = tree(fx.platform);
  for (const phase of ['start', 'turn', 'compact']) {
    const text = await inspect(phase);
    expect(text).not.toContain('Line: hy');
    expect(text).not.toContain('DMS/HY/main');
    expect(text).not.toContain(fx.lineRepo('hy', 'backend'));
    expect(text).toContain('Stale pointer');
    if (host !== 'codex' || phase !== 'start') {
      expect(text).toContain('完成任务仅核对记录');
      expect(text).toContain('本项目额外限制');
    }
  }
  expect(tree(fx.platform)).toEqual(before);
  save(file, { ...task, status: 'in_progress' });
  const live = tree(fx.platform);
  const text = await inspect('turn');
  expect(text).toContain('Line: hy (from active task)');
  expect(text).toContain('DMS/HY/main');
  expect(text).toContain(fx.lineRepo('hy', 'backend'));
  expect(tree(fx.platform)).toEqual(live);
});

it.each(['pi', 'codex'])('%s 启动摘要不统计通过日志文件或目录链接指向的项目外会话', async host => {
  const external = join(home, 'external');
  const local = join(dot, 'workspace/non');
  const name = 'journal-99.md';
  const start = async () => printContext(await preview(host, { phase: 'start' }), false);
  save(join(external, name), '## Session 1\n## Session 2\n');
  mkdirSync(local, { recursive: true });
  symlinkSync(join(external, name), join(local, name));
  const before = tree(external);
  expect(await start()).not.toContain(name);
  rmSync(local, { recursive: true });
  symlinkSync(external, local, 'dir');
  expect(await start()).not.toContain(name);
  rmSync(local);
  mkdirSync(local);
  linkSync(join(external, name), join(local, name));
  expect(await start()).not.toContain(name);
  rmSync(join(local, name));
  save(join(local, name), '## Session 3\n');
  expect(await start()).toContain(name + ' (1 lines, 1 sessions)');
  expect(tree(external)).toEqual(before);
});

it.each(['pi', 'codex'])('%s 忽略指向项目外的其他窗口链接，不能将外部规范目录用作本项目索引', async host => {
  const external = join(home, 'external');
  save(join(external, 'other.json'), { task: name, checkout: '.' });
  save(join(dot, 'tasks', name, 'task.json'), { name, title: '任务', status: 'in_progress' });
  mkdirSync(join(dot, 'RUNTIME/sessions'), { recursive: true });
  symlinkSync(join(external, 'other.json'), join(dot, 'RUNTIME/sessions/other.json'));
  const other = printContext(await preview(host), false);
  expect(other).not.toContain(name);
  save(pointer(host), { task: name, checkout: '.' });
  symlinkSync(external, join(dot, 'spec'), 'dir');
  await expect(preview(host, { session })).rejects.toThrow(/link/);
});

it.each(['pi', 'codex'])('%s 原宿主兼容无持有者的有效镜像，预览不继承，完成态不误选线', async host => {
  const fx = makePolyrepo(join(home, 'legacy'));
  const project = fx.platform;
  const metadata = join(project, '.nonllis');
  const file = join(metadata, 'tasks/lines/hy', name, 'task.json');
  const task = { name, title: '兼容任务', line: 'hy', status: 'in_progress' };
  save(file, task);
  save(join(metadata, 'RUNTIME/active-task'), name);
  const actual = async phase => {
    if (host === 'codex') {
      const hook = await runHook({ hook_event_name: 'SessionStart', cwd: project, session_id: session, source: phase },
        { packageRoot: packageFor(root, host), dataDir: join(home, 'turns'), env: process.env });
      return hook.hookSpecificOutput.additionalContext;
    }
    const ws = await resolvePolyWorkspace(fx.exec, project, project, keys.pi, {});
    const sections = await renderPiSections(ws, fx.exec, root, { host, delegation: 'on', workflow: 'on' },
      { firstTurn: phase === 'start' });
    return Object.values(sections).join('\n');
  };
  for (const phase of ['start', 'compact']) {
    const live = await actual(phase);
    expect(live).not.toContain('Stale pointer');
    expect(live).toContain('Line: hy (from active task)');
    expect(live).toContain('DMS/HY/main');
    expect(live).toContain('Workflow: package default');
    expect(live).not.toContain('Dispatch paths:');
    const preview = printContext(await previewContext(root, { host, phase, session }, project), false);
    expect(preview).not.toContain('DMS/HY/main');
    expect(preview).not.toContain(name);
  }
  save(file, { ...task, status: 'completed' });
  expect(await actual('start')).toContain('Stale pointer');
  expect(await actual('compact')).not.toContain('DMS/HY/main');
  save(file, task);
  save(join(metadata, 'RUNTIME/sessions/owner.json'), { task: name, checkout: '.', line: 'hy' });
  expect(await actual('compact')).not.toContain('DMS/HY/main');
  expect(readFileSync(join(metadata, 'RUNTIME/active-task'), 'utf8')).toBe(name);
});

it.each(hosts.flatMap(host => ['symbolic', 'hard', 'parent'].map(kind => [host, kind])))(
  '%s 绑定之前拒绝当前任务的外部链接（%s），错误不披露外部字段', async (host, kind) => {
    const outside = join(home, 'outside');
    const target = join(outside, 'task.json');
    const dir = join(dot, 'tasks', name);
    save(target, { name, status: 'in_progress', title: '外部标题', ...(kind !== 'hard' ? { line: 'outside-line' } : {}) });
    save(pointer(host), { task: name, checkout: '.' });
    mkdirSync(dirname(dir), { recursive: true });
    if (kind === 'parent') symlinkSync(outside, dir, 'dir');
    else {
      mkdirSync(dir);
      (kind === 'hard' ? linkSync : symlinkSync)(target, join(dir, 'task.json'));
    }
    const before = tree(home);
    await expect(preview(host, { session })).rejects.toThrow(/Verify task directory/);
    expect(tree(home)).toEqual(before);
  },
);

it.each(hosts)('%s 选线前核实客户任务文件，忽略普通说明文件', async host => {
  const fx = makePolyrepo(join(home, 'link-line'));
  const task = { name, status: 'in_progress', line: 'hy', title: '客户线任务' };
  const lines = join(fx.platform, '.nonllis/tasks/lines');
  const file = join(lines, 'hy', name, 'task.json');
  mkdirSync(dirname(file), { recursive: true });
  save(join(lines, 'README.md'), '项目约定');
  const external = join(home, 'outside.json');
  save(external, task);
  linkSync(external, file);
  save(join(fx.platform, '.nonllis/RUNTIME/sessions', keys[host] + '.json'), { task: name, checkout: '.', line: 'hy' });
  const inspect = () => previewContext(root, { host, session, phase: 'turn' }, fx.platform);
  await expect(inspect()).rejects.toThrow(/Verify task directory/);
  rmSync(file);
  save(file, task);
  expect(printContext(await inspect(), false)).toContain('客户线任务');
});

it.each(['pi', 'codex'])('%s 不展示其他窗口的外部硬链接任务', async host => {
  const external = join(home, 'outside.json');
  save(external, { name, status: 'in_progress', title: '其他项目' });
  const dir = join(dot, 'tasks', name);
  mkdirSync(dir, { recursive: true });
  linkSync(external, join(dir, 'task.json'));
  save(join(dot, 'RUNTIME/sessions/other.json'), { task: name, checkout: '.' });
  expect(printContext(await preview(host), false)).not.toContain(name);
});

const guideNames = ['fix', 'feature', 'refactor', 'performance', 'research', 'architecture', 'review'];
it.each(hosts)('%s 只预览指定的一类指引，保留项目规则且不增加普通输入字节', async host => {
  save(join(dot, 'workflow.md'), '[workflow-state:no_task]按项目约束执行[/workflow-state:no_task]');
  save(join(dot, 'workflow.local.md'), '本地规则：看到 [nonllis-warning] 时暂停。\nStale pointer ignored: 仅为示例。');
  const before = tree(home);
  const normal = await preview(host);
  const baseline = JSON.stringify(normal.sections);
  for (const guide of guideNames) {
    const result = await preview(host, { guide });
    const sections = Object.values(result.sections).join('\n');
    expect(sections).toContain('按项目约束执行');
    expect(sections).toContain('本地规则');
    expect(sections).toContain('用户指定格式');
    expect(sections).toContain('本轮建议（' + guide + '）');
    if (guide === 'feature') {
      expect(sections).toContain('若用户暂缓收尾');
      expect(sections).toContain('禁止尝试提交、归档或调用收尾工具');
      expect(sections).toContain('本次独立通过结论');
      expect(sections).toContain('证据失效须复验复审');
    }
    if (guide === 'architecture') {
      expect(sections).toContain('已有约定与授权');
      expect(sections).toContain('冲突和可行取舍');
      expect(sections).toContain('规划阶段不实施');
    }
    if (guide === 'review') {
      expect(sections).toContain('验证证据仍适用');
      expect(sections).toContain('触发条件和影响');
    }
    expect(sections.match(/本轮建议（/g)).toHaveLength(1);
    expect(result.sources.filter(s => s.kind === 'guide')).toEqual([
      { kind: 'guide', file: join(root, 'delegate/guides.mjs'), section: guide },
    ]);
    expect(result.bytes).toBe(Object.values(result.sections).reduce((n, t) => n + Buffer.byteLength(t), 0));
    expect(result.bytes).toBeGreaterThan(normal.bytes);
    expect(result.bytes - normal.bytes).toBeLessThan(470);
    expect(await preview(host, { guide })).toEqual(result);
  }
  expect(baseline).not.toContain('本轮建议（');
  expect(await preview(host)).toEqual(normal);
  expect(tree(home)).toEqual(before);
});

it.each(hosts)('%s 任务标题与项目示例中的诊断名不会隐藏建议，任务失效仍会阻止它', async host => {
  active('normal');
  const file = join(dot, 'tasks', name, 'task.json');
  const task = JSON.parse(readFileSync(file, 'utf8'));
  save(file, { ...task, title: '检查 [nonllis-warning] 与 Stale pointer ignored: 的提示' });
  save(join(dot, 'workflow.md'), '[workflow-state:in_progress][missing workflow-state: 示例]\n' +
    'Next: (empty workflow-state block) 也是示例[/workflow-state:in_progress]');
  const check = () => preview(host, { session, guide: 'fix' });
  const shown = await check();
  expect(shown.sources.map(s => s.kind)).toContain('guide');
  expect(printContext(shown, false)).toContain('本轮建议（fix）');
  save(file, { ...task, status: 'completed' });
  const completed = await check();
  expect(completed.sources.map(s => s.kind)).not.toContain('guide');
  expect(printContext(completed, false)).toContain('Stale pointer ignored');
});

it('不从任务正文猜测类型。只识别明确的单一首行标记，用户正文不会复制进系统指引', () => {
  const caps = { host: 'pi', workflow: 'on', delegation: 'review' };
  const observer = vi.fn();
  for (const item of [null, undefined, 1, {}, '', 'fix bug', '提到 [nonllis:fix]\n标题', '> [nonllis:fix]\n请求',
    '[nonllis:constructor]\n请求', '[nonllis:REVIEW]\n请求', '[nonllis:fix] inline', '[nonllis:fix]\n  ',
    '[nonllis:fix]\n [nonllis:review]\n两种', '[nonllis:unknown]\n请求']) {
    const entry = taskGuide(item, caps, observer);
    entry.onReady();
    expect(entry.render()).toBe('');
  }
  expect(observer).not.toHaveBeenCalled();
  for (const name of guideNames) {
    const entry = taskGuide('[nonllis:' + name + ']\r\n只用格式 PRIVATE_PAYLOAD', caps, observer);
    expect(entry.render()).toBe('');
    entry.onReady();
    expect(entry.render('[nonllis-warning] Changed task')).toBe('');
    const text = entry.render();
    expect(text).toContain('本轮建议（' + name + '）');
    expect(text).not.toContain('PRIVATE_PAYLOAD');
    expect(observer).toHaveBeenLastCalledWith(name);
  }
});

it.each(hosts)('%s 保留不同派发模式的门禁和用户格式，工作流关闭、配置损坏、缺块、项目外不加载指引', async host => {
  const base = join(home, host === 'omp' ? '.omp/agent' : host === 'pi' ? '.pi/agent' : '.codex');
  const prefix = join(base, host === 'omp' ? 'nonllis-omp-' : 'nonllis-');
  const run = () => preview(host, { guide: 'review', session });
  const denied = async () => {
    const result = await run();
    expect(result.sources.map(s => s.kind)).not.toContain('guide');
    expect(result.warnings.join()).toContain('未加入本轮建议');
    expect(printContext(result, false)).not.toContain('本轮建议（');
  };
  active('large');
  if (host !== 'omp') save(prefix + 'delegate.review', reviewMarker);
  const selected = await run();
  expect(selected.delegation).toBe('review');
  const visible = printContext(selected, false);
  expect(visible).toContain('用户指定格式');
  expect(visible).toContain('不代替必需的独立评审');
  expect(visible).toContain({ pi: ' reviewer ', omp: 'nonllis_reviewer', codex: 'acp_reviewer' }[host]);
  expect(visible).toContain('large');
  if (host !== 'omp') rmSync(prefix + 'delegate.review');
  save(prefix + 'delegate.disabled', disabledMarker);
  expect((await run()).sources.some(s => s.kind === 'guide')).toBe(true);
  save(prefix + 'delegate.disabled', 'unrecognised');
  await denied();
  save(prefix + 'delegate.disabled', disabledMarker);
  save(prefix + 'workflow.disabled', workflowMarker);
  await denied();
  rmSync(prefix + 'workflow.disabled');
  save(join(dot, 'workflow.md'), '没有有效状态块');
  await denied();
  save(join(dot, 'workflow.md'), '[workflow-state:in_progress]\n  \n[/workflow-state:in_progress]');
  await denied();
  rmSync(dot, { recursive: true });
  await denied();
});

it('Codex 只给当前主线程追加，长项目约束优先且不虚标建议来源', async () => {
  const host = { packageRoot: packageFor(root, 'codex'), dataDir: join(home, 'turns'), env: process.env };
  const event = { hook_event_name: 'UserPromptSubmit', cwd, session_id: session, turn_id: 'turn',
    prompt: '[nonllis:architecture]\n只用 JSON 返回 CONFIDENTIAL' };
  expect(await runHook({ ...event, agent_type: 'reviewer' }, host)).toEqual({});
  expect(existsSync(host.dataDir)).toBe(false);
  const live = (await runHook(event, host)).hookSpecificOutput.additionalContext;
  expect(live).not.toContain('CONFIDENTIAL');
  expect(live).toBe((await preview('codex', { guide: 'architecture', session })).sections.UserPromptSubmit);
  const turn = (await runHook({ ...event, turn_id: 'second', prompt: '继续' }, host)).hookSpecificOutput.additionalContext;
  expect(turn).not.toContain('本轮建议（');
  save(join(dot, 'workflow.local.md'), '长'.repeat(11000));
  const limited = await preview('codex', { guide: 'review' });
  expect(limited.sources.map(s => s.kind)).not.toContain('guide');
  expect(limited.sections.UserPromptSubmit).toContain('Long snapshot');
});

it.each(hosts)('%s 空差异也在首轮读取明确的计划范围，正文和非法路径不进入指引', async host => {
  active('normal');
  save(join(dot, 'spec/first.md'), '---\napplies-to:\n  - src/**/*.ts\nread-when: 只用于本地确认\n---\n');
  save(join(dot, 'spec/wrong.md'), '---\napplies-to:\n  - other\nread-when: 测试\n---\n');
  save(join(dot, 'tasks', name, 'prd.md'), [
    '## Requirements', '- `other/x`', '## Planned Paths', '- `src/新 文件.ts`', '- `../other/x`',
    '```md', '- `other/x`', '```', '## Acceptance Criteria', '- `other/y`',
  ].join('\n'));
  const before = tree(home);
  const view = async () => Object.values((await preview(host, { session })).sections).join('\n');
  const first = await view();
  expect(first).toContain('Specs to read: .nonllis/spec/first.md');
  expect(first).toContain('Spec reasons: planned/glob');
  expect(first).not.toMatch(/wrong\.md|只用于本地确认|新 文件\.ts|other\/x/);
  expect(await view()).toBe(first);
  expect(tree(home)).toEqual(before);
  save(join(dot, 'tasks', name, 'prd.md'), '## 计划路径\n- `other/y`\n');
  expect(await view()).toContain('Specs to read: .nonllis/spec/wrong.md');
  expect(await view()).not.toContain('first.md');
  save(pointer(host), { task: null });
  expect(await view()).not.toContain('Specs to read:');
});

const rule = pattern => '---\napplies-to:\n  - ' + pattern + '\nread-when: 需要检查\n---\n';
const plan = (...paths) => '## Planned Paths\n' + paths.map(p => '- `' + p + '`\n').join('');

it.each(hosts)('%s 路径预查不采用共享镜像，现有会话合并两种来源，命中理由与字节可复查', async host => {
  git('init', '-q', '-b', 'main');
  active('normal');
  const prd = join(dot, 'tasks', name, 'prd.md');
  save(prd, plan('src/main.ts', 'src/new.ts', 'src/main.ts', '../escape'));
  save(join(dot, 'spec/code.md'), rule('src/**/*.ts'));
  save(join(dot, 'spec/dir.md'), rule('src'));
  save(join(dot, 'spec/docs.md'), rule('docs'));
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
  save(join(cwd, 'src/main.ts'), '1');
  save(join(cwd, 'src/local.ts'), '2');
  const match = opts => matchSpecs(root, { host, ...opts }, cwd);
  const before = tree(home);
  const fresh = await match({ paths: ['docs/', './docs'] });
  expect(fresh.task).toBeNull();
  expect(fresh.planned).toEqual(['docs']);
  expect(fresh.matches).toEqual([{ file: '.nonllis/spec/docs.md',
    hits: [{ path: 'docs', rule: 'docs', kind: 'exact', source: 'planned' }] }]);
  const result = await match({ session, paths: ['docs/x', 'src/new.ts'] });
  expect(result.task).toBe(name);
  expect(result.warnings.join()).toContain('部分计划路径');
  expect(result.planned).toEqual(['docs/x', 'src/main.ts', 'src/new.ts']);
  expect(result.matches.map(m => m.file)).toEqual(['code', 'dir', 'docs'].map(n => '.nonllis/spec/' + n + '.md'));
  for (const [i, kind] of ['glob', 'directory'].entries()) {
    expect(result.matches[i].hits.map(h => [h.source, h.path, h.kind])).toEqual([
      ['both', 'src/main.ts', kind], ['planned', 'src/new.ts', kind], ['changed', 'src/local.ts', kind],
    ]);
  }
  expect(printMatches(result, false)).toContain('计划及改动 "src/main.ts" → 通配 "src/**/*.ts"');
  expect((await match({ session, paths: ['src/new.ts', 'docs/x'] }))).toEqual(result);
  await expect(match({ session: 'wrong', paths: ['docs'] })).rejects.toThrow('未找到');
  expect(tree(home)).toEqual(before);
});

it.each(hosts)('%s 计划与差异只选当前客户线，成员内同名文件仍区分来源', async host => {
  const fx = makePolyrepo(join(home, 'routes'));
  const project = fx.platform;
  const dot = join(project, '.nonllis');
  const dir = join(dot, 'tasks/lines/hy', name);
  save(join(dir, 'task.json'), { name, title: 'plan', status: 'in_progress', line: 'hy' });
  save(join(dot, 'RUNTIME/sessions', keys[host] + '.json'), { task: name, checkout: '.', line: 'hy' });
  save(join(dir, 'prd.md'), plan('backend/src/api.ts', 'frontend/src/api.ts', 'lines/yt/backend/src/api.ts'));
  for (const layer of ['lines/hy', 'lines/yt', 'shared']) {
    save(join(dot, 'spec', layer, 'api.md'), rule('src/api.ts'));
    save(join(dot, 'spec', layer, 'back.md'), rule('backend/src/api.ts'));
  }
  const backend = fx.lineRepo('hy', 'backend');
  save(join(backend, 'src/api.ts'), 'one');
  save(join(fx.lineRepo('yt', 'frontend'), 'src/api.ts'), 'two');
  save(join(fx.lineRepo('hy', 'frontend'), 'backend/src/api.ts'), 'three');
  const match = opts => matchSpecs(root, { host, ...opts }, project);
  const before = tree(project);
  const result = await match({ session });
  expect(result.line).toBe('hy');
  expect(result.warnings.join()).toContain('部分计划路径');
  expect(result.planned).toEqual(['backend/src/api.ts', 'frontend/src/api.ts']);
  expect(result.matches.map(m => m.file)).toEqual(['lines/hy', 'shared'].flatMap(layer =>
    ['api', 'back'].map(n => '.nonllis/spec/' + layer + '/' + n + '.md')));
  for (const { file, hits } of result.matches) {
    if (file.endsWith('back.md')) {
      expect(hits).toEqual([{ path: 'backend/src/api.ts', rule: 'backend/src/api.ts', source: 'both', kind: 'exact' }]);
    } else {
      expect(hits.map(h => [h.path, h.memberPath, h.source])).toEqual([
        ['backend/src/api.ts', 'src/api.ts', 'both'], ['frontend/src/api.ts', 'src/api.ts', 'planned'],
      ]);
    }
  }
  const unbound = await match({ paths: ['backend/src/api.ts'] });
  expect(unbound.line).toBeNull();
  expect(unbound.matches.map(m => m.file)).toEqual(['api', 'back'].map(n => '.nonllis/spec/shared/' + n + '.md'));
  await expect(match({ session, paths: ['lines/yt/backend/src/api.ts'] })).rejects.toThrow('相对路径');
  expect(tree(project)).toEqual(before);
});

it('路径只用于比对，不跟随链接、读取硬链接或展开代码示例', async () => {
  const file = join(home, 'outside.md');
  save(file, rule('link'));
  mkdirSync(join(dot, 'spec'));
  symlinkSync(file, join(dot, 'spec/linked.md'));
  linkSync(file, join(dot, 'spec/hard.md'));
  symlinkSync(home, join(cwd, 'link'));
  save(join(dot, 'spec/visible.md'), rule('link'));
  const match = (path, opts = {}) => matchSpecs(root, { host: 'pi', paths: [path], ...opts }, cwd);
  const first = await match('link/new.md');
  expect(first.matches.map(m => m.file)).toEqual(['.nonllis/spec/visible.md']);
  for (const path of ['/', '../other', 'a//b', 'a/./b', 'a/..', 'x/../y', './..', '.git/config', 'C:\\foo', '~/.x',
    '/outside', 'x\\y', 'file://outside', 'x\tb', 'x\u2028y', 'foo*', '?.md', '']) {
    await expect(match(path), path).rejects.toThrow('相对路径');
  }
  const miss = await match('zero');
  expect(miss.matches).toEqual([]);
  expect(printMatches(miss, false)).toContain('未命中规范');
  active('large');
  const path = join(dot, 'tasks', name, 'prd.md');
  rmSync(path);
  symlinkSync(file, path);
  await expect(match('link', { session })).rejects.toThrow(/document paths/);
  rmSync(join(dot, 'spec'), { recursive: true });
  symlinkSync(home, join(dot, 'spec'));
  await expect(match('link')).rejects.toThrow(/symbolic link/);
});

it('路由不将其他客户的规范文件或任务文件作为本线改动，不向链接成员发起查询', async () => {
  const fx = makePolyrepo(join(home, 'other-line'));
  const project = fx.platform;
  const dot = join(project, '.nonllis');
  save(join(dot, 'RUNTIME/sessions', keys.pi + '.json'), { task: name, checkout: '.', line: 'hy' });
  save(join(dot, 'tasks/lines/hy', name, 'task.json'), { name, status: 'in_progress', line: 'hy', title: 'example' });
  save(join(dot, 'spec/shared/all.md'), rule('**/*.md'));
  save(join(dot, 'spec/lines/yt/private.md'), rule('x'));
  save(join(dot, 'tasks/lines/yt/other/prd.md'), 'other task');
  const lookup = () => matchSpecs(root, { host: 'pi', session }, project);
  expect(JSON.stringify(await lookup())).not.toContain('lines/yt/');
  const outside = join(home, 'outside');
  git('init', '-q', '-b', 'main', outside);
  save(join(outside, 'private.md'), 'outside');
  const line = fx.lineRepo('hy', 'backend');
  renameSync(line, line + '-previous');
  symlinkSync(outside, line);
  await expect(lookup()).rejects.toThrow(/Missing checkout for task.*hy/);
  // 未选线时同样核对清单中的路径，不能将成员主检出经链接替换为另一个仓。
  renameSync(fx.backend, fx.backend + '-previous');
  symlinkSync(outside, fx.backend);
  await expect(matchSpecs(root, { host: 'pi', paths: ['backend/private.md'] }, project)).rejects.toThrow(/member|link/i);
});

function bindPlan(project, path) {
  const meta = join(project, '.nonllis');
  save(join(meta, 'RUNTIME/sessions', keys.pi + '.json'), { task: name, checkout: '.' });
  save(join(meta, 'tasks', name, 'task.json'), { name, title: 'paths', status: 'in_progress' });
  save(join(meta, 'tasks', name, 'prd.md'), plan(path));
  save(join(meta, 'spec/shared/path.md'), rule('**/*.ts'));
  return (opts = { session }) => matchSpecs(root, { host: 'pi', ...opts }, project);
}

it('嵌套项目没有独立 Git 时保留计划并跳过外层仓库', async () => {
  git('init', '-q', '-b', 'main', home);
  save(join(home, 'outside.ts'), 'outside');
  save(join(cwd, 'src/main.ts'), 'nested');
  const result = await bindPlan(cwd, 'src/main.ts')();
  expect(result.matches[0].hits.map(h => [h.path, h.source])).toEqual([['src/main.ts', 'planned']]);
  expect(result.warnings.join()).toContain('Git 改动不可用');
});

it('清单成员只是外仓的普通目录时不把外仓文件归为成员改动', async () => {
  const fx = makePolyrepo(join(home, 'plain-member'), { lines: [] });
  fx.writeReposJson({ root: '.', repos: [{ id: 'plain', path: 'plain' }] });
  save(join(fx.platform, 'local.ts'), 'platform');
  save(join(fx.platform, 'plain/src/main.ts'), 'nested');
  const result = await bindPlan(fx.platform, 'plain/src/main.ts')();
  expect(result.matches[0].hits.map(h => [h.path, h.source])).toEqual([
    ['plain/src/main.ts', 'planned'], ['local.ts', 'changed'],
  ]);
  expect(result.warnings.join()).toContain('Git 改动不可用');
});

it('根目录成员只采集一次，计划和改动共用逻辑路径', async () => {
  const fx = makePolyrepo(join(home, 'root-member'), { lines: [] });
  fx.writeReposJson({ root: '.', repos: [{ id: 'root-repo', path: '.' }] });
  const path = 'src/main.ts';
  save(join(fx.platform, path), 'member');
  const match = bindPlan(fx.platform, path);
  expect((await match()).matches[0].hits).toEqual([{ path, source: 'both', rule: '**/*.ts', kind: 'glob' }]);
  expect((await match({ paths: [path] })).matches[0].hits.map(h => h.source)).toEqual(['planned']);
});

it.each(['lines', '.'])('主检出和客户线共用 %s，不把其他线物理路径当作计划', async container => {
  const fx = makePolyrepo(join(home, 'shared-container'));
  const repos = [{ id: 'backend', path: 'backend' }];
  fx.writeReposJson({ root: container, repos, lines: { dir: container, repos } });
  const prefix = container === '.' ? '' : container + '/';
  const path = prefix + 'backend/src/main.ts';
  if (container === '.') {
    for (const line of ['hy', 'yt']) {
      await fx.git(['worktree', 'add', join(fx.platform, line, 'backend'), '-b', 'root-' + line, 'main'], fx.backend);
    }
  } else {
    await fx.git(['worktree', 'add', join(fx.platform, container, 'backend'), '-b', 'shared-main', 'main'], fx.backend);
  }
  const match = bindPlan(fx.platform, path);
  save(join(fx.platform, '.nonllis/RUNTIME/lines', keys.pi + '.json'), { line: 'hy' });
  save(join(fx.platform, container, 'hy/backend/src/main.ts'), 'hy');
  const result = await match();
  expect(result.line).toBe('hy');
  expect(result.matches[0]?.hits.map(h => [h.path, h.source])).toEqual([[path, 'both']]);
  await expect(match({ session, paths: [prefix + 'yt/backend/src/main.ts'] })).rejects.toThrow('相对路径');
});

it.each(['yt', null])('查询会话规范期间选线改成 %s 时拒绝返回上一条线的依据', async line => {
  const fx = makePolyrepo(join(home, 'spec-session'));
  const meta = join(fx.platform, '.nonllis');
  const selection = join(meta, 'RUNTIME/lines', keys.pi + '.json');
  const match = bindPlan(fx.platform, 'backend/src/main.ts');
  save(selection, { line: 'hy' });
  const advice = await import('../../extensions/nonllis/spec-advice.ts');
  const original = advice.specAdvice;
  const spy = vi.spyOn(advice, 'specAdvice').mockImplementationOnce((scope, exec, ...rest) =>
    original(scope, (...args) => {
      if (line) save(selection, { line });
      else rmSync(selection, { force: true });
      return exec(...args);
    }, ...rest));
  try {
    await expect(match()).rejects.toThrow('任务或检出已切换');
  } finally { spy.mockRestore(); }
});

it('只读查询以绑定项目为准，不能沿用调用者的其他仓目录和索引', async () => {
  const outside = join(home, 'foreign');
  git('init', '-q', '-b', 'main', outside);
  git('init', '-q', '-b', 'main');
  save(join(outside, 'private.ts'), 'outside');
  save(join(cwd, 'src/main.ts'), 'local');
  const match = bindPlan(cwd, 'src/main.ts');
  vi.stubEnv('GIT_DIR', join(outside, '.git'));
  vi.stubEnv('GIT_WORK_TREE', outside);
  vi.stubEnv('GIT_INDEX_FILE', join(outside, '.git/index'));
  const before = tree(home);
  const result = await match();
  expect(result.matches[0].hits.map(h => [h.path, h.source])).toEqual([['src/main.ts', 'both']]);
  expect(tree(home)).toEqual(before);
});

it.each(['.', 'same'])('两个不同成员有相同逻辑路径 %s 时不把一个成员的改动并入无归属的计划', async path => {
  const fx = makePolyrepo(join(home, 'ambiguous'));
  fx.writeReposJson({ root: '.', repos: [{ id: 'backend', path }, { id: 'frontend', path }],
    lines: DEFAULT_REPOS_JSON.lines });
  const target = path === '.' ? 'src/main.ts' : 'same/src/main.ts';
  const match = bindPlan(fx.platform, target);
  save(join(fx.platform, '.nonllis/RUNTIME/lines', keys.pi + '.json'), { line: 'hy' });
  save(join(fx.lineRepo('hy', 'frontend'), 'src/main.ts'), 'frontend');
  await expect(match()).rejects.toThrow('成员路径重复');
});

it('根成员按线异地检出时保留纪律根元数据，主检出的同名代码不参与归并', async () => {
  const fx = makePolyrepo(join(home, 'root-and-line'));
  fx.writeReposJson({ root: '.', repos: [{ id: 'backend', path: '.' }],
    lines: { dir: 'lines', repos: [{ id: 'backend', path: 'backend' }] } });
  const dot = join(fx.platform, '.nonllis');
  const match = bindPlan(fx.platform, 'src/main.ts');
  save(join(dot, 'RUNTIME/lines', keys.pi + '.json'), { line: 'hy' });
  save(join(dot, 'spec/shared/meta.md'), rule('.nonllis/spec/shared'));
  save(join(fx.platform, 'src/main.ts'), 'platform');
  save(join(fx.lineRepo('hy', 'backend'), 'src/other.ts'), 'hy');
  const result = await match();
  expect(result.matches.find(m => m.file.endsWith('path.md')).hits.map(h => [h.path, h.source]))
    .toEqual([['src/main.ts', 'planned'], ['src/other.ts', 'changed']]);
  expect(result.matches.find(m => m.file.endsWith('meta.md'))?.hits.map(h => h.path))
    .toContain('.nonllis/spec/shared/meta.md');
  for (const [key, path] of Object.entries({ main: 'src/main.ts', private: 'lines/yt/backend/private.ts',
    other: '.nonllis/spec/lines/yt/secret.md' })) save(join(dot, 'spec/shared', key + '.md'), rule(path));
  const inspect = () => diagnose('pi', [], { session }, fx.platform);
  const before = await inspect();
  save(join(fx.platform, 'lines/yt/backend/private.ts'), 'private');
  save(join(dot, 'spec/lines/yt/secret.md'), 'private');
  expect(await inspect()).toEqual(before);
  expect(before.issues.filter(i => i.kind === 'missing-target').map(i => i.rule)).toContain('src/main.ts');
});

it('线容器和成员都在根时，只过滤实际线前缀，保留单文件与本仓已有目录', async () => {
  const fx = makePolyrepo(join(home, 'root-container'), { lines: [] });
  const repos = [{ id: 'backend', path: '.' }];
  fx.writeReposJson({ root: '.', repos, lines: { dir: '.', repos } });
  for (const line of ['hy', 'yt']) {
    await fx.git(['worktree', 'add', join(fx.platform, line), '-b', 'root-' + line, 'main'], fx.platform);
  }
  const target = 'src/x.ts';
  const match = bindPlan(fx.platform, target);
  save(join(fx.platform, '.nonllis/RUNTIME/lines', keys.pi + '.json'), { line: 'hy' });
  save(join(fx.platform, 'src/root.ts'), 'main');
  save(join(fx.platform, 'hy', target), 'hy');
  save(join(fx.platform, 'yt', target), 'yt');
  const result = await match({ session, paths: ['new.ts'] });
  expect(result.matches[0].hits.map(h => [h.path, h.source])).toEqual([
    ['new.ts', 'planned'], [target, 'both'],
  ]);
  await expect(match({ session, paths: ['yt/' + target] })).rejects.toThrow('相对路径');
  await expect(match({ paths: ['hy/' + target] })).rejects.toThrow('相对路径');
});

it.each(['pi', 'codex', 'codex-compact', 'omp'])('%s 组合消息的两个阶段之间改选，不能留下旧线摘要或规范', async phase => {
  const host = phase.split('-')[0];
  const fx = makePolyrepo(join(home, 'late-line'));
  const project = fx.platform;
  const meta = join(project, '.nonllis');
  bindPlan(project, 'backend/src/main.ts');
  const selection = join(meta, 'RUNTIME/lines', keys.pi + '.json');
  save(selection, { line: 'hy' });
  save(join(meta, 'spec/lines/hy/obsolete.md'), rule('backend/src'));
  const ws = await resolvePolyWorkspace(fx.exec, project, project, keys.pi, {});
  let switched = false;
  const exec = (cmd, args, opts) => {
    if (args.includes('--symbolic-full-name') && args.some(s => s.startsWith('--glob='))) {
      save(selection, { line: 'yt' });
      switched = true;
    }
    return fx.exec(cmd, args, opts);
  };
  const capabilities = { host, workflow: 'on', delegation: 'review' };
  const binding = { ws, exec, capabilities, ...capabilities };
  const pkg = packageFor(root, host);
  const compact = phase === 'codex-compact';
  let text;
  if (host === 'pi') {
    text = Object.values(await renderPiSections(ws, exec, pkg, capabilities, { firstTurn: true })).join('\n');
  } else if (host === 'codex') {
    const { codexContext } = await import('../../codex/hooks.ts');
    const result = await codexContext(compact ? 'SessionStart' : 'UserPromptSubmit',
      { source: compact ? 'compact' : 'turn' }, binding, pkg);
    text = result.hookSpecificOutput.additionalContext;
  } else {
    const { ompContext } = await import('../../omp/host.mjs');
    text = await ompContext(binding, { agent: { kind: 'main' } }, pkg);
  }
  expect(switched).toBe(true);
  expect(text).toContain('[nonllis-warning]');
  expect(text).toContain('Delegation: review.');
  expect(text).not.toMatch(/lines\/hy|DMS\/HY|obsolete\.md|Customer line: hy/);
});

it.each(hosts)('%s 工作流开启也不能把未登记的相邻仓作为任务树，回执和后续状态一致', async host => {
  const { executeTool } = await import('../../extensions/nonllis/tools.ts');
  const { collectInjectionExtras, renderStartup, renderState } = await import('../../extensions/nonllis/runtime.ts');
  const fx = makePolyrepo(join(home, 'reuse'));
  const dot = join(fx.platform, '.nonllis');
  const path = 'trees/old';
  const checkout = join(fx.platform, path, 'backend');
  git('init', '-q', '-b', 'main', checkout);
  bindPlan(fx.platform, 'backend/src/new.ts');
  save(join(dot, 'tasks', name, 'task.json'), { name, status: 'in_progress', title: 'wrong tree', worktree_path: path,
    worktree_bases: { backend: 'main' } });
  save(join(checkout, 'src/new.ts'), 'other');
  const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, keys.pi, {});
  const capabilities = { host, workflow: 'on', delegation: 'review' };
  const packageRoot = packageFor(root, host);
  const response = await executeTool('nonllis_task', { action: 'start', name },
    { ws, cwd: fx.platform, exec: fx.exec, capabilities, packageRoot });
  expect(response.ok).toBe(true);
  for (const text of [response.text, await renderState(ws, fx.exec, packageRoot, { capabilities }),
    await renderStartup(ws, fx.exec, packageRoot, capabilities)]) {
    expect(text).toContain('[nonllis-warning]');
    expect(text).not.toContain(checkout);
    expect(text).not.toContain('Specs to read:');
  }
  expect(await collectInjectionExtras(ws, fx.exec)).toEqual({});
});

it('根成员作为最后的兜底，单字母成员也按较具体的逻辑路径归属', async () => {
  const fx = makePolyrepo(join(home, 'short-member'), { lines: [] });
  fx.writeReposJson({ root: '.', repos: [{ id: 'platform', path: '.' }, { id: 'other', path: 'a' }] });
  await fx.git(['worktree', 'add', join(fx.platform, 'a'), '-b', 'short', 'main'], fx.backend);
  save(join(fx.platform, 'a/src/main.ts'), 'member');
  const match = bindPlan(fx.platform, 'a/src/main.ts');
  save(join(fx.platform, '.nonllis/spec/shared/code.md'), rule('src/main.ts'));
  const result = await match();
  expect(result.matches.find(m => m.file.endsWith('code.md'))?.hits).toEqual([
    { path: 'a/src/main.ts', memberPath: 'src/main.ts', rule: 'src/main.ts', kind: 'exact', source: 'both' },
  ]);
  const report = await diagnose('pi', ['a/src/main.ts'], {}, fx.platform);
  expect(report.issues.filter(i => i.kind === 'missing-target')).toEqual([]);
});

it.each([
  ['实际检出', [{ id: 'backend', path: 'backend' }, { id: 'frontend', path: './backend/' }]],
  ['线成员标识', [{ id: 'backend', path: 'backend' }, { id: 'backend', path: 'frontend' }]],
])('拒绝重复的%s，不在两个逻辑成员间猜测来源', async (reason, repos) => {
  const fx = makePolyrepo(join(home, 'physical-collision'));
  fx.writeReposJson({ ...DEFAULT_REPOS_JSON, lines: { dir: 'lines', repos } });
  const match = bindPlan(fx.platform, 'frontend/src/new.ts');
  save(join(fx.platform, '.nonllis/RUNTIME/lines', keys.pi + '.json'), { line: 'hy' });
  save(join(fx.lineRepo('hy', 'backend'), 'src/new.ts'), 'hy');
  await expect(match()).rejects.toThrow(reason + '重复');
});

it.each(['startup', 'resume', 'fork', 'compact'])('Codex %s 单独启动或恢复中撤销平铺任务，不留旧任务树', async source => {
  const { codexContext } = await import('../../codex/hooks.ts');
  const fx = makePolyrepo(join(home, 'revoked'));
  const project = fx.platform;
  const dot = join(project, '.nonllis');
  const file = join(dot, 'RUNTIME/sessions', keys.codex + '.json');
  const code = join(project, 'trees/current/backend');
  await fx.git(['worktree', 'add', '-q', '-b', 'active-revoked', code], fx.backend);
  save(file, { task: name, checkout: '.' });
  save(join(dot, 'tasks', name, 'task.json'), {
    name, title: 'test', status: 'in_progress', worktree_path: 'trees/current',
    branch: 'active-revoked', worktree_bases: { backend: 'main' },
  });
  const ws = await resolvePolyWorkspace(fx.exec, project, project, keys.codex, {});
  const run = exec => codexContext('SessionStart', { source },
    { ws, exec, workflow: 'on', delegation: 'review' }, packageFor(root, 'codex'));
  expect((await run(fx.exec)).hookSpecificOutput.additionalContext).toContain(code);
  let changed = false;
  const result = await run((cmd, args, opts) => {
    if (isBranch(args) && opts?.cwd === code) {
      save(file, { task: null, checkout: '.' });
      changed = true;
    }
    return fx.exec(cmd, args, opts);
  });
  expect(changed).toBe(true);
  const text = result.hookSpecificOutput.additionalContext;
  expect(text).toContain('[nonllis-warning]');
  expect(text).toContain('Delegation: review.');
  expect(text).not.toMatch(/active-revoked|trees\/current/);
});

it('Git 返回时使用最新规范，对查询期间改变的成员布局要求重查', async () => {
  const fx = makePolyrepo(join(home, 'metadata-change'), { lines: [] });
  const meta = join(fx.platform, '.nonllis');
  fx.writeReposJson({ root: '.', repos: DEFAULT_REPOS_JSON.repos });
  const match = bindPlan(fx.platform, 'backend/src/main.ts');
  const file = join(meta, 'spec/shared/path.md');
  save(file, rule('old.ts'));
  const advice = await import('../../extensions/nonllis/spec-advice.ts');
  const original = advice.specAdvice;
  function change(update) {
    return vi.spyOn(advice, 'specAdvice').mockImplementationOnce((scope, exec, ...rest) =>
      original(scope, (...args) => {
        update();
        return exec(...args);
      }, ...rest));
  }
  const ruleChange = change(() => save(file, rule('src/main.ts')));
  try {
    expect((await match()).matches[0]?.hits[0].rule).toBe('src/main.ts');
  } finally { ruleChange.mockRestore(); }
  const move = change(() => fx.writeReposJson({ root: 'other', repos: DEFAULT_REPOS_JSON.repos }));
  try {
    await expect(match()).rejects.toThrow(/成员|manifest|检出/);
  } finally { move.mockRestore(); }
});

async function movingTree() {
  const fx = makePolyrepo(join(home, 'moving-tree'), { lines: [] });
  const project = fx.platform;
  const match = bindPlan(project, 'backend/new.ts');
  const code = join(project, 'trees/current/backend');
  await fx.git(['worktree', 'add', '-q', '-b', 'work', code], fx.backend);
  save(join(project, '.nonllis/tasks', name, 'task.json'), {
    name, title: 'move', status: 'in_progress', worktree_path: 'trees/current',
    branch: 'work', worktree_bases: { backend: 'main' },
  });
  const ws = await resolvePolyWorkspace(fx.exec, project, project, keys.pi, {});
  let changed = false;
  function switchDuring(exec, startup = false) {
    return (cmd, args, opts) => {
      if (!changed && opts?.cwd === code &&
          (startup ? isBranch(args) : args.some(s => s.startsWith('--glob=')))) {
        git('-C', code, 'switch', '-qc', 'other');
        save(join(code, 'new.ts'), 'other');
        changed = true;
      }
      return exec(cmd, args, opts);
    };
  }
  return { fx, match, code, ws, switchDuring, changed: () => changed };
}

it.each(['换分支', '移除后原址另建'])('CLI 采集期间任务树%s，当轮撤回匹配', async mutation => {
  const { code, fx, match, switchDuring, changed } = await movingTree();
  expect((await match()).matches[0].hits[0].source).toBe('planned');
  const advice = await import('../../extensions/nonllis/spec-advice.ts');
  const original = advice.specAdvice;
  const spy = vi.spyOn(advice, 'specAdvice').mockImplementationOnce(async (scope, exec, ...rest) => {
    if (mutation === '换分支') return original(scope, switchDuring(exec), ...rest);
    await fx.git(['worktree', 'remove', code], fx.backend);
    git('init', '-q', '-b', 'work', code);
    save(join(code, 'foreign.ts'), 'other');
    return original(scope, exec, ...rest);
  });
  try {
    await expect(match()).rejects.toThrow(/检出|worktree|checkout/);
    expect(spy).toHaveBeenCalledOnce();
    if (mutation === '换分支') expect(changed()).toBe(true);
  } finally { spy.mockRestore(); }
});

it.each(['extras', 'state', 'startup', 'pi', 'codex', 'omp'])('%s 任务树采集期间换分支，撤回旧摘要和推荐', async phase => {
  const { collectInjectionExtras, renderSnapshot, renderStartup, renderState } = await import('../../extensions/nonllis/runtime.ts');
  const { code, fx, ws, switchDuring, changed } = await movingTree();
  const host = hosts.includes(phase) ? phase : 'pi';
  const caps = { host, workflow: 'on', delegation: 'review' };
  const pkg = packageFor(root, host);
  const exec = switchDuring(fx.exec, phase === 'startup');
  expect(await renderState(ws, fx.exec, pkg, { capabilities: caps })).toContain('path.md');
  if (phase === 'extras') {
    expect(await collectInjectionExtras(ws, exec)).toEqual({});
  } else {
    const text = phase === 'state' ? await renderState(ws, exec, pkg, { capabilities: caps })
      : phase === 'startup' ? await renderStartup(ws, exec, pkg, caps)
      : Object.values(await renderSnapshot(ws, exec, pkg, caps, { startup: true, state: true })).join('\n');
    expect(text).toContain('[nonllis-warning]');
    expect(text).not.toContain(code);
    expect(text).not.toMatch(/trees\/current|path\.md|branch: (work|other)/i);
  }
  expect(changed()).toBe(true);
});

it.each([true, false])('旧任务树未记录分支，区分分支切换和普通新增文件，切换=%s', async switchBranch => {
  const { code, fx, match, switchDuring, changed } = await movingTree();
  const file = join(fx.platform, '.nonllis/tasks', name, 'task.json');
  const task = JSON.parse(readFileSync(file, 'utf8'));
  delete task.branch;
  save(file, task);
  const advice = await import('../../extensions/nonllis/spec-advice.ts');
  const original = advice.specAdvice;
  const spy = vi.spyOn(advice, 'specAdvice').mockImplementationOnce((scope, exec, ...rest) => {
    if (switchBranch) return original(scope, switchDuring(exec), ...rest);
    save(join(code, 'new.ts'), 'work');
    return original(scope, exec, ...rest);
  });
  try {
    if (switchBranch) await expect(match()).rejects.toThrow(/检出/);
    else expect((await match()).matches[0].hits[0]).toMatchObject({ path: 'backend/new.ts', source: 'both' });
    expect(changed()).toBe(switchBranch);
  } finally { spy.mockRestore(); }
});

it('两个阶段间任务树换分支，不能拼接已过时的启动摘要', async () => {
  const { renderSnapshot } = await import('../../extensions/nonllis/runtime.ts');
  const { code, fx, ws } = await movingTree();
  let switched = false;
  const snapshot = await renderSnapshot(ws, fx.exec, root, { host: 'pi', workflow: 'on', delegation: 'review' }, {
    startup: true, state: true,
    source() {
      git('-C', code, 'switch', '-qc', 'other');
      switched = true;
    },
  });
  expect(switched).toBe(true);
  expect(snapshot.state).toContain('[nonllis-warning]');
  expect(snapshot.startup).toBeUndefined();
});

it.each(['match', 'startup', 'snapshot', 'extras', 'state'])('单仓关联检出从本目录采集期间换分支，%s 当轮撤回旧内容', async phase => {
  const { renderStartup, renderSnapshot, renderState, collectInjectionExtras } = await import('../../extensions/nonllis/runtime.ts');
  git('init', '-q', '-b', 'main');
  save(join(dot, 'spec/index.md'), '# Index');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
  const code = join(home, 'topic');
  git('worktree', 'add', '--quiet', '-b', 'topic', code);
  save(pointer('pi'), { task: name, checkout: '../topic' });
  save(join(code, '.nonllis/tasks', name, 'task.json'), { name, title: 'topic', status: 'in_progress' });
  save(join(code, '.nonllis/tasks', name, 'prd.md'), plan('next.ts'));
  save(join(code, '.nonllis/spec/linked.md'), rule('next.ts'));
  const match = () => matchSpecs(root, { host: 'pi', session }, code);
  expect((await match()).matches[0].hits[0].source).toBe('planned');
  const exec = inspectionExec(code);
  const ws = await resolvePolyWorkspace(exec, code, code, keys.pi, {});
  expect(ws.isWorktree).toBe(true);
  const caps = { host: 'pi', workflow: 'on', delegation: 'review' };
  let changed = false;
  function change() {
    if (changed) return;
    git('-C', code, 'switch', '-qc', 'other');
    save(join(code, 'next.ts'), 'other');
    changed = true;
  }
  const during = run => (cmd, args, opts) => {
    if (opts?.cwd === code && (phase === 'startup' ? isBranch(args) : args.some(s => s.startsWith('--glob=')))) change();
    return run(cmd, args, opts);
  };
  if (phase === 'match') {
    const advice = await import('../../extensions/nonllis/spec-advice.ts');
    const original = advice.specAdvice;
    const spy = vi.spyOn(advice, 'specAdvice').mockImplementationOnce((scope, run, ...rest) =>
      original(scope, during(run), ...rest));
    try { await expect(match()).rejects.toThrow(/检出|checkout/); }
    finally { spy.mockRestore(); }
  } else if (phase === 'extras') {
    expect(await collectInjectionExtras(ws, during(exec))).toEqual({});
  } else {
    const text = phase === 'startup' ? await renderStartup(ws, during(exec), root, caps)
      : phase === 'state' ? await renderState(ws, during(exec), root, { capabilities: caps })
      : Object.values(await renderSnapshot(ws, exec, root, caps, {
        startup: true, state: true, source: change,
      })).join('\n');
    expect(text).toContain('[nonllis-warning]');
    expect(text).not.toMatch(/linked\.md|Branch: |topic/);
  }
  expect(changed).toBe(true);
});

it.each(['single', 'main-member', 'line-member'])('普通检出也不能在 %s 分支切换后拼接旧摘要', async which => {
  const { renderSnapshot } = await import('../../extensions/nonllis/runtime.ts');
  const fx = makePolyrepo(join(home, 'shift'));
  const single = which === 'single';
  const project = single ? fx.backend : fx.platform;
  const code = which === 'line-member' ? fx.lineRepo('hy', 'backend') : fx.backend;
  bindPlan(project, single ? 'new.ts' : 'backend/new.ts');
  if (which === 'line-member') save(join(project, '.nonllis/RUNTIME/lines', keys.pi + '.json'), { line: 'hy' });
  const ws = await resolvePolyWorkspace(fx.exec, project, project, keys.pi, {});
  const source = () => git('-C', code, 'switch', '-qc', 'other');
  const snapshot = await renderSnapshot(ws, fx.exec, root, { host: 'pi', workflow: 'on', delegation: 'review' }, {
    startup: true, state: true, source,
  });
  expect(snapshot.state).toContain('[nonllis-warning]');
  expect(snapshot.startup).toBeUndefined();
});

it.each(['single', 'linked', 'remote', 'discover', 'adopt', 'main-member', 'line-member', 'after', 'remote-after'])(
  '首次启动或接续时切换分支 %s，写前暂停，写后撤回旧提示', async phase => {
    const { executeTool } = await import('../../extensions/nonllis/tools.ts');
    const fx = makePolyrepo(join(home, 'start-switch'));
    const multi = ['main-member', 'line-member', 'after'].includes(phase);
    const linked = ['linked', 'remote', 'discover', 'remote-after'].includes(phase);
    const checkout = linked ? join(home, 'topic') : multi ? fx.platform : fx.backend;
    if (linked) await fx.git(['worktree', 'add', '-q', '-b', 'topic', checkout], fx.backend);
    const project = linked && phase !== 'linked' ? fx.backend : checkout;
    const code = !multi ? checkout : phase === 'line-member' ? fx.lineRepo('hy', 'backend') : fx.backend;
    const dot = join(checkout, '.nonllis');
    const target = multi ? 'backend/next.ts' : 'next.ts';
    const task = join(dot, 'tasks', name, 'task.json');
    const status = phase === 'adopt' ? 'in_progress' : 'planning';
    save(task, { name, status, title: 'move' });
    const prd = '## Requirements\n- Add the route\n## Acceptance Criteria\n- [ ] New source matched\n';
    save(join(dirname(task), 'prd.md'), prd + plan(target));
    save(join(dot, 'spec/shared/before.md'), rule(target));
    if (phase === 'line-member') save(join(dot, 'RUNTIME/lines', keys.pi + '.json'), { line: 'hy' });
    const ws = await resolvePolyWorkspace(fx.exec, project, project, keys.pi, {});
    const file = join(ws.repoRoot, '.nonllis/RUNTIME/sessions', keys.pi + '.json');
    const after = phase.endsWith('after');
    let switched = false;
    const exec = async (cmd, args, opts) => {
      const answer = await fx.exec(cmd, args, opts);
      const hit = phase === 'discover' ? args[0] === 'worktree' :
        after ? existsSync(file) : isBranch(args);
      if (hit && !switched) {
        git('-C', code, 'switch', '-qc', 'other');
        save(join(dot, 'spec/shared/other.md'), rule(target));
        switched = true;
      }
      return answer;
    };
    const result = await executeTool('nonllis_task', { action: 'start', name },
      { ws, cwd: project, exec, packageRoot: root, capabilities: { host: 'pi', workflow: 'on', delegation: 'review' } });
    expect(switched).toBe(true);
    expect(result.ok).toBe(after);
    expect(result.ok ? result.text : result.error).toMatch(after ? /\[nonllis-warning\]/ : /checkout changed/i);
    expect(JSON.stringify(result)).not.toMatch(/Branch: |Repo backend:|Specs to read:|before\.md|other\.md/);
    expect(existsSync(file)).toBe(after);
    expect(JSON.parse(readFileSync(task, 'utf8')).status).toBe(after ? 'in_progress' : status);
  },
);

it.each(['legacy', 'branch', 'planning', 'deleted', 'steady'])('接续时复核实际任务树成员 %s，常驻成员未变也不能用错分支', async phase => {
  const { executeTool } = await import('../../extensions/nonllis/tools.ts');
  const { code, fx, ws } = await movingTree();
  const meta = join(fx.platform, '.nonllis');
  const file = join(meta, 'tasks', name, 'task.json');
  const own = join(meta, 'RUNTIME/sessions', keys.pi + '.json');
  rmSync(own);
  const task = JSON.parse(readFileSync(file, 'utf8'));
  if (phase === 'planning') {
    task.status = 'planning';
    save(join(dirname(file), 'prd.md'), '## Requirements\n- verify\n## Acceptance Criteria\n- [ ] visible\n' + plan('backend/new.ts'));
  }
  if (phase === 'legacy') delete task.branch;
  save(file, task);
  let observed = false;
  const exec = async (cmd, args, opts) => {
    const answer = await fx.exec(cmd, args, opts);
    if (!observed && isBranch(args)) {
      observed = true;
      if (phase === 'steady') save(join(code, 'new.ts'), 'ok');
      else if (phase === 'deleted') await fx.git(['worktree', 'remove', code], fx.backend);
      else git('-C', code, 'switch', '-qc', 'other');
    }
    return answer;
  };
  const result = await executeTool('nonllis_task', { action: 'start', name }, { ws, cwd: fx.platform, exec, packageRoot: root });
  expect(observed).toBe(true);
  expect(result.ok).toBe(phase === 'steady');
  expect(existsSync(own)).toBe(phase === 'steady');
  if (phase === 'steady') expect(result.text).toContain('path.md');
  else {
    expect(result.error).toMatch(/checkout changed/i);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(task);
  }
});

it.each(['held', 'changed', 'unbound'])('关联检出有同名任务 %s，回执、档位和规范必须来自同一目录', async phase => {
  const { executeTool } = await import('../../extensions/nonllis/tools.ts');
  git('init', '-q', '-b', 'main');
  save(join(dot, 'spec/index.md'), '# Index');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
  const dir = id => join(home, id, '.nonllis/tasks', name);
  const file = id => join(dir(id), 'task.json');
  for (const id of ['first', 'second']) {
    git('worktree', 'add', '--quiet', '-b', id, join(home, id));
    save(file(id), { name, status: phase === 'changed' && id === 'first' ? 'planning' : 'in_progress', title: id });
    save(join(dir(id), 'prd.md'), '## Requirements\n- verify\n## Acceptance Criteria\n- [ ] visible\n' + plan(id + '.ts'));
    save(join(home, id, '.nonllis/spec', id + '.md'), rule(id + '.ts'));
  }
  const own = pointer('pi');
  const select = id => save(own, { task: name, checkout: '../' + id });
  if (phase === 'held') select('second');
  if (phase === 'changed') select('first');
  const raw = inspectionExec(cwd);
  const ws = await resolvePolyWorkspace(raw, cwd, cwd, keys.pi, {});
  let changed = false;
  const exec = async (cmd, args, opts) => {
    const answer = await raw(cmd, args, opts);
    if (phase === 'changed' && !changed && JSON.parse(readFileSync(file('first'), 'utf8')).status === 'in_progress') {
      select('second');
      changed = true;
    }
    return answer;
  };
  const result = await executeTool('nonllis_task', { action: 'start', name, tier: 'normal' }, { ws, cwd, exec, packageRoot: root });
  if (phase === 'changed') {
    expect(changed).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.text).toContain('[nonllis-warning]');
    expect(result.text).not.toMatch(/first|second|Specs to read:|Code root:/);
  } else if (phase === 'held') {
    expect(result.ok).toBe(true);
    expect(result.text).toContain(join(home, 'second'));
    expect(result.text).toContain('second.md');
    expect(result.text).not.toContain('first');
    expect(JSON.parse(readFileSync(file('second'), 'utf8')).tier).toBe('normal');
    expect(JSON.parse(readFileSync(file('first'), 'utf8')).tier).toBeUndefined();
  } else {
    expect(result.ok).toBe(false);
    expect(existsSync(own)).toBe(false);
    for (const id of ['first', 'second']) expect(JSON.parse(readFileSync(file(id), 'utf8')).tier).toBeUndefined();
  }
});

it.each(['task', 'prd', 'link', 'owner', 'after'])('启动读分支时 %s 改变，保护新的任务记录与选择', async phase => {
  const { executeTool } = await import('../../extensions/nonllis/tools.ts');
  const fx = makePolyrepo(join(home, 'updated-state'), { lines: [] });
  const project = fx.platform;
  const own = join(project, '.nonllis/RUNTIME/sessions', keys.pi + '.json');
  const dir = join(project, '.nonllis/tasks', name);
  const file = join(dir, 'task.json');
  const prd = join(dir, 'prd.md');
  const initial = { name, status: 'planning', title: 'initial' };
  save(file, initial);
  save(prd, '## Requirements\n- change\n## Acceptance Criteria\n- [ ] done\n' + plan('backend/new.ts'));
  save(join(project, '.nonllis/spec/shared/path.md'), rule('backend/new.ts'));
  const ws = await resolvePolyWorkspace(fx.exec, project, project, keys.pi, {});
  let changed = false;
  const exec = async (cmd, args, opts) => {
    const answer = await fx.exec(cmd, args, opts);
    if (!changed && isBranch(args) && (phase !== 'after' || existsSync(own))) {
      changed = true;
      if (phase === 'owner') save(own, { task: null, checkout: '.' });
      if (phase === 'task') save(file, { ...initial, title: 'replacement' });
      if (phase === 'prd' || phase === 'after') save(prd, plan('another.md'));
      if (phase === 'link') {
        const outside = join(home, 'replacement');
        renameSync(prd, outside);
        symlinkSync(outside, prd);
      }
    }
    return answer;
  };
  const result = await executeTool('nonllis_task', { action: 'start', name }, { ws, cwd: project, exec, packageRoot: root });
  expect(changed).toBe(true);
  expect(result.ok).toBe(phase === 'after');
  if (phase === 'after') {
    expect(result.text).toContain('[nonllis-warning]');
    expect(result.text).not.toMatch(/Specs to read:|Branch: /);
  } else {
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(phase === 'task' ? { ...initial, title: 'replacement' } : initial);
    if (phase === 'owner') expect(JSON.parse(readFileSync(own, 'utf8')).task).toBe(null);
    else expect(existsSync(own)).toBe(false);
  }
});

async function duplicateCheckouts(side) {
  git('init', '-q', '-b', 'main');
  save(join(dot, 'spec/index.md'), '# Index');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
  const topic = join(home, 'topic');
  git('worktree', 'add', '--quiet', '-b', 'topic', topic);
  const project = side === 'main' ? cwd : topic;
  const owner = side === 'main' ? topic : cwd;
  const file = dir => join(dir, '.nonllis/tasks', name, 'task.json');
  for (const dir of [cwd, topic]) {
    save(file(dir), { name, title: dir === owner ? 'owner' : 'duplicate', status: 'in_progress' });
    save(join(dirname(file(dir)), 'prd.md'), plan('new.ts'));
    save(join(dir, '.nonllis/spec/task.md'), rule('new.ts'));
  }
  save(pointer('pi'), { task: name, checkout: side === 'main' ? '../topic' : '.' });
  const match = () => matchSpecs(root, { host: 'pi', session }, project);
  const exec = inspectionExec(project);
  const ws = await resolvePolyWorkspace(exec, project, project, keys.pi, {});
  return { project, owner, topic, file, match, exec, ws };
}

it.each(['main', 'linked'])('指针和当前 %s 检出各有同名任务，拒绝在另一副本上升档和推荐', async side => {
  const { executeTool } = await import('../../extensions/nonllis/tools.ts');
  const { project, owner, topic, file, match, exec, ws } = await duplicateCheckouts(side);
  const run = () => executeTool('nonllis_task', { action: 'start', name, tier: 'normal' }, { ws, cwd: project, exec, packageRoot: root });
  expect((await run()).ok).toBe(false);
  for (const dir of [cwd, topic]) expect(JSON.parse(readFileSync(file(dir), 'utf8')).tier).toBeUndefined();
  await expect(match()).rejects.toThrow(/checkout/i);
  rmSync(dirname(file(project)), { recursive: true });
  expect((await match()).root).toBe(owner);
  expect((await run()).text).toContain('task.md');
  expect(JSON.parse(readFileSync(file(owner), 'utf8')).tier).toBe('normal');
});

it.each(['list', 'timeout', 'here', 'there', 'switched', 'last-check', 'restored', 'merged', 'link', 'changed'])(
  '检出登记或同名副本状态为 %s，只有核实原任务目录已不存在才能在新目录接续', async fault => {
    const { executeTool } = await import('../../extensions/nonllis/tools.ts');
    const { project, owner, file, exec: raw, ws } = await duplicateCheckouts('main');
    const target = file(project);
    const origin = dirname(file(owner));
    const own = pointer('pi');
    const before = path => readFileSync(path, 'utf8');
    if (['last-check', 'restored', 'merged', 'link', 'changed'].includes(fault)) rmSync(origin, { recursive: true });
    if (fault === 'link') symlinkSync(join(home, 'absent'), origin);
    if (fault === 'restored' || fault === 'changed') {
      save(target, { name, title: 'planning', status: 'planning' });
      save(join(dirname(target), 'prd.md'), '## Requirements\n- check\n## Acceptance Criteria\n- [ ] ok\n' + plan('new.ts'));
    }
    const initial = before(target), pointerText = before(own);
    let failed = false;
    const exec = async (cmd, args, opts) => {
      const answer = await raw(cmd, args, opts);
      const list = args[0] === 'worktree' && args[1] === 'list';
      const identity = args.includes('--git-common-dir');
      if (!failed && ((list && ['list', 'timeout'].includes(fault)) ||
        (identity && opts.cwd === (fault === 'here' ? project : owner) && ['here', 'there'].includes(fault)))) {
        failed = true;
        if (fault === 'timeout') throw Error('test timeout');
        return { code: 1, stdout: '', stderr: 'unverified' };
      }
      if (!failed && ((fault === 'switched' && list) || (fault === 'last-check' && identity && opts.cwd === owner) ||
        (['restored', 'changed'].includes(fault) && isBranch(args)))) {
        failed = true;
        if (fault === 'restored') save(file(owner), { name, title: 'recreated', status: 'in_progress' });
        else git('-C', owner, 'switch', '-qc', 'another');
      }
      return answer;
    };
    const result = await executeTool('nonllis_task', { action: 'start', name, tier: 'normal' },
      { ws, cwd: project, exec, packageRoot: root });
    expect(failed).toBe(!['merged', 'link'].includes(fault));
    if (fault === 'merged') {
      expect(result.ok).toBe(true);
      expect(result.text).toContain('task.md');
      expect(JSON.parse(before(target)).tier).toBe('normal');
    } else {
      expect(before(target)).toBe(initial);
      expect(before(own)).toBe(pointerText);
      expect(result.ok).toBe(false);
      if (existsSync(file(owner))) expect(JSON.parse(before(file(owner))).tier).toBeUndefined();
    }
  },
);

it.each(['discover', 'held-discover', 'held', 'steady', 'detached', 'adopt', 'fail', 'copied', 'tag', 'tag-adopt', 'prefix', 'tag-prefix'])(
  '关联目录发起主检出任务 %s，发现、登记、落盘和回执采用同一目标分支', async phase => {
    const { executeTool } = await import('../../extensions/nonllis/tools.ts');
    const { project, owner, file, exec: raw, ws } = await duplicateCheckouts('linked');
    rmSync(dirname(file(project)), { recursive: true });
    const held = phase.startsWith('held');
    const own = pointer('pi');
    if (!held) rmSync(own);
    if (phase === 'detached') git('-C', owner, 'switch', '--detach', '-q');
    const branch = phase === 'detached' ? 'HEAD' : phase.endsWith('prefix') ? 'heads/main' : 'main';
    if (phase.endsWith('prefix')) git('-C', owner, 'switch', '-qc', branch);
    if (phase.startsWith('tag')) git('-C', owner, 'tag', branch);
    const task = { name, title: 'active', status: phase.endsWith('adopt') ? 'in_progress' : 'planning' };
    save(file(owner), task);
    save(join(dirname(file(owner)), 'prd.md'), '## Requirements\n- check\n## Acceptance Criteria\n- [ ] ok\n' + plan('new.ts'));
    let switched = false;
    const exec = async (cmd, args, opts) => {
      const answer = await raw(cmd, args, opts);
      if (!switched && phase.endsWith('discover') && args[0] === 'worktree') {
        git('-C', owner, 'switch', '-qc', 'another');
        switched = true;
      }
      if (phase === 'copied' && isBranch(args)) save(file(project), { ...task, title: 'copy' });
      if (phase === 'fail' && isBranch(args)) return { code: 1, stdout: '', stderr: 'failure' };
      return answer;
    };
    const result = await executeTool('nonllis_task', { action: 'start', name }, { ws, cwd: project, exec, packageRoot: root });
    expect(switched).toBe(phase.endsWith('discover'));
    const stored = JSON.parse(readFileSync(file(owner), 'utf8'));
    if (switched || phase === 'fail' || phase === 'copied') {
      if (phase === 'copied') expect(JSON.parse(readFileSync(file(project), 'utf8')).title).toBe('copy');
      expect(result.ok).toBe(false);
      expect(stored).toEqual(task);
      expect(existsSync(own)).toBe(held);
    } else {
      expect(result.ok).toBe(true);
      expect(result.text).toContain('task.md');
      if (!phase.endsWith('adopt')) {
        expect(result.text).toContain('Branch: ' + branch);
        expect(stored.branch).toBe(branch);
      }
      expect(JSON.parse(readFileSync(own, 'utf8'))).toMatchObject({ task: name, checkout: '.', branch });
    }
  },
);

const diagnose = (host, paths, options = {}, project = cwd) =>
  matchSpecs(root, { kind: 'specDoctor', host, paths, ...options }, project);

it.each(hosts)('%s 规范诊断关联同路径归档、日志和测试，历史原文不进入结果', async host => {
  git('init', '-q', '-b', 'main');
  active('normal');
  save(join(dot, 'tasks', name, 'prd.md'), plan('src/a.ts'));
  save(join(dot, 'spec/index.md'), '# Index');
  save(join(dot, 'spec/base.md'), rule('src'));
  save(join(dot, 'spec/gone.md'), rule('removed.ts'));
  save(join(dot, 'spec/limit.md'), rule('src/*.ts').replace('read-when:', 'max-lines: 1\nread-when:'));
  save(join(dot, 'spec/bad.md'), 'PRIVATE');
  save(join(cwd, 'src/a.ts'), 'file');
  save(join(cwd, 'test/aaa.ts'), 'test');
  save(join(cwd, 'test/a.test.ts'), 'test');
  save(join(cwd, 'test/gone.ts'), 'test');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'PRIVATE\n\nTask: 01-01-old');
  const commit = git('rev-parse', 'HEAD').trim();
  const archive = '.nonllis/tasks/archive/2026-01/01-01-old';
  save(join(cwd, archive, 'task.json'), { name: '01-01-old', status: 'completed', title: 'PRIVATE' });
  save(join(dot, 'workspace/non/journal-1.md'), '## Session 1: PRIVATE\n**Task**: 01-01-old\n| `' + commit + '` | PRIVATE |');
  rmSync(join(cwd, 'test/gone.ts'));
  const before = tree(home);
  const result = await diagnose(host, ['other.ts'], { session });
  expect(result.history).toEqual([expect.objectContaining({
    task: '01-01-old', commit, paths: ['src/a.ts'], archive,
    journal: { path: '.nonllis/workspace/non/journal-1.md', session: 1 },
    tests: [{ path: 'test/a.test.ts', present: true, sameName: true },
      { path: 'test/aaa.ts', present: true, sameName: false }, { path: 'test/gone.ts', present: false, sameName: false }],
  })]);
  expect(result.issues.map(i => i.kind)).toEqual(['uncovered', 'invalid-metadata', 'missing-target', 'over-limit']);
  expect(printMatches(result, false)).toContain('已失效');
  expect(printMatches(result, true)).not.toContain('PRIVATE');
  expect((await diagnose(host, ['other.ts'])).history).toEqual([]);
  expect((await diagnose(host, [])).issues).toHaveLength(3);
  expect(tree(home)).toEqual(before);
  save(join(dot, 'tasks/archive/2026-02/01-01-old/task.json'), { name: '01-01-old', status: 'completed', line: 'sf' });
  expect((await diagnose(host, ['src/a.ts'])).history).toEqual([]);
});

it.each(hosts)('%s 旧指针按目录确认客户线，配置丢失时拒绝混入同名规范或历史', async host => {
  const fx = makePolyrepo(join(home, 'doctor'), { lines: ['hy', 'sf'] });
  const meta = join(fx.platform, '.nonllis');
  save(join(meta, 'RUNTIME/sessions', keys[host] + '.json'), { task: name, checkout: '.' });
  save(join(meta, 'tasks/lines/sf', name, 'task.json'), { name, title: 'task', status: 'in_progress' });
  save(join(meta, 'spec/lines/sf/code.md'), rule('src'));
  save(join(meta, 'spec/lines/hy/code.md'), rule('PRIVATE'));
  const member = fx.lineRepo('sf', 'backend');
  save(join(member, 'src/a.ts'), 'a');
  save(join(member, 'test/a.test.ts'), 'test');
  await fx.git(['add', 'src', 'test'], member);
  await fx.git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'test\n\nTask: 01-01-old'], member);
  const oid = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: member, encoding: 'utf8' }).trim();
  save(join(meta, 'workspace/non/journal-1.md'), '## Session 1: old\n**Task**: 01-01-old\n| `' + oid + '` | old |');
  const archive = join(meta, 'tasks/archive/2026-01/01-01-old/task.json');
  const record = { name: '01-01-old', status: 'completed', line: 'hy' };
  save(archive, record);
  const run = () => diagnose(host, ['backend/src/a.ts'], { session }, fx.platform);
  const initial = await run();
  expect(initial.line).toBe('sf');
  expect(initial.matches.map(m => m.file)).toEqual(['.nonllis/spec/lines/sf/code.md']);
  expect(initial.history).toEqual([]);
  expect(JSON.stringify(initial)).not.toContain('PRIVATE');
  save(archive, { ...record, line: 'sf' });
  expect((await run()).history[0].tests[0].path).toBe('backend/test/a.test.ts');
  save(join(fx.platform, 'shared.ts'), 'shared');
  save(join(fx.platform, 'test/hy.test.ts'), 'hy');
  await fx.git(['add', 'shared.ts', 'test'], fx.platform);
  await fx.git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'hy\n\nTask: 01-01-old'], fx.platform);
  const platform = () => diagnose(host, ['shared.ts'], { session }, fx.platform);
  expect((await platform()).history).toEqual([]);
  save(join(meta, 'tasks/lines/hy/01-01-old/task.json'), { ...record, status: 'in_progress' });
  expect((await platform()).history).toEqual([]);
  expect((await run()).history).toEqual([]);
  fx.removeReposJson();
  const before = tree(fx.platform);
  await expect(run()).rejects.toThrow(/Restore repos.json lines|客户线/);
  expect(tree(fx.platform)).toEqual(before);
});

it('规范诊断不向父仓借历史，不允许自由 Git 参数', async () => {
  git('init', '-q', '-b', 'main');
  save(join(dot, 'spec/index.md'), '# Index');
  const nested = join(cwd, 'sub');
  save(join(nested, '.nonllis/spec/index.md'), '# Index');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'nested');
  const info = await diagnose('pi', ['src/file'], {}, nested);
  expect(info.history).toEqual([]);
  expect(info.warnings.join()).toContain('Git');
  await expect(inspectionExec(cwd)('git', ['log', '--all'], { cwd })).rejects.toThrow('Unexpected');
  await expect(diagnose('pi', ['../escape'])).rejects.toThrow();
});

it('无路径诊断区分无法路由的 ./ 前缀和合法目录尾斜线', async () => {
  save(join(cwd, 'src/a.ts'), 'file');
  save(join(dot, 'spec/index.md'), '# Index');
  save(join(dot, 'spec/base.md'), rule('./src/a.ts'));
  save(join(dot, 'spec/dir.md'), rule('src/'));
  expect((await diagnose('pi', [])).issues).toEqual([{ kind: 'invalid-rule', path: '.nonllis/spec/base.md' }]);
});

it('任务树未绑定根成员时仍查可见成员的裸规则，显式前缀不能跨仓回退', async () => {
  const { fx, code } = await movingTree();
  fx.writeReposJson({ repos: [...DEFAULT_REPOS_JSON.repos, { id: 'platform', path: '.' }] });
  const base = join(fx.platform, '.nonllis/spec');
  save(join(base, 'bare.md'), rule('new.ts'));
  save(join(base, 'scoped.md'), rule('frontend/new.ts'));
  save(join(code, 'new.ts'), 'new');
  save(join(code, 'frontend/new.ts'), 'nested');
  const result = await diagnose('pi', [], { session }, fx.platform);
  expect(result.matches.map(m => m.file)).toContain('.nonllis/spec/bare.md');
  expect(result.issues.filter(i => i.kind === 'missing-target').map(i => i.rule)).toEqual(['frontend/new.ts']);
});

it('清单声明本身不能证明成员目录已经存在', async () => {
  const fx = makePolyrepo(join(home, 'future-member'), { lines: [] });
  fx.writeReposJson({ repos: [{ id: 'future', path: 'future' }] });
  save(join(fx.platform, '.nonllis/spec/shared/future.md'), rule('future/'));
  const missing = async () => (await diagnose('pi', [], {}, fx.platform)).issues.filter(i => i.kind === 'missing-target');
  expect(await missing()).toHaveLength(1);
  mkdirSync(join(fx.platform, 'future'));
  expect(await missing()).toEqual([]);
});

it('规范元数据按路由保留 BOM，不能在无路径诊断中漏报', async () => {
  save(join(dot, 'spec/index.md'), '# Index');
  save(join(cwd, 'src/a.ts'), 'file');
  save(join(dot, 'spec/bom.md'), '\uFEFF' + rule('src'));
  expect((await diagnose('pi', ['src/a.ts'])).matches).toEqual([]);
  expect((await diagnose('pi', [])).issues).toEqual([{ kind: 'invalid-metadata', path: '.nonllis/spec/bom.md' }]);
});

it.each(hosts)('%s 正式任务预检不改变检出、索引或指针，计划不证明有测试覆盖', async host => {
  git('init', '-q', '-b', 'main');
  active();
  save(join(dot, 'tasks', name, 'prd.md'), plan('src/a.test.ts'));
  save(join(dot, 'spec/src.md'), rule('src'));
  git('add', '.nonllis/spec/src.md');
  const before = tree(home);
  const check = paths => precheck(root, { host, session, paths }, cwd);
  const unbound = await precheck(root, { host }, cwd);
  expect(unbound.task).toBeNull();
  expect(unbound.blockers.join()).toContain('--session');
  expect(await check([])).toMatchObject({ tier: 'normal', defaultTier: true, task: name, blockers: [],
    review: { kind: host === 'omp' ? 'independent' : 'unknown' }, specs: ['.nonllis/spec/src.md'] });
  const result = await check(['lib/context.ts', './lib/context.ts']);
  expect(result.review).toMatchObject({ kind: 'independent', facts: { files: 2, layers: 2, invariant: true } });
  expect(result.review.reasons).toEqual(expect.arrayContaining(['跨层改动', '碰不变量']));
  expect(printCheck(result, false)).toContain('待核实');
  expect(printCheck(result, true)).not.toContain(session);
  await expect(check(['../secret'])).rejects.toThrow('逻辑相对路径');
  expect(tree(home)).toEqual(before);
});

it.each(hosts)('%s 保留正式提交的宿主要求、档位下限、设置异常与恢复提示', async host => {
  const prefix = join(home, host === 'omp' ? '.omp/agent/nonllis-omp-'
    : host === 'pi' ? '.pi/agent/nonllis-' : '.codex/nonllis-');
  const check = (...paths) => precheck(root, { host, session, paths }, cwd);
  active('trivial');
  expect((await check()).review.kind).toBe(host === 'omp' ? 'independent' : 'self');
  expect((await check('src/a', 'src/b', 'src/c')).blockers.join()).toContain('须升档');
  active('large');
  expect((await check()).review.kind).toBe('independent');
  save(prefix + 'delegate.disabled', disabledMarker);
  expect((await check()).review.kind).toBe('self');
  save(prefix + 'delegate.disabled', 'broken');
  expect((await check()).review.kind).toBe('unknown');
  save(prefix + 'workflow.disabled', workflowMarker);
  save(join(dot, 'tasks', name, 'task.json'), { name, status: 'in_progress', tier: 'normal', tier_base: 'large' });
  save(join(dot, 'RUNTIME/close-pending.json'), '{}');
  const before = tree(home);
  const result = await check();
  expect(result.blockers.join()).toMatch(/Workflow: off.*恢复 close.*低于基线/s);
  expect(tree(home)).toEqual(before);
});

it('预检按成员根区分同名路径，同仓跨目录按成员内层级统计', async () => {
  const { platform } = makePolyrepo(join(home, 'check'));
  const dir = join(platform, '.nonllis/tasks/lines/hy', name);
  save(join(dir, 'task.json'), { name, status: 'in_progress', line: 'hy' });
  save(join(platform, '.nonllis/RUNTIME/sessions', session + '.json'), { task: name, checkout: '.', line: 'hy' });
  const check = (...paths) => precheck(root, { host: 'pi', session, paths }, platform);
  for (const path of ['frontend/src/a', 'backend/lib/a']) {
    expect(await check('backend/src/a', path)).toMatchObject({ line: 'hy', review: { facts: { files: 2, layers: 2 } } });
  }
  await expect(check('lines/yt/backend/src/a')).rejects.toThrow('逻辑相对路径');
});

it.skipIf(!existsSync(cli))('发行 CLI 区分未绑定、项目外、设置错误与有效会话', () => {
  active('normal');
  const run = (args, base = cwd) => {
    const p = spawnSync(process.execPath, [cli, ...args.split(' '), '--json'], { cwd: base, encoding: 'utf8', timeout: 5000 });
    return { code: p.status, ...JSON.parse(p.stdout) };
  };
  expect(run('check pi', home)).toMatchObject({ code: 2, root: null });
  expect(run('explain pi')).toMatchObject({ code: 0, task: null });
  expect(run('check pi')).toMatchObject({ code: 2, task: null });
  expect(run('check pi --session ' + session).blockers.join()).toContain('Git 检出根');
  git('init', '-q', '-b', 'main');
  expect(run('check pi --session ' + session)).toMatchObject({ code: 0, task: name });
  save(join(dot, 'repos.json'), '{');
  expect(run('check pi')).toMatchObject({ code: 1, error: expect.stringContaining('repos.json') });
});

it('客户线缺少成员会阻止正式收尾，正常共享仓不算回退', async () => {
  const fx = makePolyrepo(join(home, 'missing-member'));
  const { platform } = fx;
  const dir = join(platform, '.nonllis/tasks/lines/hy', name);
  save(join(dir, 'task.json'), { name, status: 'in_progress', line: 'hy' });
  save(join(platform, '.nonllis/RUNTIME/sessions', session + '.json'), { task: name, checkout: '.', line: 'hy' });
  const check = () => precheck(root, { host: 'pi', session, paths: ['backend/src/a'] }, platform);
  renameSync(fx.lineRepo('hy', 'backend'), join(home, 'moved'));
  expect((await check()).blockers.join()).toContain('backend');
  expect((await check()).members[0]).toMatchObject({ fallback: true, root: join(platform, 'backend') });
  const lines = { ...DEFAULT_REPOS_JSON.lines, repos: [DEFAULT_REPOS_JSON.lines.repos[1]] };
  fx.writeReposJson({ ...DEFAULT_REPOS_JSON, lines });
  expect(await check()).toMatchObject({ blockers: [], members: [
    { fallback: false, root: join(platform, 'backend') }, { fallback: false, root: fx.lineRepo('hy', 'frontend') },
  ] });
});

it('omp 正式收尾要求在根目录，Pi 和 Codex 仍能从子目录查询', async () => {
  git('init', '-q', '-b', 'main');
  active('normal');
  const child = join(cwd, 'src');
  mkdirSync(child);
  for (const host of hosts) {
    const result = await precheck(root, { host, session }, child);
    expect(result.blockers).toEqual(host === 'omp' ? [expect.stringContaining('检出根目录')] : []);
  }
});

it('选定客户线可以定位任务，但另一条线的同名活动目录会阻止正式收尾', async () => {
  const { platform } = makePolyrepo(join(home, 'double'));
  vi.stubEnv('NONLLIS_LINE', 'hy');
  const dir = join(platform, '.nonllis/tasks/lines');
  for (const line of ['hy', 'yt']) save(join(dir, line, name, 'task.json'), { name, status: 'in_progress', line });
  save(join(platform, '.nonllis/RUNTIME/sessions', session + '.json'), { task: name, checkout: '.', line: 'hy' });
  const before = tree(platform);
  const result = await precheck(root, { host: 'pi', session }, platform);
  expect(tree(platform)).toEqual(before);
  expect(result.blockers.join()).toContain('唯一');
  expect(result.line).toBe('hy');
});

it('本月同名归档须先核实，预检不修改已有记录', async () => {
  active('normal');
  save(join(dot, 'tasks/archive', localDate().slice(0, 7), name, 'task.json'), { name, status: 'completed' });
  const before = tree(home);
  const result = await precheck(root, { host: 'pi', session }, cwd);
  expect(result.blockers.join()).toContain('归档目录');
  expect(tree(home)).toEqual(before);
});
