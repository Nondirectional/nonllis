/** 在真实 Git 与隔离的宿主目录中验证预览。源码测试不要求事先生成 dist。 */
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_REPOS_JSON, makePolyrepo } from '../fixtures/polyrepo.ts';
import { beforeEach, expect, it, vi } from 'vitest';
import { previewContext, printContext } from '../../cli/context.mjs';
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
  for (const host of hosts) {
    save(pointer(host), { task: name, checkout: '../topic' });
    const text = printContext(await preview(host, { session }), false);
    expect(text).toContain('关联任务');
    expect(text).toContain(checkout);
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
  const live = tree(fx.platform);
  expect(await inspect()).toContain('Code root: backend=' + current);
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
