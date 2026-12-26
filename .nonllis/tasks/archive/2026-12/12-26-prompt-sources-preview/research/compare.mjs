// 两个参数分别是基点和候选的构建根。仅在新建的临时目录内运行 start。
import assert from 'node:assert/strict';
import { mkdtempSync as temp, rmSync as remove, writeFileSync as write, mkdirSync as mkdir } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolve } from 'node:path';
const roots = process.argv.slice(2).map((r) => resolve(r));
assert.equal(roots.length, 2);
const source = await Promise.all(
  roots.map(async (root) => ({
    root,
    runtime: await import(root + '/extensions/nonllis/runtime.ts'),
    tasks: await import(root + '/extensions/nonllis/tasks.ts'),
    toggle: await import(root + '/delegate/toggle.ts'),
  })),
);
const exec = async () => ({ code: 1, stdout: '', stderr: '' });
let cases = 0,
  started = 0;
for (const host of ['pi', 'codex', 'omp'])
  for (const delegation of ['on', 'review', 'off', { warning: 'invalid' }]) {
    const caps = { host, delegation, workflow: 'on' };
    const base = temp(join(tmpdir(), 'nonllis-compare-')),
      name = '12-01-focus';
    const ws = { repoRoot: base, checkoutRoot: base, sessionKey: 'trial', isWorktree: false };
    const dot = join(base, '.nonllis'),
      dir = join(dot, 'tasks', name);
    try {
      mkdir(join(dot, 'RUNTIME/sessions'), { recursive: true });
      for (const stage of ['no_task', 'planning', 'trivial', 'normal', 'large']) {
        const status = stage === 'planning' ? 'planning' : 'in_progress';
        if (stage !== 'no_task') {
          mkdir(dir, { recursive: true });
          write(join(dot, 'RUNTIME/sessions/trial.json'), JSON.stringify({ task: name, checkout: '.' }));
          write(
            join(dir, 'task.json'),
            JSON.stringify({
              name,
              status,
              title: 'scope',
              branch: 'main',
              ...(status !== 'planning' ? { tier: stage, tier_base: stage } : {}),
            }),
          );
          write(join(dir, 'prd.md'), '## Requirements\n- sample\n## Acceptance Criteria\n- [ ] verify\n');
        }
        const samples = [];
        for (const { root, runtime, tasks, toggle } of source) {
          const pkg =
            host === 'codex'
              ? join(root, 'dist/codex/plugins/nonllis')
              : host === 'omp'
              ? join(root, 'dist/omp/nonllis')
              : root;
          const notice = toggle.modeNotice(delegation);
          const state = await runtime.renderState(ws, exec, pkg, { capabilities: caps });
          assert.ok(
            state.includes('Status: ' + (stage === 'no_task' ? stage : status)) ||
              (stage === 'no_task' && state.includes('No active task')),
          );
          const startup = await runtime.renderStartup(ws, exec, pkg, caps);
          const review = ['normal', 'large', 'trivial'].includes(stage)
            ? await tasks.runTaskAction({ action: 'start', name }, ws, pkg, exec, {
                delegation,
                host,
                skillPrefix: host === 'codex' ? '$nonllis:' : '',
              })
            : null;
          if (review) {
            assert.ok(review.ok);
            assert.ok(review.text.includes('defer commit'));
          }
          samples.push([state, startup, notice, review]);
        }
        assert.deepEqual(samples[0], samples[1]);
        cases++;
        if (samples[0][3]) started++;
      }
    } finally {
      remove(base, { recursive: true, force: true });
    }
  }
let expansions = 0;
const mods = await Promise.all(roots.map((r) => import(r + '/omp/entries.mjs')));
for (const mode of ['on', 'review', 'off', { warning: 'invalid' }]) {
  for (const key of mods[0].entries) {
    const pair = roots.map((r, i) =>
      mods[i].expand(join(r, 'dist/omp/nonllis'), key, 'abc', mode).replaceAll(r, 'ROOT'),
    );
    assert.equal(pair[0], pair[1]);
    expansions++;
  }
}
console.log({ cases, started, expansions });
