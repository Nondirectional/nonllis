import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { checkedPath, digest } from '../extensions/nonllis/close-files.ts';
import { hasDetail, passed } from '../extensions/nonllis/close-evidence.ts';

export async function git(binding, ...args) {
  const result = await binding.exec('git', args, { cwd: binding.ws.checkoutRoot, timeout: 15000 });
  if (result.code !== 0 || result.killed || result.truncated) throw Error('Cannot verify git ' + args[0]);
  return result.stdout;
}

export function paths(files) {
  if (!Array.isArray(files) || !files.length) throw Error('Missing exact draft paths');
  const list = files.map(({ path, grep }) => {
    if (typeof path !== 'string' || !/^[\p{L}\p{N}._/-]+$/u.test(path) ||
        path.split('/').some(p => !p || ['.', '..', '.git'].includes(p)) ||
        path.startsWith('.nonllis/RUNTIME/') || (grep !== undefined && (typeof grep !== 'string' || !grep.trim()))) {
      throw Error('Unsafe draft selector');
    }
    return path;
  });
  if (new Set(list).size !== list.length) throw Error('Duplicate path');
  return list;
}

export function validatePreview(spec) {
  paths(spec.files);
  if (Object.keys(spec).some(k => !['subject', 'files', 'tests', 'self'].includes(k)) ||
      spec.files.some(file => Object.keys(file).some(k => !['path', 'grep'].includes(k)))) throw Error('Unknown preview field');
  if (typeof spec.subject !== 'string' || !spec.subject.trim() || spec.subject !== spec.subject.trim() || /[\r\n\0]|^wip\s*[:：]/i.test(spec.subject) ||
      !Array.isArray(spec.tests) || !spec.tests.length ||
      spec.tests.some(test => typeof test !== 'string' || !hasDetail(test) || !passed(test))) throw Error('Missing subject or passing checks');
}

// Bind tracked changes, untracked input bytes and the index. Git status alone
// cannot distinguish two consecutive edits to the same untracked file.
export async function snapshot(binding, exclude = []) {
  const root = binding.ws.checkoutRoot;
  if ((await git(binding, 'rev-parse', '--show-toplevel')).trimEnd() !== root) throw Error('Wrong Git root');
  const filter = exclude.map(path => ':(exclude,literal)' + path);
  const head = (await git(binding, 'rev-parse', 'HEAD')).trim();
  // 同名标签会让 --short 返回 heads/ 前缀，不能将无关标签的变化当成切换分支。
  const ref = (await git(binding, 'symbolic-ref', 'HEAD')).trimEnd();
  const branch = /^refs\/heads\/([^\r\n]+)$/.exec(ref)?.[1];
  if (!branch) throw Error('Require a local branch for selective commits');
  const staged = await git(binding, 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--binary', '--no-renames', '--', ...filter);
  const changes = await dependencies(binding, head, filter);
  return { head, branch, staged: digest(staged), changes, hash: digest(head + branch + staged + changes) };
}

// Compare the same base on both sides of commit, including files which went
// from untracked to tracked. A successful selective commit leaves bytes intact.
async function dependencies(binding, base, filter = []) {
  const tracked = await git(binding, 'diff', '--no-renames', '--name-only', '-z', base, '--', ...filter);
  const others = await git(binding, 'ls-files', '--others', '--exclude-standard', '-z', '--', ...filter);
  const files = (tracked + others).split('\0').filter(Boolean).sort().map(path => {
    const file = checkedPath(binding.ws.checkoutRoot, path);
    return existsSync(file) ? [path, lstatSync(file).mode, digest(readFileSync(file))] : [path];
  });
  return digest(JSON.stringify(files));
}

export function checkPatch(files, patch) {
  if (patch.includes('\n(whole-file change;')) throw Error('Opaque draft');
  const changed = [...patch.matchAll(/^diff --git a\/(.+) b\/\1$/gm)].map(m => m[1]);
  if (changed.length !== (patch.match(/^diff --git /gm) ?? []).length ||
      JSON.stringify(changed.sort()) !== JSON.stringify(paths(files).sort())) throw Error('Draft path mismatch');
}

// Only the host can create an eval draft. Serialize data as JSON literals and
// rebuild it at the commit boundary, never reuse a model-selected draft ID.
export function draftCode(spec, head, patch, task) {
  const list = paths(spec.files);
  const json = JSON.stringify;
  const body = [
    'const d = await commit.draft({agents:"self",silent:true});',
    'if (d.details().head !== ' + json(head) + ') throw Error("HEAD changed");',
    'await d.only(' + json(list) + ',{silent:true});',
  ];
  for (const { path, grep } of spec.files) {
    if (grep) body.push('await d.drop(' + json(path) + ',{silent:true});');
    body.push('await d.take(' + json(path) + ',' + json({ grep, silent: true }) + ');');
  }
  body.push('const patch = await d.diff({silent:true});');
  if (patch === undefined) body.push('print(JSON.stringify({patch}).match(/.{1,400}/gu).join("\\n"));');
  else {
    body.push('if (patch !== ' + json(patch) + ') throw Error("Draft changed");');
    body.push('print((await d.commit(' + json(spec.subject) + ',' + json(task ? ['Task: ' + task] : []) + ',{silent:true})).sha);');
  }
  return '{\n' + body.join('\n') + '\n}';
}

// Reconstruct only the selected text, never use the worktree as the expected
// blob. It can contain unrelated edits even after a correct selective commit.
function applyText(original, patch) {
  const lines = original.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const output = [];
  let cursor = 0;
  for (const block of patch.split(/^@@ /m).slice(1)) {
    const [header, ...rows] = block.split('\n');
    const [, start, count, , added] = /^-(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(header) ?? [];
    const offset = Number(start) - (count === '0' ? 0 : 1);
    if (!count || offset < cursor || offset > lines.length) throw Error('Invalid draft hunk');
    output.push(lines.slice(cursor, offset).join(''));
    cursor = offset;
    let written = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row && i === rows.length - 1) break;
      if (!/^[ +-]/.test(row)) throw Error('Invalid draft line');
      const final = rows[i + 1] === '\\ No newline at end of file';
      if (final) i++;
      const text = row.slice(1) + (final ? '' : '\n');
      if (row[0] !== '+' && lines[cursor++] !== text) throw Error('Wrong draft context');
      if (row[0] !== '-') { output.push(text); written++; }
    }
    if (cursor !== offset + Number(count) || written !== Number(added)) throw Error('Incomplete draft hunk');
  }
  return output.join('') + lines.slice(cursor).join('');
}

async function verifyBlobs(binding, prior, head, patch) {
  const changes = (await git(binding, 'diff', '--raw', '--no-abbrev', '--no-renames', '-z', prior, head)).split('\0');
  const parts = patch.split(/^diff --git /m).slice(1);
  for (let i = 0; i < changes.length - 1; i += 2) {
    const [oldMode, mode, old, oid] = changes[i].slice(1).split(' ');
    const path = changes[i + 1];
    const part = parts.find(p => p.startsWith('a/' + path + ' b/' + path + '\n'));
    const expectedMode = /^deleted file mode /m.test(part) ? '000000' :
      /^new (?:file )?mode (100644|100755)$/m.exec(part)?.[1] ?? oldMode;
    const original = oldMode === '000000' ? '' : await git(binding, 'cat-file', 'blob', old);
    const content = applyText(original, part);
    const hash = createHash(oid.length === 40 ? 'sha1' : 'sha256').update('blob ' + Buffer.byteLength(content) + '\0' + content).digest('hex');
    if (mode !== expectedMode || (mode === '000000' ? content !== '' : hash !== oid)) throw Error('Unreviewed blob or file mode');
  }
}

export async function verifyCommit(binding, prior, spec, task, patch) {
  checkPatch(spec.files, patch);
  const now = await snapshot(binding);
  const log = (await git(binding, 'show', '-s', '--format=%P%n%s%n%b', now.head)).trimEnd();
  const expected = prior.head + '\n' + spec.subject + (task ? '\nTask: ' + task : '');
  const actual = (await git(binding, 'diff', '--name-only', '--no-renames', '-z', prior.head, now.head)).split('\0').filter(Boolean);
  if (await dependencies(binding, prior.head) !== prior.changes) throw Error('Dependencies changed during commit');
  if (log !== expected || now.staged !== prior.staged || prior.branch !== now.branch ||
      JSON.stringify(actual.sort()) !== JSON.stringify(paths(spec.files).sort())) throw Error('Unexpected commit or index change. Inspect Git.');
  await verifyBlobs(binding, prior.head, now.head, patch);
  return now;
}

export function checkFiles(binding, spec, taskDir) {
  for (const file of paths(spec.files)) {
    checkedPath(binding.ws.checkoutRoot, file);
    if (file.startsWith('.nonllis/tasks/') && !spec.archive && !file.startsWith(taskDir + '/')) throw Error('Unrelated task path');
  }
}
