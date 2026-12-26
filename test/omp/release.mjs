import { unpack } from './package.mjs';
import assert from 'node:assert/strict';
import { rmdirSync, cpSync, symlinkSync, mkdirSync, unlinkSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ompFiles } from '../../delegate/release.mjs';
import { tools, withFixture } from './fixture.mjs';

const dist = fileURLToPath(new URL('../../dist/', import.meta.url));
const read = path => readFileSync(path, 'utf8');
async function loaded(fx, options = {}, expected = true) {
  const rpc = await fx.open({ discover: true, ...options });
  const [packet] = await fx.turn(rpc, 'test installed tools');
  assert.equal(tools(packet).includes('nonllis_init'), expected, rpc.diagnostic());
  if (expected) {
    const [entry] = await fx.turn(rpc, '/nonllis-start');
    assert(JSON.stringify(entry.messages).includes('nonllis-start'));
  }
  await rpc.close();
}

async function artifact(fx) {
  const plugin = join(fx.root, 'standalone');
  cpSync(join(dist, 'omp/nonllis'), plugin, { recursive: true });
  const files = readdirSync(plugin, { recursive: true, withFileTypes: true }).filter(f => !f.isDirectory());
  assert(files.every(f => f.isFile()));
  assert.deepEqual(files.map(f => join(f.parentPath, f.name).slice(plugin.length + 1)).sort(), [...ompFiles].sort());
  assert(!read(join(plugin, 'package.json')).includes('dependencies'));
  fx.command(['plugin', 'link', plugin]);
  await loaded(fx);
  fx.command(['plugin', 'uninstall', 'nonllis']);
  await loaded(fx, {}, false);
  console.log('Standalone omp plugin passed');
}

if (process.argv[2] === 'artifact') await withFixture(artifact);

async function install(fx) {
  const cli = unpack(fx);
  const home = fx.env.HOME;
  const plugin = join(home, '.omp/plugins/nonllis-managed');
  const role = join(fx.agent, 'agents/nonllis_reviewer.md');
  const piMarker = join(fx.agent, 'nonllis-delegate.disabled');
  writeFileSync(piMarker, 'nonllis delegate off\n');
  fx.git(['commit', '--allow-empty', '-qm', 'initial']);
  writeFileSync(join(fx.work, 'mine'), 'user');
  fx.git(['add', 'mine']);
  const staged = fx.git(['diff', '--cached']);
  const sentinel = ['.codex/config.toml', '.pi/agent/settings.json'].map(path => join(home, path));
  for (const path of sentinel) {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, 'unrelated');
  }
  const project = join(fx.work, '.nonllis/keep');
  mkdirSync(join(fx.work, '.nonllis'));
  writeFileSync(project, 'unrelated');
  const lock = join(home, '.omp/plugins/omp-plugins.lock.json');
  mkdirSync(join(home, '.omp/plugins'), { recursive: true });
  for (const extra of [{ settings: { nonllis: { mine: true } } }, { custom: true }]) {
    const saved = JSON.stringify({ plugins: {}, ...extra });
    writeFileSync(lock, saved);
    assert.throws(() => cli('install omp'), /Conflicting/);
    assert.equal(read(lock), saved);
  }
  unlinkSync(lock);
  const source = join(fx.root, 'global/lib/node_modules/nonllis/dist/omp/nonllis/package.json');
  const original = read(source);
  writeFileSync(source, original.replace('"nonllis"', '"other"'));
  assert.throws(() => cli('install omp'), /Invalid omp package/);
  writeFileSync(source, original);
  assert.throws(() => cli('install omp', { PI_CONFIG_DIR: '.local/share/omp/custom' }), /Unstable/);
  assert(!existsSync(join(home, '.local/share/omp')));
  const legacy = join(home, '.omp/marketplaces.json');
  const xdg = join(home, '.local/share/omp');
  mkdirSync(xdg, { recursive: true });
  writeFileSync(legacy, '{}');
  cli('install omp --dry-run');
  assert.throws(() => cli('doctor omp'), /migration/);
  assert(!existsSync(join(xdg, 'marketplaces.json')));
  unlinkSync(legacy);
  rmdirSync(xdg);
  cli('install omp --dry-run');
  assert(!existsSync(plugin));
  cli('install omp');
  cli('install omp');
  cli('doctor omp');
  const marketplace = join(home, '.omp/plugins/installed_plugins.json');
  const other = join(home, 'other');
  mkdirSync(other);
  writeFileSync(join(other, 'package.json'), JSON.stringify({ name: 'other', version: '1.0.0' }));
  const installed = JSON.stringify({ version: 2, plugins: {
    'nonllis@local': [{ scope: 'user', installPath: other, version: '1.0.0' }],
  } });
  writeFileSync(marketplace, installed);
  for (const op of ['install', 'doctor', 'uninstall']) assert.throws(() => cli(op + ' omp'), /marketplace/);
  assert.equal(read(marketplace), installed);
  assert(existsSync(join(other, 'package.json')));
  unlinkSync(marketplace);
  const manifest = join(home, '.omp/plugins/package.json');
  const originalManifest = existsSync(manifest) ? read(manifest) : null;
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const value = JSON.stringify({ [field]: { nonllis: 'file:./local' } });
    writeFileSync(manifest, value);
    assert.throws(() => cli('uninstall omp'), /Conflicting/);
    assert.equal(read(manifest), value);
  }
  if (originalManifest) writeFileSync(manifest, originalManifest);
  else unlinkSync(manifest);
  const savedLock = read(lock);
  const registry = JSON.parse(savedLock);
  registry.settings.nonllis = { mine: true };
  writeFileSync(lock, JSON.stringify(registry));
  assert.throws(() => cli('uninstall omp'), /Conflicting/);
  assert.equal(read(lock), JSON.stringify(registry));
  writeFileSync(lock, savedLock);
  cli('update omp');
  const bin = join(fx.root, 'fail');
  mkdirSync(bin);
  writeFileSync(join(bin, 'omp'), '#!/bin/sh\nPATH="$ORIGINAL_PATH" omp "$@" || exit 1\n[ "$4" != link ]\n', { mode: 0o755 });
  assert.throws(() => cli('update omp', { ORIGINAL_PATH: fx.env.PATH, PATH: bin + ':' + fx.env.PATH }), /failed at/);
  cli('doctor omp');
  assert.match(cli('delegate status omp'), /omp review/);
  cli('delegate on omp');
  cli('update omp');
  assert.match(cli('delegate status omp'), /omp on/);
  cli('delegate off omp');
  assert.match(cli('delegate status omp'), /omp off/);
  cli('delegate review omp');
  await loaded(fx);
  await loaded(fx, { profile: 'probe', model: 'profile-only' }, false);
  cli('workflow off omp');
  await loaded(fx, {}, false);
  cli('install omp --profile probe');
  await loaded(fx, { profile: 'probe', model: 'profile-only' });
  cli('delegate off omp --profile probe');
  const alias = { PI_CODING_AGENT_DIR: join(home, '.omp/profiles/probe/agent') };
  assert.throws(() => cli('delegate status omp', alias));
  await loaded(fx, { env: alias, model: 'profile-only' }, false);
  cli('uninstall omp --profile probe');
  assert.match(cli('workflow status omp'), /omp off/);
  cli('workflow on omp');
  assert(!existsSync(role));
  for (const target of [join(plugin, 'agents/nonllis_reviewer.md'), join(plugin, 'workflow.md')]) {
    const saved = read(target);
    writeFileSync(target, 'hand edited');
    for (const op of ['doctor', 'install', 'update', 'uninstall']) assert.throws(() => cli(op + ' omp'));
    assert.equal(read(target), 'hand edited');
    writeFileSync(target, saved);
  }
  const config = { PI_CONFIG_DIR: '.omp-custom', PI_CODING_AGENT_DIR: join(home, 'override') };
  cli('install omp', config);
  fx.configure(config.PI_CODING_AGENT_DIR, ['probe']);
  await loaded(fx, { env: config });
  cli('delegate off omp', config);
  cli('install omp --profile probe', config);
  assert.match(cli('delegate status omp --profile probe', config), /omp review/);
  assert.match(cli('delegate status omp', config), /omp off/);
  cli('uninstall omp --profile probe', config);
  cli('uninstall omp', config);
  cli('uninstall omp');
  await loaded(fx, {}, false);
  assert(!existsSync(role) && !existsSync(plugin));
  const piHome = join(home, 'custompi');
  assert.throws(() => cli('workflow off omp --profile work', {
    PI_CODING_AGENT_DIR: piHome, PI_CONFIG_DIR: 'custompi/nonllis-workflow.disabled',
  }));
  assert(!existsSync(join(piHome, 'nonllis-workflow.disabled')));
  const aliasHome = join(fx.root, 'alias');
  symlinkSync(home, aliasHome);
  const marker = join(home, 'custom-codex/nonllis-workflow.disabled');
  assert.throws(() => cli('workflow off omp', { CODEX_HOME: join(aliasHome, 'custom-codex'), PI_CODING_AGENT_DIR: marker }));
  assert(!existsSync(marker));
  symlinkSync(join(home, '.codex'), role);
  assert.throws(() => cli('install omp'));
  unlinkSync(role);
  assert.equal(read(piMarker), 'nonllis delegate off\n');
  assert.equal(fx.git(['diff', '--cached']), staged);
  for (const path of [...sentinel, project]) assert.equal(read(path), 'unrelated');
  assert.deepEqual(readdirSync(join(fx.work, '.nonllis')), ['keep']);
  cli('install omp');
  const shim = { ORIGINAL_PATH: fx.env.PATH, PATH: bin + ':' + fx.env.PATH };
  writeFileSync(join(bin, 'omp'), '#!/bin/sh\nPATH="$ORIGINAL_PATH" omp "$@" || exit 1\nif [ "$4" = link ]; then for f in "$5"/../.nonllis-stage-*/old/workflow.md; do echo edited > "$f"; done; fi\n');
  assert.throws(() => cli('update omp', shim), /Changed backup/);
  const parent = join(plugin, '..');
  const retained = readdirSync(parent).find(name => name.startsWith('.nonllis-stage-'));
  assert.equal(read(join(parent, retained, 'old/workflow.md')), 'edited\n');
  writeFileSync(join(bin, 'omp'), '#!/bin/sh\nPATH="$ORIGINAL_PATH" omp "$@" || exit 1\nif [ "$4" = link ]; then echo changed > "$5/workflow.md"; exit 1; fi\n');
  assert.throws(() => cli('update omp', { ORIGINAL_PATH: fx.env.PATH, PATH: bin + ':' + fx.env.PATH }), /nonllis-stage-/);
  assert.equal(read(join(plugin, 'workflow.md')), 'changed\n');
  console.log('Offline omp lifecycle, profiles, toggles, conflicts and user data passed');
}
if (process.argv[2] === 'install') await withFixture(install);

// Pass the previous offline artifact explicitly. Old releases are never fetched.
if (process.argv[2] === 'upgrade') {
  const previous = process.argv[3];
  assert(previous, 'Specify an absolute path to the reviewer-only tgz');
  for (const mode of ['review', 'off']) await withFixture(async fx => {
    const old = unpack(fx, previous);
    old('install omp');
    if (mode === 'off') old('delegate off omp');
    const config = join(fx.agent, 'config.yml');
    const settings = read(config);
    const role = join(fx.agent, 'agents/nonllis_reviewer.md');
    const original = read(role);
    const cli = unpack(fx);
    writeFileSync(role, original + 'edited');
    assert.throws(() => cli('update omp'), /Modified/);
    assert.equal(read(role), original + 'edited');
    writeFileSync(role, original);
    cli('update omp');
    assert(!existsSync(role));
    cli('doctor omp');
    assert.match(cli('delegate status omp'), new RegExp('omp ' + mode));
    assert.equal(read(config), settings);
    await loaded(fx);
    cli('uninstall omp');
    const rollback = unpack(fx, previous);
    rollback('install omp');
    rollback('doctor omp');
    assert.equal(read(role), original);
    assert.match(rollback('delegate status omp'), new RegExp('omp ' + mode));
    console.log('Passed reviewer migration and rollback, preserved', mode);
  });
}
