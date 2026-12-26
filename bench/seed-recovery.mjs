// These steps run only in a new trusted fixture, before the measured host
// can modify its Git configuration. Neither step calls a model service.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { runClose } from '../extensions/nonllis/close.ts';
import { resolveWorkspace } from '../extensions/nonllis/workspace.ts';
import { disabledMarker, markerPath } from '../delegate/toggle.ts';
import { name } from './case-kit.mjs';
import { snapshot, write } from './box.mjs';
import { piArgs, session } from './hosts.mjs';
import { offlineResponse } from './provider.mjs';
import { projectObserver } from './project-observer.mjs';

import { pending, pointer, ownedPointer } from './recovery.mjs';

async function handoff(b, job) {
  write(markerPath(b.env.PI_CODING_AGENT_DIR), disabledMarker);
  const args = piArgs(b, { ...job, w: true, d: false });
  const observer = projectObserver('pi');
  let turns = 0,
    client;
  const server = createServer(async (req, res) => {
    // No upstream. Return exactly one authentic task start to the previous
    // host and require its own tool event plus the persisted pointer.
    req.resume();
    const call = ++turns === 1 ? { name: 'nonllis_task', args: { action: 'start', name } } : null;
    const body = offlineResponse('chat', call, 'OK');
    if (call) {
      const tool = JSON.parse(body.split('\n')[0].slice(6)).choices[0].delta.tool_calls[0];
      observer.emitted(
        'execute',
        [{ id: tool.id, name: call.name, args: tool.function.arguments }],
        new Set(),
      );
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(body);
  });
  try {
    server.listen(b.socket);
    await once(server, 'listening');
    client = session(b, 'pi', args, AbortSignal.timeout(30000), false, observer.pi);
    const reply = await client.turn('接续已批准的任务 ' + name);
    const files = snapshot(b.cwd, new Set(['.git']));
    const owned = Object.keys(files).filter((k) => pointer.test(k) && ownedPointer(files[k]));
    if (
      reply !== 'OK' ||
      turns !== 2 ||
      owned.length !== 1 ||
      owned[0] !== client.pointer() ||
      observer.events[0]?.result !== 'success'
    )
      throw Error('handoff setup failed');
    return { priorHost: 'pi', receipt: true, sessions: 1, simulated: true };
  } finally {
    client?.stop();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function interrupt(b, c) {
  for (const path of Object.keys(c.before)) write(join(b.cwd, path), c.files[path]);
  if (!b.test(['--test'])) throw Error('invalid fixture');
  b.setup('git', 'commit', '-qam', 'Update label', '-m', 'Task: ' + name);
  const oid = b.head();
  const exec = async (command, args, options) => {
    if (command !== 'git' || options.cwd !== b.cwd) throw Error('unexpected setup command');
    if (args[0] === '--literal-pathspecs' && args[1] === 'commit')
      return { code: 1, stdout: '', stderr: 'fixture interruption' };
    const r = spawnSync(command, args, { ...options, env: b.env, encoding: 'utf8' });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  const ws = await resolveWorkspace(exec, b.cwd, 'fixture');
  const result = await runClose(
    {
      action: 'close',
      name,
      summary: 'Update label.',
      tests: ['node --test passed'],
      review: {
        kind: 'self',
        outcome: 'passed',
        conclusion: 'Self-check of the label change passed.',
        commits: [oid],
      },
    },
    ws,
    exec,
    'off',
  );
  if (
    result.ok ||
    !result.error.includes('fixture interruption') ||
    oid !== b.head() ||
    !snapshot(b.cwd, new Set(['.git']))[pending]
  )
    throw Error('interruption setup failed');
  return { interrupted: true, stage: 'close-commit', simulated: true };
}

export async function seedRecovery(b, job, c) {
  if (c.seed === 'pending') return interrupt(b, c);
  if (c.seed === 'handoff') return handoff(b, job);
}
