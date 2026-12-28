// 只给隔离复现使用。旧试验、只叠测试的基点和 Qwen 复测共用同一份逆序清单。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const local = file => fileURLToPath(new URL(file, import.meta.url));
const rows = readFileSync(local('README.md'), 'utf8').split('\n')
  .filter(line => /^\| \d+ \|/.test(line))
  .map(line => line.split('|').slice(1,-1).map(x => x.trim().replaceAll('`','')));
const [dir, target, mode] = process.argv.slice(2);
assert(rows.length && rows.every(([n,name,,,,patch],i) =>
  Number(n) === i+1 && /^p32[a-z0-9]+$/.test(name) &&
  (i ? /^before-[a-z-]+\.patch$/.test(patch) : patch === '—')));
assert.equal(new Set(rows.map(r => r[1])).size, rows.length);
if (dir === '--list') {
  console.log(rows.map(r => r[1]).join(' '));
} else {
  const index = rows.findIndex(r => r[1] === target);
  assert(index >= 0 && (mode === undefined || mode === '--tests'));
  const git = args => execFileSync('git', ['-C', dir, ...args], {encoding:'utf8'});
  assert.equal(git(['rev-parse','HEAD']).trim(), '4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8');
  assert.equal(git(['branch','--show-current']).trim(), '');
  for (const row of rows.slice(index+1).reverse()) {
    git(['apply','--unidiff-zero',...(mode ? ['--include=test/*'] : []),local(row[5])]);
  }
}
