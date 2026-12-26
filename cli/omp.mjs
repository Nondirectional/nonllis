import { isDeepStrictEqual } from "node:util";
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  readlinkSync, renameSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { homedir } from 'node:os';
import { copyFiles, ompFiles } from '../delegate/release.mjs';
import { roleNames } from '../delegate/models.mjs';
import { ompSetting } from '../delegate/toggle.ts';

const stat = file => lstatSync(file, { throwIfNoEntry: false });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function file(file) {
  const info = stat(file);
  if (!info?.isFile() || info.nlink !== 1) throw Error('Unsafe or missing file ' + file);
  return readFileSync(file);
}
function directory(path) {
  if (stat(path) && !stat(path).isDirectory()) throw Error('Unsafe directory ' + path);
}

// Fingerprint the complete managed tree, including unexpected files and empty
// directories. Never take a deletion path from an on-disk receipt.
function fingerprint(root) {
  const entries = [];
  function visit(path) {
    const info = stat(path);
    entries.push([relative(root, path), info.mode, info.isDirectory() ? null : hash(file(path))]);
    if (info.isDirectory()) for (const name of readdirSync(path).sort()) visit(join(path, name));
  }
  visit(root);
  return hash(JSON.stringify(entries));
}

export function manageOmp(root, { profile, plugins, agent, base }, { command, dryRun }) {
  const source = join(root, 'dist/omp/nonllis');
  const dest = join(plugins, 'nonllis-managed');
  const modules = join(plugins, 'node_modules');
  const link = join(modules, 'nonllis');
  const agents = join(agent, 'agents');
  const role = join(agents, 'nonllis_reviewer.md');
  const receipt = join(plugins, 'nonllis-managed.json');
  const lock = join(plugins, 'omp-plugins.lock.json');
  const manifest = join(plugins, 'package.json');
  const native = (...args) => execFileSync('omp', ['--profile', profile, 'plugin', ...args], {
    cwd: homedir(), encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const describe = 'omp ' + profile + ' ' + dest + ' agents ' + join(dest, 'agents');
  directory(modules);
  directory(agents);
  directory(dest);
  for (const kind of ['delegate', 'workflow']) ompSetting(agent, kind);
  const previous = new Map([lock, manifest].map(path => [path, stat(path) ? file(path) : null]));
  const registry = JSON.parse(previous.get(lock) ?? '{"plugins":{}}');
  const packageJson = JSON.parse(previous.get(manifest) ?? '{}');
  const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies',
    'bundledDependencies', 'bundleDependencies', 'peerDependenciesMeta', 'overrides', 'resolutions'];
  // The native command rewrites the registry and drops nonllis settings on
  // uninstall. Never give it user-owned settings or an unknown lock schema.
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!object(registry.plugins) || Object.keys(registry).some(k => !['plugins', 'settings'].includes(k)) ||
      ('settings' in registry && (!object(registry.settings) || Object.hasOwn(registry.settings, 'nonllis'))) ||
      sections.some(key => {
        const deps = packageJson[key];
        return Array.isArray(deps) ? deps.includes('nonllis') : deps && Object.hasOwn(deps, 'nonllis');
      })) throw Error('Conflicting omp registration ' + plugins);
  const installed = !!stat(receipt);
  const record = installed && JSON.parse(file(receipt));
  const linked = () => stat(link)?.isSymbolicLink() && readlinkSync(link) === dest;
  const unchanged = (path, bytes) => bytes ? stat(path) && file(path).equals(bytes) : !stat(path);
  function checkFiles(data) {
    // Only a matching legacy receipt and the original packaged bytes own a profile file.
    const legacy = data && Object.hasOwn(data, 'role');
    if (legacy && (fingerprint(role) !== data.role ||
        !file(role).equals(file(join(dest, 'dist/nonllis_reviewer.md'))))) throw Error('Modified legacy reviewer ' + role);
    for (const name of roleNames) {
      const path = join(agents, 'nonllis_' + name + '.md');
      if (stat(path) && !(legacy && path === role)) throw Error('Conflicting omp role ' + path);
    }
    if (data ? (data.profile !== profile || data.agent !== agent || data.dest !== dest ||
        data.tree !== fingerprint(dest) ||
        !isDeepStrictEqual(data, JSON.parse(file(receipt)))) : (stat(role) || stat(dest) || stat(receipt))) {
      throw Error('Modified or unmanaged omp installation ' + describe);
    }
  }
  const collision = id => id === 'nonllis' || id.slice(0, id.lastIndexOf('@')) === 'nonllis';
  function preflight() {
    const marketplace = join(plugins, 'installed_plugins.json');
    if (stat(marketplace) && Object.keys(JSON.parse(file(marketplace)).plugins).some(collision)) {
      throw Error('Conflicting omp marketplace plugin ' + marketplace);
    }
    directory(modules);
    directory(agents);
    checkFiles(record);
    if (![...previous].every(([path, bytes]) => unchanged(path, bytes)) ||
        (installed ? (!linked() || !isDeepStrictEqual(registry.plugins.nonllis, {
          version: record.version, enabled: true, enabledFeatures: null,
        })) : (stat(link) || Object.hasOwn(registry.plugins, 'nonllis')))) {
      throw Error('Conflicting omp registration ' + link);
    }
  }
  function verify(version) {
    const list = JSON.parse(native('list', '--json'));
    // A bare uninstall name resolves to a marketplace ID before the npm link.
    if (list.marketplace.some(p => collision(p.id))) {
      throw Error('Conflicting omp marketplace plugin ' + describe);
    }
    const matches = list.npm.filter(p => p.name === 'nonllis');
    if (version ? (!linked() || matches.length !== 1 || matches[0].path !== link ||
        matches[0].version !== version || !matches[0].enabled) : (stat(link) || matches.length)) {
      throw Error('Unexpected omp registration ' + link);
    }
  }
  preflight();
  // Even native list can migrate an old marketplace registry into XDG.
  if (!dryRun) {
    const legacy = join(base, 'marketplaces.json');
    const active = join(dirname(plugins), 'marketplaces.json');
    if (active !== legacy && stat(legacy) && !stat(active)) throw Error('Resolve omp registry migration first: ' + legacy);
    verify(record?.version);
    preflight();
  }
  if (!installed && command !== 'install') throw Error('Not installed: ' + describe);
  const remove = command === 'uninstall';
  function validateSource(dir) {
    const pkg = JSON.parse(file(join(dir, 'package.json')));
    if (pkg.name !== 'nonllis' || typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(pkg.version) ||
        !isDeepStrictEqual(pkg.omp, { extensions: ['./dist/omp.mjs'] })) throw Error('Invalid omp package ' + dir);
    return pkg.version;
  }
  if (!remove) for (const segment of ['dist', 'dist/omp', 'dist/omp/nonllis']) directory(join(root, segment));
  const version = !remove && validateSource(source);
  if (command === 'doctor' && (version !== record.version || Object.hasOwn(record, 'role'))) throw Error('Run nonllis update omp: ' + describe);
  if (dryRun || command === 'doctor') return (dryRun ? 'dry-run ' : 'verified ') + describe;

  mkdirSync(plugins, { recursive: true });
  mkdirSync(agents, { recursive: true });
  const guard = join(plugins, '.nonllis-install.lock');
  mkdirSync(guard);
  const undo = [];
  let stage, backup, keep = false;
  try {
    stage = mkdtempSync(join(plugins, '.nonllis-stage-'));
    backup = mkdtempSync(join(agents, '.nonllis-stage-'));
    const next = join(stage, 'next');
    if (!remove) {
      copyFiles(source, next, ompFiles);
      if (validateSource(next) !== version) throw Error('Changed omp package');
    }
    function move(from, to) {
      const before = fingerprint(from);
      if (stat(to)) throw Error('Unexpected file ' + to);
      renameSync(from, to);
      undo.push(() => {
        if (stat(from) || fingerprint(to) !== before) throw Error('Changed during rollback ' + to);
        renameSync(to, from);
      });
    }
    function detach() {
      checkFiles(record);
      move(receipt, join(stage, 'receipt'));
      if (Object.hasOwn(record, 'role')) move(role, join(backup, 'role'));
      move(dest, join(stage, 'old'));
    }
    preflight();
    let current = record;
    if (!remove) {
      if (installed) detach();
      move(next, dest);
      current = { profile, agent, dest, version, tree: fingerprint(dest) };
      const stagedReceipt = join(stage, 'new-receipt');
      writeFileSync(stagedReceipt, JSON.stringify(current) + '\n', { flag: 'wx', mode: 0o600 });
      move(stagedReceipt, receipt);
    }

    const staged = [fingerprint(stage), fingerprint(backup)];
    function checkBackup() {
      if (staged[0] !== fingerprint(stage) || staged[1] !== fingerprint(backup)) {
        throw Error('Changed backup ' + stage + ' or ' + backup);
      }
    }
    const expected = { plugins: { ...registry.plugins }, settings: registry.settings ?? {} };
    if (remove) delete expected.plugins.nonllis;
    else expected.plugins.nonllis = { version, enabled: true, enabledFeatures: null };
    function safeRegistry(rollback) {
      if (!(rollback && unchanged(lock, previous.get(lock))) && !isDeepStrictEqual(JSON.parse(file(lock)), expected)) {
        throw Error('Unexpected registry contents ' + lock);
      }
      if (!unchanged(manifest, previous.get(manifest)) && (previous.get(manifest) ||
          !isDeepStrictEqual(JSON.parse(file(manifest)), { name: 'omp-plugins', private: true, dependencies: {} }))) {
        throw Error('Unexpected manifest ' + manifest);
      }
    }
    // Never overwrite unexpected edits made while the native process ran.
    undo.push(() => {
      checkBackup();
      checkFiles(current);
      safeRegistry(true);
      if (stat(link) && !linked()) throw Error('Unexpected link ' + link);
      if (linked() && !installed) unlinkSync(link);
      if (!linked() && installed) symlinkSync(dest, link, 'dir');
      for (const [path, bytes] of previous) {
        if (unchanged(path, bytes)) continue;
        if (bytes) writeFileSync(path, bytes);
        else unlinkSync(path);
      }
    });
    native(remove ? 'uninstall' : 'link', remove ? 'nonllis' : dest);
    verify(version);
    checkBackup();
    safeRegistry(false);
    checkFiles(current);
    if (remove) detach();
    return command + ' ' + describe + ' 请重启 omp。';
  } catch (error) {
    for (const revert of undo.reverse()) {
      try { revert(); } catch (failure) {
        keep = true;
        throw Error([error, failure, stage, backup].join('\n'));
      }
    }
    throw Error('omp ' + command + ' failed at ' + dest + ': ' + error.message);
  } finally {
    if (!keep) for (const path of [stage, backup]) if (path) rmSync(path, { recursive: true, force: true });
    rmdirSync(guard);
  }
}
