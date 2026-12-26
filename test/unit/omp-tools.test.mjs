import { it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readdirSync, symlinkSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { install } from '../../omp/host.mjs';
import { isolatedOmpHome } from '../fixtures/omp.ts';

function fixture() {
  isolatedOmpHome();
  const agent = mkdtempSync(join(tmpdir(), 'nonllis-omp-'));
  const cwd = join(agent, 'project');
  mkdirSync(cwd);
  const ctx = { cwd, agent: { kind: 'main' }, sessionManager: { getSessionId: () => 'id' } };
  const events = {}, tools = {}, commands = {};
  install({
    on: (name, fn) => { events[name] = fn; },
    registerTool: tool => { tools[tool.name] = tool; },
    registerCommand: (name, command) => { commands[name] = command; },
    getActiveTools: () => [], setActiveTools: () => {},
    exec: async () => ({ stdout: '', code: 1, stderr: '' }),
  }, agent, { PI_CODING_AGENT_DIR: agent });
  const call = (name, params) => tools['nonllis_' + name].execute('', params, undefined, undefined, ctx);
  const refresh = () => events.before_agent_start({ systemPrompt: '' }, ctx);
  return { ctx, agent, tools, commands, call, refresh, cleanup: () => rmSync(agent, { recursive: true }) };
}

it('rejects forged context, bad paths, child commands and stale bindings', async () => {
  const { ctx, commands, call, refresh, cleanup } = fixture();
  try {
    await refresh();
    expect((await call('init', { repos: [{ id: 'a', path: 'a', cwd: '/other' }] })).isError).toBe(true);
    expect((await call('init', {})).isError).toBe(false);
    await refresh();
    const create = { action: 'create', title: 'test' };
    for (const key of ['root', 'sessionKey', 'profile']) {
      expect((await call('task', { ...create, [key]: 'fake' })).isError).toBe(true);
    }
    ctx.agent.kind = 'sub';
    await commands['nonllis-init'].handler('', ctx);
    expect((await call('task', create)).isError).toBe(true);
    ctx.agent.kind = 'main';
    ctx.sessionManager.getSessionId = () => 'other';
    expect((await call('task', create)).isError).toBe(true);
    await refresh();
    symlinkSync(ctx.cwd, join(ctx.cwd, '.nonllis/tasks/lines'));
    expect((await call('task', create)).isError).toBe(true);
    expect(readdirSync(join(ctx.cwd, '.nonllis/tasks'))).toEqual(['lines']);
  } finally { cleanup(); }
});

it('retired workflow schemas cannot write, even after the marker is removed', async () => {
  const { ctx, call, refresh, cleanup } = fixture();
  try {
    await refresh();
    await call('init', {});
    await refresh();
    const marker = join(ctx.cwd, '..', 'nonllis-omp-workflow.disabled');
    writeFileSync(marker, 'nonllis workflow off\n');
    for (const [name, params] of [
      ['init', {}], ['task', { action: 'start', name: 'old' }], ['task', { action: 'close' }],
      ['line', { action: 'use', line: 'a' }], ['worktree', { action: 'up' }],
      ['journal', { title: 'blocked', summary: 'blocked' }],
    ]) expect((await call(name, params)).content[0].text).toContain('Unavailable');
    expect(readFileSync(join(ctx.cwd, '.nonllis/workspace/non/journal-1.md'), 'utf8')).not.toContain('blocked');
    rmSync(marker);
    await refresh();
    expect((await call('task', { action: 'create', title: 'bad' })).isError).toBe(true);
    expect((await call('task', { action: 'status' })).isError).toBe(false);
  } finally { cleanup(); }
});

it('preflights proposed member paths and environment before creating any files', async () => {
  const { ctx, call, refresh, cleanup } = fixture();
  try {
    await refresh();
    symlinkSync(tmpdir(), join(ctx.cwd, 'external'));
    const result = await call('init', { repos: [{ id: 'a', path: 'external' }] });
    expect(result.isError).toBe(true);
    const invalid = await call('init', { repos: [{ id: 'a', path: 'local' }], lines: { env: 'PATH' } });
    expect(invalid.isError).toBe(true);
    expect(invalid.content[0].text).not.toContain(process.env.PATH);
    expect(readdirSync(ctx.cwd)).toEqual(['external']);
  } finally { cleanup(); }
});

it('refuses a directory in place of AGENTS.md before writing the skeleton', async () => {
  const { ctx, call, refresh, cleanup } = fixture();
  try {
    await refresh();
    mkdirSync(join(ctx.cwd, 'AGENTS.md'));
    expect((await call('init', {})).isError).toBe(true);
    expect(readdirSync(ctx.cwd)).toEqual(['AGENTS.md']);
  } finally { cleanup(); }
});
