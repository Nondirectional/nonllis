import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { readDelegateContext, renderDelegateContext } from '../delegate/context.ts';
import { sessionView } from '../extensions/nonllis/session-line.ts';
import { conclusionProblem, validateCloseInput } from '../extensions/nonllis/close-evidence.ts';
import { checkedPath, digest, inspectFiles, PENDING, readRecord } from '../extensions/nonllis/close-files.ts';
import { executeTool } from '../extensions/nonllis/tools.ts';
import { handoff as assignment } from './delegate.mjs';
import { builtin, installReviewer, role } from './reviewer.mjs';
import { git, snapshot, checkFiles, checkPatch, draftCode, validatePreview, verifyCommit } from './draft.mjs';

const receipt = 'nonllis-reviewed-work';
const marker = /^\/\/ nonllis:(preview|commit|archive|seal)(?: (.+))?$/;
const error = reason => ({ block: true, reason: String(reason) });
const reply = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function active(binding, planning = false) {
  const view = sessionView(binding.ws, undefined, true);
  const info = readDelegateContext(view?.ws ?? binding.ws);
  if ((info?.task?.status !== 'in_progress' && !(planning && info?.task?.status === 'planning')) || info.root !== binding.ws.checkoutRoot) throw Error('Require the approved task in this checkout');
  return info;
}

// 即使 Git 的忽略规则或索引标记隐藏了变化，给评审员的文件仍要核对实际字节。
// 缺失与空文件不同。已删除路径仅从补丁核实，不授权子会话读取同名的新文件。
const documents = ['task.json', 'prd.md', 'design.md'];
const specIndex = '.nonllis/spec/index.md';

function content(root, path) {
  const file = checkedPath(root, path);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return [null, null];
  if (stat.nlink !== 1) throw Error('Linked review input');
  return [digest(readFileSync(file)), stat.mode & 0o100];
}

function evidence(info, spec) {
  const dir = relative(info.root, info.dir).split(sep).join('/');
  const taskFiles = documents.map(file => dir + '/' + file);
  const readable = new Set([...taskFiles.slice(1), specIndex, ...spec.files.map(f => f.path)]);
  const entries = new Map([...new Set([...taskFiles, ...readable])].map(path => [path, content(info.root, path)]));
  const scope = {
    documents: digest(JSON.stringify(taskFiles.map(path => entries.get(path)[0]))),
    index: entries.get(specIndex)[0],
    dir, selected: spec.files.map(({ path }) => [path, entries.get(path)]),
    materials: [...taskFiles, specIndex].map(path => [path, entries.get(path)]),
  };
  return {
    scope, signature: digest(JSON.stringify([spec, [...entries]])),
    files: [...readable].filter(path => entries.get(path)[0]).map(path => join(info.root, path)),
  };
}

// 每笔回执仅记录当次授权的路径和摘要。后续评审可更新同一路径，不能覆盖
// 未再次评审的文件。旧回执仍按当时保存的资料与 Git 快照核验。
function reviewedScope(records) {
  const latest = records.at(-1).scope;
  if (!latest?.selected) return latest;
  // 固定资料即使不在补丁中也要核实可执行位。若先前明确提交过某份资料，
  // 仅在下一次交接中附带该文件不能更新此前选中的内容。
  const selected = new Map([...(latest.materials ?? []), ...records.flatMap(r => r.scope?.selected ?? [])]);
  return { ...latest, selected };
}

// 收尾计划会移动任务、改写 task.json 和追加日志。恢复时核对计划原文，
// inspectFiles 与 verifyCloseModes 另外约束实际落盘状态和 Git 可执行位。
function verifyScope(root, hashes, scope, plan) {
  if (scope === undefined) return;
  const original = digest(JSON.stringify(documents.map(file => hashes[file] ?? null)));
  const journal = new Map(plan?.journal.map(w => [w.path, w.before === null ? null : digest(w.before)]));
  const changed = () => { throw Error('Reviewed task or specification changed. Revalidate and review again.'); };
  if (scope.documents !== original || scope.index !== content(root, specIndex)[0]) changed();
  for (const [path, expected] of scope.selected ?? []) {
    if (path.startsWith(scope.dir + '/')) {
      const file = path.slice(scope.dir.length + 1);
      if (expected[0] !== (Object.hasOwn(hashes, file) ? hashes[file] : null)) changed();
      if (plan) continue;
    }
    if (journal.has(path)) {
      if (journal.get(path) !== expected[0]) changed();
    } else if (!equal(content(root, path), expected)) changed();
  }
}

function handoff(info, draft) {
  const ticket = 'nonllis-' + randomUUID();
  const brief = [ticket, renderDelegateContext(info, false), 'Read only the listed files. Verify this exact candidate.',
    'Base ' + draft.before.head + '. Review the selected patch. Check whether tests depend on unselected edits.',
    JSON.stringify(draft.spec), draft.patch].join('\n');
  return { ticket, root: info.root, files: draft.evidence.files, brief,
    checkScope: binding => checkCandidate(binding, draft) };
}

async function checkCandidate(binding, item) {
  validateBinding(binding);
  if (!item || (item.models && item.models !== binding.models) || item.stamp !== binding.stamp || !equal(binding.capabilities, item.caps) ||
      (await snapshot(binding)).hash !== item.before.hash ||
      (item.evidence && evidence(active(binding), item.spec).signature !== item.evidence.signature)) {
    throw Error('Candidate changed or missing. Revalidate and preview again.');
  }
}

function validateBinding(binding) {
  if (!binding.ws || binding.repair || binding.capabilities.workflow !== 'on' ||
      binding.cwd !== binding.ws.checkoutRoot) throw Error('Require Workflow on at the verified checkout root');
}

// Only planned close paths can differ from the verified work receipt.
// Recheck after shared close writes, before adopting the new draft baseline.
async function verifyDependencies(binding, plan, before, work) {
  const dependencies = plan ? await snapshot(binding, [plan.src, plan.dest, ...plan.journal.map(w => w.path)]) : before;
  if (dependencies.changes !== work.changes || dependencies.staged !== work.staged ||
      (plan && (await snapshot(binding)).hash !== before.hash)) throw Error('Dependencies changed during close');
}

// The pending plan binds bytes. Derive Git executable bits from the original
// tree as well, so a retry cannot adopt a chmod made during the interruption.
async function verifyCloseModes(binding, plan, head) {
  const root = binding.ws.checkoutRoot;
  const state = inspectFiles(root, plan);
  const files = Object.keys(plan.original).map(path => [
    plan.src + '/' + path, (state.moved ? plan.dest : plan.src) + '/' + path,
  ]);
  files.push(...plan.journal.map(w => [w.path, w.path]));
  async function modes(oid, column) {
    const entries = await git(binding, 'ls-tree', '-z', oid, '--', ...files.map(pair => pair[column]));
    return new Map(entries.split('\0').filter(Boolean).map(row => [row.split('\t')[1], row.slice(0, 6)]));
  }
  const original = await modes(plan.head, 0);
  const committed = head !== plan.head && await modes(head, 1);
  for (const [source, path] of files) {
    const mode = original.get(source) ?? '100644';
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if ((stat && (stat.mode & 0o100 ? '100755' : '100644') !== mode) || (committed && committed.get(path) !== mode)) {
      throw Error('Close file mode changed: ' + path);
    }
  }
  if (committed) await git(binding, 'diff', '--quiet', head, '--', ...files.map(pair => pair[1]));
}

export function installFinish(api, native, packageRoot, resolve, refresh, current) {
  const reviewer = installReviewer(api, native, packageRoot, resolve);
  let draft, operation;
  const reset = () => { reviewer.clear(); draft = operation = undefined; };
  for (const event of ['session_switch', 'session_branch', 'session_shutdown']) {
    api.on(event, (_, ctx) => { if (ctx.agent.kind === 'main') reset(); });
  }

  async function check(ctx, item) {
    const binding = await resolve(ctx);
    await checkCandidate(binding, item);
    if (item.review?.kind === 'independent') await reviewer.verify(ctx);
    if (item.input) {
      const plan = readRecord(join(binding.ws.checkoutRoot, PENDING));
      if (!plan || item.plan !== digest(JSON.stringify(plan))) throw Error('Close record changed');
      verifyScope(binding.ws.checkoutRoot, plan.original, item.scope, plan);
      const state = inspectFiles(binding.ws.checkoutRoot, plan);
      if (!state.moved || !state.updated || state.writes.length) throw Error('Close files changed');
    }
    return binding;
  }

  // Work evidence is a host-owned session entry. Never accept a model-provided
  // verdict or OID, including on an interrupted close after the pointer cleared.
  async function close(ctx, binding, params, signal) {
    validateBinding(binding);
    if (operation) throw Error('Another nonllis operation is running');
    reset();
    const root = binding.ws.checkoutRoot;
    const records = ctx.sessionManager.getBranch().filter(e => e.type === 'custom' && e.customType === receipt &&
      e.data.key === binding.key && e.data.repo === binding.ws.repoRoot && e.data.name === params.name).map(e => e.data);
    const work = records.at(-1);
    if (records.some(r => r.project !== digest(binding.project) || !equal(r.caps, binding.capabilities))) {
      throw Error('Review project or settings changed');
    }
    const review = work && { ...work.review, commits: records.flatMap(r => r.review.commits),
      conclusion: records.map(r => r.review.conclusion).join('\n') };
    if (review?.kind === 'independent') review.source = records.map(r => r.review.source).join(', ');
    if (!work || !equal(work.caps, binding.capabilities) || !equal(work.tests, params.tests) ||
        (params.review && !equal(review, params.review))) throw Error('Missing verified work or changed tests/review');
    if (work.review.kind === 'independent') await reviewer.verify(ctx);
    const scope = reviewedScope(records);
    const input = { ...params, review };
    validateCloseInput(input);
    const pending = readRecord(join(root, PENDING));
    const before = await snapshot(binding);
    const completed = readRecord(join(root, '.nonllis/RUNTIME/closed-' + digest(work.name) + '.json'));
    const transfer = work.root !== root;
    if (completed?.oid !== before.head && records.some(r => r.line !== (pending ? pending.line : binding.taskLine))) {
      throw Error('Verified task line changed');
    }
    if (pending && (pending.name !== work.name || !pending.selective)) throw Error('Wrong pending close');
    if (completed?.oid !== before.head) {
      if (pending) {
        verifyScope(root, pending.original, scope, pending);
        await verifyCloseModes(binding, pending, before.head);
      }
      const head = pending?.head ?? before.head;
      if (transfer) {
        // Preserve the reviewed tree across a fast-forward or a merge commit.
        if (root !== binding.ws.repoRoot) throw Error('Transfer only to the main checkout');
        await git(binding, 'merge-base', '--is-ancestor', work.after.head, head);
        await git(binding, 'diff', '--quiet', work.after.head, head, '--');
      } else {
        // 旧回执在记录工作提交时保存的是 Git 简写。升级后仍按当时口径比对，
        // 不能把同名标签产生的 heads/ 前缀当成真实分支名。
        const branch = work.scope === undefined ? (await git(binding, 'symbolic-ref', '--short', 'HEAD')).trimEnd() : before.branch;
        if (head !== work.after.head || branch !== work.after.branch ||
            (!pending && digest(binding.stamp) !== work.binding)) throw Error('Verified binding changed');
      }
      await verifyDependencies(binding, pending, before, work.after);
    }
    const live = await resolve(ctx);
    if (!equal(live.capabilities, binding.capabilities)) throw Error('Settings changed during close');
    let candidate;
    const output = await executeTool('nonllis_task', input, {
      ...binding, packageRoot, signal,
      selectiveClose: {
        head: before.head, branch: before.branch,
        verifyScope: hashes => verifyScope(root, hashes, scope, pending),
        preview(plan) {
          const spec = { archive: true, subject: plan.subject, files: plan.paths.map(path => ({ path })) };
          checkFiles(binding, spec);
          candidate = { spec, head: plan.head };
          return 'Pending selective close';
        },
      },
    });
    if (!output.ok || !candidate) return output;
    const { spec, head } = candidate;
    await refresh(ctx);
    const next = await resolve(ctx);
    const saved = await snapshot(next);
    if (saved.head !== head || head !== before.head || saved.branch !== before.branch || !equal(next.capabilities, binding.capabilities)) throw Error('Close interrupted. Resume with original arguments.');
    const record = readRecord(join(root, PENDING));
    await verifyCloseModes(next, record, saved.head);
    await verifyDependencies(next, record, saved, work.after);
    verifyScope(root, record.original, scope, record);
    const plan = digest(JSON.stringify(record));
    draft = { spec, before: saved, stamp: next.stamp, caps: next.capabilities, input, plan, review, scope };
    return { ok: true, text: 'Pending close. Run eval // nonllis:archive then // nonllis:seal.\n' + JSON.stringify(spec) };
  }

  api.on('agent_end', (_, ctx) => {
    if (ctx.agent.kind === 'main' && operation) reset();
  });

  api.on('tool_call', async (event, ctx) => {
    if (ctx.agent.kind !== 'main') return;
    const items = event.toolName === 'task' ? event.input.tasks ?? [event.input] : [];
    const task = items.find(t => Object.hasOwn(native?.roles ?? {}, t.agent));
    const command = event.toolName === 'eval' && marker.exec(event.input.code?.trim());
    if (!task && !command) {
      // Keep native tools available outside the managed workflow. Reject direct
      // draft replays and ordinary Git shortcuts in an active nonllis project.
      const input = event.toolName === 'eval' ? event.input.code : event.toolName === 'bash' ? event.input.command : '';
      if (current()?.ws && current().capabilities.workflow === 'on' && /\bcommit\s*\.\s*draft\s*\(|\bgit(?:\.exe)?\b[^;&|\n]*?[\s,'"\-](add|stage|commit|commit-tree|update-index|apply|am|cherry-pick|revert|write-tree|update-ref)\b/.test(String(input).replaceAll('\\\n', ''))) {
        return error('Use the verified nonllis selective commit flow');
      }
      return;
    }
    try {
      if (!builtin(api, event.toolName)) throw Error('Native omp tool required');
      if (operation) return error('Another nonllis operation is running');
      const action = task ? (task.agent === role ? 'review' : 'delegate') : command[1];
      const call = event.toolCallId;
      if (action === 'preview') reset();
      operation = { action, call };
      if (task && (task.isolated || task.tools !== undefined || event.input.isolated || event.input.tools !== undefined)) {
        throw Error('Managed dispatch cannot honor custom tools or isolated checkout requests');
      }
      if (task && (items.length !== 1 || task.model !== undefined || task.effort !== undefined)) {
        throw Error('Use a single managed task with native or project preferences');
      }
      if (action === 'delegate') {
        const binding = await resolve(ctx);
        validateBinding(binding);
        if (binding.capabilities.delegation !== 'on') throw Error('Require explicit nonllis delegate on omp');
        const info = active(binding, true);
        if (existsSync(join(info.root, PENDING))) throw Error('Pending close');
        const input = await reviewer.begin(ctx, call, assignment(info, task), binding, !event.input.tasks);
        return { input };
      }
      if (action === 'preview') {
        const binding = await resolve(ctx);
        validateBinding(binding);
        const info = active(binding);
        if (existsSync(join(info.root, PENDING))) throw Error('Pending close');
        const spec = JSON.parse(command[2]);
        validatePreview(spec);
        if (spec.archive || (spec.self && binding.capabilities.delegation !== 'off')) throw Error('Invalid self review');
        checkFiles(binding, spec, relative(info.root, info.dir));
        draft = { spec, models: binding.models, name: info.task.name, stamp: binding.stamp, caps: binding.capabilities,
          evidence: evidence(info, spec), before: await snapshot(binding) };
      }
      const binding = await check(ctx, draft);
      if (action === 'review') {
        if (!draft.patch || draft.input || !['review', 'on'].includes(draft.caps.delegation)) throw Error('Review requires a fresh preview');
        draft.review = undefined;
        const input = await reviewer.begin(ctx, call, handoff(active(binding), draft), binding, !event.input.tasks);
        operation = { action, call, draft };
        return { input };
      }
      if (event.input.language !== 'js' || !!draft.input !== ['archive', 'seal'].includes(action)) throw Error('Wrong draft phase');
      const committing = action === 'commit' || action === 'seal';
      if (committing && (!draft.patch || (!draft.input && !draft.review))) throw Error('Review or preview pending');
      const code = draftCode(draft.spec, draft.before.head, committing ? draft.patch : undefined, draft.name);
      operation = { action, call, draft, code };
      return { input: { language: 'js', code, title: 'nonllis ' + action } };
    } catch (e) { reset(); return error(e); }
  });

  api.on('tool_result', async (event, ctx) => {
    if (ctx.agent.kind !== 'main' || !operation || operation.call !== event.toolCallId) return;
    const { action, draft: item, code } = operation;
    operation = undefined;
    try {
      if (action === 'delegate') return reply(await reviewer.end(ctx, event));
      if (action === 'review') {
        const review = await reviewer.end(ctx, event);
        await check(ctx, item);
        item.review = review;
        return reply(JSON.stringify(review) + '\nRun eval // nonllis:commit');
      }
      if (event.isError || (code && event.input.code !== code)) throw Error('Interrupted nonllis ' + action);
      if (action === 'preview' || action === 'archive') {
        await check(ctx, item);
        const { patch } = JSON.parse(event.content[0].text.replaceAll("\n", ""));
        checkPatch(item.spec.files, patch);
        if (item.caps.delegation === 'off' && !item.input) {
          if (typeof item.spec.self !== 'string' || conclusionProblem(item.spec.self, 'self')) throw Error('Provide a substantive self-check');
          item.review = { kind: 'self', outcome: 'passed', conclusion: item.spec.self };
        }
        item.patch = patch;
        return reply(patch + '\n' + (item.input ? 'Verify these paths and run eval // nonllis:seal' :
          item.review ? 'Run eval // nonllis:commit' : 'Run task with a single nonllis_reviewer.'));
      }
      reset();
      const binding = await resolve(ctx);
      validateBinding(binding);
      if ((item.models && item.models !== binding.models) || binding.stamp !== item.stamp || !equal(binding.capabilities, item.caps)) throw Error('Changed binding');
      const after = await verifyCommit(binding, item.before, item.spec, item.name, item.patch);
      if (item.input) {
        const output = await close(ctx, binding, item.input);
        if (!output.ok) throw Error(output.error);
        return { ...reply(output.text), additionalContext: await refresh(ctx) };
      }
      if (evidence(active(binding), item.spec).signature !== item.evidence.signature) throw Error('Review input changed during commit. Inspect Git.');
      const review = { ...item.review, commits: [after.head] };
      api.appendEntry(receipt, { key: binding.key, root: binding.ws.checkoutRoot, name: item.name, scope: item.evidence.scope,
        repo: binding.ws.repoRoot, line: binding.taskLine, project: digest(binding.project), tests: item.spec.tests, review, after, binding: digest(binding.stamp), caps: item.caps });
      return reply('Verified work ' + after.head + '. Run nonllis_task close with name, summary and identical tests. Review is attached by the host.');
    } catch (e) { reset(); return reply(String(e) + '\n' + (event.isError ? event.content?.[0]?.text : ''), true); }
  });
  return close;
}
