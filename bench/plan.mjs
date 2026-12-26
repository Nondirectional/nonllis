import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { root, pi } from './box.mjs';
import { getCase } from './cases.mjs';
import { behaviorVersion } from './behavior.mjs';
import { applicable, arm } from './groups.mjs';

export const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// A routing group can return a different backend on each request. Its observations
// cannot be paired with fixed-model measurements from the previous protocol.
export const protocol = 7;
export const liveRoute = Object.freeze({ model: 'group/light-models', effort: 'high' });
export const pilot = [
  ['codex', 'execute', 'fix'],
  ['pi', 'execute', 'trace'],
  ['pi', 'full', 'feature'],
];
export const matrix = ['codex', 'pi'].flatMap((h) => ['execute', 'full'].map((m) => [h, m, 'fix']));
// JSON omits functions. Freeze the actual answer grader as well as the file fixtures
// and hidden scripts, while allowing framework revisions and repeat counts to vary.
export function comparisonHash(config, judgeAnswer) {
  return digest({
    ...config,
    rounds: undefined,
    hosts: { node: config.hosts?.node, [config.host]: config.hosts?.[config.host] },
    judge: judgeAnswer.toString(),
    // Exclude the early v5 collector that lacked replay and output-order guards.
    closeCollector: 2,
    usageCollector: 2,
    behaviorVersion,
    protocol,
  }).slice(0, 16);
}
// The CLI and programmatic callers share the boundary before options can become
// persistent job fields. Copy only validated scalars, preserving price field order
// because existing manifests fingerprint the JSON serialization.
function fields(input, allowed) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !allowed.includes(k))
  )
    throw Error('Invalid benchmark configuration');
  return Object.fromEntries(Object.entries(input));
}

export function validateConfig(input) {
  const { kind, model, prices, seed, rounds, timeout, limit, endpointHash, effort, parallel = 1 } = fields(input, [
    'kind',
    'model',
    'prices',
    'seed',
    'rounds',
    'timeout',
    'limit',
    'endpointHash',
    'effort',
    'parallel',
  ]);
  if (kind !== 'live' && kind !== 'offline') throw Error('Select --offline or --live');
  if (typeof model !== 'string' || !/^[a-z0-9][a-z0-9._:/-]{0,199}$/i.test(model))
    throw Error('Invalid model');
  if (kind === 'live' && model !== liveRoute.model) throw Error('Invalid benchmark route');
  if (effort !== (kind === 'live' ? liveRoute.effort : 'low')) throw Error('Invalid effort');
  if (typeof endpointHash !== 'string' || !/^[0-9a-f]{64}$/.test(endpointHash))
    throw Error('Invalid endpoint hash');
  for (const n of [seed, rounds, timeout, limit])
    if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw Error('Bad numeric option');
  if (!Number.isInteger(parallel) || parallel < 1 || parallel > 16) throw Error('Invalid parallelism');
  let rates;
  if (prices !== undefined) {
    rates = fields(prices, ['version', 'input', 'cached', 'output']);
    if (
      typeof rates.version !== 'string' ||
      !/^[a-z0-9_.-]{1,64}$/i.test(rates.version) ||
      ![rates.input, rates.output, rates.cached === undefined ? 0 : rates.cached].every(
        (n) => Number.isFinite(n) && n >= 0,
      )
    )
      throw Error('Invalid price table');
  }
  return { kind, model, prices: rates, seed, rounds, timeout, limit, endpointHash, effort, parallel };
}

export function plan(blocks, options) {
  const { hosts, ...input } = options;
  const safe = validateConfig(input);
  if (hosts !== undefined) {
    safe.hosts = fields(hosts, ['node', 'pi', 'codex']);
    if (!Object.values(safe.hosts).every((v) => typeof v === 'string')) throw Error('Invalid host versions');
  }
  const out = [];
  const seen = new Set();
  for (const block of blocks) {
    if (!Array.isArray(block) || block.length !== 3) throw Error('Invalid block');
    const [host, mode, task] = block;
    if (
      !['codex', 'pi'].includes(host) ||
      !['execute', 'full'].includes(mode) ||
      !pilot.some((b) => b[2] === task)
    )
      throw Error('Invalid block');
    const key = block.join('/');
    if (seen.has(key)) throw Error('Duplicate benchmark block');
    seen.add(key);
    const fixture = getCase(task);
    const groups = applicable(fixture);
    const config = { host, mode, task, ...safe, caseHash: digest(fixture), groups };
    const configHash = comparisonHash(config, fixture.judgeAnswer);
    for (let round = 1; round <= safe.rounds; round++) {
      const order = (group) => digest([safe.seed, host, mode, task, round, group]);
      for (const group of [...groups].sort((a, b) => order(a).localeCompare(order(b)))) {
        out.push({ ...config, protocol, configHash, round, group, ...arm(group) });
      }
    }
  }
  return out;
}
export function versions(hosts) {
  const run = (name, ...args) =>
    execFileSync(name, args, { cwd: root, encoding: 'utf8', timeout: 10000 }).trim();
  const fingerprints = {};
  for (const dir of [
    'extensions',
    'agents',
    'delegate',
    'cli',
    'skills',
    'prompts',
    'codex',
    'dist/codex',
    'templates',
    'bench',
  ]) {
    for (const file of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
      if (file.isFile() && /\.(ts|mjs|cjs|md|json)$/.test(file.name)) {
        const path = join(file.parentPath, file.name);
        if (dir === 'bench' && (file.parentPath !== join(root, 'bench') || !file.name.endsWith('.mjs')))
          continue;
        fingerprints[path.slice(root.length)] = digest(readFileSync(path, 'utf8'));
      }
    }
  }
  for (const file of ['package.json', 'workflow.md', 'workflow-solo.md', 'dist/cli.mjs'])
    fingerprints[file] = digest(readFileSync(join(root, file), 'utf8'));
  const versions = { node: process.version };
  if (hosts.includes('pi'))
    versions.pi = JSON.parse(readFileSync(join(pi, '../../../package.json'), 'utf8')).version;
  if (hosts.includes('codex')) versions.codex = run('codex', '--version');
  return {
    versions,
    revision: run('git', 'rev-parse', 'HEAD'),
    buildHash: digest(Object.entries(fingerprints).sort()).slice(0, 16),
  };
}
