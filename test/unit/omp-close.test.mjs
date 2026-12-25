import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { snapshot, verifyCommit, checkPatch, draftCode, paths, validatePreview } from '../../omp/draft.mjs';

const spec = { files: [{ path: 'a', grep: 'owned=' }], tests: ['npm test passed'], subject: 'fix: work' };
const patch = 'diff --git a/a b/a\n@@ -1,1 +1,1 @@\n-owned=old\n+owned=new\n';

it.each(['../outside', '.git/config', '*', 'x/**', '/absolute', '.nonllis/RUNTIME/x', 'a\nb'])('rejects %s', path => {
  expect(() => paths([{ path }])).toThrow();
});

it('binds an exact nonempty path set and forbids supplied review evidence', () => {
  expect(() => checkPatch(spec.files, patch + 'diff --git a/user b/user\n')).toThrow();
  expect(() => checkPatch(spec.files, '')).toThrow();
  expect(() => validatePreview({ ...spec, review: 'passed' })).toThrow();
  expect(() => validatePreview({ ...spec, tests: ['npm test failed'] })).toThrow();
  expect(() => validatePreview({ ...spec, subject: 'title\nTask: other' })).toThrow();
});

it.each([['old', patch], ['head', patch + '+unexpected']])('draft rechecks HEAD and content immediately before commit', async (head, diff) => {
  let commits = 0;
  const draft = { details: () => ({ head }), take() {}, drop() {}, only() {}, diff: () => diff, commit: () => commits++ };
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const execute = new AsyncFunction('commit', 'print', draftCode(spec, 'head', patch, 'task'));
  await expect(execute({ draft: () => draft }, () => {})).rejects.toThrow();
  expect(commits).toBe(0);
});

it.each(['blob', 'dependency'])('rejects %s changes between review and recording commit evidence', async variant => {
  const cwd = mkdtempSync(join(tmpdir(), 'omp-verify-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const binding = { ws: { checkoutRoot: cwd }, exec: (_, args) => ({ code: 0, stdout: git(...args) }) };
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'fixture');
    git('config', 'user.email', 'fixture@example.org');
    git('commit', '--allow-empty', '-qm', 'base');
    writeFileSync(join(cwd, 'a'), 'owned=new\n');
    const before = await snapshot(binding);
    if (variant === 'blob') writeFileSync(join(cwd, 'a'), 'owned=other\n');
    git('add', 'a');
    git('commit', '-qm', spec.subject, '-m', 'Task: task');
    const selected = 'diff --git a/a b/a\nnew file mode 100644\n--- /dev/null\n+++ b/a\n@@ -0,0 +1,1 @@\n+owned=new\n';
    if (variant === 'blob') {
      writeFileSync(join(cwd, 'a'), 'owned=new\n');
      await expect(verifyCommit(binding, before, spec, 'task', selected)).rejects.toThrow('Unreviewed blob');
      return;
    }
    await verifyCommit(binding, before, spec, 'task', selected);
    writeFileSync(join(cwd, 'dependency'), 'unreviewed');
    await expect(verifyCommit(binding, before, spec, 'task', selected)).rejects.toThrow('Dependencies changed');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
