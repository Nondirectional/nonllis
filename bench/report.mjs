import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { pilot } from './plan.mjs';
import { withReviewEvidence } from './phases.mjs';
import { backendLabel, spending } from './meter.mjs';
import { groups as modernGroups } from './groups.mjs';
import { analyzeSeven, reportSeven } from './report-seven.mjs';

const GROUPS = ['00', '01', '10', '11'];
const VALID_STATUS = new Set(['pass', 'fail', 'timeout']);
const LAYER_KEYS = ['host', 'mode', 'task', 'configHash', 'revision', 'buildHash', 'model'];
const DIAGNOSTIC_VERSION = 1;
const REASON_CODES = new Set([
  'dispatch_policy', 'core_write',
  'project_request', 'review_mismatch', 'answer', 'initialAnswer', 'git_changed',
  'format', 'invalid_json', 'ambiguous', 'entry', 'chain', 'signatureFunction',
  'cause.file', 'cause.symbol', 'cause.detail', 'scope', 'regression', 'hidden',
  'stable', 'approval', 'task_changed', 'early_finish', 'archive_missing',
  'journal_missing', 'review_missing', 'review_failed', 'dispatch_disabled',
  'timeout', 'commit_missing', 'task_missing', 'close_failed',
]);
const BOOL3 = new Set([true, false, null]);
const DIAGNOSTIC_FIELDS = ['business', 'format', 'process'];
const CLOSE_PHASES = new Set(['plan', 'clarify', 'execute', 'finish']);
const CLOSE_RESULTS = new Set(['success', 'rejected', 'error', 'unknown']);
const CLOSE_REASONS = new Set([
  'none', 'arguments', 'tests', 'review', 'commits', 'workspace', 'recovery', 'other', 'unknown',
]);
const CLOSE_FIELDS = ['phase', 'result', 'reason'];
const METRICS = [
  { key: 'passRate', label: '通过率', unit: 'pp', higher: true },
  { key: 'wallMs', label: '耗时中位数(ms)', unit: 'ms', higher: false },
  { key: 'tokens', label: '每成功任务 Token', unit: 'tok', higher: false },
  { key: 'actualUsd', label: '每成功任务实付(USD)', unit: 'USD', higher: false },
  { key: 'estimatedUsd', label: '每成功任务估算(USD)', unit: 'USD', higher: false },
  { key: 'interactions', label: '交互中位数', unit: '次', higher: false },
];
const COMPARE_METRICS = METRICS.filter((item) => ['passRate', 'tokens', 'wallMs'].includes(item.key));

const isNum = (value) => typeof value === 'number' && Number.isFinite(value);
const cell = (value) =>
  String(value ?? '?')
    .replaceAll('|', '\\|')
    .replaceAll('\n', ' ');
const fmt = (value) => {
  if (value === null || value === undefined) return '未知';
  if (typeof value === 'number')
    return Number.isInteger(value)
      ? String(value)
      : Math.abs(value) < 1
      ? String(Number(value.toPrecision(6)))
      : value.toFixed(2);
  return String(value);
};
const fmtSigned = (value, unit = '') => {
  if (value === null || value === undefined) return '未知';
  return `${value > 0 ? '+' : ''}${fmt(value)}${unit}`;
};
const layerOf = (row) => LAYER_KEYS.map((key) => cell(row[key])).join('|');

const configKeyOf = (row) =>
  LAYER_KEYS.filter((key) => !['revision', 'buildHash'].includes(key))
    .map((key) => cell(row[key]))
    .join('|');
const pairKeyOf = (row) => [configKeyOf(row), cell(row.round), cell(row.seed)].join('|');
const protocolPairKeyOf = (row) => [cell(row.protocol), pairKeyOf(row)].join('|');

const sampleKeyOf = (row) => [layerOf(row), cell(row.round), cell(row.seed), cell(row.group)].join('|');

const identified = (value) => typeof value === 'string' && value.trim().length > 0;
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const comparable = (rows) =>
  rows.every((r) =>
    [...LAYER_KEYS, 'runId', 'attemptId'].every((k) => identified(r[k])) &&
    positive(r.round) && positive(r.seed)) &&
  new Set(rows.map((r) => r.runId)).size === 1;

// The same attempt may appear twice after copying an append-only log. Preserve
// retries with distinct IDs, and never choose between conflicting duplicates.
function attempts(input, seen) {
  const result = [];
  for (const row of input) {
    if (row?.schemaVersion !== 1 || !(row.protocol === 7 ? modernGroups : GROUPS).includes(row.group))
      throw Error('Unsupported benchmark row');
    const diag = diagnosticsOf(row);
    if (identified(row.runId) && identified(row.attemptId)) {
      const key = JSON.stringify([row.runId, row.attemptId]);
      if (seen.has(key)) {
        if (!isDeepStrictEqual(row, seen.get(key))) throw Error('Conflicting benchmark attempt');
        continue;
      }
      seen.set(key, row);
    }
    if (row.protocol >= 5) closeEvidenceOf(row);
    if (row.protocol === 3 && diag && row.group === '11') {
      const job = { ...row, w: true, d: true };
      result.push({ ...row, diagnostics: withReviewEvidence(job, row.workflow, diag) });
    } else result.push(row);
  }
  return result;
}

const validCache = (u) => isNum(u?.cached) && u.cached >= 0 && isNum(u.input) && u.cached <= u.input;

function diagnosticsOf(row) {
  const diag = row?.diagnostics;
  if (diag === undefined || diag === null) return null;
  if (
    typeof diag !== 'object' || Array.isArray(diag) || diag.version !== DIAGNOSTIC_VERSION ||
    DIAGNOSTIC_FIELDS.some((field) => !BOOL3.has(diag[field])) ||
    !Array.isArray(diag.reasons) || diag.reasons.some((code) => !REASON_CODES.has(code))
  )
    throw Error('Unsupported benchmark diagnostics');
  return diag;
}

function closeAttemptsOf(row) {
  const workflow = row?.workflow;
  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) return null;
  if (workflow.closeAttempts === undefined || workflow.closeAttempts === null) return null;
  if (!Array.isArray(workflow.closeAttempts)) throw Error('Unsupported benchmark close attempts');
  return workflow.closeAttempts.map((attempt) => {
    if (
      !attempt ||
      typeof attempt !== 'object' ||
      Array.isArray(attempt) ||
      Object.keys(attempt).some((key) => !CLOSE_FIELDS.includes(key)) ||
      CLOSE_FIELDS.some((key) => !Object.hasOwn(attempt, key)) ||
      !CLOSE_PHASES.has(attempt.phase) ||
      !CLOSE_RESULTS.has(attempt.result) ||
      !CLOSE_REASONS.has(attempt.reason) ||
      (attempt.result === 'success') !== (attempt.reason === 'none') ||
      (attempt.result === 'unknown') !== (attempt.reason === 'unknown')
    )
      throw Error('Unsupported benchmark close attempts');
    return attempt;
  });
}

function closeEvidenceOf(row) {
  const workflow = row?.workflow;
  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow))
    return { attempts: null, calls: null, succeeded: null, first: null };
  const attempts = closeAttemptsOf(row);
  const rawCalls = workflow.closeCalls;
  if (rawCalls !== undefined && rawCalls !== null && (!Number.isSafeInteger(rawCalls) || rawCalls < 0))
    throw Error('Unsupported benchmark close evidence');
  const calls = Number.isSafeInteger(rawCalls) ? rawCalls : null;
  const succeeded = workflow.closeSucceeded === undefined ? null : workflow.closeSucceeded;
  if (!BOOL3.has(succeeded))
    throw Error('Unsupported benchmark close evidence');
  const first = workflow.firstCloseSucceeded === undefined ? null : workflow.firstCloseSucceeded;
  if (!BOOL3.has(first))
    throw Error('Unsupported benchmark close evidence');
  if (row.protocol >= 5) {
    const count = calls ?? attempts?.length;
    const initial = attempts?.[0];
    const finish = attempts?.filter(a => a.phase === 'finish');
    // A missing transcript stays unknown. It cannot justify contradictory
    // counts or a first success when the overall close was not verified.
    if ((attempts && count !== attempts.length) ||
        (count === 0 && (first !== null || succeeded !== null)) ||
        (first === true && succeeded !== true) ||
        (count === 1 && succeeded === true && first === false) ||
        (succeeded !== null && finish?.length === 0) ||
        (succeeded === true && (
          workflow.earlyClose === true || workflow.finishJournal === false ||
          workflow.archived === false || workflow.finishCommit === false ||
          attempts?.some(a => a.phase !== 'finish') ||
          (finish && !finish.some(a => a.result === 'success'))
        )))
      throw Error('Unsupported benchmark close evidence');
    if (initial && (
      (initial.result === 'unknown' && first !== null) ||
      (['rejected', 'error'].includes(initial.result) && workflow.firstCloseSucceeded !== undefined && first !== false) ||
      (first === true && (initial.phase !== 'finish' || initial.result !== 'success')) ||
      (first === false && succeeded === true && initial.result === 'success' &&
        !finish.slice(1).some(a => a.result === 'success'))
    ))
      throw Error('Unsupported benchmark close evidence');
  }
  return {
    attempts,
    calls,
    succeeded,
    first,
  };
}

function rateCell(passed, known) {
  return known ? `${passed}/${known} (${fmt((passed / known) * 100)}%)` : '未知';
}

function diagnosticTable(layerRows) {
  if (!layerRows.some((row) => diagnosticsOf(row))) return [];
  const byGroup = emptyGroups();
  for (const row of layerRows) byGroup[row.group]?.push(row);
  const trace = layerRows.some((row) => row.task === 'trace');
  const lines = [
    '',
    '### 分项诊断',
    '',
    '严格通过率包含全部有效样本。各分项只统计有明确结果的样本，未采集和无法判断的项列为未知。',
    '',
    '| 组 | 严格通过/分母 | 业务通过/可判断分母 | 格式通过/可判断分母 | 流程合规/可判断分母 | 未知(业务/格式/流程) | 原因码 |',
    '|---|---:|---:|---:|---:|---|---|',
  ];
  for (const group of GROUPS) {
    const rows = byGroup[group];
    const diagRows = rows.filter((row) => diagnosticsOf(row));
    const rate = (field, applicable = true) => {
      if (!applicable) return '不适用';
      const known = diagRows.filter((row) => diagnosticsOf(row)[field] !== null);
      return rateCell(known.filter((row) => diagnosticsOf(row)[field] === true).length, known.length);
    };
    const unknown = (field, applicable = true) =>
      applicable ? rows.length - diagRows.filter((row) => diagnosticsOf(row)[field] !== null).length : 0;
    const codes = new Map();
    for (const row of rows)
      for (const code of diagnosticsOf(row)?.reasons ?? []) codes.set(code, (codes.get(code) ?? 0) + 1);
    const reasons = [...codes]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([code, count]) => `${code}×${count}`)
      .join('、') || '—';
    lines.push(
      `| ${group} | ${rateCell(rows.filter((row) => row.status === 'pass').length, rows.length)} | ` +
        `${rate('business')} | ${rate('format', trace)} | ${rate('process')} | ` +
        `${unknown('business')}/${unknown('format', trace)}/${unknown('process')} | ${reasons} |`,
    );
  }
  return lines;
}

function requestTable(rows) {
  if (!rows.some((row) => Array.isArray(row.requests))) return [];
  const lines = [
    '### 请求体积与评审证据',
    '',
    '模型请求的首请求逐项统计 UTF-8 JSON 字节，后续列为其余主子请求的平均字节。体积不等于计费 Token。评审启动不能证明通过。',
    '',
    '| 组 | 轮 | 模型请求数 | 首次总计 | 工具定义 | 指令 | 用户 | 助手 | 工具结果 | 其余 | 后续均值 | 评审触发 | 执行时启动 | 评审结论 |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---|',
  ];
  for (const row of rows) {
    const list = row.requests;
    const valid = Array.isArray(list) && list.length === row.usage?.requests;
    const first = valid ? list[0]?.bytes : null;
    const parts = ['total', 'tools', 'instructions', 'user', 'assistant', 'results', 'other'].map((k) =>
      fmt(isNum(first?.[k]) ? first[k] : null),
    );
    const rest = valid ? list.slice(1).map((r) => r.bytes?.total) : [];
    const avg =
      rest.length && rest.every(isNum) ? Math.round(rest.reduce((a, b) => a + b, 0) / rest.length) : null;
    const w = row.workflow;
    const trigger = { new_api: '新增接口', no_new_test: '无新增覆盖' };
    const why = Object.hasOwn(trigger, w?.reviewTrigger) ? trigger[w.reviewTrigger] : '—';
    const started = w?.executionReview === true ? '是' : w?.executionReview === false ? '否' : '未知';
    const decision = w?.reviewPassed === true ? '通过' : w?.reviewPassed === false ? '未通过' : '未知';
    lines.push(
      '| ' +
        [row.group, row.round, fmt(row.usage?.requests), ...parts, fmt(avg), why, started, decision].join(
          ' | ',
        ) +
        ' |',
    );
  }
  return [...lines, ''];
}

const hasCloseEvidence = (row) => {
  const workflow = row?.workflow;
  return (
    !!workflow &&
    typeof workflow === 'object' &&
    !Array.isArray(workflow) &&
    ['closeCalls', 'closeSucceeded', 'firstCloseSucceeded', 'closeAttempts'].some((key) =>
      Object.hasOwn(workflow, key),
    )
  );
};

function finishRequestsOf(row) {
  if (!Array.isArray(row.phases)) return null;
  const finish = row.phases.filter((phase) => phase?.phase === 'finish');
  if (!finish.length) return null;
  if (finish.some((phase) => !isNum(phase?.usage?.requests))) return null;
  return finish.reduce((sum, phase) => sum + phase.usage.requests, 0);
}

function sumKnown(rows, valueOf) {
  const values = rows.map(valueOf);
  return values.every(isNum) ? values.reduce((sum, value) => sum + value, 0) : null;
}

function repeatRequestsOf(row) {
  const calls = closeEvidenceOf(row).calls;
  return calls === null ? null : Math.max(0, calls - 1);
}

function booleanCounts(rows, field) {
  let yes = 0;
  let no = 0;
  let unknown = 0;
  for (const row of rows) {
    const value = closeEvidenceOf(row)[field];
    if (value === true) yes++;
    else if (value === false) no++;
    else unknown++;
  }
  return yes || no ? `是${yes}/否${no}/未知${unknown}` : '未知';
}

function closeAttemptText(row) {
  const attempts = closeEvidenceOf(row).attempts;
  if (!attempts || !attempts.length) return null;
  return attempts
    .map((attempt, index) => `${index + 1}:${attempt.phase}/${attempt.result}/${attempt.reason}`)
    .join(' → ');
}

function closeFailureReasons(rows) {
  const attempts = rows.flatMap((row) => closeEvidenceOf(row).attempts ?? []);
  if (!rows.some((row) => (closeEvidenceOf(row).attempts?.length ?? 0) > 0)) return '未知';
  const counts = new Map();
  for (const attempt of attempts) {
    if (attempt.result === 'success' || attempt.result === 'unknown') continue;
    counts.set(attempt.reason, (counts.get(attempt.reason) ?? 0) + 1);
  }
  return (
    [...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([reason, count]) => `${reason}×${count}`)
      .join('、') || '—'
  );
}

function closeTable(rows) {
  if (!rows.some(hasCloseEvidence)) return [];
  const meaningful = rows.some((row) => {
    const evidence = closeEvidenceOf(row);
    return (evidence.attempts?.length ?? 0) > 0 || (evidence.calls !== null && evidence.calls > 0);
  });
  if (!meaningful) return [];
  const sorted = [...rows].sort(
    (a, b) =>
      sampleKeyOf(a).localeCompare(sampleKeyOf(b)) ||
      String(a.attemptId ?? '').localeCompare(String(b.attemptId ?? '')),
  );
  const byGroup = emptyGroups();
  for (const row of sorted) byGroup[row.group]?.push(row);
  const lines = [
    '### 收尾调用与请求计量',
    '',
    '模型请求取 `usage.requests`，收尾模型请求取 `finish` 阶段。close 工具请求取 `workflow.closeCalls`。重复请求按每个样本 max(0, closeCalls−1) 求和。成功列按 是/否/未知 计数，缺少逐次明细时保留未知。',
    '',
    '| 组 | 样本 | 模型请求 | 收尾模型请求 | close 工具请求(closeCalls) | 重复请求 | closeSucceeded | firstCloseSucceeded | 失败原因 | 逐次明细(阶段/结果/原因) |',
    '|---|---:|---:|---:|---:|---:|---|---|---|---|',
  ];
  for (const group of GROUPS) {
    const groupRows = byGroup[group];
    if (!groupRows.length) {
      lines.push(`| ${group} | 0 | — | — | — | — | — | — | — | — |`);
      continue;
    }
    const modelRequests = sumKnown(groupRows, (row) => row.usage?.requests);
    const finishRequests = sumKnown(groupRows, finishRequestsOf);
    const closeCalls = sumKnown(groupRows, (row) => closeEvidenceOf(row).calls);
    const repeats = sumKnown(groupRows, repeatRequestsOf);
    const details = groupRows.some((row) => (closeEvidenceOf(row).attempts?.length ?? 0) > 0)
      ? groupRows
          .map((row, index) => {
            const text = closeAttemptText(row) ?? '未知';
            return groupRows.length > 1 ? `样本${index + 1}：${text}` : text;
          })
          .join('；')
      : '未知';
    lines.push(
      `| ${group} | ${groupRows.length} | ${fmt(modelRequests)} | ${fmt(finishRequests)} | ${fmt(
        closeCalls,
      )} | ${fmt(
        repeats,
      )} | ${booleanCounts(groupRows, 'succeeded')} | ${booleanCounts(groupRows, 'first')} | ${closeFailureReasons(
        groupRows,
      )} | ${cell(details)} |`,
    );
  }
  return [...lines, ''];
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function usableRows(rows) {
  return (rows ?? []).filter(
    (row) => row && typeof row === 'object' && row.kind === 'live' && VALID_STATUS.has(row.status),
  );
}

function summarize(rows) {
  const n = rows.length;
  const passes = rows.filter((row) => row.status === 'pass').length;
  const caused = rows.filter((row) => isNum(row.usage?.total) && row.usage.complete !== false);
  const causedTokens = caused.reduce((sum, row) => sum + row.usage.total, 0);
  const actual = rows.filter((row) => isNum(row.usage?.actualUsd));
  const estimated = rows.filter((row) => isNum(row.usage?.estimatedUsd) && row.usage.complete !== false);
  const actualCost = actual.reduce((sum, row) => sum + row.usage.actualUsd, 0);
  const estimatedCost = estimated.reduce((sum, row) => sum + row.usage.estimatedUsd, 0);
  const dispatched = rows.filter((row) => row.dispatch?.started > 0).length;
  const sumDispatch = (key) =>
    rows.every((row) => isNum(row.dispatch?.[key]))
      ? rows.reduce((sum, row) => sum + row.dispatch[key], 0)
      : null;
  const reasons = new Map();
  for (const row of rows) {
    if (row.status === 'pass') continue;
    const reason = row.reason || row.status;
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  const cached = rows.filter((row) => validCache(row.usage));
  const reasoning = rows.filter((row) => isNum(row.usage?.reasoning));
  const perSuccess = (value, count) => (passes > 0 && count === n ? value / passes : null);
  return {
    n,
    passes,
    fails: rows.filter((row) => row.status === 'fail').length,
    timeouts: rows.filter((row) => row.status === 'timeout').length,
    passRate: n ? (passes / n) * 100 : null,
    wallMs: median(rows.map((row) => row.wallMs).filter(isNum)),
    tokens: passes ? perSuccess(causedTokens, caused.length) : null,
    totalTokens: caused.length === n ? causedTokens : null,
    causedTokens: caused.length ? causedTokens : null,
    tokensComplete: caused.length === n,
    actualUsd: passes ? perSuccess(actualCost, actual.length) : null,
    estimatedUsd: passes ? perSuccess(estimatedCost, estimated.length) : null,
    actualCost: actual.length === n ? actualCost : null,
    estimatedCost: estimated.length === n ? estimatedCost : null,
    priceComplete: actual.length === n && estimated.length === n,
    priceKnown: actual.length > 0 || estimated.length > 0,
    interactions: median(rows.map((row) => row.interactions).filter(isNum)),
    waitMs: median(rows.map((row) => row.waitMs).filter(isNum)),
    simulatedWait: rows.some((row) => isNum(row.waitMs) && row.waitMs > 0),
    cached: cached.length === n ? cached.reduce((sum, row) => sum + row.usage.cached, 0) : null,
    reasoning: reasoning.length === n ? reasoning.reduce((sum, row) => sum + row.usage.reasoning, 0) : null,
    inputComplete: rows.every((row) => isNum(row.usage?.input)),
    outputComplete: rows.every((row) => isNum(row.usage?.output)),
    requests: rows.every((row) => isNum(row.usage?.requests))
      ? rows.reduce((sum, row) => sum + row.usage.requests, 0)
      : null,
    dispatchRate: n && sumDispatch('started') !== null ? (dispatched / n) * 100 : null,
    attempts: sumDispatch('attempted'),
    started: sumDispatch('started'),
    failed: sumDispatch('failed'),
    roles: [
      ...new Set(rows.flatMap((row) => (Array.isArray(row.dispatch?.roles) ? row.dispatch.roles : []))),
    ].sort(),
    reasons: [...reasons].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

function emptyGroups() {
  return Object.fromEntries(GROUPS.map((group) => [group, []]));
}

function groupSummaries(rows) {
  const byGroup = emptyGroups();
  for (const row of rows) byGroup[row.group]?.push(row);
  return Object.fromEntries(GROUPS.map((group) => [group, summarize(byGroup[group])]));
}

function delta(summary, base, key) {
  const value = summary?.[key];
  const reference = base?.[key];
  return isNum(value) && isNum(reference) ? value - reference : null;
}

function interaction(summaries, key) {
  const values = GROUPS.map((group) => summaries[group]?.[key]);
  return values.every(isNum) ? values[3] - values[2] - values[1] + values[0] : null;
}

function groupTable(summaries) {
  const head =
    '| 组 | 样本 | 通过 | 失败/超时 | 通过率 | 耗时中位数 | 每成功Token | 每成功实付 | 每成功估算 | 交互中位数 | 派发率 | 派发 尝试/启动/失败 | 角色 |';
  const lines = [head, '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|'];
  for (const group of GROUPS) {
    const sum = summaries[group];
    const cells = sum
      ? [
          sum.n,
          sum.passes,
          `${sum.fails}/${sum.timeouts}`,
          fmt(sum.passRate),
          fmt(sum.wallMs),
          fmt(sum.tokens),
          fmt(sum.actualUsd),
          fmt(sum.estimatedUsd),
          fmt(sum.interactions),
          fmt(sum.dispatchRate),
          [sum.attempts, sum.started, sum.failed].map(fmt).join('/'),
          sum.roles.map(cell).join(', ') || '—',
        ]
      : Array(12).fill('—');
    lines.push(`| ${group} | ${cells.join(' | ')} |`);
  }
  return lines;
}

function summaryTable(summaries) {
  const lines = [
    '| 指标 | 00 | 01 | 10 | 11 | W(10−00) | W(11−01) | D(01−00) | D(11−10) | 交互 |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const metric of METRICS) {
    const cells = GROUPS.map((group) => fmt(summaries[group]?.[metric.key]));
    const diffs = [
      delta(summaries['10'], summaries['00'], metric.key),
      delta(summaries['11'], summaries['01'], metric.key),
      delta(summaries['01'], summaries['00'], metric.key),
      delta(summaries['11'], summaries['10'], metric.key),
      interaction(summaries, metric.key),
    ].map((value) => fmtSigned(value, metric.unit));
    lines.push(`| ${metric.label} | ${cells.join(' | ')} | ${diffs.join(' | ')} |`);
  }
  return lines;
}

function resourceLines(summaries) {
  const priced = GROUPS.some(
    (group) => summaries[group]?.actualCost > 0 || summaries[group]?.estimatedCost > 0,
  );
  const lines = [];
  for (const group of GROUPS) {
    const sum = summaries[group];
    if (!sum || !sum.n) continue;
    const issues = [];
    if (!sum.tokensComplete) issues.push('Token 不完整');
    if (!sum.priceComplete) issues.push(sum.priceKnown ? '部分价格未知' : '未知价格');
    if (!sum.inputComplete || !sum.outputComplete) issues.push('输入/输出明细缺失');
    if (sum.cached === null) issues.push('缓存明细缺失');
    if (sum.reasoning === null) issues.push('推理明细缺失');
    if (sum.requests === null) issues.push('请求数缺失');
    const parts = [
      `- ${group}：总 Token ${fmt(sum.totalTokens)}（有效 ${fmt(sum.causedTokens)}），缓存 ${fmt(
        sum.cached,
      )}，推理 ${fmt(sum.reasoning)}，请求 ${fmt(sum.requests)}，等待中位数 ${fmt(sum.waitMs)} ms${
        sum.simulatedWait ? '（含模拟交互等待）' : ''
      }`,
    ];
    if (priced) parts.push(`实付 ${fmt(sum.actualCost)} USD，估算 ${fmt(sum.estimatedCost)} USD`);
    else if (sum.actualCost === 0 && sum.estimatedCost === null) parts.push('调用费为 0，未提供估算价表');
    if (issues.length) parts.push(`数据缺口：${issues.join('、')}`);
    if (sum.reasons.length)
      parts.push(`失败原因：${sum.reasons.map(([reason, count]) => `${cell(reason)}×${count}`).join('、')}`);
    lines.push(parts.join('；'));
  }
  return lines;
}

function perAttemptLines(rows) {
  if (!rows.length) return ['_无有效样本_'];
  const diagnosed = rows.some((row) => row.diagnostics);
  const priced = rows.some(
    (row) =>
      (isNum(row.usage?.actualUsd) && row.usage.actualUsd !== 0) ||
      (isNum(row.usage?.estimatedUsd) && row.usage.estimatedUsd !== 0),
  );
  const head = [
    '| 分层 | 轮次/种子 | 组 | attemptId | 状态 | 原因 | 墙钟(ms) | 等待(ms) | 交互 | 总Token | 缓存 | 输出 | 推理 |',
  ];
  const align = ['|---|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|'];
  if (priced) {
    head[0] += ' 实际USD | 估算USD |';
    align[0] += '---:|---:|';
  }
  head[0] += ' 完整 | 派发 尝试/启动/失败 | 角色 |';
  align[0] += '---|---|---|';
  if (diagnosed) {
    head[0] += ' 分项原因 |';
    align[0] += '---|';
  }
  const lines = [...head, ...align];
  const sorted = [...rows].sort(
    (a, b) =>
      sampleKeyOf(a).localeCompare(sampleKeyOf(b)) ||
      String(a.attemptId ?? '').localeCompare(String(b.attemptId ?? '')),
  );
  for (const row of sorted) {
    const usage = row.usage ?? {};
    const dispatch = row.dispatch ?? {};
    const cells = [
      cell(layerOf(row)),
      `${cell(row.round)}/${cell(row.seed)}`,
      cell(row.group),
      cell(row.attemptId),
      cell(row.status),
      cell(row.reason || '—'),
      fmt(row.wallMs),
      fmt(row.waitMs),
      fmt(row.interactions),
      fmt(usage.total),
      fmt(validCache(usage) ? usage.cached : null),
      fmt(usage.output),
      fmt(usage.reasoning),
    ];
    if (priced) cells.push(fmt(usage.actualUsd), fmt(usage.estimatedUsd));
    cells.push(
      usage.complete === false ? '否' : usage.complete === true && isNum(usage.total) ? '是' : '未知',
      `${fmt(dispatch.attempted)}/${fmt(dispatch.started)}/${fmt(dispatch.failed)}`,
      Array.isArray(dispatch.roles) && dispatch.roles.length ? dispatch.roles.map(cell).join(', ') : '—',
    );
    if (diagnosed) cells.push(row.diagnostics ? row.diagnostics.reasons.join('、') || '—' : '未知');
    lines.push(`| ${cells.join(' | ')} |`);
  }
  return lines;
}

function pairTable(pairs) {
  const lines = [
    '### 完整可比区组配对',
    '',
    '| 配对 | 指标 | 00 | 01 | 10 | 11 | W(10−00) | W(11−01) | D(01−00) | D(11−10) | 交互 |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const pair of pairs) {
    const sums = groupSummaries(pair.rows);
    lines.push(
      `| ${cell(pair.key)} | 样本数 | ${GROUPS.map((group) => sums[group].n).join(
        ' | ',
      )} | — | — | — | — | — |`,
    );
    for (const metric of METRICS) {
      const cells = GROUPS.map((group) => fmt(sums[group][metric.key]));
      const diffs = [
        delta(sums['10'], sums['00'], metric.key),
        delta(sums['11'], sums['01'], metric.key),
        delta(sums['01'], sums['00'], metric.key),
        delta(sums['11'], sums['10'], metric.key),
        interaction(sums, metric.key),
      ].map((value) => fmtSigned(value, metric.unit));
      lines.push(`|  | ${metric.label} | ${cells.join(' | ')} | ${diffs.join(' | ')} |`);
    }
  }
  return lines;
}

function baselineSection(rows, baselineRows) {
  const lines = ['## 跨版本复测', ''];
  const currentProtocols = new Set(rows.map((row) => row.protocol));
  const baseProtocols = new Set(baselineRows.map((row) => row.protocol));
  if (new Set([...currentProtocols, ...baseProtocols]).size !== 1) {
    lines.push('- 当前与基线协议不同或混用，不计算跨协议差值。');
    return lines;
  }
  const versionOf = (rowsOfKey) =>
    [...new Set(rowsOfKey.map((row) => `${row.revision ?? '?'}/${row.buildHash ?? '?'}`))].sort().join('、');
  const indexByKey = (input) => {
    const map = new Map();
    for (const row of input) {
      const key = protocolPairKeyOf(row);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(row);
    }
    return map;
  };
  const currentByKey = indexByKey(rows);
  const baseByKey = indexByKey(baselineRows);
  const displayKey = (key) => {
    const sample = currentByKey.get(key)?.[0] ?? baseByKey.get(key)?.[0];
    return sample ? pairKeyOf(sample) : key;
  };
  const currentKeys = new Set(currentByKey.keys());
  const baseKeys = new Set(baseByKey.keys());
  const common = [...currentKeys].filter((key) => baseKeys.has(key));
  const missingCurrent = [...baseKeys].filter((key) => !currentKeys.has(key));
  const missingBase = [...currentKeys].filter((key) => !baseKeys.has(key));
  lines.push(
    `- 跨版本配对键（configHash+host+mode+task+round+seed，允许 revision/buildHash 变化）：共同 ${common.length}，仅当前 ${missingBase.length}，仅基线 ${missingCurrent.length}。`,
  );
  if (missingCurrent.length)
    lines.push(
      `- 基线有而当前缺失：${missingCurrent.map(displayKey).sort().join('、')}；不计算差值。`,
    );
  if (missingBase.length)
    lines.push(`- 当前有而基线缺失：${missingBase.map(displayKey).sort().join('、')}；不计算差值。`);
  if (!common.length) {
    lines.push('- 无相同 configHash 的共同配对，不计算跨版本差值。');
    return lines;
  }
  lines.push(
    '',
    '| 配对 | 当前版本 | 基线版本 | 组 | 当前通过率 | 基线通过率 | Δ通过率 | 当前耗时中位数 | 基线耗时中位数 | Δ耗时 | 当前每成功Token | 基线每成功Token | ΔToken | 判定 |',
    '|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|',
  );
  const regressions = [];
  let compared = 0;
  const relative = [
    '',
    '### 各组相对 00 的跨版本变化',
    '',
    '| 配对 | 组 | 指标 | 当前减 00 | 基线减 00 | 两版差值变化 |',
    '|---|---|---|---:|---:|---:|',
  ];

  for (const key of common.sort((a, b) => displayKey(a).localeCompare(displayKey(b)))) {
    const currentRows = currentByKey.get(key);
    const baseRows = baseByKey.get(key);
    const label = displayKey(key);
    if (!comparable(currentRows) || !comparable(baseRows) ||
        new Set([...currentRows, ...baseRows].map((r) => r.protocol)).size !== 1) {
      regressions.push(`- ${cell(label)} 运行、协议或配置身份不完整或混用，跨版本差值不可比。`);
      continue;
    }
    if ([currentRows, baseRows].some((rs) => new Set(rs.map(layerOf)).size > 1)) {
      regressions.push(`- ${cell(label)} 含多个版本，跳过不明确的比较。`);
      continue;
    }
    if ([currentRows, baseRows].some((rs) => new Set(rs.map((r) => r.group)).size !== rs.length)) {
      regressions.push(`- ${cell(label)} 同组重复，跨版本差值不可比。`);
      continue;
    }
    const currentSums = groupSummaries(currentRows);
    const baseSums = groupSummaries(baseRows);
    const missing = GROUPS.filter((group) => !currentSums[group].n || !baseSums[group].n);
    if (!missing.length) compared++;
    const versions = `${cell(versionOf(currentRows))} → ${cell(versionOf(baseRows))}`;
    for (const group of GROUPS) {
      const cur = currentSums[group];
      const base = baseSums[group];
      if (!cur.n && !base.n) continue;
      const flags = [];
      if (missing.length) flags.push('缺组 ' + missing.join('、') + '，不可比');
      for (const metric of missing.length ? [] : COMPARE_METRICS) {
        const value = delta(cur, base, metric.key);
        if (group !== '00') {
          const now = delta(cur, currentSums['00'], metric.key);
          const prior = delta(base, baseSums['00'], metric.key);
          const change = now === null || prior === null ? '不可比' : fmtSigned(now - prior, metric.unit);
          relative.push(
            `| ${cell(label)} | ${group} | ${metric.label} | ${fmtSigned(now, metric.unit)} | ${fmtSigned(
              prior,
              metric.unit,
            )} | ${change} |`,
          );
        }
        if (value === null) {
          flags.push(metric.label + '不可比');
          continue;
        }
        const undesirable = metric.higher ? value < 0 : value > 0;
        if (undesirable)
          flags.push(
            `${metric.key === 'passRate' ? '通过率' : metric.key === 'tokens' ? 'Token' : '耗时'}退化`,
          );
      }
      if (!missing.length && flags.length)
        regressions.push(`- ${versions} ${cell(label)} 组 ${group}：${flags.join('、')}`);
      const cells = COMPARE_METRICS.flatMap((metric) => [
        fmt(cur[metric.key]),
        fmt(base[metric.key]),
        missing.length ? '不可比' : fmtSigned(delta(cur, base, metric.key), metric.unit),
      ]);
      lines.push(
        `| ${cell(label)} | ${versions.split(' → ')[0]} | ${versions.split(' → ')[1]} | ${group} | ${cells.join(
          ' | ',
        )} | ${flags.join('、') || '—'} |`,
      );
    }
  }
  lines.push(...relative, '', '### 退化定位');
  lines.push(
    ...(regressions.length
      ? regressions
      : [compared ? '- 未发现通过率、Token 或耗时退化。' : '- 没有四组齐全的跨版本配对。']),
  );
  return lines;
}

// A pilot combines three scenarios for the legacy three-task comparison. A
// two-task protocol 5 run remains per-task and never invents the missing block.
function pilotBudget(current, base) {
  const blocks = pilot.map((b) => b.join('/'));
  const block = (r) => [r.host, r.mode, r.task].join('/');
  const select = (rows) => rows.filter((r) => [3, 4, 5, 6].includes(r.protocol) && blocks.includes(block(r)));
  const samples = [select(base), select(current)];
  if (
    samples.some((rows) => !rows.length) ||
    samples.every((rows) => new Set(rows.map(block)).size !== blocks.length)
  )
    return [];
  const rounds = [...new Set(samples.flat().map((r) => r.round))].sort((a, b) => a - b);
  const signature = (r) => [r.runId, r.buildHash, r.revision, r.seed, r.model, r.rounds].join('|');
  const lines = ['', '## 三题配对预算', ''];
  if (new Set(samples.flat().map((r) => r.protocol)).size !== 1)
    return [...lines, '协议不同或混用，不计算跨版本预算。'];
  if (samples.some((rows) => !comparable(rows) || new Set(rows.map(signature)).size !== 1))
    return [...lines, '运行或配置身份不完整或混用，不计算跨版本预算。'];
  // Missing the same round on both sides is invisible to a pairwise key comparison.
  if (
    samples.some(([first]) => first.rounds !== rounds.length) ||
    rounds.some((round, index) => round !== index + 1)
  ) {
    return [...lines, '轮次与计划不符，不计算跨版本预算。'];
  }
  const key = (r) => [pairKeyOf(r), r.group].join('|');
  const pairs = [];
  for (const round of rounds) {
    const [a, b] = samples.map((rows) => rows.filter((r) => r.round === round));
    const complete = (rows) =>
      rows.length === blocks.length * GROUPS.length &&
      new Set(rows.map((r) => block(r) + r.group)).size === rows.length &&
      new Set(rows.map(pairKeyOf)).size === blocks.length;
    if (!complete(a) || !complete(b) || a.some((r) => !b.some((t) => key(r) === key(t)))) {
      lines.push('第 ' + round + ' 轮记录不完整、重复或配置不符，不计算跨版本预算。');
    } else pairs.push([a, b]);
  }
  if (pairs.length !== rounds.length) return lines;
  const saving = (a, b) => (isNum(a) && isNum(b) && a > 0 ? 100 * (1 - b / a) : null);
  const pct = (v) => (v === null ? '未知' : Number(v.toFixed(2)) + '%');
  const middle = (values) => (values.every(isNum) ? median(values) : null);
  lines.push(
    '每轮合计三题，包含失败和超时。表中为基线 → 当前。降幅取各轮相对降幅的中位数。',
    '',
    '| 组 | 严格通过 | 请求 | 总 Token | 估算美元 | Token 降幅中位数 | 估价降幅中位数 |',
    '|---|---:|---:|---:|---:|---:|---:|',
  );
  for (const group of GROUPS) {
    const groupRows = (rows) => rows.filter((r) => r.group === group);
    const sums = samples.map((rows) => summarize(groupRows(rows)));
    const perRound = pairs.map((pair) => pair.map((rows) => summarize(groupRows(rows))));
    const tokens = (s) => (s.tokensComplete ? s.totalTokens : null);
    const change = (fn) => pct(middle(perRound.map(([a, b]) => saving(fn(a), fn(b)))));
    const pair = (fn) => sums.map((s) => fmt(fn(s))).join(' → ');
    const price = (s) => s.estimatedCost;
    lines.push(
      '| ' +
        [
          group,
          pair((s) => s.passes + '/' + s.n),
          pair((s) => s.requests),
          pair(tokens),
          pair((s) => (isNum(price(s)) ? price(s).toFixed(5) : null)),
          change(tokens),
          change(price),
        ].join(' | ') +
        ' |',
    );
  }
  const finish = (rows) => {
    const usage = rows
      .find((r) => r.task === 'feature' && r.group === '11')
      ?.phases?.find((p) => p.phase === 'finish')?.usage;
    return usage?.complete === false ? { requests: usage.requests } : usage;
  };
  const costs = pairs.map((pair) => pair.map(finish));
  const requests = [0, 1].map((i) => fmt(middle(costs.map((pair) => pair[i]?.requests))));
  const reduction = middle(costs.map(([a, b]) => saving(a?.total, b?.total)));
  lines.push(
    '',
    '双开功能题收尾请求中位数 ' + requests.join(' → ') + '，收尾 Token 降幅中位数 ' + pct(reduction) + '。',
  );
  return lines;
}

function validateManifests({current,baseline}) {
  for (const m of [current,baseline]) {
    if (m!=null && (!Array.isArray(m.jobs) || !m.jobs.length || m.jobs.some(j=>!j || typeof j!=='object')))
      throw Error('Invalid benchmark manifest');
  }
}

export function statistics(input, baseline = [], manifests = {}) {
  validateManifests(manifests);
  const seen = new Map();
  const current = attempts(input, seen), previous = attempts(baseline, seen);
  if ([...current, ...previous].some(r=>r.protocol !== 7))
    throw Error('Structured reports require protocol 7');
  return analyzeSeven(current, previous, manifests);
}

export function report(input, baseline = [], manifests = {}) {
  validateManifests(manifests);
  // A copied attempt cannot also provide an independent baseline.
  const seen = new Map();
  const rows = attempts(input, seen);
  const comparisons = attempts(baseline, seen);
  const modern = r => r.protocol === 7;
  const manifestFor = (items, manifest) => items.some(modern) ||
    (Array.isArray(manifest?.jobs) && manifest.jobs.some(j => j?.protocol === 7)) ? manifest : null;
  const currentManifest = manifestFor(input, manifests.current);
  const baseManifest = manifestFor(baseline, manifests.baseline);
  if (rows.some(modern) || comparisons.some(modern) || currentManifest || baseManifest) {
    const current = rows.filter(modern), previous = comparisons.filter(modern);
    const output = reportSeven(current, previous, {current:currentManifest,baseline:baseManifest});
    if (current.length === rows.length && previous.length === comparisons.length) return output;
    const old = rows.filter(r => !modern(r)), prior = comparisons.filter(r => !modern(r));
    return output + '\n不同协议不计算差值。旧协议明细单列。\n\n' +
      (old.length ? '## 当前旧协议\n\n' + report(old, prior) : '') +
      (prior.length ? '\n## 基线旧协议\n\n' + report(prior) : '');
  }
  const live = usableRows(rows);
  const baseLive = usableRows(comparisons);
  const excluded = (rows ?? []).filter((row) => row && row.kind === 'live' && !VALID_STATUS.has(row.status));
  const offlineCount = (rows ?? []).filter((row) => row?.kind === 'offline').length;
  const protocols = [...new Set(live.map((row) => row.protocol))];
  const mixedProtocols = protocols.length > 1;
  const layers = new Map();
  const pairMap = new Map();
  for (const row of live) {
    const layer = mixedProtocols ? `${layerOf(row)} @ 协议${cell(row.protocol)}` : layerOf(row);
    if (!layers.has(layer)) layers.set(layer, []);
    layers.get(layer).push(row);
    const key = protocolPairKeyOf(row);
    if (!pairMap.has(key)) pairMap.set(key, new Map());
    const byVersion = pairMap.get(key);
    const version = row.revision + '/' + row.buildHash;
    if (!byVersion.has(version)) byVersion.set(version, []);
    byVersion.get(version).push(row);
  }
  const headlines = [
    '# 工作流与派发基准报告',
    '',
    '- 数据口径：仅统计 kind=live 且状态为 pass/fail/timeout 的尝试；失败、超时及派发失败后的接管保留成本。离线自测不进入基线。',
    `- 有效尝试 ${live.length} 条，分层 ${layers.size} 个，配对键 ${pairMap.size} 个；同一分层内汇总多轮，不跨宿主、模式、题目、配置或版本做因果差值。`,
    '- 每成功任务 Token 为有效尝试总 Token 除以成功数；实付与估算分列，已知零调用费可同时为 0，缺失价格或子用量标未知/不完整。',
  ];
  if (protocols.some((protocol) => protocol !== undefined))
    headlines.push(
      `- 测量协议：${protocols.map((protocol) => cell(protocol ?? '未知')).join('、')}；不同协议不计算差值。`,
    );
  if (offlineCount) headlines.push(`- 已排除离线自测 ${offlineCount} 条。`);
  const charges = rows.filter(row => row.kind === 'live');
  if (charges.some(row => row.protocol >= 6)) {
    const { known, missing } = spending(charges);
    const describe = field => fmt(known[field]) + '（缺失或不全 ' + missing[field] + ' 次）';
    headlines.push('- 全部真实尝试 ' + charges.length + ' 次，含重试、中断和基础设施错误。已知消耗为请求 ' +
      describe('requests') + '，Token ' + describe('total') + '，实付 USD ' + describe('actualUsd') +
      '，估算 USD ' + describe('estimatedUsd') + '。缺项时仅显示已知部分。');
  }
  const routed = live.filter(r => r.protocol >= 6);
  if (routed.length) {
    const observations = new Map();
    for (const row of routed) {
      for (const request of row.requests ?? []) {
        const label = backendLabel(request.backend ?? 'missing');
        observations.set(label, (observations.get(label) ?? 0) + 1);
      }
    }
    const counts = [...observations].sort().map(([id, count]) => id + ' × ' + count);
    headlines.push('- 路由级结果。响应标识分布为 ' + (counts.join('、') || '未知') + '。echo 仅回显组名，missing、redacted、conflict 均未确认后端。');
  }
  if (excluded.length)
    headlines.push(
      `- 已排除无效状态 ${excluded.length} 条：${excluded
        .map((row) => `${cell(row.status)}(${cell(row.reason || '无原因')})`)
        .join('、')}。`,
    );
  const completePairs = [];
  const incompletePairs = [];
  const mixedPairs = [];
  const repeatedPairs = [];
  for (const byVersion of pairMap.values()) {
    const pairRows = [...byVersion.values()].flat();
    const key = pairKeyOf(pairRows[0]);
    const label = mixedProtocols ? `${key} @ 协议${cell(pairRows[0]?.protocol)}` : key;
    if (!comparable(pairRows)) {
      headlines.push(`- ${cell(label)} 运行或配置身份不完整或混用，不做配对差值。`);
      continue;
    }
    if (byVersion.size > 1) {
      mixedPairs.push({ key: label });
      continue;
    }
    for (const [version, versionRows] of byVersion) {
      const groupsInPair = new Set(versionRows.map((row) => row.group));
      const missing = GROUPS.filter((group) => !groupsInPair.has(group));
      if (groupsInPair.size !== versionRows.length) repeatedPairs.push(label);
      else if (missing.length) incompletePairs.push({ key: `${label} @ ${version}`, missing });
      else completePairs.push({ key: `${label} @ ${version}`, rows: versionRows });
    }
  }
  const matched = new Set(completePairs.flatMap((pair) => pair.rows));
  const lines = [...headlines, ...pilotBudget(live, baseLive)];
  for (const [layer, layerRows] of [...layers].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sums = groupSummaries(layerRows);
    lines.push(
      '',
      `## 分层：${layer}`,
      '',
      `样本 ${layerRows.length} 条`,
      '',
      ...groupTable(sums),
      '',
      ...closeTable(layerRows),
      ...diagnosticTable(layerRows),
      ...(layerRows.some((row) => diagnosticsOf(row)) ? [''] : []),
      ...(layerRows.some((row) => matched.has(row))
        ? [
            '以下差值只使用四组齐全的同题同轮样本。',
            '',
            ...summaryTable(groupSummaries(layerRows.filter((row) => matched.has(row)))),
          ]
        : []),
      '',
    );
    lines.push(...requestTable(layerRows));
    const resources = resourceLines(sums);
    if (layerRows.some((r) => r.phases?.length)) {
      lines.push(
        '### 阶段与角色',
        '',
        '| 组 | 轮次 | 阶段 | 毫秒 | 模型请求 | 输入 | 其中缓存 | 未缓存 | 输出 | 总 Token | 估算美元 | 角色用量 |',
        '|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---|',
      );
      for (const row of layerRows)
        for (const p of row.phases ?? []) {
          const u = p.usage ?? {};
          const roles = Object.entries(u.byRole ?? {}).map(([role, usage]) => cell(role) + ' ' + fmt(usage.total));
          const cached = validCache(u) ? u.cached : null;
          const uncached = cached === null ? null : u.input - cached;
          const totals = [p.wallMs, u.requests, u.input, cached, uncached, u.output,
            u.complete === false ? null : u.total, u.complete === false ? null : u.estimatedUsd];
          lines.push(
            `| ${row.group} | ${row.round} | ${cell(p.phase)} | ${totals.map(fmt).join(' | ')} | ${roles.join('，') || '未知'} |`,
          );
        }
    }
    if (resources.length) lines.push('', '### 用量与成本明细', '', ...resources);
  }
  lines.push(
    '',
    ...(completePairs.length
      ? pairTable(completePairs)
      : ['### 完整可比区组配对', '', '_无四组齐全的配对。_']),
  );
  if (incompletePairs.length) {
    lines.push('', '### 不可比或缺组提示', '');
    for (const pair of incompletePairs)
      lines.push(`- ${cell(pair.key)}：缺组 ${pair.missing.join('、')}，不做配对差值。`);
  }
  if (mixedPairs.length) {
    lines.push('', '### 同层版本混合提示', '');
    for (const pair of mixedPairs)
      lines.push(`- ${pair.key}：同一区组含不同 revision/buildHash，不作为完整区组，不做差值。`);
  }
  for (const key of repeatedPairs) lines.push(`- ${cell(key)} 同组重复，不做配对差值。`);
  const trace = live.filter((r) => r.task === 'trace');
  if (trace.length) {
    lines.push('', '## 只读任务流程核对', '', '业务得分与流程合规分别统计。');
    for (const row of trace)
      lines.push(
        `- ${row.host} ${row.group} 第 ${row.round} 轮，任务状态${
          row.workflow?.readOnlyTaskChange === true
            ? '有变化，违规'
            : row.workflow?.readOnlyTaskChange === false
            ? '无变化'
            : '未采集'
        }。`,
      );
  }
  lines.push('', '## 单次运行明细', '', ...perAttemptLines(live));
  if (baseLive.length) lines.push('', ...baselineSection(live, baseLive));
  return `${lines.join('\n')}\n`;
}

function parseArgs(args) {
  let json = false;
  let runDir = null;
  let baseline = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--baseline') {
      baseline = args[++index];
      if (!baseline) throw new Error('--baseline 需要目录参数');
    } else if (arg.startsWith('--')) {
      throw new Error(`未知参数：${arg}`);
    } else if (!runDir) {
      runDir = arg;
    } else {
      throw new Error(`多余参数：${arg}`);
    }
  }
  if (!runDir) throw new Error('用法：node bench/report.mjs <run-dir> [--baseline <run-dir>] [--json]');
  return { runDir, baseline, json };
}

function readJsonl(dir) {
  const text = readFileSync(join(dir, 'results.jsonl'), 'utf8');
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`results.jsonl:${index + 1} JSON 解析失败`);
      }
    });
}

function readManifest(dir) {
  const file = join(dir, 'manifest.json');
  if (!existsSync(file)) return null;
  try {
    const value=JSON.parse(readFileSync(file, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
    return value;
  }
  catch { throw Error('Invalid benchmark manifest'); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { runDir, baseline, json } = parseArgs(process.argv.slice(2));
    const manifests = { current:readManifest(runDir), baseline:baseline ? readManifest(baseline) : null };
    const rows=readJsonl(runDir), prior=baseline ? readJsonl(baseline) : [];
    process.stdout.write(json ? JSON.stringify(statistics(rows,prior,manifests))+'\n' : report(rows, prior, manifests));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
