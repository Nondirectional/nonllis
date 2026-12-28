/** 日志证明记录过什么，评测证明尝试与回执。分开读取，避免把一次派发当作首审结论。 */
import { readdirSync, realpathSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { groups } from '../bench/groups.mjs';
import { resources } from '../bench/report-usage.mjs';
import { plannedPath } from '../extensions/nonllis/spec-advice.ts';
import { localStat, localText } from './local-files.mjs';

const frequency = (items, match) => items.filter(match).length;
const journalDir = '.nonllis/workspace/non';

function journals(root) {
  const warnings = [];
  const sessions = new Map();
  const volumes = [];
  if (localStat(root, journalDir, true)) {
    const names = readdirSync(root + '/' + journalDir).filter(n => /^journal-[1-9]\d*\.md$/.test(n))
      .sort((a, b) => a.length - b.length || a.localeCompare(b));
    for (const name of names) {
      const source = journalDir + '/' + name;
      const text = localText(root, source, 4 * 1024 * 1024);
      if (text === undefined) throw Error('日志卷已变化，请重新查询。');
      const headings = [...text.matchAll(/^## Session ([1-9]\d*):.*$/gm)];
      const entries = [];
      for (const [i, heading] of headings.entries()) {
        const id = heading[1];
        const body = text.slice(heading.index, headings[i + 1]?.index).trim();
        const marker = /^<!-- nonllis:session (\d+) -->$/m.exec(body);
        if (marker && marker[1] !== id) throw Error(source + ' 的 Session 编号冲突。');
        if (sessions.has(id)) {
          if (sessions.get(id) !== body) throw Error('Session ' + id + ' 的记录冲突。');
          warnings.push(source + ' 已忽略重复 Session ' + id);
          continue;
        }
        sessions.set(id, body);
        const review = [...body.matchAll(/^- 复核　(independent|self) review(?: \(.+\))?: .+$/gm)];
        // 旧版自动收尾将类型放在 Decisions 首项，手写日志也能使用该格式，单列标注。
        const legacy = /^### Decisions\r?\n\r?\n- (independent|self) review(?: \(.+\))?: .+$/m.exec(body);
        const commit = /^(- 提交　`[0-9a-fA-F]{4,64}` |\| `[0-9a-fA-F]{4,64}` \| )/m.test(body);
        entries.push({ id, commit, legacyLabel: review.length ? null : legacy?.[1] ?? null, review: review.length === 1 ? review[0][1] : null });
      }
      if (!headings.length) warnings.push(source + ' 没有可识别的日志条目。');
      volumes.push({ source, sessions: entries.length, withCommit: frequency(entries, e => e.commit),
        independent: frequency(entries, e => e.review === 'independent'), self: frequency(entries, e => e.review === 'self'),
        legacyIndependent: frequency(entries, e => e.legacyLabel === 'independent'),
        legacySelf: frequency(entries, e => e.legacyLabel === 'self'),
        unknown: frequency(entries, e => !e.review && !e.legacyLabel), entries });
    }
  }
  if (!volumes.length) warnings.push('未找到日志，请从项目根目录查询。');
  return { version: 1, kind: 'journal', volumes, warnings, firstReview: null, cost: null };
}

// 仅统计可从脱敏投影核实的首审。原始判题、完整区组和跨版本匹配仍由仓库评测器处理。
function firstReview(row) {
  const r = row.behavior?.review;
  if (r?.required === false && r.first === 'na') return 'na';
  if (r?.required !== true || !Array.isArray(r.reviews)) return 'unknown';
  const first = r.reviews[0];
  if (!['11', 'review'].includes(row.group) || first?.independent !== true || first.confirmed !== true ||
      first.receipt !== 'completed' ||
      typeof first.verdict !== 'boolean' || first.verdict !== r.firstReviewPassed) return 'unknown';
  return r.first === (first.verdict ? 'pass' : 'fail') ? r.first : 'unknown';
}

function summary(rows) {
  const valid = rows.filter(row => ['pass', 'fail', 'timeout'].includes(row.status));
  const strict = frequency(valid, r => r.status === 'pass');
  const reviews = valid.map(firstReview);
  // 全部真实尝试用于对账。每成功消耗和交付成功数使用同一组有效终态。
  const cost = resources(rows);
  cost.perSuccess = resources(valid, strict).perSuccess;
  return {
    attempts: rows.length, valid: valid.length, strict, timeouts: frequency(valid, r => r.status === 'timeout'),
    business: frequency(valid, r => r.diagnostics?.business === true),
    businessUnknown: frequency(valid, r => typeof r.diagnostics?.business !== 'boolean'),
    firstReview: Object.fromEntries(['pass', 'fail', 'na', 'unknown'].map(k => [k, frequency(reviews, v => v === k)])),
    cost,
  };
}

function benchmark(root, run) {
  const path = plannedPath(run);
  if (!path) throw Error('请提供当前目录内的评测相对目录。');
  const source = path + '/results.jsonl';
  const data = localText(root, source, 32 * 1024 * 1024);
  if (data === undefined) throw Error('未找到 results.jsonl。');
  const rows = new Map(), settled = new Set();
  let duplicates = 0, identity;
  for (const [index, line] of data.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const error = Error('results.jsonl 第 ' + (index + 1) + ' 行无效，请核对协议 7 真实明细及运行身份。');
    let row;
    try { row = JSON.parse(line); } catch { throw error; }
    if (row?.protocol !== 7 || row.kind !== 'live' || row.schemaVersion !== 1 ||
        ![row.runId, row.attemptId, row.buildHash, row.configHash, row.group, row.model].every(v => typeof v === 'string' && v.trim()) ||
        !Number.isSafeInteger(row.round) || row.round < 1 ||
        !groups.includes(row.group) || !['pass', 'fail', 'timeout', 'error', 'invalid', 'interrupted'].includes(row.status)) throw error;
    if (row.status === 'timeout' && ['business', 'process', 'format'].some(k => row.diagnostics?.[k] != null)) throw error;
    const key = JSON.stringify([row.runId, row.buildHash, row.model]);
    identity ??= key;
    if (key !== identity) throw error;
    const prior = rows.get(row.attemptId);
    if (prior) {
      if (!isDeepStrictEqual(prior, row)) throw error;
      duplicates++;
      continue;
    }
    if (['pass', 'fail', 'timeout'].includes(row.status)) {
      const job = JSON.stringify([row.configHash, row.round, row.group]);
      if (settled.has(job)) throw Error('同一作业有重复终态，请核对明细。');
      settled.add(job);
    }
    rows.set(row.attemptId, row);
  }
  const attempts = [...rows.values()];
  const rounds = new Map();
  for (const row of attempts) {
    if (!rounds.has(row.round)) rounds.set(row.round, []);
    rounds.get(row.round).push(row);
  }
  return { version: 1, kind: 'benchmark', source, duplicates, warnings: attempts.length ? [] : ['明细为空，尚无评测结果。'],
    total: summary(attempts), rounds: [...rounds].sort(([a], [b]) => a - b).map(([round, batch]) => ({ round, ...summary(batch) })) };
}

export function stats(run, cwd = process.cwd()) {
  const root = realpathSync(cwd);
  return run === undefined ? journals(root) : benchmark(root, run);
}

function metrics(r) {
  const { pass, fail, na, unknown } = r.firstReview;
  const value = k => (r.cost.known[k] ?? '未知') + '（缺 ' + r.cost.missing[k] + '/' + r.attempts + '）';
  return [
    '尝试 ' + r.attempts + ' · 有效 ' + r.valid + ' · 超时 ' + r.timeouts,
    '严格交付 ' + r.strict + '/' + r.valid + ' · 业务交付 ' + r.business + '/' + r.valid + '（未知 ' + r.businessUnknown + '）',
    '首次必审通过 ' + pass + '/' + (pass + fail) + ' · 未知 ' + unknown + ' · 不适用 ' + na,
    '已知请求 ' + value('requests') + ' · Token ' + value('total') + ' · 实付 USD ' + value('actualUsd'),
  ];
}

export function printStats(r, json) {
  if (json) return JSON.stringify(r, null, 2);
  const lines = r.warnings.map(w => '[!] ' + w);
  if (r.kind === 'journal') {
    lines.push('项目日志 · 按会话统计提交与复核记录，首审结果和费用未知');
    for (const v of r.volumes) lines.push(v.source + ' · 会话 ' + v.sessions + ' · 有提交记录 ' + v.withCommit +
      ' · 独立复核 ' + v.independent + ' · 自检 ' + v.self +
      ' · 旧标注独立/自检 ' + v.legacyIndependent + '/' + v.legacySelf + ' · 复核类型未知 ' + v.unknown);
  } else {
    lines.push(r.source + ' · 忽略重复 ' + r.duplicates + ' · 分母为零时比例未知', ...metrics(r.total));
    for (const round of r.rounds) lines.push('', '第 ' + round.round + ' 轮', ...metrics(round));
  }
  return lines.join('\n');
}
