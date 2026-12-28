/**
 * close 在工作提交之后运行，只有主检出可以产生收尾提交。
 * 写入前固定工作提交、文件内容和日志序号。重试按磁盘及 Git 事实恢复，不盲目重放已执行的动作。
 */
import { realpathSync, unlinkSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { DelegateMode } from "../../delegate/toggle.ts";
import { type CloseInput, validateCloseInput, verifyEvidence } from "./close-evidence.ts";
import { applyFiles, checkedPath, type CloseFiles, digest, inspectFiles, PENDING, readRecord, taskFiles, withCloseLock } from "./close-files.ts";
import type { ExecFn, TaskCommit } from "./git.ts";
import { prepareJournal } from "./journal.ts";
import { clearPointersForTask, readOwnPointer, RUNTIME_DIR } from "./pointers.ts";
import {
  completedTask, isValidTaskName, prepareArchive, readTaskJson, resolveTaskTarget,
  serializeTask, taskCommitStats, TASKS_DIR, writeFileAtomic, type ActionResult, type TaskJson,
} from "./tasks.ts";
import { isValidLineName, type Workspace } from "./workspace.ts";

export interface SelectiveClose {
  head: string;
  branch: string;
  verifyScope?(original: Readonly<Record<string, string>>): void;
  preview(draft: { head: string; paths: string[]; subject: string }): string;
}

interface Plan extends CloseFiles {
  selective?: boolean;
  request: string;
  name: string;
  line: string | null;
  date: string;
  head: string;
  branch: string;
  exactBranch?: true;
  session: number;
  work: TaskCommit[];
}

type Git = (...args: string[]) => Promise<string>;

function gitAt(exec: ExecFn, cwd: string, signal?: AbortSignal): Git {
  return async (...args) => {
    signal?.throwIfAborted();
    const result = await exec("git", ["--literal-pathspecs", ...args], { cwd, timeout: 30_000, signal });
    if (result.code !== 0 || result.killed) throw Error(`git ${args[0]} failed: ${result.stderr.trim() || result.code}`);
    return result.stdout.trimEnd();
  };
}

// 恢复时只接受本地写入的完整记录。另存规范化参数，方便换会话后按原请求重试。
function saveRecord(file: string, data: object) {
  writeFileAtomic(file, JSON.stringify({ checksum: digest(JSON.stringify(data)), data }));
}

/** 工作区解析允许非 Git 降级，实际写入前必须重新确认主检出与每个成员仓的真实根。 */
async function checkRoots(ws: Workspace, exec: ExecFn, git: Git) {
  const [dir, common] = (await git("rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir")).split("\n");
  if (!dir || !common || realpathSync(dir) !== realpathSync(common)) throw Error("Run close in the main checkout.");
  if (ws.repos?.some(repo => repo.fallback)) throw Error("Missing member checkout for this customer line.");
  for (const root of new Set([ws.checkoutRoot, ...(ws.repos ?? []).map(repo => repo.root)])) {
    if (realpathSync(await gitAt(exec, root)("rev-parse", "--show-toplevel")) !== realpathSync(root)) {
      throw Error(`Invalid Git checkout: ${root}. Check the repository configuration.`);
    }
  }
}

function checkPaths(plan: Plan) {
  const { name, line, date, src, dest, journal } = plan;
  const source = line ? `${TASKS_DIR}/lines/${line}/${name}` : `${TASKS_DIR}/${name}`;
  if ((line !== null && !isValidLineName(line)) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      src !== source || dest !== `${TASKS_DIR}/archive/${date.slice(0, 7)}/${name}` ||
      journal.length !== 2 || !/^\.nonllis\/workspace\/non\/journal-\d+\.md$/.test(journal[0].path) ||
      journal[1].path !== ".nonllis/workspace/non/index.md" || !Object.hasOwn(plan.original, "task.json")) {
    throw Error("Invalid close paths. Inspect the task and recovery file.");
  }
}

function pathList(plan: Plan): string[] {
  // 逐文件提交，防止用户在预检后加入同一目录的文件被递归暂存。
  return [
    ...Object.keys(plan.original).flatMap(path => [`${plan.src}/${path}`, `${plan.dest}/${path}`]),
    ...plan.journal.map(write => write.path),
  ];
}

function subject(name: string) {
  return `chore(task): ${name} 归档与 journal`;
}

function report(plan: Plan, oid: string) {
  return [
    `Closed ${plan.name}`, `Work commits: ${plan.work.length}`,
    ...plan.work.map(commit => `  ${commit.oid} ${commit.subject}`),
    `Close-out: ${oid}`, `Archive: ${plan.dest}`, `Session: ${plan.session}`,
    `Journal: ${plan.journal[0].path}`, "index.md updated: current-status / active-documents / session-history.",
  ].join("\n");
}

async function verifyWork(
  input: CloseInput, ws: Workspace, exec: ExecFn, mode: DelegateMode,
  task: TaskJson, stats: Awaited<ReturnType<typeof taskCommitStats>>,
) {
  // 查询失败时清单长度没有意义，先说明覆盖缺口，不能据此让调用方补交工作。
  if (stats.coverage !== "full") throw Error("Incomplete work commit list. Check Git history access in every repository before retrying.");
  if (stats.wip.length) throw Error("Incomplete work commit list. Resolve this task's pending wip: checkpoints before close.");
  if (!stats.work.length) {
    throw Error(`Incomplete work commit list. No commit body contains the exact line "Task: ${input.name}". Check git log --all --format=%H%n%B in each repository.`);
  }
  await verifyEvidence(input, task, ws, exec, mode, stats.work);
}

// 旧计划的 branch 来自 Git 简写，恢复仍用原判据。新计划只去掉本地分支的
// 固定前缀，避免无关标签改变缩写，也保留原本就叫 heads/main 的分支。
async function closeBranch(git: Git, plan?: Plan): Promise<string> {
  if (plan && !plan.exactBranch) return git("symbolic-ref", "--short", "HEAD");
  const ref = await git("symbolic-ref", "HEAD");
  const local = /^refs\/heads\/([^\r\n]+)$/.exec(ref)?.[1];
  if (!local) throw Error("Require a local branch for close.");
  return local;
}

async function preflight(
  input: CloseInput, ws: Workspace, exec: ExecFn, mode: DelegateMode, git: Git, request: string,
): Promise<Plan> {
  const { name, review } = input;
  const root = ws.checkoutRoot;
  const head = await git("rev-parse", "HEAD");
  const branch = await closeBranch(git);
  const archive = await prepareArchive({ action: "archive", name }, ws, exec, true);
  if (!archive.ok) throw Error(archive.error);
  const { task, taskLine, date, stats } = archive;
  if (task.status !== "in_progress" || archive.ambiguous || task.name !== name) {
    throw Error("close requires a unique in_progress task. Check its name, customer line and approval.");
  }
  const src = relative(root, archive.dir).split(sep).join("/");
  const dest = relative(root, archive.dest).split(sep).join("/");
  const original = taskFiles(root, src);
  if (taskLine !== null && taskLine !== ws.line) throw Error("Check the active customer line before closing.");
  checkedPath(root, dest, true);
  await verifyWork(input, ws, exec, mode, task, stats);
  const journal = await prepareJournal({
    task: name, title: task.title, summary: input.summary, tests: input.tests,
    commits: stats.work.map(c => c.oid).join(","), next: input.next,
    decisions: input.decisions,
  }, ws, exec, date, review);
  if (!journal.ok) throw Error(journal.error);
  const plan: Plan = {
    request, name, line: taskLine, date, head, branch, exactBranch: true, src, dest, original,
    metadata: serializeTask(completedTask(task, date, taskLine)),
    work: stats.work.map(({ oid, subject }) => ({ oid, subject })),
    session: journal.result.session, journal: journal.writes,
  };
  checkPaths(plan);
  const dirty = await git("status", "--porcelain", "-z", "--untracked-files=all", "--ignored", "--",
    src, dest, ...journal.writes.map(w => w.path));
  if (dirty) throw Error(`Close path conflict. Inspect uncommitted changes: ${names(dirty).join(", ")}. Include only approved task files in work commits. Recheck review.commits after any change.`);
  const ignored = await exec("git", ["check-ignore", "--", ...pathList(plan)], { cwd: root, timeout: 10_000 });
  if (ignored.code !== 1 || ignored.killed) throw Error("Cannot stage ignored or invalid close-out paths.");
  const files = inspectFiles(root, plan);
  if (files.moved || files.writes.length !== 2 || head !== await git("rev-parse", "HEAD")) {
    throw Error("Close targets or HEAD changed during preflight. Retry after inspection.");
  }
  return plan;
}

function names(output: string) {
  return output.split("\0").filter(Boolean).sort();
}

async function checkCommit(git: Git, plan: Plan, oid: string) {
  const log = await git("show", "-s", "--format=%P%n%s", oid);
  const files = names(await git("diff", "--name-only", "--no-renames", "-z", plan.head, oid));
  if (log !== plan.head + "\n" + subject(plan.name) || JSON.stringify(files) !== JSON.stringify(pathList(plan).sort())) {
    throw Error("HEAD changed unexpectedly. Inspect history before attempting recovery.");
  }
}

function requireComplete(root: string, plan: Plan) {
  const state = inspectFiles(root, plan);
  if (!state.moved || !state.updated || state.writes.length) throw Error("Close files differ from plan.");
}

// 钩子拒绝提交时删除的源文件已从索引消失，再次 git add 会报 pathspec 不存在。
// 只接受空暂存或与本次收尾完全一致的暂存，部分暂存需要人工检查。
async function alreadyStaged(git: Git, paths: string[]) {
  const staged = names(await git("diff", "--cached", "--name-only", "--no-renames", "-z", "HEAD", "--", ...paths));
  if (!staged.length) return false;
  if (JSON.stringify(staged) !== JSON.stringify([...paths].sort()) ||
      await git("diff", "--name-only", "-z", "--", ...paths)) {
    throw Error("Staged close-out files changed. Check the index before retrying.");
  }
  return true;
}

async function finishCommit(git: Git, root: string, plan: Plan) {
  if (await closeBranch(git, plan) !== plan.branch) throw Error("Branch changed during close.");
  const paths = pathList(plan);
  const current = await git("rev-parse", "HEAD");
  if (current === plan.head) {
    if (plan.selective) throw Error("Awaiting selective close commit.");
    requireComplete(root, plan);
    if (!await alreadyStaged(git, paths)) await git("add", "-A", "--", ...paths);
    if (await git("rev-parse", "HEAD") !== plan.head) throw Error("HEAD changed before commit.");
    requireComplete(root, plan);
    await git("commit", "--only", "-m", subject(plan.name), "--", ...paths);
  }
  // Git 可能已提交而响应丢失。核对父提交及完整路径集，不能在新 HEAD 上再提交一次。
  const oid = await git("rev-parse", "HEAD");
  await checkCommit(git, plan, oid);
  if (await git("status", "--porcelain", "-z", "--", ...paths)) throw Error("Close files changed during commit.");
  requireComplete(root, plan);
  return oid;
}

async function recover(
  plan: Plan, input: CloseInput, ws: Workspace, exec: ExecFn, mode: DelegateMode, git: Git,
) {
  checkPaths(plan);
  const state = inspectFiles(ws.checkoutRoot, plan);
  if (plan.line !== null && plan.line !== ws.line) throw Error("Restore the original customer line to resume close.");
  if (await closeBranch(git, plan) !== plan.branch) throw Error("Restore the original branch.");
  const current = await git("rev-parse", "HEAD");
  if (current !== plan.head) {
    await checkCommit(git, plan, current);
    return;
  }
  const read = readTaskJson(join(state.moved ? state.dest : state.src, "task.json"));
  if (!read.ok) throw Error(read.problem);
  await verifyWork(input, ws, exec, mode, read.task, await taskCommitStats(ws, exec, input.name, true));
  await alreadyStaged(git, pathList(plan));
}

interface Receipt {
  request: string;
  oid: string;
  dest: string;
  report: string;
}

/** 对同一请求只写一次。恢复记录仅位于检出内的 RUNTIME，提交路径由任务和日志计划推导。 */
export async function runClose(
  params: Record<string, unknown>, ws: Workspace, exec: ExecFn, mode: DelegateMode = "on", signal?: AbortSignal,
  selective?: SelectiveClose,
): Promise<ActionResult> {
  let stage = "preflight";
  try {
    const root = ws.checkoutRoot;
    if (ws.isWorktree || root !== ws.repoRoot) throw Error("Run close in the main checkout after merging.");
    if (ws.configError || ws.lineWarning) throw Error(ws.configError ?? ws.lineWarning);
    if (typeof mode === "object") throw Error(mode.warning);
    const input = validateCloseInput(params);
    const name = input.name;
    if (!isValidTaskName(name) || name !== params.name || /[\r\n]/.test(name)) throw Error("Invalid task name.");
    const request = digest(JSON.stringify(input));
    const git = gitAt(exec, root, signal);
    return await withCloseLock(root, async (): Promise<ActionResult> => {
      const pending = checkedPath(root, PENDING);
      const receipt = checkedPath(root, `${RUNTIME_DIR}/closed-${digest(name)}.json`);
      await checkRoots(ws, exec, git);
      // 记录含评审、日志原文，不得在未忽略的项目路径生成。
      const runtime = await exec("git", ["check-ignore", "--", PENDING, relative(root, receipt)], { cwd: root, signal, timeout: 10_000 });
      if (runtime.code !== 0 || runtime.killed || runtime.stdout.trim().split("\n").length !== 2) {
        throw Error("Ignore .nonllis/RUNTIME/ in Git before using close.");
      }
      let plan = readRecord<Plan>(pending);
      const target = resolveTaskTarget(ws, name, true);
      if (!target.ok) throw Error(target.error);
      if (plan && !!plan.selective !== !!selective) throw Error("Resume close with the original commit strategy.");
      if (plan && (plan.name !== name || plan.request !== request)) {
        throw Error(`Pending close for ${plan.name}. Resume with its original evidence first.`);
      }
      if (!plan && target.archived) {
        const previous = readRecord<Receipt>(receipt);
        if (!previous || previous.request !== request || join(root, previous.dest) !== target.dir ||
            !/^[a-f0-9]{40,64}$/.test(previous.oid)) throw Error("Task already archived. Inspect its archive and journal.");
        await git("merge-base", "--is-ancestor", previous.oid, "HEAD");
        return { ok: true, text: previous.report };
      }
      const pointer = readOwnPointer(ws);
      if (pointer?.task && pointer.task !== name) throw Error("Another task is active. Check the current task.");
      checkedPath(root, RUNTIME_DIR + "/sessions", true);
      checkedPath(root, RUNTIME_DIR + "/active-task");
      if (plan) {
        stage = "recovery";
        await recover(plan, input, ws, exec, mode, git);
        selective?.verifyScope?.({ ...plan.original });
      } else {
        plan = await preflight(input, ws, exec, mode, git, request);
        signal?.throwIfAborted();
        if (selective) {
          if (plan.head !== selective.head || plan.branch !== selective.branch ||
              await closeBranch(git, plan) !== plan.branch || await git("rev-parse", "HEAD") !== plan.head) {
            throw Error("Verified close base changed.");
          }
          // 不支持的路径必须在移动任务前拒绝，否则恢复时同一份清单也无法提交。
          selective.verifyScope?.({ ...plan.original });
          selective.preview({ head: plan.head, paths: pathList(plan), subject: subject(plan.name) });
          plan.selective = true;
        }
        saveRecord(pending, { ...plan, input });
      }
      if (await git("rev-parse", "HEAD") === plan.head) {
        applyFiles(root, plan, step => { stage = step; });
        stage = "clear task pointers";
        clearPointersForTask(root, name, plan.line);
      }
      stage = "close-out commit";
      // omp 的草稿在宿主 eval 内提交。等待期间保留恢复记录，回执仍须核验实际 Git 对象。
      if (selective && await git("rev-parse", "HEAD") === plan.head) {
        requireComplete(root, plan);
        const paths = pathList(plan);
        if (await alreadyStaged(git, paths)) throw Error("Selective close requires unstaged close paths.");
        return { ok: true, text: selective.preview({ head: plan.head, paths, subject: subject(plan.name) }) };
      }
      const oid = await finishCommit(git, root, plan);
      const text = report(plan, oid);
      stage = "completion receipt";
      saveRecord(receipt, { request, oid, dest: plan.dest, report: text });
      unlinkSync(pending);
      return { ok: true, text };
    });
  } catch (error) {
    const hint = stage === "preflight" ? "" : ` Inspect ${PENDING}, task, archive, journal, index and Git. Retry close with the same arguments.`;
    return { ok: false, error: `close (${stage}): ${(error as Error).message}${hint}` };
  }
}
