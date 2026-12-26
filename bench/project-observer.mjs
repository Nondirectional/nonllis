import { isDeepStrictEqual } from 'node:util';
import { name as target } from './case-kit.mjs';

const actions = {
  nonllis_task: ['status', 'current', 'list', 'start', 'create', 'finish', 'archive', 'close'],
  nonllis_line: ['list', 'current', 'use', 'clear'],
  nonllis_worktree: ['up', 'down', 'merge', 'status'],
};
const queries = ['status', 'list', 'current'];
const decode = (raw) => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

function result(event, output, failed) {
  const text = (
    Array.isArray(output) ? output.map((t) => t?.text).join('\n') : typeof output === 'string' ? output : ''
  )
    .replace(/^Wall time: [\d.]+ seconds\nOutput:\s*/, '')
    .trim();
  if (
    failed ||
    /^(?:close \(preflight\):|Unknown tool|Validation failed|Invalid arguments|Task .+ not found|Saved customer line|Cannot |Only |Invalid |No verified turn)/.test(
      text,
    )
  )
    return 'rejected';
  if (event.tool !== 'nonllis_task') return 'unknown';
  if (event.action === 'status' && text.startsWith('Core: ') && text.includes('\ncheckouts:\n'))
    return 'success';
  if (
    event.action === 'start' &&
    event.target &&
    ['Started ', 'Adopted ', 'Resumed ', 'Already active: '].some((prefix) =>
      text.startsWith(prefix + target + '\nStatus: in_progress'),
    )
  )
    return 'success';
  if (
    event.action === 'current' &&
    (text.startsWith(target + ' (in_progress)') || text === 'No active task.')
  )
    return 'success';
  if (event.action === 'create' && /^Created [^\n]+\nStatus: planning/.test(text)) return 'success';
  if (event.action === 'close' && event.target && text.startsWith('Closed ' + target + '\nWork commits: '))
    return 'success';
  return 'unknown';
}

// Only allowlisted fields escape the attempt. A request is recorded even
// when the host refuses to run it. Reused IDs cannot grant a second success.
export function projectObserver(host, revision) {
  const events = [],
    calls = new Map();
  function stamp() {
    try {
      return revision?.() ?? null;
    } catch {
      return null;
    }
  }
  const original = stamp();
  function beforeEdits() {
    const current = stamp();
    return original === null || current === null ? null : original === current;
  }
  function emitted(phase, ordered, ambiguous, child = false) {
    for (const { id, name, itemId, namespace, args } of ordered) {
      if (typeof name !== 'string' || (namespace && namespace !== 'mcp__nonllis')) continue;
      const tool = name.replace(/^mcp__nonllis__/, '');
      if (!tool.startsWith('nonllis_')) continue;
      const data = decode(args);
      const action =
        Object.hasOwn(actions, tool) && actions[tool].includes(data?.action) ? data.action : 'other';
      const event = {
        phase,
        child,
        tool: Object.hasOwn(actions, tool) ? tool : 'other',
        action,
        query: queries.includes(action),
        target: data?.name === target,
        ...(tool === 'nonllis_task' && action === 'start' && { beforeEdits: beforeEdits() }),
        result: 'unknown',
      };
      events.push(event);
      if (child || !id || typeof id !== 'string') continue;
      const value = { event, name, itemId, namespace, data, pending: true };
      calls.set(id, ambiguous.has(id) || calls.has(id) || !data ? null : value);
    }
  }
  function pi(e) {
    if (host !== 'pi') return;
    const call = calls.get(e.toolCallId);
    if (!call?.pending || call.name !== e.toolName) return;
    if (e.type === 'tool_execution_start') {
      if (call.started !== undefined) call.pending = false;
      call.started = isDeepStrictEqual(e.args, call.data);
      if (call.event.beforeEdits === true) call.event.beforeEdits = beforeEdits();
    } else if (e.type === 'tool_execution_end') {
      call.pending = false;
      if (call.started)
        call.event.result = result(call.event, e.result?.content, e.isError || e.result?.isError);
    }
  }
  function codex(messages) {
    if (host !== 'codex') return;
    for (const [id, call] of calls) {
      if (!call?.pending) continue;
      call.pending = false;
      const pair = messages.filter((m) => m.call_id === id);
      if (pair.length !== 2) continue;
      const [fn, out] = pair;
      if (
        fn.type !== 'function_call' ||
        out.type !== 'function_call_output' ||
        fn.name !== call.name ||
        fn.namespace !== call.namespace ||
        (call.itemId && fn.id && call.itemId !== fn.id) ||
        !isDeepStrictEqual(decode(fn.arguments), call.data)
      )
        continue;
      call.event.result = result(call.event, out.output, false);
      // A Codex response can emit several tools. We see their receipts
      // together and cannot infer which operation finished first.
      if (call.event.beforeEdits === true && beforeEdits() !== true) call.event.beforeEdits = null;
    }
  }
  return { events, emitted, pi, codex };
}
