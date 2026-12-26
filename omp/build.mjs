// Bundle TypeBox with the shared runtime. omp remaps bare schema imports at extension load.
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyFiles, ompFiles } from '../delegate/release.mjs';
import { definitions } from './roles.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const roles = definitions(root);
await build({
  define: { NONLLIS_ROLES: JSON.stringify(roles) },
  absWorkingDir: root, entryPoints: ['omp/index.mjs'], outfile: 'dist/omp.mjs', bundle: true,
  platform: 'node', format: 'esm', target: 'node20', external: ['@oh-my-pi/pi-coding-agent'],
});
const dir = join(root, 'dist/omp');
mkdirSync(dir, { recursive: true });
const stage = mkdtempSync(join(dir, 'stage-'));
try {
  mkdirSync(join(stage, 'agents'));
  for (const [name, definition] of Object.entries(roles)) writeFileSync(join(stage, 'agents', name + '.md'), definition.file);
  copyFiles(root, stage, ompFiles.filter(path => !path.startsWith('agents/')), { 'references/interaction.md': '.nonllis/spec/interaction.md' });
  const start = join(stage, 'prompts/nonllis-start.md');
  writeFileSync(start, readFileSync(start, 'utf8').replace('../.nonllis/spec/interaction.md', '../references/interaction.md'));
  const manifest = join(stage, 'package.json');
  const { name, version, type, license } = JSON.parse(readFileSync(manifest, 'utf8'));
  writeFileSync(manifest, JSON.stringify({ name, version, type, license, omp: { extensions: ['./dist/omp.mjs'] } }, null, 2) + '\n');
  const dest = join(dir, 'nonllis');
  rmSync(dest, { force: true, recursive: true });
  renameSync(stage, dest);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
