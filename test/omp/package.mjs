import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function unpack(fx, previous) {
  const prefix = join(fx.root, 'global');
  const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url))).version;
  const archive = previous ?? fileURLToPath(new URL('../../dist/nonllis-' + version + '.tgz', import.meta.url));
  execFileSync('npm', ['install', '--offline', '--ignore-scripts', '-g', '--prefix', prefix, archive], {
    cwd: fx.work, env: { ...fx.env, npm_config_cache: join(fx.root, 'empty-cache') },
  });
  return (args, extra = {}) => execFileSync(join(prefix, 'bin/nonllis'), args.split(' '), {
    env: { ...fx.env, ...extra }, cwd: fx.work, encoding: 'utf8', stdio: 'pipe',
  });
}
