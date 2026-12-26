import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from './runner.mjs';
import { runBatch } from '../batch.mjs';
import { options } from '../run.mjs';
import { plan, pilot } from '../plan.mjs';

function sample(job, status = 'pass') {
  return { ...job, schemaVersion: 1, status, attemptId: randomUUID(),
    usage: { requests: 2, total: 100, complete: true, actualUsd: null, estimatedUsd: null } };
}

async function fixture(fn, parallel = 1) {
  const root = mkdtempSync(join(tmpdir(), 'nonllis-batch-'));
  const dir = join(root, 'run');
  const config = options(['--live', '--parallel', String(parallel)]).config;
  // Four jobs keep the interrupted/resumed ledger examples independent of preset size.
  const jobs = plan([pilot[0]], config).filter(j => /^[01]{2}$/.test(j.group));
  const suite = { revision: '1'.repeat(40), buildHash: '2'.repeat(16), jobs };
  const events = [], starts = [];
  const run = (props = {}) => runBatch(dir, suite, {
    progress(info) { events.push(info); },
    execute(job) { starts.push(job.group); return sample(job); },
    ...props,
  });
  const file = join(dir, 'results.jsonl'), pending = join(dir, 'pending.json');
  const rows = () => readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
  const meta = () => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  try { await fn({ dir, root, pending, suite, file, events, starts, run, rows, meta }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}

test('batch cap stops new samples only and preserves the frozen order across restarts', () =>
  fixture(async ({ run, starts, suite, meta, events, rows, file }) => {
    const first = await run({ batch: 1 });
    assert.equal(first.known.actualUsd, null);
    assert.deepEqual([first.planned, first.started, first.remaining], [4, 1, 3]);
    const manifest = meta();
    assert.equal(manifest.jobs.length, 4);
    assert.equal((await run({ batch: 2 })).remaining, 1);
    assert.equal(events[2].known.total, 100);
    assert.equal(events[2].known.requests, 2);
    assert.equal(events[2].missing.actualUsd, 1);
    assert.equal((await run()).completed, 4);
    assert.equal((await run()).started, 0);
    assert.deepEqual(starts, suite.jobs.map(j => j.group));
    assert.deepEqual(meta(), manifest);
    const [firstRow, ...rest] = rows();
    writeFileSync(file, [firstRow, firstRow, ...rest].map(r => JSON.stringify(r) + '\n').join(''));
    assert.equal((await run()).attempts, 4);
    writeFileSync(file, JSON.stringify({ ...firstRow, status: 'fail' }) + '\n', { flag: 'a' });
    await assert.rejects(run(), /Conflicting/);
  }));

test('an infrastructure retry keeps both costs, business failures and request ceilings stay final', () =>
  fixture(async ({ run, rows }) => {
    const codes = ['error', 'invalid', 'fail', 'timeout'];
    const a = await run({ execute: job => sample(job, codes.shift()) });
    assert.deepEqual([a.errors, a.completed, a.remaining], [2, 2, 2]);
    assert.equal((await run()).started, 0);
    const b = await run({ retryErrors: true });
    assert.deepEqual([b.errors, b.completed, b.attempts, b.known.total], [0, 4, 6, 600]);
    assert.equal((await run({ retryErrors: true })).started, 0);
    assert.equal(new Set(rows().map(r => r.attemptId)).size, 6);
  }));

test('live snapshots survive interruption, are charged once and do not suppress the next attempt', () =>
  fixture(async ({ run, rows, pending }) => {
    let lost;
    await assert.rejects(run({ execute(job, checkpoint) {
      lost = sample(job, 'error');
      checkpoint(lost);
      throw Error('aborted');
    }}), /aborted/);
    assert(existsSync(pending));
    const b = await run({ batch: 1 });
    assert.equal(b.known.total, 200);
    assert.deepEqual(rows().map(r => r.status), ['interrupted', 'pass']);
    assert.equal(rows()[0].group, rows()[1].group);
    assert(!existsSync(pending));
    writeFileSync(pending, JSON.stringify(lost));
    assert.equal((await run()).attempts, 5);
    assert.equal(rows().length, 5);
    assert(!existsSync(pending));
  }));

test('a torn final append is recovered only from its exact checkpoint, including a missing newline', () =>
  fixture(async ({ run, rows, pending, file }) => {
    await run({ batch: 1 });
    const row = rows()[0], text = JSON.stringify(row);
    for (const tail of [text.slice(0, 85), text, text + '\n']) {
      writeFileSync(file, tail);
      writeFileSync(pending, JSON.stringify({ active: [], final: row }));
      assert.equal((await run()).attempts, 4);
      assert.equal(rows().length, 4);
      assert.deepEqual(rows()[0], row);
    }
    writeFileSync(file, '{"wrong":');
    writeFileSync(pending, JSON.stringify({ active: [], final: row }));
    await assert.rejects(run(), /Damaged/);
    assert.equal(readFileSync(file, 'utf8'), '{"wrong":');
  }));

test('reject a foreign run, mismatched route or corrupt checkpoint before appending', () =>
  fixture(async ({ run, rows, pending, file, suite }) => {
    await run({ batch: 1 });
    const row = rows()[0], original = readFileSync(file, 'utf8');
    for (const patch of [{ runId: randomUUID() }, { model: 'direct' }, { group: '?' },
      { attemptId: {} }, { limit: 3 }, { configHash: 'wrong' }, { revision: '0'.repeat(40) }]) {
      const other = { ...row, status: 'error', ...patch };
      writeFileSync(pending, JSON.stringify(other));
      await assert.rejects(run(), /Incompatible/);
      assert.equal(readFileSync(file, 'utf8'), original);
    }
    writeFileSync(pending, 'private-invalid-json');
    await assert.rejects(run(), /^Error: Damaged benchmark file$/);
    rmSync(pending);
    suite.jobs[0].model = 'other';
    await assert.rejects(run(), /changed configuration/);
    assert.equal(readFileSync(file, 'utf8'), original);
  }));

test('only one writer owns a directory, including aliases and multiple active jobs', () =>
  fixture(async ({ run, dir, root, pending, suite, rows }) => {
    const hold = Promise.withResolvers(), started = Promise.withResolvers();
    let count = 0;
    const writer = run({ batch: 3, async execute(job, checkpoint) {
      const r = sample(job, 'error');
      checkpoint(r);
      if (++count === 2) started.resolve();
      await hold.promise;
      return { ...r, status: 'pass' };
    }});
    await started.promise;
    try {
      assert.equal(count, 2);
      assert.equal(JSON.parse(readFileSync(pending, 'utf8')).active.length, 2);
      await assert.rejects(run(), /already in use/);
      const alias = join(root, 'alias');
      symlinkSync(dir, alias);
      await assert.rejects(runBatch(alias, suite, {}), /already in use/);
    } finally { hold.resolve(); await writer; }
    assert.equal((await run()).started, 1);
    assert.equal(rows().length, 4);
  }, 2));

test('writer failure waits for running siblings and persists both last-known costs', () =>
  fixture(async ({ run, rows }) => {
    let starts = 0;
    await assert.rejects(run({ async execute(job, checkpoint) {
      checkpoint(sample(job, 'error'));
      if (++starts === 1) throw Error('stopped');
      await new Promise(resolve => setImmediate(resolve));
      throw Error('stopped');
    }}), /stopped/);
    assert.equal(starts, 2);
    const summary = await run();
    assert.equal(summary.attempts, 6);
    assert.equal(summary.known.total, 600);
    assert.deepEqual(rows().slice(0, 2).map(r => r.status), ['interrupted', 'interrupted']);
  }, 2));

test('SIGKILL releases the writer lock and the next process recovers exact usage', () =>
  fixture(async ({ dir, suite, run, rows }) => {
    const { spawn } = await import('node:child_process');
    const { once } = await import('node:events');
    const program = [
      'import { runBatch } from ' + JSON.stringify(new URL('../batch.mjs', import.meta.url).href),
      'const saved = ' + JSON.stringify(sample({}, 'error')),
      'await runBatch(process.argv[1],JSON.parse(process.argv[2]),{' +
      'progress(){}, async execute(job,checkpoint){checkpoint({...job,...saved});' +
      'process.send("ready");await new Promise(()=>{})}})',
    ].join(';\n');
    const processA = spawn(process.execPath, ['--input-type=module', '-e', program, dir, JSON.stringify(suite)],
      { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const exit = once(processA, 'exit');
    try {
      const message = await Promise.race([once(processA, 'message', { signal: AbortSignal.timeout(4000) }), exit]);
      assert.equal(message[0], 'ready');
      await assert.rejects(run(), /already in use/);
    } finally {
      processA.kill('SIGKILL');
      await exit;
    }
    const summary = await run();
    assert.equal(summary.attempts, 5);
    assert.equal(summary.known.total, 500);
    assert.equal(rows()[0].status, 'interrupted');
  }));

test('a deleted results ledger cannot silently run an existing manifest again', () =>
  fixture(async ({ run, file }) => {
    await run({ batch: 1 });
    rmSync(file);
    await assert.rejects(run(), /Missing benchmark log/);
  }));

test('conflicting simultaneous snapshots are rejected before any write', () =>
  fixture(async ({ run, file, meta, pending }) => {
    await run({ batch: 1 });
    const { jobs, revision, buildHash, runId } = meta();
    const active = jobs.slice(1, 3).map(job => sample({ ...job, revision, buildHash, runId }, 'error'));
    active[1].attemptId = active[0].attemptId;
    const original = readFileSync(file, 'utf8');
    writeFileSync(pending, JSON.stringify({ active }));
    await assert.rejects(run(), /Conflicting benchmark checkpoint/);
    assert.equal(readFileSync(file, 'utf8'), original);
  }, 2));
