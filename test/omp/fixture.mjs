import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once, EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const extension = fileURLToPath(new URL('./probe-extension.mjs', import.meta.url));
const cli = process.env.NONLLIS_TEST_OMP_CLI
  ? resolve(process.env.NONLLIS_TEST_OMP_CLI)
  : 'omp';
const deadline = 12_000;
const marker = '[nonllis-probe:';

export const action = (name, args = {}) => ({ name, args });
export const tools = request => (request.tools ?? []).map(tool => tool.function?.name ?? tool.name);
export const contains = (request, text) => JSON.stringify(request.messages).includes(text);

function stream(res, request, step, id) {
  const send = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({
    id: `chatcmpl-${id}`, object: 'chat.completion.chunk', created: 1, model: request.model,
    choices: [{ index: 0, delta, finish_reason }],
  })}\n\n`);
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  send({ role: 'assistant' });
  if (typeof step === 'string' || !step) {
    send({ content: step || 'Fixture complete.' });
    send({}, 'stop');
  } else {
    send({ tool_calls: [{ index: 0, id: `call_${id}`, type: 'function', function: {
      name: step.name, arguments: JSON.stringify(step.args),
    } }] });
    send({}, 'tool_calls');
  }
  res.end('data: [DONE]\n\n');
}

class Rpc {
  frames = [];
  events = new EventEmitter();
  stderr = '';
  sequence = 0;
  closed = false;

  constructor(child) {
    this.child = child;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', text => { this.stderr = (this.stderr + text).slice(-4000); });
    child.stdin.on('error', error => { this.error ??= error; });
    child.on('error', error => { this.error ??= error; });
    createInterface({ input: child.stdout }).on('line', line => {
      try { this.frames.push(JSON.parse(line)); } catch (error) { this.error ??= error; }
      this.events.emit('progress');
    });
    this.exit = once(child, 'close').then(([code, signal]) => {
      this.closed = true;
      this.code = code;
      this.signal = signal;
      this.events.emit('progress');
    }, error => {
      this.closed = true;
      this.error ??= error;
      this.events.emit('progress');
    });
  }

  diagnostic() {
    const warnings = this.frames.filter(frame => frame.type === 'notice' || frame.type === 'extension_error')
      .map(({ message, error, event }) => ({ message, error, event }));
    return JSON.stringify({ code: this.code, signal: this.signal, error: this.error?.message,
      warnings: warnings.slice(-5), frames: this.frames.slice(-8).map(({ id, type, status, command }) => ({ id, type, status, command })),
      stderr: this.stderr });
  }

  wait(match, description, from = 0) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error(`Timeout waiting for ${description}: ${this.diagnostic()}`)), deadline);
      const finish = (error, value) => {
        clearTimeout(timer);
        this.events.off('progress', advance);
        if (error) reject(error);
        else resolve(value);
      };
      const advance = () => {
        while (from < this.frames.length) {
          const frame = this.frames[from++];
          if (match(frame)) return finish(null, frame);
        }
        if (this.closed || this.error) finish(new Error(`RPC stopped before ${description}: ${this.diagnostic()}`));
      };
      this.events.on('progress', advance);
      advance();
    });
  }

  submit(type, fields = {}) {
    const id = `probe-${++this.sequence}`;
    const from = this.frames.length;
    const response = this.wait(frame => frame.type === 'response' && frame.id === id, `${type} response`, from);
    // Cancel probes wait for a tool or spawn event before they consume admission.
    void response.catch(() => {});
    this.child.stdin.write(`${JSON.stringify({ ...fields, type, id })}\n`);
    return { id, from, response };
  }

  async command(type, fields) {
    const response = await this.submit(type, fields).response;
    assert(response.success, `${type}: ${response.code ?? ''} ${response.error ?? ''}`);
    return response.data;
  }

  async finishPrompt({ id, from, response }) {
    const accepted = await response;
    assert(accepted.success, `prompt admission: ${accepted.error}`);
    if (accepted.data?.agentInvoked === false) return { status: 'local' };
    const result = await this.wait(frame => frame.type === 'prompt_result' && frame.id === id, 'prompt_result', from);
    if (!result.sessionSettled) await this.wait(frame => frame.type === 'session_settled', 'session_settled', this.frames.indexOf(result));
    return result;
  }

  async close(check = true) {
    this.child.stdin.end();
    const guard = setTimeout(() => this.child.kill('SIGKILL'), 2_000);
    await this.exit;
    clearTimeout(guard);
    if (check) assert.equal(this.code, 0, this.diagnostic());
  }
}

export async function withFixture(run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'nonllis-omp-')));
  const work = join(root, 'repo');
  const member = join(root, 'member');
  const home = join(root, 'home');
  const agent = join(home, '.omp', 'agent');
  const named = join(home, '.omp', 'profiles', 'probe', 'agent');
  const sessions = join(root, 'sessions');
  for (const dir of [work, member, agent, named, sessions, join(root, 'tmp')]) mkdirSync(dir, { recursive: true });
  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, TERM: 'xterm-256color', LANG: 'C.UTF-8',
    TMPDIR: join(root, 'tmp'), TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'),
    XDG_DATA_HOME: join(home, '.local', 'share'), XDG_STATE_HOME: join(home, '.local', 'state'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Probe', GIT_AUTHOR_EMAIL: 'probe@example.invalid',
    GIT_COMMITTER_NAME: 'Probe', GIT_COMMITTER_EMAIL: 'probe@example.invalid',
    NONLLIS_PROBE_ROOT: root, NONLLIS_PROBE_NODE: process.execPath,
  };
  const requests = [];
  const children = new Set();
  let respond;
  let providerError;
  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'GET') {
        if (req.url === '/v1/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"object":"list","data":[]}');
        } else {
          // Provider availability probes are not inference requests and carry no script step.
          res.writeHead(404).end();
        }
        return;
      }
      assert.equal(req.method, 'POST', `Unexpected ${req.method} ${req.url}`);
      assert.equal(req.url, '/v1/chat/completions');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const request = JSON.parse(Buffer.concat(chunks).toString());
      const index = requests.push(request) - 1;
      stream(res, request, respond?.(request), index);
    } catch (error) {
      providerError ??= error;
      res.writeHead(400).end('Invalid fixture request');
    }
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
    function configure(dir, ids, extras = {}) {
      mkdirSync(dir, { recursive: true });
      // JSON is a YAML subset; a clean profile needs no inherited config or credentials.
      writeFileSync(join(dir, 'models.yml'), JSON.stringify({ providers: { fixture: {
        baseUrl, apiKey: 'probe-only', api: 'openai-completions', models: ids.map(id => ({
          id, name: id, reasoning: false, input: ['text'], contextWindow: 64000, maxTokens: 512,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        })),
      } } }));
      writeFileSync(join(dir, 'config.yml'), JSON.stringify({
        providers: { cacheWarming: 'off' }, memory: { backend: 'off' }, autolearn: { enabled: false },
        advisor: { enabled: false }, compaction: { enabled: false, keepRecentTokens: 256 },
        task: { async: false, structured: false, isolation: { enabled: false } },
        modelRoles: { default: `fixture/${ids[0]}`, smol: `fixture/${ids[0]}` },
        ...extras,
      }));
    }
    configure(agent, ['probe', 'reviewer']);
    configure(named, ['profile-only']);
    const execute = (bin, args, options = {}) => execFileSync(bin, args, {
      env, cwd: work, encoding: 'utf8', timeout: deadline, stdio: ['pipe', 'pipe', 'pipe'], ...options,
    }).trim();
    const git = (args, options) => execute('git', args, options);
    git(['init', '-q', '-b', 'main']);
    git(['init', '-q', '-b', 'member'], { cwd: member });
    const version = execute(cli, ['--version']);
    const argsFor = ({ cwd = work, profile, model = 'probe', discover = false, extra = [] } = {}) => [
      '--offline', '--no-title', '--cwd', cwd, '--session-dir', sessions, '--model', `fixture/${model}:off`,
      ...(profile ? ['--profile', profile] : []),
      ...(discover ? [] : ['--no-extensions', '--extension', extension]), ...extra,
    ];
    const fixture = { env, root, work, member, agent, version, git, requests, configure,
      command: (args, options) => execute(cli, args, options),
      async open(options) {
        const child = spawn(cli, [...argsFor(options), '--mode', 'rpc', '--no-ui'], {
          cwd: work, env: { ...env, ...options?.env }, stdio: ['pipe', 'pipe', 'pipe'],
        });
        const rpc = new Rpc(child);
        children.add(rpc);
        void rpc.exit.then(() => children.delete(rpc));
        await rpc.wait(frame => frame.type === 'ready', 'RPC ready');
        return rpc;
      },
      reply(handler) { respond = handler; },
      async turn(rpc, message, handler) {
        const start = requests.length;
        respond = handler;
        const result = await rpc.finishPrompt(rpc.submit('prompt', { message }));
        if (providerError) throw providerError;
        assert(['completed', 'local'].includes(result.status), `prompt ${message}: ${JSON.stringify(result)} ${rpc.diagnostic()}`);
        return requests.slice(start);
      },
    };
    console.log(`omp fixture: ${version}`);
    await run(fixture);
    if (providerError) throw providerError;
  } finally {
    await Promise.all([...children].map(rpc => rpc.close(false)));
    if (server.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    rmSync(root, { recursive: true, force: true });
  }
}

export function summary(request) {
  return { model: request.model, tools: tools(request).filter(name => name.startsWith('probe_') || ['eval', 'task', 'read', 'write', 'bash'].includes(name)),
    markers: JSON.stringify(request.messages.filter(message => message.role === 'system')).match(/\[nonllis-probe:[^\]]+\]/g) ?? [] };
}

export const stateTag = value => `${marker}${value}]`;
export const uid = randomUUID;
