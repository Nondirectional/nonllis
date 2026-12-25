// Bundle TypeBox with the shared runtime. omp remaps bare schema imports at extension load.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['omp/index.mjs'], outfile: 'dist/omp.mjs', bundle: true,
  platform: 'node', format: 'esm', target: 'node20', external: ['@oh-my-pi/pi-coding-agent'],
});

import { writeFileSync } from 'node:fs';
import { reviewer } from './reviewer.mjs';
writeFileSync(new URL('../dist/nonllis_reviewer.md', import.meta.url), reviewer(fileURLToPath(new URL('../', import.meta.url))).file);
