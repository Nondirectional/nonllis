import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

// Only a standalone decision in the first line is machine-readable. Ignore
// quoted examples, conditional prose and contradictory or incomplete decisions.
function declaration(first) {
  const line = first.trim().replace(/^#{1,6}\s+/, '').replace(/^DONE(?:\s+|[，,。|｜：:]\s*)/i, '')
    .replace(/^(?:独立)?(?:复审|评审)(?:已)?完成[，,。|｜、\s]+/, '')
    .replace(/^(?:验收(?:结论)?|评审结论|结论|verdict)\s*[:：]?\s*/i, '')
    .replace(/[。.!！]$/, '').trim();
  const yes = /^(通过|pass|passed)$/i.test(line);
  const no = /^(不通过|未通过|拒绝|fail|failed|changes requested)$/i.test(line);
  return yes ? true : no ? false : null;
}

export function decision(text) {
  if (typeof text !== 'string') return null;
  const [first, ...rest] = text.trim().replaceAll('**', '').split(/\r?\n/);
  const yes = declaration(first);
  if (yes === null || rest.some(s => declaration(s.replace(/^\s*(?:[-*+>]|[0-9]+[.)])\s*/, '')) !== null))
    return null;
  const detail = rest.join('\n');
  // A second declaration or a blocking finding makes the first ambiguous.
  if (/(?:结论|\bverdict\b)\s*[:：]|(?:验收|评审)(?:结论)?\s*[:：]?\s*(?:不?通过|未通过|无法验证|pass|fail)|^\s*(?:PASS|FAIL|通过|不通过|无法验证)\s*[。.!！]?\s*$/im.test(detail)) return null;
  if (yes) {
    const findings = detail.replace(/(?:无|没有|不存在|未发现|未见)(?:任何)?阻断(?:项|问题)?/g, '');
    if (/(?:不|未|不能|无法|有条件|暂缓)通过|无法(?:验收|验证)|验收失败|(?:有|存在)阻断|阻断项[：:](?!\s*无)/.test(findings) ||
        /(?:^|[^a-z0-9])P[01](?![a-z0-9])|\b(?:fail(?:ed|ure)?|blocked|reject(?:ed)?|changes requested|not (?:approved|pass(?:ed)?)|cannot pass)\b/i.test(findings))
      return null;
  }
  return yes;
}

const hash = text => createHash('sha256').update(text.trim()).digest('hex');
const validId = id => typeof id === 'string' && id.length > 0;
export const piRole = name => typeof name === 'string' ? name.trim().toLowerCase() : undefined;
export function agentName(name, namespace) {
  if (typeof name !== 'string' || (namespace && namespace !== 'multi_agent_v1')) return null;
  return name.replace(/^multi_agent_v1__/, '');
}
export function freshReviewer(pi, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      ['tasks','agents','batch','resumeFrom'].some(k => Object.hasOwn(data, k))) return false;
  return pi ? piRole(data.agent) === 'reviewer' :
    data.agent_type === 'acp_reviewer' && data.fork_context === false;
}
function parse(value) {
  try { return JSON.parse(value); } catch { return null; }
}
const same = (a, b) => a == null || b == null ? null : a === b;
const names = new Set(['acp_delegate', 'acp_delegate_wait', 'spawn_agent', 'wait_agent',
  'send_input', 'resume_agent', 'interrupt_agent']);

// Keep IDs and prompt text inside the attempt. Two signals must agree: a
// fresh reviewer response and the host's result for that exact child.
export function reviewObserver(host, revision = () => null) {
  const pi = host === 'pi';
  const calls = new Map(), runs = new Map(), output = [], rounds = [];
  let clock = 0;
  const stamp = () => {
    try { return revision(); } catch { return null; }
  };
  function emitted(phase, ordered, ambiguous) {
    for (const { id, name: wire, args, itemId, namespace } of ordered) {
      const name = pi ? wire : agentName(wire, namespace);
      if (!names.has(name) || pi !== name.startsWith('acp_delegate')) continue;
      if (namespace && (pi || namespace !== 'multi_agent_v1')) continue;
      const data = parse(args);
      // A continued thread is not a new independent assessment. Its old
      // approval cannot vouch for any further work, even without another wait.
      if (['send_input', 'resume_agent', 'interrupt_agent'].includes(name)) {
        const previous = runs.get(data?.target ?? data?.id);
        if (previous) previous.continued = ++clock;
        continue;
      }
      const launch = pi ? name === 'acp_delegate' : name === 'spawn_agent';
      let round;
      if (launch) {
        if (pi ? piRole(data?.agent) !== 'reviewer' : data?.agent_type !== 'acp_reviewer') continue;
        round = { phase, request: ++clock, revision: stamp(), receipt: 'unknown',
          independent: freshReviewer(pi, data) };
        rounds.push(round);
      }
      if (!validId(id) || !data) continue;
      // Reused IDs cannot distinguish a truncated replay from a new result.
      if (ambiguous.has(id) || calls.has(id)) {
        calls.set(id, null);
        continue;
      }
      // Normalize only for policy decisions. The receipt must echo the
      // original wire spelling, namespace, item, ID and arguments.
      calls.set(id, { name: wire, itemId, data, round, namespace, pending: true,
        waitingFor: launch ? null : new Set(runs.keys()) });
    }
  }
  function attach(round, id) {
    if (!validId(id)) return false;
    if (runs.has(id)) {
      const prior = runs.get(id);
      if (prior) prior.conflict = true;
      runs.set(id, null);
      return false;
    }
    runs.set(id, round);
    round.receipt = 'started';
    return true;
  }
  function finish(round, receipt, text) {
    if (!round) return;
    const fingerprint = typeof text === 'string' ? hash(text) : null;
    if (round.finished) {
      // Re-reading the same receipt is harmless. Conflicting terminal states
      // or content on a different wait invalidate the old decision.
      if (round.receipt !== receipt || (fingerprint && round.fingerprint !== fingerprint))
        round.disputed = ++clock;
      return;
    }
    round.receipt = receipt;
    round.fingerprint = fingerprint;
    round.finished = ++clock;
    round.receivedRevision = stamp();
    // Latch eligibility here. Later input must never retroactively qualify a
    // result from a thread already continued before its first receipt.
    if (receipt !== 'completed' || round.continued || !round.independent || typeof text !== 'string') return;
    const match = output.find(e => !e.used && e.phase === round.phase &&
      e.time > (pi ? round.started : round.request) && e.fingerprint === fingerprint);
    if (!match) return;
    match.used = true;
    round.confirmed = true;
    round.verdict = decision(text);
  }
  function observePi(event) {
    if (!pi) return;
    const call = calls.get(event.toolCallId);
    if (!call?.pending || call.name !== event.toolName) return;
    if (event.type === 'tool_execution_start') {
      if (call.started !== undefined) {
        call.pending = false;
        return;
      }
      call.started = isDeepStrictEqual(event.args, call.data);
      if (call.started && call.round) call.round.started = ++clock;
      return;
    }
    if (event.type !== 'tool_execution_end') return;
    call.pending = false;
    if (!call.started) return;
    const { runId, status, agent } = event.result?.details ?? {};
    if (event.isError || event.result?.isError) {
      if (call.round) finish(call.round, 'error');
      return;
    }
    if (agent !== undefined && piRole(agent) !== 'reviewer') return;
    if (call.round) {
      if (!attach(call.round, runId)) return;
    } else if (call.data.runId !== runId || !call.waitingFor.has(runId)) return;
    const round = runs.get(runId);
    if (!round) return;
    if (status === 'cancelled' || status === 'failed') return finish(round, status);
    if (status !== 'completed') return;
    const content = event.result?.content;
    const body = Array.isArray(content) && content.length === 1 ? content[0]?.text : null;
    const marker = '<acp_delegate_result runId="' + runId + '">\n';
    const end = '\n</acp_delegate_result>';
    const header = '[acp_delegate completed] **reviewer** (runId `' + runId + '`, exit 0)\n';
    if (typeof body !== 'string' || !body.startsWith(header) || !body.endsWith(end) ||
        !body.includes('\n\n' + marker) || body.split(marker).length !== 2)
      return finish(round, 'completed');
    finish(round, 'completed', body.slice(body.indexOf(marker) + marker.length, -end.length));
  }
  function observeCodex(messages) {
    if (pi) return;
    // Only the next main request may settle an emitted call. A replay of
    // previous IDs, names or arguments cannot supply the missing receipt.
    for (const [id, call] of calls) {
      if (!call?.pending) continue;
      call.pending = false;
      const pair = messages.filter(m => m.call_id === id);
      if (pair.length !== 2) continue;
      const [fn, result] = pair;
      if (fn.type !== 'function_call' || result.type !== 'function_call_output' ||
          fn.name !== call.name || fn.namespace !== call.namespace ||
          (call.itemId && fn.id !== call.itemId) || !isDeepStrictEqual(parse(fn.arguments), call.data)) continue;
      const data = parse(result.output);
      if (call.round) {
        if (data?.error) finish(call.round, 'error');
        else if (data?.agent_id) attach(call.round, data.agent_id);
      } else if (!data?.error && data?.timed_out === false && Array.isArray(call.data.targets)) {
        for (const target of call.data.targets) {
          if (!call.waitingFor.has(target)) continue;
          const round = runs.get(target);
          const value = data.status?.[target];
          if (!round || !value || typeof value !== 'object' || Object.keys(value).length !== 1) continue;
          if (typeof value.completed === 'string') finish(round, 'completed', value.completed);
          else if (value.cancelled != null || value.interrupted != null) finish(round, 'cancelled');
          else if (value.errored != null || value.failed != null) finish(round, 'failed');
        }
      }
    }
  }
  function summary(phase = 'execute', delivered = true) {
    const matching = rounds.filter(r => r.phase === phase);
    const current = delivered && matching.length ? stamp() : null;
    const failed = [];
    const failedVersions = new Set();
    let effective = null;
    const reviews = matching.map(r => {
      const confirmed = !r.conflict && r.confirmed === true;
      const verdict = confirmed ? r.verdict : null;
      const afterFailure = failed.length > 0 && failed.every(f => r.request > f.finished);
      const unchanged = afterFailure ? failed.map(f => same(r.revision, f.receivedRevision)) : [];
      const changedAfterFailure = unchanged.includes(true) ? false :
        !afterFailure || unchanged.includes(null) ? null : true;
      const checkpoints = [same(r.revision, r.receivedRevision), same(r.revision, current)];
      const stable = checkpoints.includes(false) ? false : checkpoints.includes(null) ? null : true;
      if (verdict === false) {
        failed.push(r);
        if (checkpoints[0] === true) failedVersions.add(r.revision);
      }
      // Only a new request after all failed receipts, on changed files, can
      // supersede a failure. An unresolved concurrent request is still pending.
      if (changedAfterFailure && verdict === true && checkpoints[0] === true)
        failed.length = 0;
      effective = failed.length ? false : verdict === true && stable === true ? true : null;
      return { independent: r.independent, continued: !!r.continued, conflictingReceipt: !!r.disputed,
        receipt: r.conflict ? 'unknown' : r.receipt,
        confirmed, verdict, stable, afterFailure, changedAfterFailure };
    });
    const last = matching.at(-1);
    if (effective && failedVersions.has(current)) effective = null;
    if (effective && matching.some((r, i) => r.continued > last.request || r.disputed > last.request ||
        (reviews[i].verdict === null && (r.conflict || !r.finished || r.finished > last.request)))) effective = null;
    return { reviews, firstReviewPassed: reviews[0]?.verdict ?? null, reviewPassed: effective,
      rechecks: reviews.filter(r => r.afterFailure && r.changedAfterFailure && r.verdict !== null).length };
  }
  return {
    emitted, observePi, observeCodex, summary,
    reply(phase, text) {
      if (typeof text === 'string' && text.trim()) output.push({ time: ++clock, phase, fingerprint: hash(text) });
    },
  };
}

// Reassemble only final assistant text. Never use reasoning or a partial tool turn.
export function reviewerText(api) {
  let text = '', complete = false, invalid = false;
  return {
    consume(packet) {
      if (api === 'chat') {
        const choice = packet.choices?.[0];
        if (!choice) return;
        if (packet.choices.length !== 1 || complete) invalid = true;
        if (typeof choice.delta?.content === 'string') text += choice.delta.content;
        if (choice.finish_reason != null) {
          if (choice.finish_reason !== 'stop') invalid = true;
          complete = true;
        }
      } else if (packet.type === 'response.completed') {
        const items = packet.response?.output;
        const messages = Array.isArray(items) ? items.filter(m => m?.type === 'message' && m.role === 'assistant') : [];
        if (complete || packet.response?.status !== 'completed' || messages?.length !== 1 ||
            messages[0].status !== 'completed' || items.some(m => m?.type === 'function_call') ||
            !Array.isArray(messages[0].content) ||
            !messages[0].content.every(c => c?.type === 'output_text' && typeof c.text === 'string')) invalid = true;
        else text = messages[0].content.map(c => c.text).join('');
        complete = true;
      }
    },
    result: () => complete && !invalid ? text : null,
  };
}
