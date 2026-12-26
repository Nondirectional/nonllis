import { execFileSync } from 'node:child_process';
const suites = {
  artifact: 'release', install: 'release', lifecycle: 'workflow', entries: 'workflow',
  roles: 'delegate', modes: 'delegate', models: 'delegate',
  review: 'review-close', close: 'review-close', handoff: 'review-close',
};
for (const key of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(suites)) {
  if (!Object.hasOwn(suites, key)) throw Error('Unknown omp suite ' + key);
  execFileSync(process.execPath, ['test/omp/' + suites[key] + '.mjs', key], { stdio: 'inherit' });
}
