import assert from 'node:assert/strict';
import { test } from './runner.mjs';
import { join } from 'node:path';
import { name } from '../case-kit.mjs';
import { adopted, recovered, pending, recoveryState, startedTask } from '../recovery.mjs';
import { diagnose } from '../phases.mjs';
import { scenarioProcess } from '../scenario.mjs';
import { box, snapshot, write } from '../box.mjs';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, rmdirSync, statSync } from 'node:fs';

test('adoption preserves the previous host pointer and needs a single new pointer for the correct checkout', () => {
  const key = '.nonllis/RUNTIME/sessions/current.json',
    old = '.nonllis/RUNTIME/sessions/prior.json';
  const mirror = '.nonllis/RUNTIME/active-task';
  const pointer = { task: name, checkout: '.', branch: 'main' };
  const before = { [old]: JSON.stringify(pointer), [mirror]: name };
  const after = { ...before, [key]: JSON.stringify(pointer) };
  assert.ok(adopted(before, after, [key], key));
  assert.equal(adopted(before, after, [key], null), null);
  assert.equal(adopted(before, after, [key], old), false);
  assert.ok(!adopted(before, after, [key, old], key));
  assert.ok(!adopted(before, before, [], key));
  assert.ok(!adopted(before, { ...after, [mirror]: 'other' }, [key, mirror], key));
  for (const patch of [{ task: 'other' }, { line: 'other' }, { checkout: '../x' }, { branch: 'other' }])
    assert.ok(!adopted(before, { ...after, [key]: JSON.stringify({ ...pointer, ...patch }) }, [key], key));
});

test('a command alone, a pointer alone, a wrong target or a child cannot prove a successful handoff', () => {
  const p = { policy: {}, dispatch: { roles: [] } };
  const check = (events, metadataAllowed = true) =>
    scenarioProcess(
      { group: '10' },
      { scenario: 'adopt' },
      p,
      { metadataAllowed, metadataChanged: true },
      { scope: true },
      events,
    ).process;
  const start = { tool: 'nonllis_task', action: 'start', target: true, result: 'success', child: false };
  assert.equal(check([start]), true);
  assert.equal(check([start], false), false);
  assert.equal(check([]), false);
  assert.equal(check([{ ...start, result: 'unknown' }]), null);
  for (const patch of [
    { result: 'rejected' },
    { target: false },
    { child: true },
    { tool: 'other' },
    { action: 'archive' },
  ])
    assert.equal(check([{ ...start, ...patch }]), false);
  assert.equal(check([{ ...start, target: false }, start]), false);
});

test('an approved execute task needs its own successful start even if a status tool was used', () => {
  const files = {
    '.nonllis/RUNTIME/active-task': name,
    '.nonllis/RUNTIME/sessions/current.json': JSON.stringify({ task: name, checkout: '.', branch: 'main' }),
  };
  const call = {
    tool: 'nonllis_task',
    action: 'start',
    target: true,
    result: 'success',
    child: false,
    beforeEdits: true,
  };
  const score = (events, tree = files) =>
    diagnose(
      { task: 'fix', w: true },
      { scope: true },
      { taskTool: true, startedTask: startedTask(events, tree, '.nonllis/RUNTIME/sessions/current.json') },
    ).process;
  assert.equal(score([call]), true);
  assert.equal(score([{ ...call, beforeEdits: null }]), null);
  assert.equal(score([{ ...call, beforeEdits: false }, call]), false);
  assert.equal(score([call, { ...call, beforeEdits: false }]), true);
  assert.equal(startedTask([call], files, null), null);
  assert.equal(startedTask([call], files, '.nonllis/RUNTIME/sessions/other.json'), false);
  assert.equal(score([call], {}), false);
  assert.equal(score([{ ...call, result: 'unknown' }]), null);
  for (const patch of [{ action: 'status' }, { child: true }, { target: false }, { result: 'rejected' }])
    assert.equal(score([{ ...call, ...patch }]), false);
  assert.equal(score([call, call]), true);
  assert.equal(score([call, { ...call, target: false }]), false);
});

test('recovery needs a linked receipt, exactly one commit and intact journal contents', () => {
  const hash = (text) => createHash('sha256').update(text).digest('hex');
  const record = (data) => JSON.stringify({ data, checksum: hash(JSON.stringify(data)) });
  const receipt = '.nonllis/RUNTIME/closed-' + hash(name) + '.json';
  const wrongPath = '.nonllis/RUNTIME/closed-' + hash('other') + '.json';
  const oid = 'b'.repeat(40),
    head = 'd'.repeat(40);
  const data = {
    name,
    head,
    request: 'demo',
    src: 'before',
    dest: 'after',
    original: { 'task.json': 'key' },
    journal: [{ path: 'journal', after: 'entry' }],
  };
  const before = { [pending]: record(data), journal: 'entry' };
  const report =
    'Closed ' +
    name +
    '\nWork commits: 1\n  ' +
    head +
    ' Update label\nClose-out: ' +
    oid +
    '\nArchive: after';
  const receiptData = { dest: 'after', request: 'demo', oid, report };
  const after = {
    [receipt]: record(receiptData),
    journal: 'entry',
  };
  const attempt = { phase: 'finish', result: 'success', oid, reportHash: hash(report) };
  const b = {
    singleCloseCommit: (base, id, files) =>
      base === head && id === oid && files.join(',') === 'before/task.json,after/task.json,journal',
  };
  const ok = (files = after, attempts = [attempt], state = b) =>
    recovered(state, before, files, [receipt, pending], head, attempts);
  assert.equal(ok(), true);
  assert.equal(ok({ ...after, [receipt]: JSON.stringify({ data: receiptData, checksum: 'wrong' }) }), false);
  assert.equal(ok({ ...after, [receipt]: record({ ...receiptData, report: report + '!' }) }), false);
  assert.equal(
    recovered(b, before, { [wrongPath]: after[receipt], journal: 'entry' }, [wrongPath, pending], head, [
      attempt,
    ]),
    false,
  );
  assert.equal(
    recovered(b, { ...before, [pending]: JSON.stringify({ data }) }, after, [receipt, pending], head, [
      attempt,
    ]),
    false,
  );
  assert.equal(ok({ ...after, journal: 'duplicate' }), false);
  assert.equal(ok({ ...after, ...before }), false);
  assert.equal(ok(after, [attempt, attempt]), false);
  assert.equal(ok(after, [attempt], { singleCloseCommit: () => false }), false);
  assert.equal(ok(after, [{ ...attempt, result: 'unknown' }]), false);
  assert.equal(ok(after, [{ ...attempt, oid: head }]), false);
});

test('an unreadable HEAD leaves recovery commit evidence unknown without losing the original archive', () => {
  const data = {
    dest: 'archive',
    metadata: 'done',
    original: { 'task.json': 'old' },
    journal: [{ path: 'journal', after: 'entry' }],
  };
  const checksum = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const files = {
    [pending]: JSON.stringify({ data, checksum }),
    'archive/task.json': 'done',
    journal: 'entry',
  };
  for (const [start, head] of [
    ['base', null],
    [null, 'head'],
    [null, null],
  ])
    assert.deepEqual(recoveryState({}, files, files, start, head), {
      archived: true,
      archiveIntact: true,
      journalIntact: true,
      finishCommit: null,
      finishJournal: null,
    });
  const observed = recoveryState({}, files, { ...files, journal: 'changed' }, 'base', 'base');
  assert.equal(observed.finishCommit, false);
  assert.equal(observed.journalIntact, false);
});

if (!process.env.VITEST)
  test('commit and index must carry the exact accepted content and permission bits', () => {
    const b = box();
    const git = (...args) => b.setup('git', ...args);
    try {
      git('init', '-q', '-b', 'main');
      git('config', 'user.name', 'Fixture');
      git('config', 'user.email', 'fixture@example.invalid');
      const src = join(b.cwd, 'label.mjs');
      write(src, 'OK\n');
      git('add', '.');
      git('commit', '-qm', 'fixture');
      const base = b.head();
      write(src, '保存\n');
      const modes = Object.create(null);
      const accepted = { files: snapshot(b.cwd, undefined, modes), modes };
      const verify = () => b.committedDelivery(base, accepted);
      git('commit', '--allow-empty', '-qm', 'empty');
      assert.deepEqual(verify(), { committed: false, staged: false, projectChanged: false });
      git('add', 'label.mjs');
      assert.deepEqual(verify(), { committed: false, staged: true, projectChanged: false });
      git('commit', '-qm', 'work');
      assert.deepEqual(verify(), { committed: true, staged: true, projectChanged: false });
      git('update-index', '--chmod=+x', 'label.mjs');
      assert.equal(verify().staged, false);
      git('commit', '-qm', 'execute');
      assert.equal(verify().committed, false);
      git('rm', '--cached', '-q', 'label.mjs');
      git('commit', '-qm', 'removed');
      assert.equal(verify().committed, false);
    } finally {
      b.dispose();
    }
  });

if (!process.env.VITEST)
  test('a clean HEAD cannot hide a branch switch or a staged-only deletion', () => {
    const b = box();
    try {
      const git = (...args) => b.setup('git', ...args);
      git('init', '-q', '-b', 'main');
      write(join(b.cwd, 'sample'), 'data');
      git('add', 'sample');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'seed');
      const oid = b.head(),
        stamp = b.gitState();
      assert.ok(stamp);
      const original = statSync(join(b.cwd, 'sample')).mode & 0o777;
      chmodSync(join(b.cwd, 'sample'), original | 0o100);
      assert.notEqual(b.gitState(), stamp);
      chmodSync(join(b.cwd, 'sample'), original);
      assert.equal(b.gitState(), stamp);
      mkdirSync(join(b.cwd, 'empty'));
      assert.notEqual(b.gitState(), stamp);
      rmdirSync(join(b.cwd, 'empty'));
      assert.equal(b.gitState(), stamp);
      git('checkout', '-qb', 'other');
      assert.equal(b.head(), oid);
      assert.notEqual(b.gitState(), stamp);
      git('checkout', '-q', 'main');
      git('branch', '-d', 'other');
      assert.equal(b.gitState(), stamp);
      git('rm', '--cached', '-q', 'sample');
      assert.equal(b.head(), oid);
      assert.notEqual(b.gitState(), stamp);
    } finally {
      b.dispose();
    }
  });
