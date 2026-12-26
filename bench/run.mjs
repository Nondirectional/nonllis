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
import { closeSummary } from './close-observer.mjs';
import { provider } from './provider.mjs';
import { freeModel, jobUsage, requestSizes } from './meter.mjs';
import { phases, seed } from './phases.mjs';
import { plan, validateConfig, versions, pilot, matrix, digest, liveRoute } from './plan.mjs';

// The interval covers all overlapping role requests exactly once.
export function elapsed(start, end, judgeMs = 0) {
  return Math.max(0, Math.round(end - start - judgeMs));
}
function validateTransport(endpoint, debug, config) {
  if (debug !== undefined && typeof debug !== 'boolean') throw Error('Invalid debug option');
  if (endpoint === undefined && config.kind === 'offline') return;
  if (
    typeof endpoint !== 'string' ||
    !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(endpoint) ||
    digest(endpoint) !== config.endpointHash
  )
    throw Error('Use the configured loopback origin');
}

// Standalone attempts use the same validated plan as a suite. The fingerprint
// deliberately ignores repeat count, so reconstruct only one round.
export async function attempt(input, checkpoint = () => {}) {
  const { endpoint, debug, runId, revision, buildHash, host, mode, task, round, group, protocol,
    w, d, caseHash, configHash, rounds, ...config } = input;
  if (!Number.isSafeInteger(rounds) || rounds > 2147483647 ||
      !Number.isSafeInteger(round) || round < 1 || round > rounds) throw Error('Invalid round');
  const job = plan([[host, mode, task]], { ...config, rounds: 1 }).find((j) => j.group === group);
  if (!job || job.protocol !== protocol || job.caseHash !== caseHash || job.configHash !== configHash ||
      job.w !== w || job.d !== d) throw Error('Invalid benchmark attempt');
  validateTransport(endpoint, debug, job);
  const ids = {};
  for (const [key, value, pattern] of [
    ['runId', runId, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i],
    ['revision', revision, /^[a-f0-9]{40,64}$/i],
    ['buildHash', buildHash, /^[a-f0-9]{16}$/i],
  ]) {
    if (value === undefined) continue;
    if (typeof value !== 'string' || !pattern.test(value)) throw Error('Invalid benchmark identity');
    ids[key] = value;
  }
  return runAttempt({ ...job, rounds, round, endpoint, debug, ...ids }, checkpoint);
}

async function runAttempt(job, checkpoint) {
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
    row.requests = requestSizes(p.events);
    row.dispatch = p.dispatch;
    row.observed = p.observed;
    row.actions = p.actions;
    // Timeout and interruption still retain the sanitized calls. A completed
    // phase owns the stronger verdict based on the actual commit.
    if (p.closeAttempts.length && row.workflow?.closeSucceeded === undefined)
      row.workflow = { closeCalls: p.closeAttempts.length, ...closeSummary(p) };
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
    row.reason = ['host-exit', 'host-spawn', 'rpc-rejected', 'unsafe-artifact'].includes(e.message)
      ? e.message
      : 'runner-error';
    if (debug) console.error(row.reason);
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
  for (const flag of ['live', 'offline', 'pilot', 'matrix', 'debug', 'dry-run']) opts[flag] = { type: 'boolean' };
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
  const route = v.live ? liveRoute : { model: freeModel, effort: 'low' };
  const endpoint = process.env.BENCH_ENDPOINT ?? 'http://127.0.0.1:3425';
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(endpoint)) throw Error('Use a loopback origin');
  const numbers = {
    seed: Number(v.seed ?? 42),
    rounds: Number(v.rounds ?? 1),
    timeout: Number(v.timeout ?? (v.live ? 480000 : 45000)),
    limit: Number(v.limit ?? 80),
  };
  let prices;
  if (v.prices) {
    try {
      prices = JSON.parse(readFileSync(v.prices, 'utf8'));
    } catch {
      throw Error('Cannot load price table');
    }
  }
  const config = validateConfig({ kind, ...route, prices, ...numbers, endpointHash: digest(endpoint) });
  return { blocks, config, endpoint, debug: v.debug, out: v.out, dryRun: !!v['dry-run'] };
}

export async function main(argv) {
  const opts = options(argv);
  const result = await runSuite(opts);
  if (opts.dryRun) console.log(JSON.stringify(result, null, 2));
  return result;
}

function preview({ revision, buildHash, jobs }, round) {
  const selected = round === undefined ? jobs : jobs.filter(job => job.round === round);
  const { protocol, kind, model, effort, timeout, seed, rounds, limit, prices } = selected[0];
  const blocks = new Map();
  for (const { host, task, mode, group, configHash } of selected) {
    if (!blocks.has(configHash))
      blocks.set(configHash, { host, task, mode, configHash, groups: [], attempts: 0 });
    const block = blocks.get(configHash);
    block.attempts++;
    if (!block.groups.includes(group)) block.groups.push(group);
  }
  for (const block of blocks.values()) block.groups.sort();
  return {
    revision, buildHash, protocol, kind, model, effort, seed, rounds, round, timeout, limit,
    attempts: selected.length, maxRequests: selected.length * limit,
    actualUsd: null, assumedPrices: prices ?? null, blocks: [...blocks.values()],
  };
}

// Pin the whole manifest even when alternating individual rounds of two builds.
export async function runSuite(params, round) {
  if (Object.keys(params).some((k) => !['blocks', 'config', 'endpoint', 'debug', 'out', 'dryRun'].includes(k)) ||
      (params.dryRun !== undefined && typeof params.dryRun !== 'boolean'))
    throw Error('Invalid suite option');
  const { blocks, endpoint, debug, out } = params;
  if (
    !Array.isArray(blocks) ||
    !blocks.length ||
    blocks.some((b) => !Array.isArray(b) || b.length !== 3 || !['pi', 'codex'].includes(b[0]))
  )
    throw Error('Invalid blocks');
  if (out !== undefined && typeof out !== 'string') throw Error('Invalid out option');
  const config = validateConfig(params.config);
  if (round !== undefined && (!Number.isInteger(round) || round < 1 || round > config.rounds))
    throw Error('Invalid round');
  validateTransport(endpoint, debug, config);
  const { revision, buildHash, versions: hosts } = versions(blocks.map((b) => b[0]));
  const jobs = plan(blocks, { ...config, hosts });
  const suite = { revision, buildHash, jobs };
  if (params.dryRun) return preview(suite, round);
  const dir = resolve(out ?? join(root, 'dist', 'bench', config.kind + '-' + Date.now()));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'results.jsonl'),
    tmp = join(dir, 'pending.json'),
    manifest = join(dir, 'manifest.json');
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
    if (round !== undefined && job.round !== round) continue;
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
