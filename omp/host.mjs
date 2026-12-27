import { readProjectModels } from '../delegate/models.mjs';
import { guidance, visibleRoster } from './delegate.mjs';
import { installFinish } from './finish.mjs';
import { entries, expand } from './entries.mjs';
import { fileURLToPath } from 'node:url';
import { Value } from 'typebox/value';
import { bind, diagnostics, executor, identity, settings, verifyInit, verifyStart } from './session.ts';
import { coreNotice } from '../extensions/nonllis/capabilities.ts';
import { coreTools, executeTool, toolDefinitions } from '../extensions/nonllis/tools.ts';
import { renderStartup, renderState } from '../extensions/nonllis/runtime.ts';
import { modeNotice } from '../delegate/toggle.ts';
import { taskGuide } from '../delegate/guides.mjs';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const result = (text, isError = false) => ({ content: [{ type: 'text', text }], details: {}, isError });
const pending = 'Use /nonllis-finish for verified review and selective eval commits. Never bypass pending review or close.';

function strict(schema) {
  if (schema && typeof schema === 'object') {
    if (schema.type === 'object') schema.additionalProperties = false;
    for (const child of Object.values(schema)) strict(child);
  }
  return schema;
}

function definitions(binding) {
  if (!binding) return [];
  if (binding.repair) {
    const line = toolDefinitions.find(tool => tool.name === 'nonllis_line');
    const inputSchema = strict(JSON.parse(JSON.stringify(line.inputSchema)));
    inputSchema.properties.action.enum = binding.capabilities.workflow === 'on' ? ['list', 'use', 'clear'] : ['list'];
    return [{ ...line, inputSchema, description: binding.repair }];
  }
  if (binding.capabilities.workflow !== 'on') {
    return binding.ws ? Object.entries(coreTools).map(([name, tool]) => ({ name, ...tool })) : [];
  }
  return toolDefinitions.filter(tool => binding.ws || tool.name === 'nonllis_init').map(tool => {
    const inputSchema = strict(JSON.parse(JSON.stringify(tool.inputSchema)));
    let description = tool.description;
    if (tool.name === 'nonllis_init') description = 'Explicitly initialize nonllis here. Available immediately.';
    if (tool.name === 'nonllis_task') {
      description = 'Create, inspect or start approved tasks. ' + pending;
      const fields = inputSchema.properties;
      fields.action.enum = fields.action.enum.filter(action => action !== 'archive');
      delete fields.review;
    }
    return { ...tool, description, inputSchema };
  });
}

// The CLI can inspect these sections without a live tool registry or session writes.
export async function ompContext(binding, ctx, root, { source, onRule, prompt, onGuide } = {}) {
  const { ws, exec, capabilities: caps } = binding;
  let text = coreNotice(caps);
  if (binding.repair) {
    text = [text, binding.repair, await diagnostics(ctx, exec, onRule)].filter(Boolean).join('\n');
  } else if (ws) {
    const startup = await renderStartup(ws, exec, root, caps);
    const guide = taskGuide(prompt, caps, onGuide);
    const state = await renderState(ws, exec, root, { capabilities: caps, source, onReady: guide.onReady });
    text = ['Current omp nonllis state. Supersedes prior snapshots.', startup, state,
      text || (caps.delegation === 'on' ? guidance : modeNotice(caps.delegation, 'nonllis_reviewer')), caps.workflow === 'on' ? pending : ''].filter(Boolean).join('\n');
    const suggestion = ctx.agent?.kind === 'main' ? guide.render(startup) : '';
    if (suggestion) text += '\n' + suggestion;
  }
  return text;
}

export function install(api, home, env = process.env, native) {
  const initial = settings(home, env);
  let turn;
  let blocked = initial.workflow !== 'on';
  let registered = false;
  let exposed = '';
  function capabilities() {
    const current = settings(home, env);
    blocked ||= current.workflow !== 'on' || initial.delegation !== current.delegation;
    if (blocked && current.workflow === 'on') current.workflow = { warning: 'Settings changed. Restart omp.' };
    return current;
  }
  const resolve = (ctx, signal) => bind(ctx, executor(api, identity(ctx).cwd, signal), capabilities());

  const close = installFinish(api, native, packageRoot, async ctx => {
    const binding = await resolve(ctx);
    if (!turn || binding.stamp !== turn.stamp) throw Error('Stale workflow turn');
    if (binding.ws) {
      binding.models = projectModels(binding);
      if (turn.models !== binding.models) throw Error('Changed .nonllis/agents.json. Refresh the turn.');
    }
    return binding;
  }, refresh, () => turn);

  async function execute(name, params, signal, ctx) {
    try {
      const expected = turn;
      const binding = await resolve(ctx, signal);
      const tool = definitions(binding).find(t => t.name === name);
      if (!tool || !Value.Check(tool.inputSchema, params)) throw new Error('Unavailable action or invalid arguments');
      if (name === 'nonllis_task' && params.action === 'start') {
        await verifyStart(binding, params.name);
        if ((await resolve(ctx, signal)).stamp !== binding.stamp) throw new Error('Task binding changed');
      }
      const live = identity(ctx);
      if (binding.key !== live.key || binding.cwd !== live.cwd ||
          !expected || expected !== turn || expected.stamp !== binding.stamp ||
          JSON.stringify(binding.capabilities) !== JSON.stringify(capabilities())) {
        throw new Error('Workspace or settings changed. Refresh the turn.');
      }
      if (name === 'nonllis_init' && binding.ws && binding.cwd !== binding.ws.checkoutRoot) {
        throw new Error('Initialize only at the project root');
      }
      if (name === 'nonllis_init') verifyInit(binding.cwd, binding.key, params);
      signal?.throwIfAborted();
      const output = name === 'nonllis_task' && params.action === 'close'
        ? await close(ctx, binding, params, signal)
        : await executeTool(name, params, {
        ...binding, signal, packageRoot, startView: { delegation: binding.capabilities.delegation, skillPrefix: '/' },
      });
      if (!output.ok) return result(output.error, true);
      const text = name === 'nonllis_init' ? output.text.replace(/The extension activates.*$/m, 'Active now.') : output.text;
      return result(text);
    } catch (error) { return result(String(error), true); }
  }

  async function expose(binding) {
    const tools = definitions(binding);
    const key = JSON.stringify(tools);
    if (key === exposed) return;
    const active = api.getActiveTools().filter(name => !toolDefinitions.some(t => t.name === name));
    for (const { name, description, inputSchema } of tools) {
      api.registerTool({ name, label: name, description, loadMode: 'essential', parameters: inputSchema,
        execute: (_id, params, signal, _update, ctx) => execute(name, params, signal, ctx) });
    }
    await api.setActiveTools([...active, ...tools.map(t => t.name)]);
    exposed = key;
  }

  function commands() {
    if (registered) return;
    for (const key of entries) {
      api.registerCommand('nonllis-' + key, {
        description: 'nonllis ' + key,
        async handler(args, ctx) {
          if (ctx.agent?.kind !== 'main') return;
          const binding = await resolve(ctx);
          const notice = coreNotice(capabilities()) || binding.repair;
          await api.sendUserMessage(notice || expand(packageRoot, key, args, binding.capabilities.delegation));
        },
      });
    }
    registered = true;
  }

  function projectModels(binding) {
    try { return JSON.stringify(readProjectModels(binding.ws.checkoutRoot, 'omp')); }
    catch (error) { return String(error); }
  }

  async function refresh(ctx, prompt) {
    turn = undefined;
    try {
      if (ctx.agent?.kind !== 'main') {
        await expose(null);
        return '';
      }
      const binding = await resolve(ctx);
      commands();
      const { ws } = binding;
      await expose(binding);
      const text = await ompContext(binding, ctx, packageRoot, { prompt });
      if (ws) binding.models = projectModels(binding);
      turn = binding;
      return text;
    } catch (error) {
      await expose(null);
      const rules = await diagnostics(ctx, executor(api, ctx.cwd)).catch(() => 'Cannot verify project rules.');
      return [coreNotice(capabilities()), '[nonllis-warning] ' + error, rules].filter(Boolean).join('\n');
    }
  }

  for (const event of ['session_start', 'session_switch', 'session_compact', 'session_branch']) {
    api.on(event, async (_, ctx) => { await refresh(ctx); });
  }
  api.on('before_agent_start', async (event, ctx) => {
    const text = await refresh(ctx, event.prompt);
    if (!text) return;
    const prompt = event.systemPrompt;
    return { systemPrompt: Array.isArray(prompt) ? [...prompt, text] : prompt + '\n' + text };
  });
  api.on('before_provider_request', ({ payload }, ctx) => {
    if (ctx.agent?.kind !== 'main') return;
    const caps = capabilities();
    return visibleRoster(payload, caps.workflow === 'on' && turn?.ws && !turn.repair ? caps.delegation : 'off');
  });
  api.on('tool_result', async (event, ctx) => {
    if (!toolDefinitions.some(t => t.name === event.toolName) || event.isError) return;
    const additionalContext = await refresh(ctx);
    if (additionalContext) return { additionalContext };
  });
}
