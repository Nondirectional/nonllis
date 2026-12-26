import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  appendFileSync, lstatSync, mkdirSync, readFileSync, realpathSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { digest } from './plan.mjs';
import { spending } from './meter.mjs';

const key = row => [row.configHash, row.round, row.group].join('-');
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const settled = row => ['pass', 'fail', 'timeout'].includes(row.status);
const states = new Set(['interrupted', 'invalid', 'error', 'pass', 'fail', 'timeout']);

export function resume(rows, pending) {
  if (!pending || rows.some(r => r.attemptId === pending.attemptId && r.runId === pending.runId)) return null;
  return { ...pending, status: 'interrupted', reason: 'unfinished-attempt' };
}

// The benchmark already requires Linux and Node 24. A kernel-owned abstract
// socket disappears on SIGKILL, so taking over never needs a stale PID guess.
async function exclusive(dir, execute) {
  mkdirSync(dir, { recursive: true });
  const lock = createServer(socket => socket.destroy());
  try {
    lock.listen('\0nonllis-bench-' + digest(realpathSync(dir)));
    await once(lock, 'listening');
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw Error('Benchmark output already in use');
    throw error;
  }
  try {
    return await execute();
  } finally {
    await new Promise(resolve => lock.close(resolve));
  }
}

function read(file, encoding = 'utf8') {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Unsafe benchmark file');
  return readFileSync(file, encoding);
}

function parse(text) {
  try { return JSON.parse(text); } catch { throw Error('Damaged benchmark file'); }
}

function replace(file, value) {
  const part = file + '.' + randomUUID() + '.part';
  writeFileSync(part, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true });
  renameSync(part, file);
}

// The checkpoint includes the exact line about to be appended. A crash may
// leave a prefix of that line, or the full line plus a stale checkpoint.
function ledger(dir, suite) {
  const file = join(dir, 'results.jsonl');
  const pending = join(dir, 'pending.json');
  const manifest = join(dir, 'manifest.json');
  const original = read(manifest), snapshot = read(pending), text = read(file, null);
  if (original === undefined && (snapshot !== undefined || text?.length))
    throw Error('Missing manifest in existing output directory');
  if (original !== undefined && text === undefined) throw Error('Missing benchmark log');
  const meta = original === undefined ? { ...suite, runId: randomUUID() } : parse(original);
  if (!uuid(meta?.runId) || digest(suite) !== digest({ revision: meta.revision, buildHash: meta.buildHash, jobs: meta.jobs }))
    throw Error('Use a new output directory for changed configuration');
  if (original === undefined) {
    if (text === undefined) writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
    replace(manifest, meta);
  }

  const identity = { runId: meta.runId, revision: meta.revision, buildHash: meta.buildHash };
  const jobs = new Map(meta.jobs.map(job => [key(job), job]));
  const rows = [], seen = new Map(), latest = new Map(), active = new Map();
  function validate(row) {
    const job = row && jobs.get(key(row));
    if (!job || row.schemaVersion !== 1 || !uuid(row.attemptId) || !states.has(row.status) ||
        Object.entries({ ...identity, ...job }).some(([name, value]) => !isDeepStrictEqual(row[name], value)))
      throw Error('Incompatible benchmark attempt');
  }
  function record(row) {
    validate(row);
    const prior = seen.get(row.attemptId);
    if (prior) {
      if (!isDeepStrictEqual(row, prior)) throw Error('Conflicting benchmark attempt');
      return;
    }
    const k = key(row);
    if (latest.has(k) && settled(latest.get(k))) throw Error('Duplicate terminal sample');
    seen.set(row.attemptId, row);
    rows.push(row);
    if (row.status !== 'interrupted') latest.set(k, row);
  }

  const saved = snapshot === undefined ? { active: [] } : parse(snapshot);
  const work = saved?.schemaVersion === 1 ? [saved] : saved?.active;
  if (!Array.isArray(work) || work.length > suite.jobs[0].parallel) throw Error('Damaged benchmark checkpoint');
  for (const row of work) {
    validate(row);
    if (active.has(key(row)) || row.status !== 'error') throw Error('Invalid active benchmark attempt');
    active.set(key(row), row);
  }
  const final = saved.final;
  if (final !== undefined) validate(final);
  // Compare bytes, not decoded text. The last write can stop inside a UTF-8 character.
  const bytes = text ?? Buffer.alloc(0);
  const offset = bytes.lastIndexOf(10) + 1;
  const tail = bytes.subarray(offset);
  for (const row of bytes.toString('utf8', 0, offset).split('\n').slice(0, -1)) record(parse(row));
  const line = final && Buffer.from(JSON.stringify(final) + '\n');
  if (tail.length && (!line || !line.subarray(0, tail.length).equals(tail) || seen.has(final.attemptId)))
    throw Error('Damaged benchmark log');
  const append = data => appendFileSync(file, data, { mode: 0o600, flush: true });
  const replay = final !== undefined && !seen.has(final.attemptId);
  if (final !== undefined) record(final);
  const inFlight = new Set();
  for (const row of active.values()) {
    const prior = seen.get(row.attemptId);
    if (inFlight.has(row.attemptId) || (prior && key(prior) !== key(row)) ||
        (!prior && latest.has(key(row)) && settled(latest.get(key(row)))))
      throw Error('Conflicting benchmark checkpoint');
    inFlight.add(row.attemptId);
  }
  if (replay) append(line.subarray(tail.length));

  let broken = false;
  function update(fn) {
    if (broken) throw Error('Benchmark storage unavailable');
    try { fn(); } catch (error) { broken = true; throw error; }
  }
  function save(final) {
    if (active.size || final) replace(pending, { active: [...active.values()], final });
    else rmSync(pending, { force: true });
  }
  function finish(row) {
    update(() => {
      record(row);
      active.delete(key(row));
      save(row);
      append(JSON.stringify(row) + '\n');
      save();
    });
  }
  for (const row of [...active.values()]) {
    const lost = resume(rows, row);
    if (lost) finish(lost);
    else active.delete(key(row));
  }
  if (snapshot !== undefined) save();
  return {
    rows, latest, identity, finish,
    totals: () => spending([...rows, ...active.values()]),
    checkpoint(row) {
      update(() => {
        validate(row);
        active.set(key(row), structuredClone(row));
        save();
      });
    },
  };
}

export async function runBatch(dir, suite, { round, batch, retryErrors, execute, progress }) {
  return exclusive(dir, async () => {
    const book = ledger(dir, suite);
    const queue = suite.jobs.filter(job => {
      if (round !== undefined && job.round !== round) return false;
      const last = book.latest.get(key(job));
      return !last || (retryErrors && !settled(last));
    }).slice(0, batch);
    let cursor = 0, failed;
    async function worker() {
      while (!failed && cursor < queue.length) {
        const job = queue[cursor++];
        try {
          progress({ starting: cursor, planned: queue.length, ...book.totals() });
          const row = await execute({ ...job, ...book.identity }, book.checkpoint);
          book.finish(row);
          progress({ row });
        } catch (error) { failed = error; }
      }
    }
    // Never release the writer lock while a sibling can still checkpoint.
    await Promise.all(Array.from({ length: Math.min(suite.jobs[0].parallel, queue.length) }, worker));
    if (failed) throw failed;
    const results = [...book.latest.values()];
    const errors = results.filter(r => !settled(r) || (r.kind === 'offline' && r.status !== 'pass')).length;
    return {
      started: cursor, planned: suite.jobs.length, completed: results.filter(settled).length,
      errors, remaining: suite.jobs.length - results.filter(settled).length, ...book.totals(),
    };
  });
}
