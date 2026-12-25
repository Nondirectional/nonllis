import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.env.NONLLIS_PROBE_ROOT;
const node = process.env.NONLLIS_PROBE_NODE;
if (!root || !node) throw new Error('The nonllis probe requires an isolated fixture');
const tag = value => `[nonllis-probe:${value}]`;
const traceFile = join(root, 'events.jsonl');
const state = cwd => existsSync(join(cwd, 'probe-initialized')) ? 'initialized' : 'empty';
const result = (text, details = {}) => ({ content: [{ type: 'text', text }], details });
const trace = (event, ctx, details = {}) => appendFileSync(traceFile, `${JSON.stringify({
  event, cwd: ctx.cwd, session: ctx.sessionManager.getSessionId(), kind: ctx.agent.kind,
  agentName: ctx.agent.name, depth: ctx.agent.depth, parentId: ctx.agent.parentId, ...details,
})}\n`);

export default function probe(pi) {
  for (const event of ['session_start', 'session_switch', 'session_branch', 'session_compact', 'session_shutdown']) {
    pi.on(event, async (input, ctx) => {
      if (event === 'session_start' && ctx.agent.kind === 'sub' && existsSync(join(ctx.cwd, 'restrict-probe-reviewer'))) {
        await pi.setActiveTools(pi.getActiveTools().filter(name => name === 'read'));
      }
      trace(event, ctx, { reason: input.reason });
    });
  }
  pi.on('before_agent_start', (event, ctx) => {
    trace('before_agent_start', ctx, { reason: event.reason, skill: event.prompt.includes('PROBE_SKILL_BODY') });
    if (ctx.agent.kind !== 'main') return;
    const text = tag(`${state(ctx.cwd)}:${ctx.sessionManager.getSessionId()}`);
    const systemPrompt = event.systemPrompt;
    if (Array.isArray(systemPrompt)) return { systemPrompt: [...systemPrompt, text] };
    if (typeof systemPrompt === 'string') return { systemPrompt: `${systemPrompt}\n${text}` };
    throw new Error('Unsupported before_agent_start system prompt shape');
  });
  pi.on('before_subagent_spawn', (event, ctx) => {
    trace('before_subagent_spawn', ctx, { fields: Object.keys(event).sort(), agent: event.agent,
      invocation: event.invocationKind, itemIndex: event.itemIndex, parentToolCallId: event.parentToolCallId });
    if (existsSync(join(ctx.cwd, 'deny-probe-reviewer'))) return { block: true, reason: 'Fixture denied spawn' };
    if (existsSync(join(ctx.cwd, 'pause-probe-reviewer'))) {
      return new Promise(resolve => setTimeout(resolve, 4000).unref());
    }
  });
  pi.on('tool_result', (event, ctx) => {
    if (!['probe_action', 'probe_ready', 'task', 'eval'].includes(event.toolName)) return;
    trace('tool_result', ctx, { tool: event.toolName, isError: event.isError });
    if (event.toolName !== 'probe_action' || ctx.agent.kind !== 'main' || state(ctx.cwd) !== 'initialized') return;
    pi.registerTool({
      name: 'probe_ready', label: 'Probe ready', description: 'Check the initialized test fixture.',
      loadMode: 'essential',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      async execute(_id, _args, _signal, _update, toolCtx) {
        return result(tag(`ready:${state(toolCtx.cwd)}`));
      },
    });
    return { additionalContext: tag(`live:${state(ctx.cwd)}`) };
  });
  pi.registerTool({
    name: 'probe_action', label: 'Nonllis contract probe', description: 'Make a deterministic test observation.',
    loadMode: 'essential',
    parameters: { type: 'object', properties: { operation: { type: 'string',
      enum: ['git', 'timeout', 'signal', 'init', 'archive'] } }, required: ['operation'], additionalProperties: false },
    async execute(_id, { operation }, signal, _update, ctx) {
      trace('execute', ctx, { operation });
      if (ctx.agent.kind !== 'main') return { ...result('Fixture: subagent cannot write'), isError: true };
      if (operation === 'git') {
        const branch = await pi.exec('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: join(root, 'member'), timeout: 1000, signal });
        return result(tag(`member:${branch.stdout.trim()}:${branch.code}`));
      }
      if (operation === 'timeout' || operation === 'signal') {
        const started = Date.now();
        const entry = join(root, `exec-${operation}-started`);
        const job = pi.exec(node, ['-e', 'require("node:fs").writeFileSync(process.argv[1], "started"); setTimeout(() => console.log("finished-alive"), 4000)', entry], {
          cwd: ctx.cwd, timeout: operation === 'timeout' ? 500 : 6000, signal,
        });
        try {
          const output = await job;
          trace('exec_finished', ctx, { operation, elapsed: Date.now() - started, aborted: signal?.aborted,
            started: existsSync(entry), killed: output.killed, code: output.code, finished: output.stdout.includes('finished-alive') });
          return result(tag(`exec:${operation}:${output.code}`));
        } catch (error) {
          trace('exec_finished', ctx, { operation, elapsed: Date.now() - started, aborted: signal?.aborted,
            started: existsSync(entry), failed: true, error: String(error).slice(0, 160) });
          return result(tag(`exec:${operation}:rejected`));
        }
      }
      if (operation === 'init') {
        writeFileSync(join(ctx.cwd, 'probe-initialized'), 'fixture only\n');
        return result(tag('init-written'));
      }
      if (operation === 'archive') {
        renameSync(join(ctx.cwd, 'active.txt'), join(ctx.cwd, 'archive.txt'));
        appendFileSync(join(ctx.cwd, 'journal.txt'), readFileSync(join(ctx.cwd, 'archive.txt'), 'utf8'));
        return result(tag('archive-written'));
      }
      throw new Error(`Unknown fixture action: ${operation}`);
    },
  });
}
