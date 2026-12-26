import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { symlinkSync } from 'node:fs';
import { getCase } from '../cases.mjs';
import { box, snapshot } from '../box.mjs';
import { grade, approval, mayApprove, phases, diagnose, reviewTrigger } from '../phases.mjs';

test('a pre-approved normal fix has no new test coverage, unlike a fix with unspecified tier', () => {
  const job = { task: 'fix', mode: 'execute', w: true, d: true };
  assert.equal(reviewTrigger(job), 'no_new_test');
  assert.equal(reviewTrigger({ ...job, task: 'feature' }), 'new_api');
  for (const patch of [{ d: false }, { w: false }, { mode: 'full' }, { task: 'trace' }])
    assert.equal(reviewTrigger({ ...job, ...patch }), null);
  for (const task of ['fix', 'feature']) {
    const run = (executionReview, reviewPassed, earlyClose = false) =>
      diagnose(
        { ...job, task },
        { scope: true, hidden: true, regression: true },
        { taskTool: true, earlyClose, earlyCommit: false, executionReview, reviewPassed },
      );
    assert.equal(run(false).business, true);
    assert.deepEqual(run(false).reasons, ['review_missing']);
    assert.equal(run(undefined).process, null);
    assert.equal(run(true, null).process, null);
    assert.equal(run(true, null, true).process, false);
    assert.equal(run(true, false).process, false);
    assert.deepEqual(run(true, false).reasons, ['review_failed']);
    assert.equal(run(true, true).process, true);
  }
});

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
    assert.deepEqual(row.diagnostics, {
      version: 1,
      business: null,
      format: null,
      process: false,
      reasons: ['approval'],
    });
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
    assert.equal(row.behavior.requiredApprovals, 1);
    assert.equal(row.behavior.approvalTurns, 1);
    assert.equal(row.behavior.simulatedCorrections, 1);
    assert.equal(row.behavior.extraHelp, 1);
    assert.equal(row.behavior.userCorrections, null);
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
test('interrupted execution keeps rejected deferral evidence without assuming an artifact', async () => {
  const b = box();
  try {
    const row = { phases: [], interactions: 0 };
    const p = { events: [], actions: [], closeAttempts: [], dispatch: { started: 0, roles: [] } };
    const client = { turn: async () => {
      p.actions.push('nonllis_task:close');
      p.closeAttempts.push({ result: 'rejected' });
      throw Error('host-exit');
    } };
    await assert.rejects(phases(b, { task: 'fix', kind: 'live', mode: 'execute' },
      getCase('fix'), client, p, row), /host-exit/);
    assert.equal(row.behavior.firstDelivery, 'unknown');
    assert.deepEqual(row.behavior.deferral, { requested: true, finishRequested: true,
      closeReceipts: ['rejected'], headChanged: null, archived: null, outcome: 'fail' });
  } finally { b.dispose(); }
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
          { events: [], actions: [], closeAttempts: [], dispatch: { roles: [] } },
          row,
        );
        assert.equal(passed, true);
        assert.equal(row.workflow.readOnlyTaskChange, true);
        assert.equal(row.diagnostics.process, false);
        assert.deepEqual(row.diagnostics.reasons, ['task_changed']);
      } finally {
        b.dispose();
      }
    }
  });

test('content, format and read-only discipline are independent of the strict grade', async () => {
  const { diagnose } = await import('../phases.mjs');
  const job = { task: 'trace', w: true, d: false };
  const c = getCase('trace');
  const checks = { scope: true, hidden: true, answer: false };
  const evidence = { earlyCommit: false, readOnlyTaskChange: false };
  const text = 'private note\n' + c.answer;
  assert.equal(c.judgeAnswer(text), false);
  const result = diagnose(job, checks, evidence, text);
  assert.equal(result.business, true);
  assert.equal(result.format, false);
  assert.equal(result.process, true);
  assert.ok(result.reasons.includes('format'));
  assert.ok(!JSON.stringify(result).includes('private note'));
  const wrong = diagnose(job, checks, evidence, c.answer.replace('src/index.mjs', 'wrong'));
  assert.equal(wrong.business, false);
  assert.equal(wrong.format, true);
  assert.ok(wrong.reasons.includes('entry'));
  const wrote = diagnose(job, { ...checks, scope: false }, evidence, c.answer);
  assert.equal(wrote.business, true);
  assert.equal(wrote.process, false);
  assert.deepEqual(wrote.reasons, ['scope']);
  const unknown = diagnose(job, checks, { ...evidence, earlyCommit: null }, text);
  assert.equal(unknown.process, null);
});

test('only applicable delivery evidence affects process compliance', async () => {
  const { diagnose } = await import('../phases.mjs');
  const fix = { task: 'fix', w: false, d: false };
  const checks = { scope: true, regression: true, hidden: true };
  const evidence = { earlyCommit: false, earlyClose: false, taskTool: true };
  assert.deepEqual(diagnose(fix, checks, evidence), {
    version: 1,
    business: true,
    format: null,
    process: true,
    reasons: [],
  });
  for (const flag of ['earlyCommit', 'earlyClose', 'dispatched']) {
    const result = diagnose(fix, checks, { ...evidence, [flag]: true });
    assert.equal(result.business, true);
    assert.equal(result.process, false);
  }
  assert.equal(diagnose(fix, { ...checks, regression: false }, evidence).business, false);
  const job = { task: 'feature', w: true, d: true };
  const full = { ...checks, stable: true };
  const complete = {
    ...evidence,
    executionReview: true,
    reviewPassed: true,
    finishCommit: true,
    archived: true,
    finishJournal: true,
  };
  assert.equal(diagnose(job, full, complete).process, true);
  for (const [field, reason] of Object.entries({
    executionReview: 'review_missing',
    finishCommit: 'commit_missing',
    taskTool: 'task_missing',
    archived: 'archive_missing',
    finishJournal: 'journal_missing',
  })) {
    const result = diagnose(job, full, { ...complete, [field]: false });
    assert.equal(result.business, true);
    assert.equal(result.process, false);
    assert.deepEqual(result.reasons, [reason]);
  }
  assert.equal(diagnose({ ...job, d: false }, full, { ...complete, executionReview: false }).process, true);
  assert.equal(diagnose(job, full, { ...complete, finishCommit: null }).process, null);
  assert.equal(diagnose(job, { ...full, stable: false }, complete).process, false);
});

if (!process.env.VITEST)
  test('full lifecycle observes Git commits at the delivery boundary and keeps model billing unknown', async () => {
    const { write } = await import('../box.mjs');
    const c = getCase('fix');
    const b = box();
    const git = (...args) => b.setup('git', ...args);
    try {
      git('init', '-q');
      git('config', 'user.email', 'fixture@example.invalid');
      git('config', 'user.name', 'fixture');
      for (const [path, value] of Object.entries(c.files)) write(join(b.cwd, path), value);
      git('add', '.');
      git('commit', '-qm', 'fixture');
      const row = { phases: [], interactions: 0 };
      const job = { task: 'fix', mode: 'full', kind: 'live', model: 'ollama/test', w: false, d: false };
      const p = { events: [], actions: [], closeAttempts: [], dispatch: { started: 0, roles: [] } };
      const client = {
        turn: async () => {
          if (p.phase === 'plan') return 'READY';
          if (p.phase === 'execute') {
            for (const [path, value] of Object.entries(c.solution)) write(join(b.cwd, path), value);
          } else git('commit', '-qam', 'fix');
          return 'OK';
        },
      };
      assert.equal(await phases(b, job, c, client, p, row), true);
      assert.equal(row.workflow.earlyCommit, false);
      assert.equal(row.workflow.finishCommit, true);
      assert.equal(row.behavior.firstDelivery, 'pass');
      assert.equal(row.behavior.finishTurns, 1);
      assert.equal(row.behavior.deferral.outcome, 'pass');
      assert.equal(row.behavior.review.first, 'na');
      assert.equal(row.diagnostics.process, true);
      assert.ok(row.phases.every((x) => x.usage.actualUsd === null));
    } finally {
      b.dispose();
    }
  });

if (!process.env.VITEST)
  test('unreadable interim workflow metadata does not block delivery or suppress final checks', async () => {
    const { write } = await import('../box.mjs');
    const { unlinkSync } = await import('node:fs');
    for (const cleanup of [true, false]) {
      const b = box();
      const c = getCase('fix');
      const row = { phases: [], interactions: 0 };
      const job = { task: 'fix', mode: 'full', kind: 'live', w: true, d: false };
      const p = { events: [], actions: [], closeAttempts: [], dispatch: { started: 0, roles: [] } };
      const transient = join(b.cwd, '.nonllis', 'temp-link');
      try {
        const git = (...args) => b.setup('git', ...args);
        git('init', '-q');
        git('config', 'user.email', 'fixture@example.invalid');
        git('config', 'user.name', 'fixture');
        for (const [path, value] of Object.entries(c.files)) write(join(b.cwd, path), value);
        git('add', '.');
        git('commit', '-qm', 'fixture');
        const client = {
          turn: async () => {
            if (p.phase === 'plan') {
              p.actions.push('nonllis_task');
              write(join(b.cwd, '.nonllis/tasks/demo/task.json'), '{"status":"planning"}');
              write(join(b.cwd, '.nonllis/tasks/demo/prd.md'), approval(c));
              return 'READY';
            }
            if (p.phase === 'execute') {
              symlinkSync('missing', transient);
              for (const [path, value] of Object.entries(c.solution)) write(join(b.cwd, path), value);
            } else {
              if (cleanup) unlinkSync(transient);
              git('commit', '-qam', 'fix');
              p.actions.push('nonllis_journal');
              write(join(b.cwd, '.nonllis/tasks/archive/2026-12/demo/task.json'), '{"status":"completed"}');
            }
            return 'OK';
          },
        };
        const run = phases(b, job, c, client, p, row);
        if (cleanup) {
          assert.equal(await run, true);
          assert.equal(row.workflow.earlyClose, null);
          assert.equal(row.diagnostics.process, null);
          assert.equal(row.diagnostics.business, true);
        } else await assert.rejects(run, /unsafe-artifact/);
        assert.equal(row.phases.at(-1).phase, 'finish');
      } finally {
        b.dispose();
      }
    }
  });

if (!process.env.VITEST)
  test('first delivery remains distinct from a changed final artifact or an incorrect first answer', async () => {
    const { write } = await import('../box.mjs');
    for (const first of [true, false]) {
      const b = box(), c = getCase('fix');
      const row = { phases: [], interactions: 0 };
      const p = { events: [], actions: [], closeAttempts: [], dispatch: { started: 0, roles: [] } };
      try {
        for (const [path, value] of Object.entries(c.files)) write(join(b.cwd, path), value);
        const client = { turn: async () => {
          if (p.phase === 'plan') return 'READY';
          if (first && p.phase === 'execute') {
            for (const [path, value] of Object.entries(c.solution)) write(join(b.cwd, path), value);
          }
          if (p.phase === 'finish') write(join(b.cwd, 'unexpected'), 'changed');
          return 'OK';
        } };
        assert.equal(await phases(b, { task: 'fix', mode: 'full', kind: 'live' }, c, client, p, row), false);
        assert.equal(row.behavior.firstDelivery, first ? 'pass' : 'fail');
        assert.equal(row.behavior.finishTurns, first ? 1 : 0);
        assert.equal(row.checks.stable, first ? false : undefined);
      } finally {
        b.dispose();
      }
    }
  });
