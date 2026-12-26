import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { action } from './fixture.mjs';

async function pi(fx, name) {
  const cli = join(dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'))), 'bundle/cli.js');
  const home = join(fx.root, 'pi');
  mkdirSync(home);
  const { baseUrl } = JSON.parse(readFileSync(join(fx.agent, 'models.yml'))).providers.fixture;
  writeFileSync(join(home, 'models.json'), JSON.stringify({ providers: { local: {
    baseUrl, api: 'openai-completions', apiKey: 'offline', models: [{ id: 'handoff', reasoning: false }],
  } } }));
  const requests = [];
  fx.reply(packet => {
    requests.push(packet);
    if (requests.length === 1) return action('nonllis_task', { action: 'start', name });
  });
  const entry = fileURLToPath(new URL('../../extensions/nonllis/index.ts', import.meta.url));
  const child = promisify(execFile)(process.execPath, [cli, '-ne', '-e', entry, '--mode', 'json', '-p',
    '--no-session', '--model', 'local/handoff', 'adopt approved task'], {
    cwd: fx.work, env: { ...fx.env, PI_CODING_AGENT_DIR: home, PI_SKIP_VERSION_CHECK: '1' }, timeout: 25000,
  });
  child.child.stdin.end();
  await child;
  assert(JSON.stringify(requests.at(-1).messages).includes('Adopted ' + name));
}

export async function adopt(fx, name, host) {
  const tasks = join(fx.work, '.nonllis/tasks');
  const snapshot = () => ['tasks/' + name + '/prd.md', 'workspace/non/index.md', 'workspace/non/journal-1.md']
    .map(file => readFileSync(join(fx.work, '.nonllis', file), 'utf8'));
  const before = snapshot();
  if (host === 'pi') await pi(fx, name);
  else execFileSync(process.execPath, [fileURLToPath(new URL('../codex/cli.mjs', import.meta.url)), 'handoff', name], {
    cwd: fx.work, env: { PATH: fx.env.PATH, HOME: fx.env.HOME }, timeout: 60000, stdio: 'inherit',
  });
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(readdirSync(tasks).filter(n => n.endsWith('-example')), [name]);
}
