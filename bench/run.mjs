import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  renameSync,
} from 'node:fs';
import { pathToFileURL } from 'node:url';
import { box, root } from './box.mjs';
import { getCase } from './cases.mjs';
import { prepare, session } from './hosts.mjs';
import { provider } from './provider.mjs';
import { freeModel, jobUsage } from './meter.mjs';
import { phases, seed } from './phases.mjs';
import { plan, versions, pilot, matrix, digest } from './plan.mjs';

// The interval covers all overlapping role requests exactly once.
export function elapsed(start, end, judgeMs = 0) {
  return Math.max(0, Math.round(end - start - judgeMs));
}
export async function attempt(job, checkpoint = () => {}) {
  const { endpoint, debug, ...data } = job;
  const row = {
    schemaVersion: 1,
    ...data,
    attemptId: randomUUID(),
    startedAt: new Date().toISOString(),
    phases: [],
    status: 'error',
    reason: '',
    checks: {},
    interactions: 0,
    waitMs: 0,
    wallMs: 0,
  };
  const b = box();
  const c = getCase(job.task);
  const signal = AbortSignal.timeout(job.timeout);
  let p, client, start;
  const save = () => {
    row.wallMs = elapsed(start, performance.now(), row.judgeMs);
    row.usage = jobUsage(job, p.events);
    row.dispatch = p.dispatch;
    row.observed = p.observed;
    row.actions = p.actions;
  };
  try {
    const args = prepare(b, job, c.files, seed(job, c));
    p = await provider(b.socket, job, signal);
    start = performance.now();
    p.progress = () => {
      save();
      checkpoint(row);
    };
    p.progress();
    client = session(b, job.host, args, signal, job.debug, p.onTool);
    const passed = await phases(b, job, c, client, p, row);
    row.status = passed ? 'pass' : 'fail';
    if (!passed)
      row.reason = Object.keys(row.checks)
        .filter((k) => !row.checks[k])
        .join(',');
  } catch (e) {
    if (debug) console.error(e.message.slice(0, 300));
    row.reason = ['host-exit', 'host-spawn', 'rpc-rejected', 'unsafe-artifact'].includes(e.message)
      ? e.message
      : 'runner-error';
    if (row.reason === 'unsafe-artifact') row.status = 'fail';
  } finally {
    client?.stop();
    if (p) {
      p.close();
      save();
      if (p.fault) {
        row.reason = p.fault;
        row.status = ['wrong-model', 'response-model', 'child-leak', 'arm-mismatch', 'wrong-effort'].includes(
          p.fault,
        )
          ? 'invalid'
          : 'error';
      }
      if (signal.aborted || p.fault === 'request-limit') {
        row.status = 'timeout';
        row.reason = signal.aborted ? 'deadline' : 'request-limit';
        if (job.kind === 'live') {
          row.diagnostics = { version: 1, business: null, format: null, process: null, reasons: ['timeout'] };
        }
      }
    }
    b.dispose();
  }
  return row;
}

const key = (r) => [r.configHash, r.round, r.group].join('-');
export function resume(rows, pending) {
  if (!pending || rows.some((r) => r.attemptId === pending.attemptId)) return null;
  return { ...pending, status: 'interrupted', reason: 'unfinished-attempt' };
}
export function options(argv) {
  const opts = {};
  for (const flag of ['live', 'offline', 'pilot', 'matrix', 'debug']) opts[flag] = { type: 'boolean' };
  for (const flag of ['out', 'block', 'host', 'mode', 'rounds', 'seed', 'timeout', 'limit', 'prices'])
    opts[flag] = { type: 'string' };
  const { values: v } = parseArgs({ args: argv, options: opts });
  if (!!v.live === !!v.offline) throw Error('Select --offline or --live');
  let blocks = v.matrix ? matrix : pilot;
  if (v.matrix && v.pilot) throw Error('Conflicting presets');
  if (v.block) {
    if (!pilot.some((b) => b[2] === v.block)) throw Error('Unknown block');
    blocks = v.matrix ? blocks.map(([h, m]) => [h, m, v.block]) : blocks.filter((b) => b[2] === v.block);
  }
  if (v.host || v.mode) {
    if ((v.host && !['codex', 'pi'].includes(v.host)) || (v.mode && !['execute', 'full'].includes(v.mode)))
      throw Error('Unknown host/mode');
    blocks = v.matrix
      ? blocks.filter(([h, m]) => (!v.host || v.host === h) && (!v.mode || v.mode === m))
      : blocks.map(([h, m, t]) => [v.host ?? h, v.mode ?? m, t]);
  }
  const kind = v.live ? 'live' : 'offline';
  const model = freeModel;
  const endpoint = process.env.BENCH_ENDPOINT ?? 'http://127.0.0.1:3425';
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(endpoint)) throw Error('Use a loopback origin');
  const numbers = {
    seed: Number(v.seed ?? 42),
    rounds: Number(v.rounds ?? 1),
    timeout: Number(v.timeout ?? (v.live ? 480000 : 45000)),
    limit: Number(v.limit ?? 80),
  };
  if (Object.values(numbers).some((n) => !Number.isSafeInteger(n) || n < 1 || n > 2147483647))
    throw Error('Bad numeric option');
  const prices = v.prices ? JSON.parse(readFileSync(v.prices, 'utf8')) : undefined;
  if (
    v.prices &&
    (!prices ||
      !/^[a-z0-9_.-]{1,64}$/i.test(prices.version ?? '') ||
      typeof prices.version !== 'string' ||
      ![prices.input, prices.output, prices.cached ?? 0].every((n) => Number.isFinite(n) && n >= 0) ||
      Object.keys(prices).some((key) => !['version', 'input', 'output', 'cached'].includes(key)))
  )
    throw Error('Invalid price table');
  const config = { kind, model, prices, ...numbers, endpointHash: digest(endpoint), effort: 'low' };
  return { blocks, config, endpoint, debug: v.debug, out: v.out };
}

export async function main(argv) {
  const { blocks, config, endpoint, debug, out } = options(argv);
  const { revision, buildHash, versions: hosts } = versions(blocks.map((b) => b[0]));
  const jobs = plan(blocks, { ...config, hosts });
  const dir = resolve(out ?? join(root, 'dist', 'bench', config.kind + '-' + Date.now()));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'results.jsonl'),
    tmp = join(dir, 'pending.json'),
    manifest = join(dir, 'manifest.json');
  const suite = { revision, buildHash, jobs };
  const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
  const log = (row) => appendFileSync(file, JSON.stringify(row) + '\n');
  const meta = existsSync(manifest) ? read(manifest) : { ...suite, runId: randomUUID() };
  if (digest(suite) !== digest({ revision: meta.revision, buildHash: meta.buildHash, jobs: meta.jobs }))
    throw Error('Use a new output directory for changed configuration');
  if (!existsSync(manifest)) {
    if (existsSync(file) || existsSync(tmp)) throw Error('Missing manifest in existing output directory');
    writeFileSync(manifest, JSON.stringify(meta, null, 2), { flag: 'wx' });
  }
  const rows = existsSync(file)
    ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
    : [];
  if (rows.some((row) => row.runId !== meta.runId || row.schemaVersion !== 1))
    throw Error('Incompatible results');
  const lost = resume(rows, existsSync(tmp) ? read(tmp) : null);
  if (lost) log(lost);
  const problem = (row) =>
    !['pass', 'fail', 'timeout'].includes(row.status) || (config.kind === 'offline' && row.status !== 'pass');
  if (rows.some((r) => r.status !== 'interrupted' && problem(r))) process.exitCode = 1;
  console.log(dir);
  for (const job of jobs) {
    if (rows.some((r) => key(r) === key(job) && r.status !== 'interrupted')) continue;
    const row = await attempt({ ...job, endpoint, debug, runId: meta.runId, revision, buildHash }, (r) => {
      writeFileSync(tmp + '.part', JSON.stringify(r));
      renameSync(tmp + '.part', tmp);
    });
    log(row);
    rmSync(tmp, { force: true });
    console.log(
      row.host,
      row.mode,
      row.task,
      row.group,
      row.status,
      row.reason,
      row.wallMs,
      row.usage?.total,
      row.dispatch?.started,
    );
    if (problem(row)) process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv.slice(2));
