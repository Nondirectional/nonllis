import { isDeepStrictEqual } from 'node:util';
import { applicable, arm, groups, matchesGroup } from './groups.mjs';
import { getCase } from './cases.mjs';
import { liveRoute, plan } from './plan.mjs';
import { spending } from './meter.mjs';

const valid = row => row.kind === 'live' && ['pass', 'fail', 'timeout'].includes(row.status);
const identity = value => typeof value === 'string' && value.trim().length > 0;
const unique = (rows, value) => new Set(rows.map(value)).size === 1;
export const blockKey = r => JSON.stringify([r.task, r.host, r.mode, r.seed, r.round, r.configHash]);

// Rebuild from trusted case definitions and settings. A copied hash alone
// cannot make a different task, budget, tool surface or selection comparable.
function conforming(row) {
  const { task, host, mode, kind, seed, limit, timeout, endpointHash, parallel,
    hosts, prices, model, effort, group, round, rounds } = row;
  if (!['revision','buildHash','runId','attemptId','configHash','caseHash'].every(k => identity(row[k])) ||
      !Number.isSafeInteger(round) || !Number.isSafeInteger(rounds) || round < 1 || rounds < round ||
      !Number.isSafeInteger(parallel) || rounds > 2147483647 ||
      !identity(hosts?.node) || !identity(hosts?.[host]) || model !== liveRoute.model ||
      effort !== liveRoute.effort || !groups.includes(group)) return false;
  try {
    const [expected] = plan([[host, mode, task]], {
      kind, model, effort, seed, rounds: 1, limit, timeout, endpointHash, parallel, hosts, prices,
    });
    const flags = arm(group);
    return row.protocol === expected.protocol && row.configHash === expected.configHash &&
      row.caseHash === expected.caseHash && row.w === flags.w && row.d === flags.d &&
      isDeepStrictEqual(row.groups, expected.groups) && row.groups.includes(group) &&
      row.observed?.role === 'main' && row.observed.effort === effort && matchesGroup(row, row.observed);
  } catch {
    return false;
  }
}

export function blocksOf(rows) {
  const blocks = new Map();
  for (const r of rows.filter(valid)) {
    const key = blockKey(r);
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(r);
  }
  const result = new Map();
  for (const [key, block] of [...blocks].sort(([a],[b]) => a.localeCompare(b))) {
    const first = block[0];
    let expected;
    try { expected = applicable(getCase(first.task)); } catch { expected = []; }
    const missing = expected.filter(group => !block.some(r => r.group === group));
    const complete = expected.length === block.length && !missing.length &&
      new Set(block.map(r => r.attemptId)).size === block.length &&
      ['runId', 'revision', 'buildHash', 'rounds'].every(k => unique(block, r => r[k])) &&
      block.every(conforming);
    result.set(key, { key, rows: block, expected, missing, complete });
  }
  return result;
}

export function pairedBlocks(rows, baseline) {
  const current = blocksOf(rows), prior = blocksOf(baseline);
  const result = [];
  for (const key of [...new Set([...current.keys(), ...prior.keys()])].sort()) {
    const now = current.get(key), before = prior.get(key);
    const a = now?.rows[0], b = before?.rows[0];
    const comparable = !!(now?.complete && before?.complete && a.runId !== b.runId &&
      (a.buildHash !== b.buildHash || a.revision !== b.revision) &&
      a.rounds === b.rounds && isDeepStrictEqual(now.expected, before.expected));
    result.push({ key, now, before, comparable });
  }
  return result;
}

const safe = text => typeof text === 'string' && /^[a-z0-9_-]{1,100}$/i.test(text) ? text : '?';
const label = r => [safe(r.host), safe(r.mode), safe(r.task), safe(r.configHash),
  Number.isSafeInteger(r.round) ? r.round : '?'].join('/');
const perGroup = (block, id) => {
  if (!block) return '—';
  if (!block.expected.includes(id)) return '不适用';
  const matches = block.rows.filter(r => r.group === id);
  if (matches.length !== 1) return matches.length ? '重复' : '缺测';
  const [r] = matches;
  const process = r.diagnostics?.process;
  return r.status + ' / ' + (process === true ? '合规' : process === false ? '违规' : '未知');
};

export function reportSeven(rows, baseline) {
  const live = rows.filter(r => r.kind === 'live');
  const { known, missing } = spending(live);
  const pairs = pairedBlocks(rows, baseline);
  const lines = [
    '# 六组工作流评测 · 协议 7',
    '',
    'A = 00，B = core，C = 10，D = review，E = 11，F = 01。各格按严格交付 / 流程展示。仅完整且兼容的同轮真实样本可配对。',
    'Pi 的 review 工具限制可派角色。Codex 仍暴露原生代理工具，分别核对请求和实际子角色。',
    '真实尝试 ' + live.length + ' 次，有效 ' + live.filter(valid).length + ' 次，排除离线 ' +
      rows.filter(r => r.kind === 'offline').length + ' 次。已知请求 ' + (known.requests ?? '未知') +
      '，已知 Token ' + (known.total ?? '未知') + '，用量不全 ' + missing.total + ' 次。',
    '',
    '| 宿主/模式/题目/配置/轮次 | 版本 | 00 | core | 10 | review | 11 | 01 | 配对 |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const { now, before, comparable } of pairs) {
    for (const [block, side] of [[now,'当前'],[before,'基线']]) {
      if (!block) continue;
      lines.push('| ' + [label(block.rows[0]), side, ...groups.map(g => perGroup(block, g)),
        comparable ? '可比' : !block.complete ? '缺组、重复或证据不全' : '不可比'].join(' | ') + ' |');
    }
  }
  lines.push('', '完整同轮配对 ' + pairs.filter(p => p.comparable).length +
    ' 组。后端不透明时仅能比较相同请求路由，不能推断固定模型变化。', '');
  return lines.join('\n');
}
