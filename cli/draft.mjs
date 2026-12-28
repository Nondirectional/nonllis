/** 只访问固定候选和主检出清单，不递归枚举，不把项目文本当作可执行指令。 */
import { posix } from 'node:path';
import { validateReposConfig } from '../extensions/nonllis/repos-config.ts';
import { localStat, localText } from './local-files.mjs';

const dirs = ['src', 'lib', 'app', 'cli', 'test', 'tests', 'docs', 'extensions'];
const entryFiles = ['index.js', 'index.ts', 'main.py', 'src/main.ts', 'src/index.ts', 'src/index.js', 'cli/main.mjs'];
const checks = ['test', 'lint', 'typecheck', 'check', 'build'];
const safePath = path => typeof path === 'string' && path.length <= 240 &&
  path.split('/').every(part => /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(part) && part !== 'node_modules');

function members(root, warnings) {
  const result = new Set(['.']);
  try {
    const text = localText(root, '.nonllis/repos.json');
    if (text === undefined) return result;
    const parsed = validateReposConfig(JSON.parse(text), root);
    if (!parsed.ok) throw Error();
    const { repos, lines, root: base } = parsed.config;
    if (repos.length > 16) warnings.push('仅检查清单前 16 个主检出。');
    for (const repo of repos.slice(0, 16)) {
      const path = posix.join(base, repo.path).replace(/\/$/, '');
      if (path === '.') continue;
      if (!safePath(path) || (lines && (!lines.dir || path === lines.dir || path.startsWith(lines.dir + '/')))) {
        warnings.push('已跳过非常规成员路径或客户线目录。');
        continue;
      }
      try {
        if (!localStat(root, path, true)) throw Error();
        result.add(path);
      } catch {
        warnings.push('无法核实成员目录 ' + path);
      }
    }
  } catch {
    warnings.push('无法核实 .nonllis/repos.json，仅预览当前目录。');
  }
  return result;
}

export function draftSpec(root = process.cwd()) {
  const warnings = [], facts = [];
  for (const cwd of members(root, warnings)) {
    const at = name => posix.join(cwd, name);
    function probe(name, fn) {
      try { return fn(at(name)); }
      catch { warnings.push('跳过无法安全解析的 ' + at(name)); }
    }
    for (const dir of dirs) {
      if (probe(dir, p => localStat(root, p, true))) facts.push({ kind: 'directory', path: at(dir) });
    }
    const pkg = probe('package.json', p => {
      const text = localText(root, p);
      if (text === undefined) return;
      const value = JSON.parse(text);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
      return value;
    });
    const main = typeof pkg?.main === 'string' ? pkg.main.replace(/^\.\//, '') : null;
    const entries = new Set(entryFiles);
    if (safePath(main) && /\.(?:[mc]?[jt]s|jsx|tsx)$/.test(main)) entries.add(main);
    for (const name of entries) {
      const exists = probe(name, p => localStat(root, p));
      if (exists) facts.push({ kind: 'entry', path: at(name), ...(name === main && { source: at('package.json') + '#main' }) });
      else if (name === main) warnings.push(at('package.json') + '#main 尚未核实。');
    }
    const readme = probe('README.md', p => localText(root, p))?.split(/\r?\n/) ?? [];
    const heading = readme.findIndex(line => /^#{1,3}\s+(?:Usage|Getting started|Development|Testing|使用|开发|测试|快速开始)\s*$/i.test(line));
    if (heading >= 0) facts.push({ kind: 'guide', path: at('README.md'), line: heading + 1 });
    for (const key of checks) {
      const script = pkg?.scripts?.[key];
      if (typeof script !== 'string' || !script.trim()) continue;
      const command = 'npm run ' + key;
      const line = readme.findIndex(s => [command, ...(key === 'test' ? ['npm test'] : [])].includes(s.trim()));
      facts.push({ kind: 'check', cwd, command, path: at('package.json'), key: 'scripts.' + key,
        ...(line >= 0 && { reference: at('README.md') + ':' + (line + 1) }) });
    }
  }
  return { version: 1, facts, warnings };
}

export function printDraft(result, json) {
  if (json) return JSON.stringify(result, null, 2);
  const { facts, warnings } = result;
  const paths = [...new Set(facts.map(f => f.path))];
  const lines = paths.length ? ['---', 'applies-to:', ...paths.map(p => '  - ' + p),
    'read-when: 修改项目入口、目录布局或验证脚本前', 'max-lines: ' + Math.max(80, paths.length + facts.length + warnings.length + 16), '---'] : [];
  lines.push('# 项目知识草稿', '', '仅供核对。命令未经执行，请先检查脚本与项目规范。', '');
  if (!facts.length) lines.push('未找到可核实的入口、常用目录、说明或验证脚本。');
  for (const f of facts) {
    if (f.kind === 'check') lines.push('- 在 `' + f.cwd + '` 核对 `' + f.command + '`，见 `' + f.path + '#' + f.key +
      '`' + (f.reference ? ' 和 `' + f.reference + '`' : ''));
    else if (f.kind === 'guide') lines.push('- 开发说明见 `' + f.path + ':' + f.line + '`');
    else lines.push((f.kind === 'entry' ? '- 候选入口 ' : '- 目录 ') + '`' + f.path + '`' + (f.source ? '，见 `' + f.source + '`' : ''));
  }
  return [...lines, ...warnings.map(w => '> ' + w)].join('\n');
}
