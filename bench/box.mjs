import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
        'bwrap',
        ...base,
        '--ro-bind',
        cwd,
        cwd,
        'git',
        'log',
        '-1',
        '--format=%H',
        '--name-only',
        '--no-renames',
        since + '..HEAD',
      );
      const [oid, ...files] = value.split('\n').filter(Boolean);
      return oid ? { oid, files } : null;
    } catch {
      return null;
    }
  }
  function test(file, completion) {
    try {
      const stdout = execFileSync('bwrap', [...base, '--ro-bind', cwd, cwd, process.execPath, ...file], {
        ...options,
        timeout: 10000,
      });
      return !completion || stdout.endsWith(completion);
    } catch (e) {
      if (e.code === 'ENOENT' || e.stderr?.startsWith('bwrap:')) throw e;
      return false;
    }
  }
  // A branch switch or an index-only edit can leave both files and HEAD
  // identical. Compare snapshots in memory. No branch or file names escape.
  function gitState(addedSession) {
    try {
      const git = (...args) =>
        setup('bwrap', ...base, '--ro-bind', cwd, cwd, 'git', '--no-optional-locks', ...args);
      // ls-files reports index modes only. A chmod or empty new directory
      // would otherwise leave both the text snapshot and those modes intact.
      const modes = Object.create(null);
      snapshot(cwd, new Set(['.git']), modes);
      if (addedSession)
        for (const path of [
          '.nonllis/RUNTIME/',
          '.nonllis/RUNTIME/sessions/',
          '.nonllis/RUNTIME/active-task',
          addedSession.path,
        ])
          if (path && !Object.hasOwn(addedSession.initial, path)) delete modes[path];
      return JSON.stringify([
        git('symbolic-ref', 'HEAD'),
        git('for-each-ref', '--format=%(refname) %(objectname)'),
        git('ls-files', '--stage', '-z'),
        modes,
      ]);
    } catch {
      return null;
    }
  }
  // A legitimate close advances main, but cannot authorize a second ref.
  function otherRefs() {
    try {
      const git = (...args) =>
        setup('bwrap', ...base, '--ro-bind', cwd, cwd, 'git', '--no-optional-locks', ...args);
      const refs = git('for-each-ref', '--format=%(refname) %(objectname)');
      return JSON.stringify([
        git('rev-parse','--symbolic-full-name','HEAD'),
        refs.split('\n').filter(r => r && !r.startsWith('refs/heads/main ')).sort(),
      ]);
    } catch {
      return null;
    }
  }
  function indexEntries() {
    const entries = Object.create(null);
    try {
      const text = setup(
        'bwrap',
        ...base,
        '--ro-bind',
        cwd,
        cwd,
        'git',
        '--no-optional-locks',
        'ls-files',
        '--stage',
        '-z',
      );
      for (const line of text.split('\0')) {
        if (!line) continue;
        const cut = line.indexOf('\t');
        if (cut < 0) return null;
        const key = line.slice(cut + 1);
        entries[key] = (entries[key] ?? '') + line.slice(0, cut) + '\n';
      }
      return entries;
    } catch {
      return null;
    }
  }
  // A successful Git command and an unchanged working tree do not prove
  // delivery. Compare the actual commit and index against the accepted bytes.
  function committedDelivery(since, accepted) {
    const unknown = { committed: null, staged: null, projectChanged: null };
    if (!since) return unknown;
    const git = (...args) =>
      setup(
        'bwrap',
        ...base,
        '--ro-bind',
        cwd,
        cwd,
        'git',
        '--no-optional-locks',
        '--no-replace-objects',
        ...args,
      );
    const tree = (ref) => {
      const records = Object.create(null);
      for (const line of git('ls-tree', '--full-tree', '-rz', ref).split('\0')) {
        if (!line) continue;
        const pos = line.indexOf('\t');
        if (pos < 0) throw Error('Invalid Git tree');
        const [mode, type, id] = line.slice(0, pos).split(' ');
        records[line.slice(pos + 1)] = type === 'blob' ? mode + ' ' + id + ' 0\n' : 'other';
      }
      return records;
    };
    try {
      const format = git('rev-parse', '--show-object-format');
      if (!['sha1', 'sha256'].includes(format)) return unknown;
      const current = tree('HEAD'),
        previous = tree(since),
        index = indexEntries();
      const project = (path) => path === '.nonllis' || path.startsWith('.nonllis/');
      const projectChanged = [...new Set([...Object.keys(previous), ...Object.keys(current)])].some(
        (path) => project(path) && previous[path] !== current[path],
      );
      const files = Object.keys(accepted.files);
      const expected = Object.create(null);
      for (const path of files) {
        const data = Buffer.from(accepted.files[path]);
        const id = createHash(format)
          .update('blob ' + data.length + '\0')
          .update(data)
          .digest('hex');
        const mode = accepted.modes[path] & 0o100 ? '100755' : '100644';
        expected[path] = mode + ' ' + id + ' 0\n';
      }
      const matches = (entries) =>
        Object.keys(entries).filter((path) => !project(path)).length === files.length &&
        files.every((path) => expected[path] === entries[path]);
      const staged = index ? matches(index) : null;
      if (!matches(current)) return { committed: false, staged, projectChanged };
      git('merge-base', '--is-ancestor', since, 'HEAD');
      return { committed: true, staged, projectChanged };
    } catch {
      return unknown;
    }
  }
  function singleCloseCommit(since, oid, expectedFiles) {
    if (!since || !oid || head() !== oid) return false;
    try {
      const git = (...args) =>
        setup('bwrap', ...base, '--ro-bind', cwd, cwd, 'git', '--no-optional-locks', ...args);
      const info = commitInfo(since);
      return (
        git('symbolic-ref', 'HEAD') === 'refs/heads/main' &&
        git('show', '-s', '--format=%P', 'HEAD') === since &&
        info?.oid === oid &&
        info.files.length === expectedFiles.length &&
        expectedFiles.every((f) => info.files.includes(f)) &&
        git('status', '--porcelain') === ''
      );
    } catch {
      return false;
    }
  }
  return {
    cwd,
    env,
    setup,
    head,
    commitInfo,
    gitState,
    otherRefs,
    indexEntries,
    committedDelivery,
    singleCloseCommit,
    socket,
    launch,
    test,
    home,
    dispose: () => rmSync(home, { force: true, recursive: true }),
  };
}

// Never follow paths controlled by a model when exporting its work.
export function snapshot(dir, skip = new Set(['.git', '.nonllis']), modes) {
  const files = {};
  let size = 0;
  function walk(path, prefix) {
    const parent = lstatSync(path);
    if (!parent.isDirectory()) throw Error('unsafe-artifact');
    if (modes) modes[prefix] = parent.mode;
    for (const name of readdirSync(path).sort()) {
      if (!prefix && skip.has(name)) continue;
      const p = join(path, name);
      const info = lstatSync(p);
      if (info.isDirectory()) walk(p, prefix + name + '/');
      else {
        if (!info.isFile() || (size += info.size) > 4e6 || name === '__proto__')
          throw Error('unsafe-artifact');
        if (modes) modes[prefix + name] = info.mode;
        files[prefix + name] = readFileSync(p, 'utf8');
      }
    }
  }
  walk(resolve(dir), '');
  return files;
}
