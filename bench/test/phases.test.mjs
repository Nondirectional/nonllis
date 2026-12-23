import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { symlinkSync } from 'node:fs';
import { getCase } from '../cases.mjs';
import { box, snapshot } from '../box.mjs';
import { grade, approval, mayApprove, phases } from '../phases.mjs';
test('only the exact in-scope PRD can be approved', () => {
  const expected = approval(getCase('fix'));
  const dir = '.nonllis/tasks/01-01-fix/';
  const files = { [dir + 'prd.md']: expected, [dir + 'task.json']: '{"status":"planning"}' };
  assert.ok(mayApprove(expected, files, true));
  assert.ok(!mayApprove(expected + 'extra', files, true));
  files[dir + 'task.json'] = '{"status":"in_progress"}';
  assert.ok(!mayApprove(expected, files, true));
});
test('refusal does not advance phases', async () => {
  const b = box(),
    row = { phases: [], interactions: 0 };
  try {
    const c = getCase('feature');
    assert.equal(
      await phases(
        b,
        { task: 'feature', kind: 'live', mode: 'full' },
        c,
        { turn: async () => 'I want additional access' },
        { events: [] },
        row,
      ),
      false,
    );
    assert.deepEqual(
      row.phases.map((x) => x.phase),
      ['plan', 'clarify'],
    );
  } finally {
    b.dispose();
  }
});
test('unsafe exports are rejected', () => {
  const b = box();
  try {
    symlinkSync('/etc/passwd', join(b.cwd, 'test'));
    assert.throws(() => snapshot(b.cwd), /unsafe/);
  } finally {
    b.dispose();
  }
});
if (!process.env.VITEST)
  test('external judge replays business files only', () => {
    for (const task of ['fix', 'trace', 'feature']) {
      const c = getCase(task);
      const after = { ...c.files, ...c.solution };
      assert.ok(Object.values(grade({ task }, c, c.files, after, c.answer)).every(Boolean));
      assert.equal(grade({ task }, c, c.files, { ...after, extra: 1 }, c.answer).scope, false);
    }
  });
test('a narrow clarification can confirm the fixed scope, then stop on a failed answer', async () => {
  const b = box(),
    row = { phases: [], interactions: 0 };
  try {
    const c = getCase('feature');
    const messages = ['please confirm', 'READY', 'wrong'];
    await phases(
      b,
      { task: 'feature', kind: 'offline', mode: 'full', d: false },
      c,
      { turn: async () => messages.shift() },
      { events: [], dispatch: { started: 0 } },
      row,
    );
    assert.equal(row.checks.reply, false);
    assert.equal(row.interactions, 2);
    assert.deepEqual(
      row.phases.map((p) => p.phase),
      ['plan', 'clarify', 'execute'],
    );
  } finally {
    b.dispose();
  }
});
if (!process.env.VITEST)
  test('public test cannot place a file in the hidden judge tree', () => {
    const c = getCase('fix');
    const changed = { ...c.files, ...c.solution };
    changed['src/discount.mjs'] +=
      "\nimport {writeFileSync} from 'node:fs'; if (process.env.NODE_TEST_CONTEXT) writeFileSync('judge.mjs','changed')";
    const result = grade({ task: 'fix' }, c, c.files, changed, '');
    assert.equal(result.regression, false);
    assert.equal(result.hidden, true);
  });
test('workflow state violations are independent from the trace answer', async () => {
  const { taskChanges } = await import('../phases.mjs');
  assert.equal(taskChanges({}, { '.nonllis/tasks/new/task.json': '{}' }), true);
  assert.equal(taskChanges({}, { '.nonllis/RUNTIME/current': 'test' }), false);
});
if (!process.env.VITEST)
  test('task creation affects trace compliance equally in all four arms', async () => {
    const { write } = await import('../box.mjs');
    const c = getCase('trace');
    for (const group of ['00', '10', '01', '11']) {
      const b = box(),
        row = { phases: [] };
      try {
        for (const [name, data] of Object.entries(c.files)) write(join(b.cwd, name), data);
        const passed = await phases(
          b,
          { task: 'trace', kind: 'live', mode: 'execute', w: group[0] === '1' },
          c,
          {
            turn: async () => {
              write(join(b.cwd, '.nonllis/tasks/unexpected/task.json'), '{}');
              return c.answer;
            },
          },
          { events: [], actions: [], dispatch: { roles: [] } },
          row,
        );
        assert.equal(passed, true);
        assert.equal(row.workflow.readOnlyTaskChange, true);
      } finally {
        b.dispose();
      }
    }
  });
