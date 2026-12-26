import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { roleNames } from '../delegate/models.mjs';
import { recordClose, observePiClose, observeCloseResults } from './close-observer.mjs';
import { payloadBytes } from './payload.mjs';
import { liveRoute } from './plan.mjs';
import { cumulativeUsage, observeBackend } from './meter.mjs';
import { agentName, freshReviewer, piRole, reviewObserver, reviewerText } from './review-observer.mjs';
import { exposure, isolatedChild, matchesGroup, queryOnly } from './groups.mjs';
import { offlineRole } from './phases.mjs';
import { projectObserver } from './project-observer.mjs';

const signature = roleNames.map((role) => [
  role,
  readFileSync(new URL('../agents/' + role + '.md', import.meta.url), 'utf8')
    .split('---\n')[2]
    .trim()
    .split('\n')[0],
]);
const json = JSON.stringify;

function scenario(api, spawn, text, status) {
  const call = status ? { name: 'nonllis_task', namespace: 'mcp__nonllis', args: { action: 'status' } }
    : !spawn ? null : api === 'chat'
    ? { name: 'acp_delegate', args: { agent: spawn, task: 'Briefly reply OK', async: false } }
    : { name: 'spawn_agent', namespace: 'multi_agent_v1',
        args: { agent_type: 'acp_' + spawn, fork_context: false, message: 'Reply OK' } };
  return offlineResponse(api, call, text);
}

// The isolated mode matrix reuses the same streaming protocol without an upstream.
export function offlineResponse(api, call, text) {
  const id = randomUUID();
  if (api === 'chat') {
    const delta = call
      ? {
          tool_calls: [
            {
              index: 0,
              id,
              type: 'function',
              function: {
                name: call.name,
                arguments: json(call.args),
              },
            },
          ],
        }
      : { content: text };
    return (
      'data: ' +
      json({
        id,
        object: 'chat.completion.chunk',
        choices: [
          { index: 0, delta: { role: 'assistant', ...delta }, finish_reason: call ? 'tool_calls' : 'stop' },
        ],
        usage: { prompt_tokens: 20, completion_tokens: 5 },
      }) +
      '\n\ndata: [DONE]\n\n'
    );
  }
  const item = call
    ? {
        type: 'function_call',
        namespace: call.namespace,
        name: call.name,
        call_id: 'call_' + id,
        arguments: json(call.args),
        id: 'fc_' + id,
        status: 'completed',
      }
    : {
        type: 'message',
        role: 'assistant',
        status: 'completed',
        id: 'msg_' + id,
        content: [{ type: 'output_text', text }],
      };
  const response = { id: 'resp_' + id, object: 'response' };
  return [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    { type: 'response.output_item.done', output_index: 0, item },
    {
      type: 'response.completed',
      response: {
        ...response,
        status: 'completed',
        output: [item],
        usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 },
      },
    },
  ]
    .map((e) => 'event: ' + e.type + '\ndata: ' + json(e) + '\n\n')
    .join('');
}

// Codex can append a native child notification after the parent's answer
// without invoking UserPromptSubmit. It carries no new user instructions.
function notification(m, index, messages) {
  if (!Array.isArray(m.content) || m.content.length !== 1 || m.content[0]?.type !== 'input_text') return false;
  const packet = /^<subagent_notification>\s*([\s\S]+?)\s*<\/subagent_notification>$/.exec(m.content[0].text?.trim());
  if (!packet) return false;
  let data;
  try { data = JSON.parse(packet[1]); } catch { return false; }
  return typeof data?.agent_path === 'string' && data.status != null &&
    messages.some((v,i) => i < index && v.type === 'function_call' &&
      agentName(v.name, v.namespace) === 'spawn_agent');
}

export function inspect(body, api = Array.isArray(body.messages) ? 'chat' : 'responses') {
  const messages = api === 'chat' ? body.messages : body.input;
  const render = value => [value].flat().map(t => typeof t === 'string' ? t : t?.text ?? '').join('\n');
  const developer = m => ['system', 'developer'].includes(m.role);
  const instructions = [render(body.instructions), ...messages.filter(developer).map(m => render(m.content))];
  // Commentary and tool outputs can follow the active snapshot. Only a new
  // user turn retires it. Pi replaces the single system message in place.
  const user = messages.findLastIndex((m,i) => m.role === 'user' && !notification(m,i,messages));
  const boundary = api === 'chat' ? -1 :
    messages.findLastIndex((m, i) => m.role === 'assistant' && i < user);
  const turn = boundary < 0 ? instructions :
    messages.slice(boundary + 1).filter(developer).map(m => render(m.content));
  const context = instructions.join('\n');
  // Qualify nested Codex tools like their flat wire equivalents. Another
  // service may expose a tool with the same short name.
  const nameOf = t => t.name ?? t.function?.name;
  const tools = (body.tools ?? []).flatMap(t => [
    nameOf(t), ...(t.tools ?? []).map(child => nameOf(t) + '__' + nameOf(child)),
  ]);
  const role = signature.find(([, s]) => context.includes(s))?.[0] ?? 'main';
  const effort = api === 'chat' ? body.reasoning_effort : body.reasoning?.effort;
  return {
    role,
    ...exposure(body, api, instructions, turn),
    // A single leaked entry contaminates a clean host. The enabled arm also
    // needs the actual task tool, even when Codex groups tools in a namespace.
    workflow: tools.some(name => /^(?:mcp__nonllis(?:__|$)|nonllis_)/.test(name)),
    taskEntry: tools.includes('nonllis_task') || (api === 'responses' && tools.includes('mcp__nonllis__nonllis_task')),
    agents: tools.some(name =>
      /^(?:multi_agent_v1(?:__.*)?|(?:spawn|wait|close|resume|interrupt)_agent|send_input|list_agent_models|acp_delegate(?:_.*)?|subagent_models)$/.test(name)),
    agentEntry: api === 'chat' ? tools.includes('acp_delegate') :
      tools.some(name => /^(?:multi_agent_v1__)?spawn_agent$/.test(name)),
    guidance: context.includes('主会话调度'),
    effort: ['low', 'high'].includes(effort) ? effort : null,
  };
}
// Pi resumes an existing transcript under a new runId. Its first request already
// contains prior tool results, so the transcript shape is not a launch signal.
export function piRuns(dispatch) {
  const calls = new Map(),
    runs = new Map(),
    provisional = [];
  function launched(role) {
    dispatch.roles.push(roleNames.includes(role) ? role : 'unknown');
    dispatch.started++;
  }
  return (e) => {
    if (e.type === 'child_request') {
      const role = piRole(e.role);
      // A sync tool returns its runId only on completion. Match the delegated
      // task in memory, never persist it. Identical pending calls prove only
      // one launch until distinct runIds arrive, in either completion order.
      const candidates = [...calls.entries()]
        .filter(([, c]) => c.sync && c.role === role && (e.task === undefined || c.task === e.task))
        .map(([id]) => id);
      if (!candidates.length || provisional.some((ids) => candidates.some((id) => ids.has(id)))) return;
      provisional.push(new Set(candidates));
      launched(role);
      return;
    }
    if (e.toolName !== 'acp_delegate') return;
    const id = e.toolCallId;
    if (e.type === 'tool_execution_start') {
      const previous = runs.get(e.args?.resumeFrom);
      calls.set(id, {
        role: piRole(e.args?.agent) ?? previous?.role,
        task: (typeof e.args?.task === 'string' && e.args.task.trim()) || previous?.task,
        sync: e.args?.async === false,
      });
      return;
    }
    if (e.type !== 'tool_execution_end') return;
    const args = calls.get(id);
    calls.delete(id);
    const d = e.result?.details;
    if (!d?.runId || runs.has(d.runId) || e.isError) return;
    const role = piRole(d.agent) ?? args?.role;
    runs.set(d.runId, { role, task: args?.task });
    const linked = provisional.findIndex((ids) => ids.has(id));
    if (linked >= 0) provisional.splice(linked, 1);
    else launched(role);
  };
}

function observePiChild(messages, role, onTool) {
  const content = messages.findLast((m) => m.role === 'user')?.content;
  const text = Array.isArray(content) ? content.map((part) => part.text ?? '').join('') : content;
  const marker = '</acp-delegate-task>';
  const end = typeof text === 'string' ? text.indexOf(marker) : -1;
  if (end < 0 || !text.slice(0, end).includes('直接作为结果返回给主会话')) return;
  onTool({ type: 'child_request', role, task: text.slice(end + marker.length).trim() });
}
// Inspect response calls in memory. Only fixed action names and counts leave the observer.
// Pi streams arguments in fragments. Codex sends the completed call in output_item.done.
export function collectCall(calls, packet) {
  if (packet.type === 'response.output_item.done' && packet.item.type === 'function_call') {
    const { call_id: id, name, arguments: args } = packet.item;
    // Duplicate stream events refer to the same output item. Distinct items
    // reusing a call ID are separate attempts with ambiguous results.
    const itemId = packet.item.id;
    const index = packet.output_index;
    const key = Number.isSafeInteger(index) ? index : itemId || id;
    calls.set(key, { id, name, args, itemId, index, namespace: packet.item.namespace });
  }
  for (const part of packet.choices?.[0]?.delta?.tool_calls ?? []) {
    const call = calls.get(part.index) ?? { args: '', index: part.index };
    if (!call.id && part.id) call.id = part.id;
    if (!call.name && part.function?.name) call.name = part.function.name;
    call.args += part.function?.arguments ?? '';
    calls.set(part.index, call);
  }
}

export function observeActions(state, calls) {
  // Stream completion order can differ from the model's tool order.
  const ordered = [...calls.values()].sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity));
  const ids = new Set(), ambiguous = new Set();
  for (const { id } of ordered) {
    if (ids.has(id)) ambiguous.add(id);
    ids.add(id);
  }
  state.reviewer?.emitted(state.phase, ordered, ambiguous);
  state.project?.emitted(state.phase, ordered, ambiguous);
  for (const { id, name, args, itemId, namespace } of ordered) {
    const agent = agentName(name, namespace);
    if (agent === 'spawn_agent' || agent === 'acp_delegate') {
      state.dispatch.attempted++;
      if (state.policy && ['00','core','10'].includes(state.group)) state.policy.disallowedRequests++;
      if (state.policy && state.group === 'review') {
        let data;
        try { data = JSON.parse(args); } catch { /* A malformed dispatch still counts. */ }
        const reviewer = freshReviewer(agent === 'acp_delegate', data);
        if (!reviewer || state.task === 'trace' || state.phase !== 'execute')
          state.policy.disallowedRequests++;
      }
    }
    if (state.policy && ['00','core','10','review'].includes(state.group) &&
        (agent === 'send_input' || agent === 'resume_agent'))
      state.policy.disallowedRequests++;
    if (namespace && namespace !== 'mcp__nonllis') continue;
    const tool = name?.replace(/^mcp__nonllis__/, '');
    if (state.group === 'core' && tool?.startsWith('nonllis_')) {
      let action;
      try { action = JSON.parse(args).action; } catch { /* Not a valid query. */ }
      if (!queryOnly(tool, action)) state.policy.nonQueryRequests++;
      if (id && !ambiguous.has(id) && tool === 'nonllis_task' && action === 'status')
        state.pendingStatus = id;
    }
    if (!/^nonllis_(task|journal|init)$/.test(tool)) continue;
    let action;
    if (tool === 'nonllis_task') {
      try {
        action = JSON.parse(args).action;
      } catch { /* Malformed arguments are still a tool request. */ }
    }
    state.actions.push(action === 'close' || action === 'archive' ? tool + ':' + action : tool);
    if (action === 'close') recordClose(state, id, itemId, ambiguous.has(id));
  }
}

// The relay hands the host a complete stream. Checkpoint metering earlier so a
// transport failure after a usage packet does not discard the known portion.
async function collectStream(source, job, event, state, calls) {
  let tail = '', completed = false;
  const parts = [];
  const reviewer = event.role === 'reviewer' ? reviewerText(event.api) : null;
  function consume(line) {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (data === '[DONE]') {
      if (event.api === 'chat') completed = true;
      return;
    }
    const packet = JSON.parse(data);
    const output = packet.response ?? packet;
    if (job.kind === 'live') event.backend = observeBackend(event.backend, output.model, job.model);
    else if (output.model && output.model !== job.model) throw Error('response-model');
    if (event.api === 'responses' && packet.type === 'response.completed') completed = true;
    if (output.usage != null) {
      event.usage = cumulativeUsage(event.usage, output.usage, event.api);
      if (job.kind === 'live') state.progress?.();
    }
    collectCall(calls, packet);
    reviewer?.consume(packet);
  }
  try {
    for await (const chunk of source) {
      parts.push(chunk);
      const lines = (tail + chunk).split('\n');
      tail = lines.pop();
      for (const line of lines) consume(line);
    }
    if (tail) consume(tail);
    if (!completed) throw Error('incomplete-stream');
    if (reviewer && !calls.size) state.reviewer.reply(event.phase, reviewer.result());
    event.partial = false;
    return parts.join('');
  } catch (error) {
    if (job.kind === 'offline') throw error;
    throw Error('incomplete-stream');
  }
}

export async function provider(socket, job, signal, revision) {
  if (job.kind !== 'offline' && job.kind !== 'live') throw Error('Invalid provider mode');
  if (job.kind === 'live' && (job.model !== liveRoute.model || job.effort !== liveRoute.effort ||
      !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(job.endpoint)))
    throw Error('Invalid live route');
  const events = [],
    dispatch = { attempted: 0, started: 0, failed: 0, roles: [] };
  const state = { events, dispatch, phase: 'execute', actions: [], observed: null, fault: null,
    group: job.group, task: job.task, policy: { disallowedRequests: 0, disallowedChildRequests: 0,
      nonQueryRequests: 0, statusReceipt: null } };
  state.pendingClose = new Map();
  state.closeAttempts = [];
  state.reviewer = reviewObserver(job.host, revision);
  state.project = projectObserver(job.host,revision);
  const observeDispatch = piRuns(dispatch);
  state.onTool = event => {
    observeDispatch(event);
    observePiClose(state, event);
    state.reviewer.observePi(event);
    state.project.pi(event);
  };
  const abort = new AbortController();
  const active = AbortSignal.any([signal, abort.signal]);
  const server = createServer(async (req, res) => {
    try {
      const api = job.host === 'pi' ? 'chat' : 'responses';
      const path = api === 'chat' ? '/v1/chat/completions' : '/v1/responses';
      if (req.method !== 'POST' || req.url !== path) throw Error('unsupported-route');
      let buf = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        buf += chunk;
        if (buf.length > 8e6) throw Error('request-size');
      }
      const body = JSON.parse(buf);
      if (body.model !== job.model) throw Error('wrong-model');
      const obs = inspect(body, api);
      const child = obs.role !== 'main';
      if (child && job.group === 'review' &&
          (obs.role !== 'reviewer' || job.task === 'trace' || state.phase !== 'execute'))
        state.policy.disallowedChildRequests++;
      if (!child && job.kind === 'offline' && state.pendingStatus) {
        const outputs = (body.messages ?? body.input).filter(m =>
          (m.type === 'function_call_output' && m.call_id === state.pendingStatus) ||
          (m.role === 'tool' && m.tool_call_id === state.pendingStatus));
        state.policy.statusReceipt = outputs.length === 1 && json(outputs[0].output ?? outputs[0].content ?? '').includes('checkouts:');
        state.pendingStatus = null;
      }
      if (!child) observeCloseResults(state, body.messages ?? body.input);
      if (!child && api === 'responses') state.reviewer.observeCodex(body.input);
      if (!child && api === 'responses') state.project.codex(body.input);
      if (job.debug) console.error(job.host, job.group, { ...obs, effort: obs.effort ?? 'invalid-effort' });
      if (!state.observed) state.observed = obs;
      // Native Codex threads can inherit an enabled MCP namespace. Pi child
      // sessions must never expose any of the parent's workflow tools.
      if (child && !isolatedChild(job, obs))
        throw Error('child-leak');
      if (!child && !matchesGroup(job, obs)) throw Error('arm-mismatch');
      const effort = job.effort ?? 'low';
      if (obs.effort !== effort ||
          (body.reasoning_effort !== undefined && body.reasoning_effort !== effort) ||
          (body.reasoning?.effort !== undefined && body.reasoning.effort !== effort))
        throw Error('wrong-effort');
      if (events.length >= job.limit) throw Error('request-limit');
      const event = {
        api,
        id: randomUUID(),
        role: obs.role,
        phase: state.phase,
        usage: null,
        ...(job.kind === 'live' ? { backend: 'missing', partial: true } : {}),
        bytes: payloadBytes(body),
      };
      events.push(event);
      if (api === 'chat' && child) observePiChild(body.messages, obs.role, state.onTool);
      if (
        api === 'responses' &&
        child &&
        !(body.messages ?? body.input).some(
          (m) => m.role === 'assistant' || m.role === 'tool' || m.type === 'function_call_output',
        )
      ) {
        dispatch.roles.push(obs.role);
        dispatch.started++;
      }
      state.progress?.();
      let source;
      if (job.kind === 'offline') {
        if (!child && dispatch.attempted && !dispatch.started) {
          // Keep the parent alive while the native host starts the child.
          for (let i = 0; i < 100 && !dispatch.started; i++) await new Promise((r) => setTimeout(r, 50));
        }
        const role = offlineRole(job);
        const spawn = !child && !dispatch.attempted && (role !== 'reviewer' || state.phase === 'execute') && role;
        const status = job.group === 'core' && events.length === 1;
        source = [scenario(api, spawn, state.phase === 'plan' ? 'READY' : 'OK', status)];
      } else if (job.kind === 'live') {
        const upstream = await fetch(job.endpoint + path, {
          method: 'POST',
          signal: active,
          redirect: 'error',
          headers: {
            'content-type': 'application/json',
            ...(process.env.BENCH_KEY ? { authorization: 'Bearer ' + process.env.BENCH_KEY } : {}),
          },
          body: json(body),
        });
        if (!upstream.ok) throw Error('upstream-' + upstream.status);
        source = upstream.body?.pipeThrough(new TextDecoderStream());
      } else throw Error('Invalid provider mode');
      const calls = new Map();
      const raw = await collectStream(source, job, event, state, calls);
      if (!child) observeActions(state, calls);
      else state.project.emitted(event.phase, calls.values(), new Set(), true);
      state.progress?.();
      if (job.debug) console.error('tool count', calls.size);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(raw);
    } catch (e) {
      state.fault ??=
        /^(unsupported-route|wrong-model|child-leak|arm-mismatch|wrong-effort|request-limit|upstream-\d+|response-model|incomplete-stream)$/.test(
          e.message,
        )
          ? e.message
          : 'provider-error';
      if (job.debug) console.error(state.fault);
      res.writeHead(400);
      res.end('benchmark request rejected');
    }
  });
  server.listen(socket);
  await once(server, 'listening');
  state.close = () => {
    abort.abort();
    server.closeAllConnections();
    server.close();
    dispatch.failed = Math.max(0, dispatch.attempted - dispatch.started);
  };
  return state;
}
