import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';


export const role = 'nonllis_reviewer';
const prefix = 'DONE PASS\n';
const protocol = '仅在验收通过时输出 DONE PASS，换行后写明确通过的结论与核验依据。否则输出 BLOCKED 和原因。';

export function reviewer(root) {
  const read = file => readFileSync(join(root, 'agents', file), 'utf8').trim();
  const body = [read('_shared/subagent-conduct.md'), read('reviewer.md').replace(/^---\n[\s\S]*?\n---\n/, '').trim(), protocol].join('\n\n');
  const file = ['---', 'name: ' + role, 'description: 独立核对 nonllis 候选补丁和验证证据。',
    'tools: [read]', 'mcp: none', 'blocking: true', 'memory: false', '---', body, ''].join('\n');
  return { body, file };
}

function managed(home, root, cwd, definition) {
  const path = join(home, 'agents', role + '.md');
  if (!lstatSync(join(home, 'agents')).isDirectory() || !lstatSync(path).isFile()) throw Error('Unsafe role path');
  if (lstatSync(path).nlink !== 1 || readFileSync(path, 'utf8') !== definition.file) throw Error('Unverified reviewer definition');
  for (const base of new Set([root, cwd])) {
    if (lstatSync(join(base, '.omp/agents', role + '.md'), { throwIfNoEntry: false })) throw Error('Project shadows reviewer');
  }
}

const validId = id => typeof id === 'string' && id.length > 0 && id.trim() === id;

export function verdict(run, event) {
  const results = event.details?.results;
  const result = results?.[0];
  if (event.isError || results?.length !== 1 || !run?.ended || run.invalid || !run.requests ||
      !validId(run.session) || !validId(run.agent) || !validId(result?.id) ||
      result.agent !== role || result.agentSource !== 'user' || result.id !== run.agent ||
      result.exitCode !== 0 || result.aborted || result.error || result.truncated !== false ||
      result.output !== run.final || !run.final?.startsWith(prefix) || !run.final.slice(prefix.length).trim()) {
    throw Error('Independent review pending. Verify source, isolation and complete final result.');
  }
  return { kind: 'independent', source: 'omp/' + run.session, outcome: 'passed', conclusion: run.final.slice(prefix.length).trim() };
}

// The native spawn hook only knows a name. Correlate the child with the host's
// terminal task result, which carries the effective source and registry ID.
const runs = new Map();

export function builtin(api, name) {
  const tools = api.getAllTools().filter(t => t.name === name);
  const source = tools[0]?.sourceInfo;
  return tools.length === 1 && source?.source === 'builtin' && source.path === '<builtin:' + name + '>' && !tools[0].mcpServerName;
}

export function installReviewer(api, home, packageRoot) {
  const definition = reviewer(packageRoot);
  const children = new Map();
  const isChild = ctx => ctx.agent?.kind === 'sub' && ctx.agent.name === role;
  const child = ctx => children.get(ctx.sessionManager.getSessionId());
  let pending;
  const deny = { block: true, reason: 'Unverified nonllis reviewer' };
  api.on('before_subagent_spawn', (event, ctx) => {
    if (isChild(ctx)) return deny;
    if (event.agent !== role) return;
    if (!pending || pending.call !== event.parentToolCallId || pending.spawned ||
        event.invocationKind !== 'task' || event.itemIndex !== 0 || ctx.agent.kind !== 'main' ||
        ctx.sessionManager.getSessionId() !== pending.main) return deny;
    pending.spawned = true;
  });
  api.on('session_start', async (_, ctx) => {
    if (!isChild(ctx)) return;
    await api.setActiveTools(api.getActiveTools().filter(name => name === 'read'));
  });
  api.on('before_agent_start', (event, ctx) => {
    if (!isChild(ctx)) return;
    const prompt = [event.systemPrompt].flat().join('\n');
    const matches = [...runs.values()].filter(r => r.spawned && prompt.includes(r.ticket));
    const run = matches[0];
    const session = ctx.sessionManager.getSessionId();
    if (matches.length !== 1 || run.session || !validId(session) || !validId(ctx.agent.id) || session === run.main || ctx.agent.depth !== 1 ||
        ctx.agent.parentId !== run.parent || !prompt.includes('⁂ Role\n' + definition.body + '\n\n⁂ Context\n' + run.ticket)) {
      if (run) run.invalid = true;
      return { systemPrompt: ['Unverified role. Stop.'] };
    }
    run.session = session;
    run.agent = ctx.agent.id;
    children.set(session, run);
    return { systemPrompt: [definition.body, run.brief] };
  });
  api.on('before_provider_request', ({ payload }, ctx) => {
    if (!isChild(ctx)) return;
    const run = child(ctx);
    const allowed = payload.tools?.filter?.(t => t.type === 'function' && t.function?.name === 'read');
    if (!run || run.invalid || !builtin(api, 'read') || !Array.isArray(payload.messages) || allowed?.length !== 1 ||
        !payload.messages.some(m => m.role === 'system' && JSON.stringify(m).includes(run.ticket))) {
      if (run) run.invalid = true;
      ctx.abort();
      return { ...payload, messages: [], tools: [] };
    }
    run.requests++;
    return { ...payload, tools: allowed };
  });
  api.on('tool_call', (event, ctx) => {
    if (!isChild(ctx)) return;
    const run = child(ctx);
    if (run && !run.invalid && event.toolName === 'read' && builtin(api, 'read') && typeof event.input.path === 'string') {
      const path = resolve(ctx.cwd, event.input.path);
      try {
        if (event.input.path === path && run.files.includes(path) && realpathSync(path) === path && lstatSync(path).isFile()) return;
      } catch { /* not an approved regular file */ }
    }
    if (run) run.invalid = true;
    return deny;
  });
  // Unknown tools can be rejected before tool_call. A later positive reply
  // must not rehabilitate an attempt to escape the reviewed tool boundary.
  api.on('message_end', ({ message }, ctx) => {
    if (!isChild(ctx)) return;
    const run = child(ctx);
    if (run && ((message.role === 'toolResult' && message.isError) ||
        (message.role === 'assistant' && message.content.some(c => c.type === 'toolCall' && c.name !== 'read')))) {
      run.invalid = true;
    }
  });
  api.on('agent_end', (event, ctx) => {
    if (!isChild(ctx)) return;
    const run = child(ctx);
    if (!run) return;
    children.delete(run.session);
    const last = event.messages.at(-1);
    run.ended = true;
    if (last?.role === 'assistant' && last.stopReason === 'stop') {
      run.final = last.content.filter(c => c.type === 'text').map(c => c.text).join('').trim();
    }
  });
  function clear() {
    if (pending) {
      runs.delete(pending.ticket);
      pending.invalid = true;
      pending = undefined;
    }
  }
  return {
    clear,
    verify(ctx, root) { managed(home, root, ctx.cwd, definition); },
    begin(ctx, call, info) {
      clear();
      managed(home, info.root, ctx.cwd, definition);
      if (![call, ctx.agent.id, ctx.sessionManager.getSessionId()].every(validId)) throw Error('Missing reviewer parent identity');
      pending = { ...info, call, parent: ctx.agent.id, main: ctx.sessionManager.getSessionId(), requests: 0 };
      runs.set(info.ticket, pending);
      return { context: info.ticket, tasks: [{ agent: role, task: 'Review the supplied nonllis candidate.', solutionSpace: 'Read only.' }] };
    },
    end(ctx, event) {
      try {
        if (!pending || event.toolCallId !== pending.call || ctx.sessionManager.getSessionId() !== pending.main) throw Error('Wrong review session');
        managed(home, pending.root, ctx.cwd, definition);
        return verdict(pending, event);
      } finally { clear(); }
    },
  };
}
