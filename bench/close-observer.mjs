import { createHash } from 'node:crypto';

// Only the public projection below is persisted. Tool arguments, IDs and receipts
// stay in memory. An error with no trustworthy explanation never becomes success.
// Customer-line and task lookup failures can originate in the host adapter
// or inside runClose. Restrict matching to known guard messages.
function workspaceGuard(text) {
  return /^(No \.nonllis directory\.|nonllis is not active in this project|No verified turn\.|Codex turn, directory or line mismatch\.)/.test(text) ||
    /^(Missing checkout for |Active task .+ belongs to |Invalid saved customer line|Saved customer line has no configuration|Invalid (host|customer) line\.)/.test(text) ||
    /^(Customer line mismatch for |Ambiguous legacy pointer for |Ambiguous task: |task .+ exists in both )/.test(text);
}

function rejection(text) {
  if (/^(review\.commits|work commit |cannot read work commit|Incomplete work commit)/i.test(text)) return 'commits';
  if (/^(Each test |tests\b)/.test(text)) return 'tests';
  if (/^(review\b|independent review|delegation is off)/i.test(text)) return 'review';
  if (/^(Unexpected close parameter|[Ii]nvalid task name|close params|name\b|summary\b|next\b|decisions\b)/.test(text))
    return 'arguments';
  if (/^(Pending close |Invalid recovery file|Task already archived|An interrupted close)/.test(text)) return 'recovery';
  if (workspaceGuard(text) || /^(Run close |Missing member|Ignore \.nonllis|Check the active|close requires|Another task|Close path|Close targets|Cannot stage|Another close)/.test(text))
    return 'workspace';
  return 'other';
}

function receipt(output, failed) {
  const text = (Array.isArray(output) ? output.map(item => item?.text).join('\n') :
    typeof output === 'string' ? output : '').replace(/^Wall time: [\d.]+ seconds\nOutput:\s*/, '').trim();
  const oid = /^Closed [^\n]+\nWork commits: \d+\n(?:  [^\n]+\n)+Close-out: ([a-f0-9]{40}(?:[a-f0-9]{24})?)\nArchive: /u.exec(text)?.[1];
  if (oid && !failed)
    return { result: 'success', reason: 'none', oid, reportHash: createHash('sha256').update(text).digest('hex') };
  if (text.startsWith('close (preflight): ')) {
    const detail = text.slice('close (preflight): '.length);
    if (/^(git |E[A-Z]+:|(?:The|This) operation was aborted|AbortError\b)/.test(detail)) return { result: 'error', reason: 'other' };
    return { result: 'rejected', reason: rejection(detail) };
  }
  if (/^close \(.+?\): /.test(text)) return { result: 'error', reason: 'recovery' };
  // These host and tool guards run before runClose can add its stage prefix.
  if (/^(?:The|This) operation was aborted|^AbortError\b/.test(text)) return { result: 'error', reason: 'other' };
  if (workspaceGuard(text))
    return { result: 'rejected', reason: 'workspace' };
  if (text === 'invalid task name' || /^(Only nonllis_task create accepts line\.|Unknown tool or invalid arguments for nonllis_task|Validation failed for tool ["']?nonllis_task|Invalid arguments for tool)/.test(text))
    return { result: 'rejected', reason: 'arguments' };
  if (failed) return { result: 'error', reason: 'other' };
  return { result: 'unknown', reason: 'unknown' };
}

export function recordClose(state, id, itemId, ambiguous) {
  const attempt = { itemId, phase: state.phase, result: 'unknown', reason: 'unknown' };
  state.closeAttempts.push(attempt);
  if (typeof id !== 'string' || !id) return;
  // Replaying the previous transcript after another request with the same ID
  // must not settle the new request. Truncated histories may stay unknown.
  state.closeCounts ??= new Map();
  attempt.ordinal = (state.closeCounts.get(id) ?? 0) + 1;
  state.closeCounts.set(id, attempt.ordinal);
  // A duplicate ID inside one assistant response is ambiguous. A later response
  // can reuse it after the previous round of tool results has been processed.
  state.pendingClose.set(id, ambiguous || state.pendingClose.has(id) ? null : attempt);
}

function settle(state, id, output, failed) {
  const attempt = state.pendingClose.get(id);
  if (!attempt) return;
  state.pendingClose.delete(id);
  Object.assign(attempt, receipt(output, failed));
}

// Pi exposes the wire ID directly. Codex CLI's item.id is a local item counter,
// so use the paired function_call_output in the following model request instead.
export function observePiClose(state, e) {
  if (e.toolName !== 'nonllis_task') return;
  const attempt = state.pendingClose.get(e.toolCallId);
  if (!attempt) return;
  if (e.type === 'tool_execution_start') attempt.started = e.args?.action === 'close';
  if (e.type === 'tool_execution_end' && attempt.started)
    settle(state, e.toolCallId, e.result?.content, e.isError || e.result?.isError);
}

// Count only owners that could actually be a close. Pi may have settled a
// previous close directly even when older status calls used the same ID.
function isCloseCall(call) {
  if (call.namespace && call.namespace !== 'mcp__nonllis') return false;
  const fn = call.function ?? call;
  if (!['nonllis_task', 'mcp__nonllis__nonllis_task'].includes(fn.name)) return false;
  try { return JSON.parse(fn.arguments)?.action === 'close'; }
  catch { return false; }
}

export function observeCloseResults(state, messages) {
  if (!state.pendingClose.size) return;
  const counts = new Map();
  for (const m of messages) {
    const calls = m.type === 'function_call' ? [m] : m.role === 'assistant' ? m.tool_calls ?? [] : [];
    for (const call of calls) {
      const id = call.call_id ?? call.id;
      if (state.pendingClose.has(id) && isCloseCall(call)) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  for (const [id, count] of counts) {
    if (count > state.closeCounts.get(id)) state.closeCounts.set(id, count);
  }
  // Only inspect the newest batch. Never match a previous close in replayed
  // history when this call has no output, even when the host reused its ID.
  const outputs = new Map();
  const seen = new Set();
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.type === 'function_call_output' || m.role === 'tool') {
      const id = m.call_id ?? m.tool_call_id;
      if (!seen.has(id)) outputs.set(id, outputs.has(id) ? null : m.output ?? m.content);
    } else if (m.type === 'function_call' || m.role === 'assistant') {
      const calls = m.type === 'function_call' ? [m] : m.tool_calls ?? [];
      for (const call of calls) {
        const id = call.call_id ?? call.id;
        if (seen.has(id)) continue;
        seen.add(id);
        const attempt = state.pendingClose.get(id);
        if (!attempt || !isCloseCall(call) || counts.get(id) < attempt.ordinal) continue;
        if (attempt.itemId && call.id && attempt.itemId !== call.id) continue;
        if (outputs.get(id) != null) settle(state, id, outputs.get(id));
      }
      if (m.role === 'assistant' || !state.pendingClose.size) break;
    } else if (m.type !== 'reasoning') break;
  }
  state.pendingClose.clear();
}

export function closeSummary(state, verifiedOid) {
  const closeAttempts = state.closeAttempts.map(({ phase, result, reason }) => ({ phase, result, reason }));
  const first = state.closeAttempts[0];
  return {
    closeAttempts,
    firstCloseSucceeded: !first || first.result === 'unknown' || (first.result === 'success' && verifiedOid === undefined) ? null :
      first.phase === 'finish' && first.result === 'success' && !!verifiedOid && first.oid === verifiedOid,
  };
}
