import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { pi, root, write } from './box.mjs';
import { codexDispatch } from '../codex/guidance.ts';
import { roleNames } from '../delegate/models.mjs';
import { markerPath, disabledMarker, reviewMarkerPath, reviewMarker,
  workflowMarkerPath, workflowMarker } from '../delegate/toggle.ts';

const url = 'http://127.0.0.1:38471/v1';
const json = JSON.stringify;
function codex(box, { model, w, d, effort = 'low' }) {
  const {
    setup,
    home,
    cwd,
    env: { CODEX_HOME: dir },
  } = box;
  write(
    join(dir, 'config.toml'),
    `analytics.enabled = false
${d && !w ? 'developer_instructions = ' + json(codexDispatch) : ''}
check_for_update_on_startup = false
approval_policy = "never"
sandbox_mode = "danger-full-access"
projects.${json(cwd)}.trust_level = "trusted"
model_provider = "bench"
model = ${json(model)}
model_reasoning_effort = ${json(effort)}
agents.enabled = ${d}
model_context_window = 128000
[model_providers.bench]
name = "Benchmark"
base_url = "${url}"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
  );
  if (d) {
    write(
      join(dir, 'acp-delegate.json'),
      json(Object.fromEntries(roleNames.map((role) => [role, { model, model_reasoning_effort: effort }]))),
    );
    setup(process.execPath, join(root, 'codex/delegate/cli.mjs'), 'install');
  }
  if (w) {
    const market = join(home, 'market');
    cpSync(join(root, 'dist/codex'), market, { recursive: true });
    const config = join(market, 'plugins/nonllis/.mcp.json');
    const transport = JSON.parse(readFileSync(config, 'utf8'));
    transport.mcpServers.nonllis.default_tools_approval_mode = 'approve';
    writeFileSync(config, json(transport));
    setup('codex', 'plugin', 'marketplace', 'add', market);
    setup('codex', 'plugin', 'add', 'nonllis@nonllis-local');
  }
  return (msg, thread) => [
    'codex',
    'exec',
    ...(thread ? ['resume'] : ['-s', 'danger-full-access']),
    '--json',
    '--skip-git-repo-check',
    ...(w ? ['--dangerously-bypass-hook-trust'] : []),
    ...(thread ? [thread] : []),
    msg,
  ];
}
export function piArgs(box, { model, w, d, effort = 'low' }) {
  const dir = box.env.PI_CODING_AGENT_DIR;
  write(
    join(dir, 'models.json'),
    json({
      providers: {
        bench: {
          baseUrl: url,
          api: 'openai-completions',
          apiKey: 'fixture',
          models: [
            {
              id: model,
              reasoning: true,
              contextWindow: 128000,
              maxTokens: 8192,
              compat: { supportsUsageInStreaming: true, supportsReasoningEffort: true },
            },
          ],
        },
      },
    }),
  );
  write(join(dir, 'settings.json'), json({ retry: { enabled: false }, defaultThinkingLevel: effort }));
  if (d)
    for (const role of roleNames) {
      write(
        join(dir, 'agents', role + '.md'),
        `---
name: ${role}
description: ${role}
model: bench/${model}
thinking: ${effort}
---
<!-- nonllis:use-builtin -->
`,
      );
    }
  const args = [
    process.execPath,
    pi,
    '--mode',
    'rpc',
    '--no-session',
    '--model',
    'bench/' + model,
    '--thinking',
    effort,
    '-ne',
  ];
  if (w) args.push('-e', join(root, 'extensions/nonllis/index.ts'), '--skill', join(root, 'skills'));
  if (d) args.push('-e', join(root, 'extensions/delegate/index.ts'));
  return () => args;
}
export function prepare(box, job, files, task) {
  const { cwd, env, setup } = box;
  const git = (...args) => setup('git', ...args);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  for (const [path, data] of Object.entries(files)) write(join(cwd, path), data);
  const coreOnly = job.group === 'core';
  if (job.w || coreOnly) {
    setup(process.execPath, join(root, 'dist/cli.mjs'), 'init');
    const dir = job.host === 'pi' ? env.PI_CODING_AGENT_DIR : env.CODEX_HOME;
    if (!job.d) write(markerPath(dir), disabledMarker);
    if (coreOnly) write(workflowMarkerPath(dir), workflowMarker);
    if (job.group === 'review') write(reviewMarkerPath(dir), reviewMarker);
    if (job.w && task) {
      const dir = join(cwd, '.nonllis/tasks', ...(task.line ? ['lines',task.line] : []), task.name);
      write(
        join(dir, 'task.json'),
        json({
          name: task.name,
          ...(task.line && {line:task.line}),
          title: job.task,
          status: 'in_progress',
          created_at: '2026-01-01',
          completed_at: null,
          branch: 'main',
          parent: null,
          notes: '',
          tier: 'normal',
          tier_base: 'normal',
        }),
      );
      write(join(dir, 'prd.md'), task.prd);
      if (task.line) {
        // A legacy pointer predates the line field. The directory still
        // owns the task after the checkout loses its manifest.
        write(join(cwd,'.nonllis/RUNTIME/sessions/legacy.json'),json({
          task:task.name,checkout:'.',branch:'main',updated_at:'2026-01-01T00:00:00Z',
        }));
      }
    }
  }
  git('add', '.');
  git('commit', '-qm', 'fixture');
  const install = coreOnly ? { ...job, w: true } : job;
  return job.host === 'pi' ? piArgs(box, install) : codex(box, install);
}

// A Pi RPC session persists across approval turns. Codex resumes its own thread.
export function session(box, host, args, signal, debug = false, onTool) {
  let child, thread, finished, piId;
  // Match the session that actually ran the tool. Never export either the
  // thread ID or the derived file name with the result.
  function pointer() {
    if (host === 'codex' && typeof thread === 'string' && thread.trim())
      return '.nonllis/RUNTIME/sessions/cx-' + createHash('sha256').update(thread).digest('hex') + '.json';
    if (host === 'pi' && typeof piId === 'string' && /^[a-z0-9_-]{1,80}$/i.test(piId))
      return '.nonllis/RUNTIME/sessions/' + piId + '.json';
    return null;
  }
  function stop() {
    if (child?.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
    }
  }
  signal.addEventListener('abort', stop);
  function start(msg) {
    child = box.launch(host, args(msg, thread));
    child.stdin.on('error', () => {});
    if (host === 'pi') child.stdin.write(json({ type:'get_state', id:'bench-session' }) + '\n');
    child.stderr.on('data', (b) => {
      if (debug) console.error('host stderr bytes', b.length);
    });
    const lines = createInterface({ input: child.stdout });
    let failed = false,
      answer = '';
    child.on('error', () => finished?.reject(Error('host-spawn')));
    child.on('close', (code) => {
      child = null;
      if (host === 'codex' && !code && !failed && answer) finished?.resolve(answer);
      else finished?.reject(Error('host-exit'));
    });
    lines.on('line', (line) => {
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        return;
      }
      if (debug && ['thread.started', 'turn.failed', 'agent_settled', 'message_end'].includes(e.type))
        console.error(e.type);
      if (host === 'pi') onTool?.(e);
      if (host === 'pi' && e.type === 'response' && e.command === 'get_state' && e.id === 'bench-session')
        piId = e.data?.sessionId;
      if (e.type === 'thread.started') thread = e.thread_id;
      if (e.type === 'item.completed' && e.item.type === 'agent_message') answer = e.item.text;
      if (e.type === 'turn.failed') failed = true;
      if (e.type === 'message_end' && e.message.role === 'assistant') {
        failed = e.message.stopReason === 'error';
        answer = e.message.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('');
      }
      if (e.type === 'response' && e.success === false) finished?.reject(Error('rpc-rejected'));
      if (e.type === 'agent_settled') {
        if (failed || !answer) finished?.reject(Error('host-exit'));
        else finished?.resolve(answer);
        answer = '';
      }
    });
  }
  function turn(msg) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      finished = { resolve, reject };
      if (!child) start(msg);
      if (host === 'pi') child.stdin.write(json({ type: 'prompt', message: msg }) + '\n');
      else child.stdin.end();
    });
  }
  return { turn, stop, pointer };
}
