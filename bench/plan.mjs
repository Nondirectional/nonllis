import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { root, pi } from './box.mjs';
import { getCase } from './cases.mjs';

export const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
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
    protocol: 2,
  }).slice(0, 16);
}
export function plan(blocks, options) {
  const out = [];
  for (const [host, mode, task] of blocks) {
    const config = { host, mode, task, ...options, caseHash: digest(getCase(task)) };
    const protocol = 2;
    const configHash = comparisonHash(config, getCase(task).judgeAnswer);
    for (let round = 1; round <= options.rounds; round++) {
      const order = (group) => digest([options.seed, host, mode, task, round, group]);
      for (const group of ['00', '01', '10', '11'].sort((a, b) => order(a).localeCompare(order(b)))) {
        out.push({ ...config, protocol, configHash, round, group, w: group[0] === '1', d: group[1] === '1' });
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
