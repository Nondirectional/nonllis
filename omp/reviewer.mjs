import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { allowedFile, verifyTargets } from './delegate.mjs';
import { conclusionProblem, evidenceText } from '../extensions/nonllis/close-evidence.ts';
import { preference, verifyModel } from './models.mjs';

export const role = 'nonllis_reviewer';
const prefix = 'DONE PASS\n';
async function managed(native, root, cwd, name) {
  const definition = native.roles[name];
  const path = join(root, 'agents', name + '.md');
  const actual = (await native.discoverAgents(cwd)).agents.find(agent => agent.name === name);
  if (actual?.source !== 'user' || !actual.filePath || !lstatSync(actual.filePath).isFile() || realpathSync(actual.filePath) !== realpathSync(path) ||
      !lstatSync(join(root, 'agents')).isDirectory() || !lstatSync(path).isFile() || lstatSync(path).nlink !== 1 ||
      readFileSync(path, 'utf8') !== definition.file || actual.systemPrompt !== definition.body) {
    throw Error('Shadowed or unverified packaged role ' + name);
  }
}

const validId = id => typeof id === 'string' && id.length > 0 && id.trim() === id;

// 未完成状态由共享校验拒绝。受管入口另要求首行只能出现一次 DONE 判定。
function extraStatus(text) {
  return evidenceText(text).split(/[\r\n\u2028\u2029]/).some(line => {
    const value = line.trim();
    return /^DONE(?=$|\s|[:：.,，。!?])/.test(value) ||
      /^done(?:$|\s+(?:PASS|FAIL)\b| *[:：.,，。!?–—]| +- )/i.test(value);
  });
}

export function verdict(run, event) {
  const results = event.details?.results;
  const result = results?.[0];
  if (event.isError || results?.length !== 1 || !run?.ended || run.invalid || !run.requests ||
      !validId(run.session) || !validId(run.agent) || !validId(result?.id) ||
      result.agent !== (run.name ?? role) || result.agentSource !== 'user' || result.id !== run.agent ||
      result.exitCode !== 0 || result.aborted || result.error || result.truncated !== false ||
      result.output !== run.final || !run.final ||
      ((!run.name || run.name === role) && (!run.final.startsWith(prefix) || !run.final.slice(prefix.length).trim()))) {
    throw Error('Unverified nonllis result. Verify source, isolation and complete final result.');
  }
  if (run.name && run.name !== role) return run.final;
  const conclusion = run.final.slice(prefix.length).trim();
  if (conclusionProblem(conclusion) || extraStatus(conclusion)) {
    throw Error('Incomplete or negative review. Verify again with a fresh preview and reviewer.');
  }
  return { kind: 'independent', source: 'omp/' + run.session, outcome: 'passed', conclusion };
}

// The native spawn hook only knows a name. Correlate the child with the host's
// terminal task result, which carries the effective source and registry ID.
const runs = new Map();

export function builtin(api, name) {
  const tools = api.getAllTools().filter(t => t.name === name);
  const source = tools[0]?.sourceInfo;
  return tools.length === 1 && source?.source === 'builtin' && source.path === '<builtin:' + name + '>' && !tools[0].mcpServerName;
}

export function installReviewer(api, native, packageRoot, resolve) {
  const known = name => Object.hasOwn(native?.roles ?? {}, name);
  const verify = (ctx, name = role) => managed(native, packageRoot, ctx.cwd, name);
  const children = new Map();
  const isChild = ctx => ctx.agent?.kind === 'sub' && known(ctx.agent.name);
  const child = ctx => children.get(ctx.sessionManager.getSessionId());
  let pending;
  const deny = { block: true, reason: 'Unverified nonllis role' };
  api.on('before_subagent_spawn', (event, ctx) => {
    if (isChild(ctx)) return deny;
    if (!known(event.agent)) return;
    if (!pending || pending.name !== event.agent || pending.call !== event.parentToolCallId || pending.spawned ||
        event.invocationKind !== 'task' || event.itemIndex !== 0 || ctx.agent.kind !== 'main' ||
        ctx.sessionManager.getSessionId() !== pending.main) return deny;
    pending.spawned = true;
    if (pending.pref.selector && (event.patterns.length !== 1 || event.patterns[0] !== pending.pref.selector)) {
      pending.invalid = true;
      return { block: true, reason: pending.pref.source + ' conflicts with omp routing' };
    }
  });
  api.on('session_start', async (_, ctx) => {
    if (!isChild(ctx)) return;
    await api.setActiveTools(api.getActiveTools().filter(name => native.roles[ctx.agent.name].tools.includes(name)));
  });
  api.on('before_agent_start', (event, ctx) => {
    if (!isChild(ctx)) return;
    const definition = native.roles[ctx.agent.name];
    const prompt = [event.systemPrompt].flat().join('\n');
    const matches = [...runs.values()].filter(r => r.spawned && (r.flat ? event.prompt : prompt)?.includes(r.ticket));
    const run = matches[0];
    const session = ctx.sessionManager.getSessionId();
    if (matches.length !== 1 || run.name !== ctx.agent.name || run.session || !validId(session) || !validId(ctx.agent.id) || session === run.main || ctx.agent.depth !== 1 ||
        ctx.agent.parentId !== run.parent || !prompt.includes('⁂ Role\n' + definition.body +
          (run.flat ? '' : '\n\n⁂ Context\n' + run.ticket))) {
      if (run) run.invalid = true;
      return { systemPrompt: ['Unverified role. Stop.'] };
    }
    run.session = session;
    run.agent = ctx.agent.id;
    children.set(session, run);
    return { systemPrompt: [definition.body, run.brief] };
  });
  api.on('before_provider_request', async ({ payload }, ctx) => {
    if (!isChild(ctx)) return;
    const run = child(ctx);
    try {
      if (!run || run.invalid) throw Error('Unverified nonllis child');
      await run.check();
      verifyModel(run.pref, ctx.model, api.getThinkingLevel(), payload);
      const allowed = payload.tools.filter(t => t.type === 'function' && run.tools.includes(t.function?.name));
      if (run.invalid || run.tools.some(name => !builtin(api, name) ||
          allowed.filter(t => t.function.name === name).length !== 1) ||
          !payload.messages.some(m => m.role === 'system' && JSON.stringify(m).includes(run.ticket))) {
        throw Error('Unverified child tools or context');
      }
      run.requests++;
      return { ...payload, tools: allowed };
    } catch (error) {
      if (run) { run.invalid = true; run.problem = String(error); }
      ctx.abort();
      return { ...payload, messages: [], tools: [] };
    }
  });
  api.on('tool_call', async (event, ctx) => {
    if (!isChild(ctx)) return;
    const run = child(ctx);
    try {
      await run.check();
      const path = event.input.path;
      const write = event.toolName === 'write';
      if (!run.invalid && run.requests && run.tools.includes(event.toolName) && builtin(api, event.toolName) &&
          (write ? run.write : run.files).includes(path) && allowedFile(path, write)) return;
    } catch { /* Unverified session or file. */ }
    if (run) run.invalid = true;
    return deny;
  });
  // Unknown tools can be rejected before tool_call. A later positive reply
  // must not rehabilitate an attempt to escape the reviewed tool boundary.
  api.on('message_end', ({ message }, ctx) => {
    if (!isChild(ctx)) return;
    const run = child(ctx);
    if (run && ((message.role === 'toolResult' && message.isError) ||
        (message.role === 'assistant' && message.content.some(c => c.type === 'toolCall' && !run.tools.includes(c.name))))) {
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
    verify,
    async begin(ctx, call, info, binding, flat) {
      clear();
      const name = info.name ?? role;
      const { key, tools } = native.roles[name];
      const pref = preference(info.root, key);
      if (![call, ctx.agent.id, ctx.sessionManager.getSessionId()].every(validId)) throw Error('Missing parent identity');
      const locations = [...new Set(info.files.map(dirname))].map(path => {
        const { dev, ino } = lstatSync(path);
        return { path, dev, ino };
      });
      const run = { ...info, name, flat, tools, pref, call, parent: ctx.agent.id, main: ctx.sessionManager.getSessionId(), requests: 0 };
      run.check = async () => {
        await verify(ctx, name);
        const live = await resolve(ctx);
        await verifyTargets(live, info.write);
        await info.checkScope?.(live);
        for (const { path, dev, ino } of locations) {
          const now = lstatSync(path);
          if (dev !== now.dev || ino !== now.ino) throw Error('Dispatch directory changed');
        }
        if (run.invalid || binding.stamp !== live.stamp || live.capabilities.workflow !== 'on' ||
            live.capabilities.delegation !== binding.capabilities.delegation ||
            JSON.stringify(preference(info.root, key)) !== JSON.stringify(pref)) throw Error('Changed dispatch binding or model preference');
      };
      await run.check();
      pending = run;
      runs.set(info.ticket, run);
      const item = { agent: name, task: 'Complete the supplied nonllis assignment.', solutionSpace: 'Follow the explicit file limits.',
        ...(pref.selector ? { model: pref.selector } : {}) };
      return flat ? { ...item, task: info.ticket } : { context: info.ticket, tasks: [item] };
    },
    async end(ctx, event) {
      try {
        const run = pending;
        if (!run || event.toolCallId !== run.call || ctx.sessionManager.getSessionId() !== run.main) throw Error('Wrong dispatch session');
        if (run.problem) throw Error(run.problem);
        if (!run.requests && run.pref.selector) throw Error(run.pref.source + ' rejected by omp. Check task.perCallModel and grants. ' +
          (event.content?.[0]?.text ?? ''));
        await run.check();
        return verdict(run, event);
      } finally { clear(); }
    },
  };
}
