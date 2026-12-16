import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path: string) => readFileSync(path, 'utf8');
const cli = join(root, 'codex/delegate/cli.mjs');

function device() {
  const home = mkdtempSync(join(tmpdir(), 'acp test-'));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const codex = join(home, 'custom codex');
  mkdirSync(codex);
  const run = (args: string[], status = 0, script = cli) => {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: home, encoding: 'utf8',
      env: { HOME: home, USERPROFILE: home, CODEX_HOME: codex },
    });
    assert.equal(result.status, status, result.stderr + result.stdout);
    return result.stdout + result.stderr;
  };
  return { home, codex, run, agents: join(codex, 'agents'),
    skill: join(home, '.agents/skills/acp-delegate/SKILL.md') };
}

test('预览、用户级安装、幂等检查和卸载不改变用户上下文', () => {
  const { codex, run, agents, skill } = device();
  const keep = ['AGENTS.md', 'config.toml'].map(name => join(codex, name));
  for (const path of keep) writeFileSync(path, '# 保留\r\n');
  run(['check'], 1);
  run(['install', '--dry-run']);
  assert.ok(!existsSync(agents) && !existsSync(skill));
  run(['install']);
  assert.equal(readdirSync(agents).length, 5);
  const conduct = read(join(root, 'agents/_shared/subagent-conduct.md')).trim();
  for (const id of ['researcher', 'planner', 'oracle', 'worker', 'reviewer']) {
    const name = 'acp_' + id;
    const body = read(join(root, 'agents', id + '.md')).split('\n---\n')[1].trim();
    const file = read(join(agents, name + '.toml'));
    assert.ok(file.startsWith('name = "' + name + '"'));
    assert.ok(!file.includes('model_reasoning_effort ='));
    assert.ok(read(skill).includes(name));
    for (const text of [conduct, body, 'Codex 原生子线程']) {
      const escaped = text.split('\n').map(line => JSON.stringify(line).slice(1, -1)).join('\n');
      assert.ok(file.includes(escaped));
    }
  }
  run(['check']);
  assert.match(run(['install']), /无需变更/);
  writeFileSync(join(agents, 'custom.toml'), '# 保留');
  run(['uninstall', '--dry-run']);
  run(['check']);
  run(['uninstall']);
  run(['uninstall']);
  assert.deepEqual(readdirSync(agents), ['custom.toml']);
  assert.ok(!existsSync(skill));
  for (const path of keep) assert.equal(read(path), '# 保留\r\n');
});

test('冲突在写入前发现，保护未托管文件和修改过的 Skill', () => {
  const { run, skill, agents } = device();
  mkdirSync(agents);
  const collision = join(agents, 'acp_worker.toml');
  writeFileSync(collision, 'local');
  run(['install'], 1);
  assert.deepEqual(readdirSync(agents), ['acp_worker.toml']);
  assert.equal(read(collision), 'local');
  rmSync(collision);
  run(['install']);
  writeFileSync(skill, read(skill).replace('主会话', '用户编辑'));
  run(['install'], 1);
  run(['uninstall'], 1);
  assert.ok(read(skill).includes('用户编辑'));
  assert.equal(readdirSync(agents).length, 5);
});

test('同一安装包跨设备使用，模型配置仅在目标设备生效', () => {
  const a = device(), b = device();
  const dist = join(b.home, 'portable');
  for (const path of ['codex/delegate', 'agents', 'delegate', 'LICENSE']) {
    cpSync(join(root, path), join(dist, path), { recursive: true });
  }
  const portable = join(dist, 'codex/delegate/cli.mjs');
  a.run(['install']);
  b.run(['install'], 0, portable);
  b.run(['check']);
  const prefs = join(b.codex, 'acp-delegate.json');
  writeFileSync(prefs, JSON.stringify({ reviewer: { model: 'local-model', model_reasoning_effort: 'high' } }));
  b.run(['check'], 1);
  b.run(['install'], 0, portable);
  b.run(['check']);
  const file = 'acp_reviewer.toml';
  assert.ok(!read(join(a.agents, file)).includes('local-model'));
  assert.ok(read(join(b.agents, file)).includes('model = "local-model"'));
  assert.ok(read(join(b.agents, file)).includes('model_reasoning_effort = "high"'));
  const role = join(dist, 'agents/reviewer.md');
  writeFileSync(role, read(role) + '\n修改后的角色正文');
  b.run(['check'], 1, portable);
  b.run(['update', '--dry-run'], 0, portable);
  assert.doesNotMatch(read(join(b.agents, file)), /修改后的角色正文/);
  b.run(['update'], 0, portable);
  b.run(['check'], 0, portable);
  assert.match(read(join(b.agents, file)), /修改后的角色正文/);
  assert.ok(!read(helperPath(b.home)).includes('local-model'));
  rmSync(dist, { recursive: true });
  b.run(['thinking', 'reviewer', 'medium'], 0, helperPath(b.home));
  assert.match(read(join(b.agents, file)), /修改后的角色正文/);
  writeFileSync(prefs, '{"reviewer":{"unknown":true}}');
  b.run(['install'], 1);
  b.run(['list'], 1, helperPath(b.home));
  b.run(['uninstall']);
  assert.ok(existsSync(prefs));
  a.run(['check']);
});

test('安装到指定项目时隔离用户级配置', () => {
  const { home, run, skill, agents } = device();
  const target = join(home, 'project');
  const args = ['--project', target];
  run(['install', ...args], 1);
  assert.match(run(['install', '--project', home], 1), /路径重叠/);
  mkdirSync(target);
  run(['install', ...args]);
  run(['check', ...args]);
  assert.ok(existsSync(join(target, '.codex/agents/acp_worker.toml')));
  assert.ok(existsSync(join(target, '.agents/skills/acp-delegate/SKILL.md')));
  assert.ok(!existsSync(skill) && !existsSync(agents));
  run(['uninstall', ...args]);
});

test('拒绝通过项目子目录链接写入用户目录', { skip: process.platform === 'win32' }, async () => {
  const { symlinkSync } = await import('node:fs');
  const { home, codex, run, agents } = device();
  const target = join(home, 'project');
  mkdirSync(target);
  symlinkSync(codex, join(target, '.codex'));
  run(['install', '--project', target], 1);
  assert.ok(!existsSync(agents));
  assert.ok(!existsSync(join(target, '.agents')));
});

const helperPath = (base: string) => join(base, '.agents/skills/submodel/scripts/submodel.mjs');

test('独立 Skill 脚本能查看、预览、分项更新和重置，卸载保留用户偏好', () => {
  const { home, codex, agents, run } = device();
  run(['install']);
  const helper = helperPath(home);
  const invoke = (...args: string[]) => run(args, 0, helper);
  const prefs = join(codex, 'acp-delegate.json');
  const reviewer = join(agents, 'acp_reviewer.toml');
  const original = read(reviewer);
  const model = 'remote/group/main-group';
  assert.match(invoke(), /reviewer\t继承\t继承/);
  assert.match(invoke('set', 'reviewer', model, 'high', '--dry-run'), /预览/);
  assert.ok(!existsSync(prefs));
  assert.equal(read(reviewer), original);
  invoke('set', 'acp_reviewer', model, 'high');
  assert.ok(read(reviewer).includes('model = "' + model + '"'));
  assert.match(read(reviewer), /model_reasoning_effort = "high"/);
  assert.match(invoke('set', 'reviewer', model), /无需变更/);
  invoke('thinking', 'reviewer', 'medium');
  assert.deepEqual(JSON.parse(read(prefs)), { reviewer: { model, model_reasoning_effort: 'medium' } });
  invoke('set', 'reviewer', 'gpt-6.2-sol');
  assert.match(run(['submodel', 'list']), /reviewer\tgpt-6.2-sol\tmedium/);
  invoke('reset', 'reviewer', 'model');
  assert.match(invoke('list'), /reviewer\t继承\tmedium/);
  invoke('reset', 'reviewer');
  assert.equal(read(reviewer), original);
  run(['check']);
  run(['uninstall']);
  assert.ok(!existsSync(helper));
  assert.ok(!existsSync(join(home, '.agents/skills/submodel/SKILL.md')));
  assert.deepEqual(JSON.parse(read(prefs)), {});
});

test('批量修改保留各自模型，手改冲突和非法命令不改任何文件', () => {
  const { run, agents, codex } = device();
  run(['install']);
  run(['submodel', 'set', 'worker', 'remote/group/light-models']);
  run(['submodel', 'thinking', 'all', 'high']);
  const prefs = join(codex, 'acp-delegate.json');
  const snapshot = () => [read(prefs), ...readdirSync(agents).map(name => read(join(agents, name)))];
  const before = snapshot();
  assert.equal(Object.keys(JSON.parse(before[0])).length, 5);
  for (const role of before.slice(1)) assert.match(role, /model_reasoning_effort = "high"/);
  for (const args of [['thinking', 'worker', 'fast'], ['set', 'unknown', 'model'], ['set', 'worker', 'high'],
    ['reset'], ['reset', 'all', 'bad'], ['set', 'worker', 'a\nb'], ['set', 'all', 'm', 'high', 'oops']]) {
    run(['submodel', ...args], 1);
    assert.deepEqual(snapshot(), before);
  }
  run(['submodel', 'reset', 'all', 'thinking']);
  assert.deepEqual(JSON.parse(read(prefs)), { worker: { model: 'remote/group/light-models' } });
  const file = join(agents, 'acp_worker.toml');
  writeFileSync(file, read(file) + '# 用户编辑');
  const edited = snapshot();
  assert.match(run(['submodel']), /与安装文件不一致/);
  run(['submodel', 'set', 'all', 'other', 'medium'], 1);
  assert.deepEqual(snapshot(), edited);
});

test('项目级 Skill 在其他工作目录执行时只修改自己的项目', () => {
  const { home, run, codex } = device();
  const target = join(home, 'repo with spaces');
  mkdirSync(target);
  run(['install']);
  const message = run(['install', '--project', target]);
  assert.ok(message.includes(helperPath(target)));
  assert.ok(!existsSync(join(target, '.agents/skills/submodel/SKILL.md')));
  assert.ok(!existsSync(join(target, '.nonllis')));
  run(['set', 'all', 'test-model', 'medium'], 0, helperPath(target));
  assert.equal(Object.keys(JSON.parse(read(join(target, '.codex/acp-delegate.json')))).length, 5);
  assert.ok(!existsSync(join(codex, 'acp-delegate.json')));
  run(['check', '--project', target]);
  run(['check']);
  run(['reset', 'all', '--project', home], 1, helperPath(target));
  run(['reset', 'all'], 0, helperPath(target));
  assert.deepEqual(JSON.parse(read(join(target, '.codex/acp-delegate.json'))), {});
});

test('仅 install 接管校验通过的 v0.2 文件，回退先卸载再恢复旧版', () => {
  const { home, codex, agents, skill, run } = device();
  const prefs = join(codex, 'acp-delegate.json');
  const options = JSON.stringify({ worker: { model: 'old-model' } });
  writeFileSync(prefs, options);
  const paths = [join(agents, 'acp_worker.toml'), skill, helperPath(home)];
  const body = 'v0.2 fixture';
  const mark = 'codex-acp-delegate sha256=' + createHash('sha256').update(body).digest('hex');
  const old = ['# ' + mark, '<!-- ' + mark + ' -->', '// ' + mark].map(line => body + '\n\n' + line + '\n');
  const restore = () => paths.forEach((path, i) => {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, old[i], { flag: 'wx' });
  });
  restore();
  assert.match(run(['check'], 1), /迁移/);
  for (const args of [['update'], ['update', '--dry-run']]) {
    assert.match(run(args, 1), /旧版.*install.*迁移/);
    assert.deepEqual(paths.map(read), old);
    assert.equal(readdirSync(agents).length, 1);
  }
  assert.match(run(['install', '--dry-run']), /回退/);
  assert.match(run(['uninstall']), /保留旧版/);
  assert.deepEqual(paths.map(read), old);
  writeFileSync(skill, old[1].replace('fixture', '编辑'));
  run(['install'], 1);
  assert.equal(read(paths[0]), old[0]);
  assert.equal(readdirSync(agents).length, 1);
  writeFileSync(skill, old[1]);
  assert.match(run(['install']), /迁移/);
  run(['check']);
  assert.match(read(paths[0]), /model = "old-model"/);
  for (const path of paths) assert.match(read(path), /nonllis-delegate sha256=/);
  run(['uninstall']);
  restore();
  assert.equal(read(prefs), options);
});

test('项目按字段合并宿主、共享、项目和本机偏好，拒绝无效配置和被遮蔽写入', () => {
  const { home, codex, run } = device();
  const target = join(home, 'project');
  const args = ['--project', target];
  const shared = join(target, '.nonllis/agents.json');
  const local = join(codex, 'acp-delegate.json');
  const prefs = join(target, '.codex/acp-delegate.json');
  const helper = helperPath(target);
  const role = join(target, '.codex/agents/acp_worker.toml');
  mkdirSync(join(target, '.nonllis'), { recursive: true });
  mkdirSync(join(target, '.codex'));
  const deviceSettings = JSON.stringify({ worker: { model: 'device', model_reasoning_effort: 'low' } });
  writeFileSync(local, deviceSettings);
  writeFileSync(prefs, JSON.stringify({ worker: { model: 'project' } }));
  run(['install', ...args]);
  assert.match(run(['list'], 0, helper), /worker\tproject\tlow\t项目偏好 \/ 本机/);
  const config = JSON.stringify({ worker: { model: 'shared', thinking: 'medium',
    codex: { model: 'specific' }, pi: { model: 'pi-only' } } });
  writeFileSync(shared, config);
  run(['check', ...args], 1);
  run(['thinking', 'all', 'high'], 1, helper);
  run(['install', ...args]);
  assert.match(run(['submodel', ...args]), /worker\tspecific\tmedium\t\.nonllis\/agents.json/);
  assert.match(read(role), /model = "specific"/);
  assert.match(read(role), /model_reasoning_effort = "medium"/);
  const before = read(prefs);
  assert.match(run(['thinking', 'all', 'high'], 1, helper), /agents.json/);
  assert.equal(read(prefs), before);
  run(['reset', 'worker', 'model'], 0, helper);
  assert.deepEqual(JSON.parse(read(prefs)), {});
  assert.equal(read(shared), config);
  const snapshot = read(role);
  for (const bad of ['{', '{"unknown":{}}', '{"worker":{"codex":{"thinking":"off"}}}', '{"worker":{"model":""}}']) {
    writeFileSync(shared, bad);
    run(['install', ...args], 1);
    run(['reset', 'all'], 1, helper);
    assert.equal(read(role), snapshot);
  }
  rmSync(shared);
  run(['install', ...args]);
  assert.match(run(['list'], 0, helper), /worker\tdevice\tlow\t本机 \/ 本机/);
  run(['set', 'worker', 'device'], 0, helper);
  assert.deepEqual(JSON.parse(read(prefs)), { worker: { model: 'device' } });
  run(['reset', 'worker'], 0, helper);
  writeFileSync(shared, config);
  run(['uninstall', ...args]);
  assert.equal(read(shared), config);
  assert.equal(read(local), deviceSettings);
  assert.deepEqual(JSON.parse(read(prefs)), {});
});

test('两层共存时复用用户级短名，保留项目脚本，拒绝删除手改或非托管入口', () => {
  const { home, codex, run } = device();
  const project = join(home, 'repo');
  const args = ['--project', project];
  const skill = join(project, '.agents/skills/submodel/SKILL.md');
  mkdirSync(project);
  run(['install', ...args]);
  const original = read(skill);
  run(['install']);
  run(['check', ...args], 1);
  writeFileSync(skill, original + '手改');
  run(['install', ...args], 1);
  assert.equal(read(skill), original + '手改');
  writeFileSync(skill, original);
  assert.match(run(['install', ...args]), /移除项目重复入口/);
  run(['check', ...args]);
  assert.ok(!existsSync(skill) && existsSync(helperPath(project)));
  run(['uninstall']);
  run(['install', ...args]);
  assert.equal(read(skill), original);
  const duplicate = join(codex, 'skills/submodel/SKILL.md');
  mkdirSync(join(duplicate, '..'), { recursive: true });
  writeFileSync(duplicate, '个人 Skill');
  assert.match(run(['install'], 1), /同名 Skill/);
  assert.equal(read(duplicate), '个人 Skill');
  assert.ok(!existsSync(helperPath(home)));
});

test('偏好写入失败时逆序恢复已更新的角色', () => {
  const { home, codex, agents, run } = device();
  run(['install']);
  run(['submodel', 'thinking', 'all', 'low']);
  const prefs = join(codex, 'acp-delegate.json');
  const snapshot = () => [read(prefs), ...readdirSync(agents).map(name => read(join(agents, name)))];
  const before = snapshot();
  const inject = injectFailure(home, `
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === ${JSON.stringify(prefs)}) throw new Error('模拟偏好写入失败');
      rename(from, to);
    };
  `);
  assert.match(run(['submodel', 'thinking', 'all', 'high'], 1, inject), /模拟偏好写入失败/);
  assert.deepEqual(snapshot(), before);
  run(['check']);
});

function injectFailure(home: string, patch: string) {
  const inject = join(home, 'failure.mjs');
  writeFileSync(inject, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    ${patch}
    syncBuiltinESMExports();
    await import(${JSON.stringify(new URL('../../codex/delegate/cli.mjs', import.meta.url).href)});
  `);
  return inject;
}

test('首次安装和首次写偏好中途失败时清理残片并恢复此前的变更', () => {
  const { home, codex, agents, run } = device();
  const failOn = (prefix: string) => injectFailure(home, `
    const write = fs.writeFileSync;
    fs.writeFileSync = (file, data, ...args) => {
      if (data.startsWith(${JSON.stringify(prefix)})) {
        write(file, data.slice(0, 5), ...args);
        throw new Error('模拟部分写入后磁盘已满');
      }
      return write(file, data, ...args);
    };
  `);
  assert.match(run(['install'], 1, failOn('name = "acp_worker"')), /磁盘已满/);
  assert.deepEqual(readdirSync(agents), []);
  run(['install']);
  const snapshot = () => readdirSync(agents).map(name => read(join(agents, name)));
  const before = snapshot();
  assert.match(run(['submodel', 'thinking', 'all', 'high'], 1, failOn('{')), /磁盘已满/);
  assert.deepEqual(readdirSync(codex), ['agents']);
  assert.deepEqual(snapshot(), before);
  run(['check']);
  run(['submodel', 'thinking', 'all', 'high']);
  run(['check']);
});

test('首次发布时保留其他进程抢先创建的文件，清理临时文件并回滚', () => {
  const { home, agents, run } = device();
  const inject = injectFailure(home, `
    const link = fs.linkSync;
    fs.linkSync = (temp, to) => {
      if (to.endsWith('acp_worker.toml')) fs.writeFileSync(to, '并发写入', { flag: 'wx' });
      link(temp, to);
    };
  `);
  assert.match(run(['install'], 1, inject), /EEXIST/);
  assert.deepEqual(readdirSync(agents), ['acp_worker.toml']);
  assert.equal(read(join(agents, 'acp_worker.toml')), '并发写入');
});

test('update 在未安装的作用域跳过，偏好和非托管文件不构成安装凭据', () => {
  const { home, codex, agents, skill, run } = device();
  assert.match(run(['update', '--dry-run']), /跳过/);
  assert.match(run(['update']), /跳过/);
  assert.ok(!existsSync(agents) && !existsSync(skill));
  run(['install']);
  run(['submodel', 'thinking', 'all', 'low']);
  const project = join(home, 'empty');
  mkdirSync(project);
  assert.match(run(['update', '--project', project]), /跳过/);
  assert.deepEqual(readdirSync(project), []);
  run(['uninstall']);
  const prefs = join(codex, 'acp-delegate.json');
  const before = read(prefs);
  const file = join(agents, 'acp_worker.toml');
  writeFileSync(file, '用户文件');
  assert.match(run(['update']), /跳过/);
  assert.deepEqual(readdirSync(agents), ['acp_worker.toml']);
  assert.equal(read(file), '用户文件');
  assert.equal(read(prefs), before);
  assert.ok(!existsSync(skill));
});

test('update 拒绝混合归属，不删除项目重复入口，只有显式 install 执行迁移', () => {
  const { home, run } = device();
  const project = join(home, 'project');
  const args = ['--project', project];
  mkdirSync(project);
  run(['install', ...args]);
  run(['install']);
  const skill = join(project, '.agents/skills/submodel/SKILL.md');
  const other = join(project, '.agents/skills/acp-delegate/SKILL.md');
  const original = read(skill);
  const untouched = read(other);
  assert.match(run(['update', ...args], 1), /重复入口.*install/);
  assert.equal(read(skill), original);
  const old = original.replace('nonllis-delegate sha256=', 'codex-acp-delegate sha256=');
  assert.notEqual(old, original);
  writeFileSync(skill, old);
  for (const extra of [[], ['--dry-run']]) {
    assert.match(run(['update', ...args, ...extra], 1), /旧版.*install.*迁移/);
    assert.equal(read(skill), old);
    assert.equal(read(other), untouched);
  }
  run(['install', ...args]);
  assert.ok(!existsSync(skill) && !existsSync(other));
  assert.match(run(['update', ...args]), /无需变更/);
  run(['check', ...args]);
  run(['check']);
});
