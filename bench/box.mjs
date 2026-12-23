import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, lstatSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
export const root = fileURLToPath(new URL('../', import.meta.url));
const nodeHome = dirname(dirname(process.execPath));
export const pi = join(root, 'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js');
export const write = (path, body) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
};
export function box() {
  const home = mkdtempSync(join(tmpdir(), 'nonllis-bench-'));
  const cwd = join(home, 'work');
  const env = {
    PATH: dirname(process.execPath) + ':/usr/bin:/bin',
    LANG: 'C.UTF-8',
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: join(home, 'codex'),
    PI_CODING_AGENT_DIR: join(home, 'pi'),
    PI_OFFLINE: '1',
    PI_SKIP_VERSION_CHECK: '1',
    SHELL: '/bin/bash',
    TMPDIR: join(home, 'temp'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
  for (const p of [cwd, env.CODEX_HOME, env.PI_CODING_AGENT_DIR, env.TMPDIR]) mkdirSync(p);
  const options = { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 };
  const setup = (bin, ...args) => execFileSync(bin, args, options).trim();
  const ro = (path) => ['--ro-bind', path, path];
  const base = [
    '--unshare-all',
    '--die-with-parent',
    '--new-session',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    ...['/usr', '/etc/passwd', '/etc/group', '/etc/ld.so.cache', '/etc/localtime'].flatMap(ro),
    ...['bin', 'sbin', 'lib', 'lib64'].flatMap((p) => ['--symlink', 'usr/' + p, '/' + p]),
    '--tmpfs',
    '/tmp',
    '--bind',
    home,
    home,
    '--chdir',
    cwd,
  ];
  if (nodeHome !== '/usr') base.push(...ro(nodeHome));
  const socket = join(home, 'provider.sock');
  function launch(host, args) {
    const mounts =
      host === 'pi'
        ? [
            'node_modules',
            'cli',
            'extensions',
            'agents',
            'delegate',
            'templates',
            'skills',
            'prompts',
            'workflow.md',
            'workflow-solo.md',
            'package.json',
          ].flatMap((p) => ro(join(root, p)))
        : [];
    return spawn(
      'bwrap',
      [
        ...base,
        ...mounts,
        ...ro(join(root, 'bench/relay.mjs')),
        process.execPath,
        join(root, 'bench/relay.mjs'),
        socket,
        ...args,
      ],
      { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] },
    );
  }
  // The fixture can change its Git config. Keep even read-only queries inside the sandbox.
  function head() {
    try {
      const value = setup('bwrap', ...base, '--ro-bind', cwd, cwd, 'git', 'rev-parse', '--verify', 'HEAD');
      return /^[a-f0-9]{40,64}$/.test(value) ? value : null;
    } catch {
      return null;
    }
  }
  function commitInfo(since) {
    if (!since) return null;
    try {
      const value = setup(
        'bwrap', ...base, '--ro-bind', cwd, cwd,
        'git', 'log', '-1', '--format=%H', '--name-only', '--no-renames', since + '..HEAD',
      );
      const [oid, ...files] = value.split('\n').filter(Boolean);
      return oid ? { oid, files } : null;
    } catch {
      return null;
    }
  }
  function test(file) {
    try {
      execFileSync('bwrap', [...base, '--ro-bind', cwd, cwd, process.execPath, ...file], {
        ...options,
        timeout: 10000,
      });
      return true;
    } catch (e) {
      if (e.code === 'ENOENT' || e.stderr?.startsWith('bwrap:')) throw e;
      return false;
    }
  }
  return {
    cwd,
    env,
    setup,
    head,
    commitInfo,
    socket,
    launch,
    test,
    home,
    dispose: () => rmSync(home, { force: true, recursive: true }),
  };
}

// Never follow paths controlled by a model when exporting its work.
export function snapshot(dir, skip = new Set(['.git', '.nonllis'])) {
  const files = {};
  let size = 0;
  function walk(path, prefix) {
    if (!lstatSync(path).isDirectory()) throw Error('unsafe-artifact');
    for (const name of readdirSync(path)) {
      if (!prefix && skip.has(name)) continue;
      const p = join(path, name);
      const info = lstatSync(p);
      if (info.isDirectory()) walk(p, prefix + name + '/');
      else {
        if (!info.isFile() || (size += info.size) > 4e6 || name === '__proto__')
          throw Error('unsafe-artifact');
        files[prefix + name] = readFileSync(p, 'utf8');
      }
    }
  }
  walk(resolve(dir), '');
  return files;
}
