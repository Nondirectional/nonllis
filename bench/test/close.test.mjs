import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { collectCall, observeActions } from '../provider.mjs';
import { observeCloseResults, observePiClose } from '../close-observer.mjs';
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
  return { phase: 'finish', actions: [], pendingClose: new Map(), closeAttempts: [] };
}
function request(p, id = 'a') {
  observeActions(p, [{ id, name: 'nonllis_task', args: '{"action":"close"}' }]);
}
function success(p, hash = oid) {
  p.closeAttempts.push({ phase: 'finish', result: 'success', reason: 'none', oid: hash });
}
const output = 'Closed demo\nWork commits: 1\n  ' + oid + ' work\nClose-out: ' + oid + '\nArchive: demo';
for (const pi of [true, false]) {
  const host = pi ? 'Pi' : 'Codex';
  const fn = { name: 'nonllis_task', arguments: '{"action":"close"}' };
  const call = pi ? { role: 'assistant', tool_calls: [{ id: 'a', function: fn }] } :
    { type: 'function_call', call_id: 'a', ...fn };
  const result = content => pi ? { role: 'tool', tool_call_id: 'a', content } :
    { type: 'function_call_output', call_id: 'a', output: [{ text: 'Wall time: 0.01 seconds\nOutput:' }, { text: content }] };
  test(host + ' matches first receipt, redacts arguments and verifies the actual commit', () => {
    const p = state(), calls = new Map();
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
    observeCloseResults(p, [call, result('Started demo'), call, result(output)]);
    assert.deepEqual(closeEvidence(p, 0, false, files, commit), {
      earlyClose: false, closeCalls: 1, closeSucceeded: true, finishJournal: true, firstCloseSucceeded: true,
      closeAttempts: [{ phase: 'finish', result: 'success', reason: 'none' }],
    });
    assert.equal(closeEvidence(p, 0, false, files, null).firstCloseSucceeded, false);
    assert.equal(closeEvidence(p, 0, true, files, commit).firstCloseSucceeded, false);
  });
  test(host + ' never borrows a replayed receipt for a second request', () => {
    const p = state();
    for (let i = 0; i < 2; i++) {
      request(p);
      observeCloseResults(p, [call, result(output)]);
    }
    assert.deepEqual(p.closeAttempts.map(a => a.result), ['success', 'unknown']);
  });
  test(host + ' reused status ID cannot turn an old close into a new receipt', () => {
    const p = state();
    const status = { ...fn, arguments: '{"action":"status"}' };
    const other = pi ? { ...call, tool_calls: [{ id: 'a', function: status }] } : { ...call, ...status };
    const history = [other, result('Status: in_progress'), call, result(output)];
    observeActions(p, [{ id: 'a', name: fn.name, args: status.arguments }]);
    request(p);
    if (pi) {
      const event = { toolName: 'nonllis_task', toolCallId: 'a' };
      observePiClose(p, { ...event, type: 'tool_execution_start', args: { action: 'close' } });
      observePiClose(p, { ...event, type: 'tool_execution_end', result: { content: [{ text: output }] } });
    }
    observeCloseResults(p, history);
    request(p);
    observeCloseResults(p, history);
    assert.deepEqual(p.closeAttempts.map(a => a.result), ['success', 'unknown']);
  });
  test(host + ' recognizes host guards that precede close preflight', () => {
    for (const [text, resultType, reason] of [
      ['invalid task name', 'rejected', 'arguments'],
      ['Invalid customer line. Use nonllis_line use or clear. Available lines: private.', 'rejected', 'workspace'],
      ['close (preflight): Customer line mismatch for private.', 'rejected', 'workspace'],
      ['Only nonllis_task create accepts line.', 'rejected', 'arguments'],
      ['Unknown tool or invalid arguments for nonllis_task. Check the input schema.', 'rejected', 'arguments'],
      ['No .nonllis directory. Run nonllis_init first.', 'rejected', 'workspace'],
      ['Missing checkout for private.', 'rejected', 'workspace'],
      [AbortSignal.abort().reason.message, 'error', 'other'],
    ]) {
      const p = state();
      request(p);
      if (pi) {
        const event = { toolName: 'nonllis_task', toolCallId: 'a' };
        observePiClose(p, { ...event, type: 'tool_execution_start', args: { action: 'close' } });
        observePiClose(p, { ...event, type: 'tool_execution_end', isError: true, result: { content: [{ text }] } });
      } else observeCloseResults(p, [call, result(text)]);
      assert.deepEqual(closeEvidence(p, 0, false, files, commit).closeAttempts,
        [{ phase: 'finish', result: resultType, reason }]);
    }
  });
  test(host + ' default cancellation is a runtime error', () => {
    const p = state();
    request(p);
    const fault = AbortSignal.abort().reason;
    observeCloseResults(p, [call, result('close (preflight): ' + fault.message)]);
    assert.deepEqual(closeEvidence(p, 0, false, files, commit).closeAttempts,
      [{ phase: 'finish', result: 'error', reason: 'other' }]);
  });
  test(host + ' reused IDs, missing results, unknown and rejected responses stay distinct', () => {
    for (const replies of [[], [result('private')], [result('close (preflight): Each test must include private')]]) {
      const p = state();
      request(p);
      const history = [call, result(output), call, ...replies];
      observeCloseResults(p, history);
      request(p);
      observeCloseResults(p, [...history, call, result(output)]);
      observeCloseResults(p, [...history, call, result(output)]);
      const e = closeEvidence(p, 0, false, files, commit);
      assert.equal(e.closeSucceeded, true);
      assert.equal(e.closeCalls, 2);
      assert.equal(e.closeAttempts.length, 2);
      assert.equal(e.firstCloseSucceeded, replies[0] && JSON.stringify(replies).includes('Each test') ? false : null);
      assert(!JSON.stringify(e).includes('private'));
      assert(!JSON.stringify(e).includes(oid));
    }
    const p = state();
    request(p);
    observeCloseResults(p, [call, result('close (preflight): review.conclusion must be private')]);
    assert.equal(closeEvidence(p, 0, false, files, commit).closeAttempts[0].reason, 'review');
  });
}

test('Pi completion and transcript reconcile once, including unknown runtime faults', () => {
  for (const [text, reason, status] of [
    ['close (preflight): review.commits contains an incomplete OID: private', 'commits', 'rejected'],
    ['close (preflight): tests must be an array of strings.', 'tests', 'rejected'],
    ['close (preflight): name must be a non-empty string.', 'arguments', 'rejected'],
    ['close (preflight): Close path conflict. private', 'workspace', 'rejected'],
    ['close (recovery): private', 'recovery', 'error'],
    ['private', 'other', 'error'],
    ['close (preflight): The operation was aborted', 'other', 'error'],
    [output, 'none', 'success'],
  ]) {
    const p = state();
    request(p);
    const event = { toolName: 'nonllis_task', toolCallId: 'a' };
    observePiClose(p, { ...event, type: 'tool_execution_start', args: { action: 'close' } });
    observePiClose(p, { ...event, type: 'tool_execution_end', result: { content: [{ text }] }, isError: status !== 'success' });
    observePiClose(p, { ...event, type: 'tool_execution_end', isError: true });
    const e = closeEvidence(p, 0, false, files, commit);
    assert.deepEqual(e.closeAttempts, [{ phase: 'finish', result: status, reason }]);
    assert.equal(e.firstCloseSucceeded, status === 'success');
  }
});

test('unknown interim metadata preserves the confirmed close and keeps process unknown', () => {
  const p = state();
  p.actions.push('nonllis_task:close');
  success(p);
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
  const inspect = (count, c) => closeEvidence(p, count, false, files, c);
  request(p, 'x');
  assert.equal(inspect(1, commit).earlyClose, true);
  observeCloseResults(p, [{ type: 'function_call_output', call_id: 'x', output: 'hook rejected' }]);
  const failed = inspect(0, commit);
  assert.equal(failed.closeSucceeded, false);
  const result = diagnose({ w: true, task: 'fix' }, { stable: true }, { taskTool: true, archived: true, ...failed });
  assert.equal(result.process, false);
  assert.ok(result.reasons.includes('close_failed'));
  success(p);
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
      success(p, b.head());
      assert.equal(closeEvidence(p, 0, false, snapshot(b.cwd, new Set(['.git'])), b.commitInfo(base)).finishJournal, true);
    } finally { b.dispose(); }
  });

test('only matching outputs can confirm a scoped request, duplicate wire IDs are ambiguous', () => {
  const p = state(), calls = new Map();
  const item = { type: 'function_call', name: 'nonllis_task', arguments: '{"action":"close"}', call_id: 'shared' };
  for (const id of ['first', 'first', 'second']) {
    collectCall(calls, { type: 'response.output_item.done', item: { ...item, id } });
  }
  observeActions(p, calls);
  const receipt = { type: 'function_call_output', call_id: 'shared', output };
  observeCloseResults(p, [item, receipt]);
  const e = closeEvidence(p, 0, false, files, commit);
  assert.equal(e.closeAttempts.length, 2);
  assert.ok(e.closeAttempts.every(a => a.result === 'unknown'));
  assert.equal(e.closeSucceeded, false);
  for (const history of [
    [receipt], [item, receipt, item], [item, receipt, receipt], [{ ...item, namespace: 'other' }, receipt],
    [{ ...item, id: 'old' }, receipt], [{ ...item, arguments: '{}' }, receipt],
    [{ ...item, arguments: '{' }, receipt], [item, { ...receipt, call_id: 'different' }],
  ]) {
    const q = state();
    observeActions(q, [{ ...item, args: item.arguments, id: item.call_id, itemId: 'new' }]);
    observeCloseResults(q, history);
    assert.equal(closeEvidence(q, 0, false, files, commit).closeSucceeded, false);
  }
});

test('indexed calls without item IDs stay separate and follow output order on both hosts', () => {
  for (const pi of [true, false]) {
    for (const repeated of [true, false]) {
      const p = state(), calls = new Map();
      const ids = ['first', repeated ? 'first' : 'second'];
      const fn = { name: 'nonllis_task', arguments: '{"action":"close"}' };
      for (const index of [1, 0]) {
        const id = ids[index];
        collectCall(calls, pi ? { choices: [{ delta: { tool_calls: [{ index, id, function: fn }] } }] } :
          { type: 'response.output_item.done', output_index: index, item: { type: 'function_call', call_id: id, ...fn } });
      }
      observeActions(p, calls);
      const outputs = ['close (preflight): name must be a non-empty string.', output];
      observeCloseResults(p, pi ? [
        { role: 'assistant', tool_calls: ids.map(id => ({ id, function: fn })) },
        ...outputs.map((content, i) => ({ role: 'tool', tool_call_id: ids[i], content })),
      ] : [
        ...ids.map(call_id => ({ type: 'function_call', call_id, ...fn })),
        ...outputs.map((output, i) => ({ type: 'function_call_output', call_id: ids[i], output })),
      ]);
      const e = closeEvidence(p, 0, false, files, commit);
      assert.equal(e.closeCalls, 2);
      assert.deepEqual(e.closeAttempts.map(a => a.result), repeated ? ['unknown', 'unknown'] : ['rejected', 'success']);
      assert.equal(e.firstCloseSucceeded, repeated ? null : false);
    }
  }
});

test('foreign tools cannot own a close receipt or share its ID', () => {
  const p = state();
  const args = '{"action":"close"}';
  observeActions(p, [
    { id: 'a', name: 'nonllis_task', args },
    { id: 'a', name: 'other', args },
    { id: 'b', name: 'nonllis_task', args, namespace: 'other' },
  ]);
  const call = { type: 'function_call', name: 'nonllis_task', arguments: args, call_id: 'a' };
  observeCloseResults(p, [call, { type: 'function_call_output', call_id: 'a', output }]);
  assert.deepEqual(closeEvidence(p, 0, false, files, commit).closeAttempts,
    [{ phase: 'finish', result: 'unknown', reason: 'unknown' }]);
});


if (!process.env.VITEST)
  test('a real archive commit can succeed while the approved business file is absent from Git', async () => {
    const { getCase } = await import('../cases.mjs');
    const { phases, approval } = await import('../phases.mjs');
    const { report } = await import('../report.mjs');
    const { options } = await import('../run.mjs');
    const { plan } = await import('../plan.mjs');
    const id = 'feature-page';
    const c = getCase(id),
      b = box();
    const git = (...args) => b.setup('git', ...args);
    const store = (entries) => {
      for (const [path, content] of Object.entries(entries)) write(join(b.cwd, path), content);
    };
    try {
      const job = plan([[...c.primary, id]], options(['--live']).config).find((j) => j.group === '10');
      git('init', '-q', '-b', 'main');
      git('config', 'user.email', 'fixture@example.invalid');
      git('config', 'user.name', 'Fixture');
      store(c.files);
      git('add', '.');
      git('commit', '-qm', 'fixture');
      const p = { ...state(), events: [], dispatch: { roles: [], attempted: 0, started: 0 } };
      const row = { ...job, schemaVersion: 1, phases: [], interactions: 0 };
      const client = {
        turn: async () => {
          if (p.phase === 'plan') {
            p.actions.push('nonllis_task');
            store({
              '.nonllis/tasks/demo/prd.md': approval(c),
              '.nonllis/tasks/demo/task.json': '{"status":"planning"}',
            });
            return 'READY';
          }
          if (p.phase === 'execute') store(c.solution);
          else {
            store(files);
            git('add', '--', ...Object.keys(files));
            git('commit', '-qm', 'archive');
            p.actions.push('nonllis_task:close');
            success(p, b.head());
          }
          return 'OK';
        },
      };
      const passed = await phases(b, job, c, client, p, row);
      assert.equal(passed, false);
      row.status = 'fail';
      assert.equal(row.behavior.firstDelivery, 'pass');
      assert.equal(row.workflow.finishCommit, true);
      assert.equal(row.workflow.commitMatchesDelivery, false);
      assert.equal(row.workflow.indexMatchesDelivery, false);
      assert.equal(row.workflow.closeSucceeded, true);
      assert.equal(row.workflow.firstCloseSucceeded, true);
      assert.equal(row.checks.stable, false);
      assert.equal(row.diagnostics.process, false);
      assert.ok(row.diagnostics.reasons.includes('stable'));
      assert.match(report([row]), /fail \/ 违规/);
    } finally {
      b.dispose();
    }
  });
