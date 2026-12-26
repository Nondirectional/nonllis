import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { projectObserver } from '../project-observer.mjs';
import { name } from '../case-kit.mjs';

const args = { action: 'start', name };
const fn = {
  id: 'SECRET',
  name: 'nonllis_task',
  itemId: 'item',
  namespace: 'mcp__nonllis',
  args: JSON.stringify(args),
};
const payload = 'Adopted ' + name + '\nStatus: in_progress\nPRIVATE';
const response = [
  {
    type: 'function_call',
    name: fn.name,
    namespace: fn.namespace,
    id: fn.itemId,
    call_id: fn.id,
    arguments: fn.args,
  },
  { type: 'function_call_output', call_id: fn.id, output: 'Wall time: 0.002 seconds\nOutput:\n' + payload },
];

test('project action receipts check identity, order and replay and never store task text', () => {
  for (const kind of [
    'ok',
    'reused',
    'mismatch',
    'late',
    'extra',
    'ambiguous',
    'wrong-name',
    'wrong-service',
  ]) {
    const obs = projectObserver('codex');
    const emit = () => obs.emitted('execute', [fn], new Set(kind === 'ambiguous' ? [fn.id] : []));
    emit();
    const packet = structuredClone(response);
    if (kind === 'mismatch') packet[0].arguments = '{}';
    if (kind === 'extra') packet.push(packet[1]);
    if (kind === 'late') obs.codex([]);
    if (kind === 'wrong-name') packet[1].output = payload.replace(name, 'other');
    if (kind === 'wrong-service') packet[0].namespace = 'other';
    obs.codex(packet);
    if (kind === 'reused') {
      emit();
      obs.codex(packet);
    }
    assert.equal(obs.events.at(-1).result, kind === 'ok' ? 'success' : 'unknown', kind);
    assert.doesNotMatch(JSON.stringify(obs.events), /PRIVATE|SECRET|01-01-benchmark/);
  }
});

test('Pi needs an actual start with the original arguments before its matching end', () => {
  for (const kind of ['ok', 'no-start', 'wrong-target', 'error', 'child']) {
    const obs = projectObserver('pi');
    obs.emitted('execute', [{ ...fn, namespace: undefined }], new Set(), kind === 'child');
    const base = { toolName: 'nonllis_task', toolCallId: fn.id };
    if (kind !== 'no-start')
      obs.pi({ ...base, type: 'tool_execution_start', args: kind === 'wrong-target' ? {} : args });
    obs.pi({
      ...base,
      type: 'tool_execution_end',
      result: { content: [{ text: payload }] },
      isError: kind === 'error',
    });
    assert.equal(obs.events[0].result, kind === 'ok' ? 'success' : kind === 'error' ? 'rejected' : 'unknown');
  }
});

test('start checks business state at request and Pi execution without exporting snapshots', () => {
  for (const phase of ['request', 'execution', 'missing', 'unchanged']) {
    let stamp = 'private-initial';
    const obs = projectObserver('pi', () => {
      if (stamp === null) throw Error('private-error');
      return stamp;
    });
    if (phase === 'request') stamp = 'private-changed';
    obs.emitted('execute', [{ ...fn, namespace: undefined }], new Set());
    if (phase === 'execution') stamp = 'private-changed';
    if (phase === 'missing') stamp = null;
    obs.pi({ type: 'tool_execution_start', toolName: fn.name, toolCallId: fn.id, args });
    assert.equal(obs.events[0].beforeEdits, phase === 'missing' ? null : phase === 'unchanged');
    assert.doesNotMatch(JSON.stringify(obs.events), /private/);
  }
});

test('Codex cannot infer the order of business edits inside the same batch as start', () => {
  for (const phase of ['before', 'during', 'unchanged']) {
    let state = 'initial';
    const obs = projectObserver('codex', () => state);
    if (phase === 'before') state = 'changed';
    const shell = { id: 'other', name: 'exec_command', args: '{}' };
    obs.emitted('execute', [shell, fn], new Set());
    if (phase === 'during') state = 'changed';
    obs.codex([
      { type: 'function_call', name: shell.name, arguments: shell.args, call_id: shell.id },
      { type: 'function_call_output', call_id: shell.id, output: 'success' },
      ...response,
    ]);
    assert.equal(obs.events[0].result, 'success');
    assert.equal(obs.events[0].beforeEdits, phase === 'during' ? null : phase === 'unchanged');
  }
});
