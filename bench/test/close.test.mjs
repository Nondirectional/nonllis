import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { collectCall, observeActions, observeCloseResults } from '../provider.mjs';
import { closeEvidence, diagnose } from '../phases.mjs';
import { box, write, snapshot } from '../box.mjs';
import { join } from 'node:path';

const oid = 'a'.repeat(40);
const files = {
  '.nonllis/tasks/archive/2026-12/demo/task.json': '{"status":"completed"}',
  '.nonllis/workspace/non/journal-2.md': 'session',
  '.nonllis/workspace/non/index.md': 'index',
};
const commit = { oid, files: Object.keys(files) };
function state() {
  return { phase: 'finish', actions: [], pendingClose: new Set(), closed: new Set() };
}

test('Pi split chat arguments and Codex output_item.done identify only the close action', () => {
  for (const pi of [true, false]) {
    const p = state();
    const calls = new Map();
    if (pi) {
      for (const part of [
        { id: '', function: { name: '', arguments: '{"action":"cl' } },
        { id: 'a', function: { name: 'nonllis_task', arguments: 'ose","summary":"secret"}' } },
      ]) collectCall(calls, { choices: [{ delta: { tool_calls: [{ index: 0, ...part }] } }] });
    } else {
      collectCall(calls, { type: 'response.output_item.done', item: {
        type: 'function_call', call_id: 'a', name: 'mcp__nonllis__nonllis_task',
        arguments: '{"action":"close","summary":"secret"}',
      } });
    }
    observeActions(p, calls);
    assert.deepEqual(p.actions, ['nonllis_task:close']);
    assert.equal(closeEvidence(p, 1, false, files, null).earlyClose, true);
    const output = 'Closed demo\nClose-out: ' + oid;
    observeCloseResults(p, [{ role: 'assistant', content: output }, { role: 'tool', tool_call_id: 'b', content: output }]);
    assert.equal(closeEvidence(p, 0, false, files, commit).finishJournal, false);
    const call = pi ? { role: 'assistant', tool_calls: [{ id: 'a' }] } : { type: 'function_call', call_id: 'a' };
    const result = content => pi ? { role: 'tool', tool_call_id: 'a', content } :
      { type: 'function_call_output', call_id: 'a', output: [{ text: content }] };
    observeCloseResults(p, [call, result('Started demo'), call, result(output)]);
    assert.deepEqual(closeEvidence(p, 0, false, files, commit), {
      earlyClose: false, closeCalls: 1, closeSucceeded: true, finishJournal: true,
    });
    for (const replies of [[], [result('close failed')]]) {
      p.closed.clear();
      p.pendingClose.add('a');
      observeCloseResults(p, [call, result(output), call, ...replies]);
      assert.equal(p.closed.size, 0);
    }
  }
});

test('unknown interim metadata preserves the confirmed close and keeps process unknown', () => {
  const p = state();
  p.actions.push('nonllis_task:close');
  p.closed.add(oid);
  const evidence = closeEvidence(p, 0, null, files, commit);
  assert.equal(evidence.earlyClose, null);
  assert.equal(evidence.closeSucceeded, true);
  assert.equal(evidence.finishJournal, true);
  const outcome = diagnose({ w: true, task: 'fix' }, { stable: true },
    { ...evidence, taskTool: true, archived: true, finishCommit: true, earlyCommit: false });
  assert.equal(outcome.process, null);
  assert.deepEqual(outcome.reasons, []);
  assert.equal(closeEvidence(p, 0, true, files, commit).closeSucceeded, false);
});

test('early, failed and incomplete close do not count, legacy journal remains valid', () => {
  const p = state();
  p.actions.push('nonllis_task:close');
  const inspect = (count, c) => closeEvidence(p, count, false, files, c);
  assert.equal(inspect(1, commit).earlyClose, true);
  p.pendingClose.add('x');
  observeCloseResults(p, [{ type: 'function_call_output', call_id: 'x', output: 'hook rejected' }]);
  const failed = inspect(0, commit);
  assert.equal(failed.closeSucceeded, false);
  const result = diagnose({ w: true, task: 'fix' }, { stable: true }, { taskTool: true, archived: true, ...failed });
  assert.equal(result.process, false);
  assert.ok(result.reasons.includes('close_failed'));
  p.closed.add(oid);
  for (const c of [null, { ...commit, oid: 'other' }, ...commit.files.map((path) =>
    ({ oid, files: commit.files.filter((f) => f !== path) }))]) assert.equal(inspect(0, c).finishJournal, false);
  assert.equal(inspect(1, commit).finishJournal, false);
  p.actions = ['nonllis_task:archive', 'nonllis_journal'];
  assert.equal(inspect(0, null).finishJournal, true);
  assert.equal(inspect(0, null).earlyClose, false);
});

if (!process.env.VITEST)
  test('receipt must match a new commit inside the isolated fixture', () => {
    const b = box();
    try {
      const git = (...args) => b.setup('git', ...args);
      git('init', '-q');
      git('config', 'user.name', 'test');
      git('config', 'user.email', 'test@example.invalid');
      git('commit', '-qm', 'delivery', '--allow-empty');
      const base = b.head();
      assert.equal(b.commitInfo(base), null);
      for (const [path, text] of Object.entries(files)) write(join(b.cwd, path), text);
      git('add', '--', '.nonllis');
      git('commit', '-qm', 'close');
      const p = state();
      p.actions.push('nonllis_task:close');
      p.closed.add(b.head());
      assert.equal(closeEvidence(p, 0, false, snapshot(b.cwd, new Set(['.git'])), b.commitInfo(base)).finishJournal, true);
    } finally { b.dispose(); }
  });
