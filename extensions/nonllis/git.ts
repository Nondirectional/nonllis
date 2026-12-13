/**
 * git.ts — 只读 git 查询（branch / dirtyCount / commitSubject / taskCommitsFor / classifyTaskCommits）。
 *
 * 设计（design.md §5）：
 * - 只跑只读命令，全部走注入的 `exec` 函数（运行时是 pi.exec）。
 *   不直接 import pi —— 一是为了单测能注入假 exec，二是 extension 里的 pi 实例只能从入口函数参数拿到。
 * - 全部失败降级：非 git 仓库 / 命令失败 → 返回 null，绝不阻塞状态注入（错误矩阵最后一行）。
 * - timeout 3000ms：git 查询不该拖慢每轮注入（`countTaskCommits` 扫全历史，单独放宽）。
 */

/**
 * pi.exec 的最小形状。注入用，避免依赖完整的 ExtensionAPI 类型。
 *
 * `cwd` 语义是契约：**它是调用方指定的执行目录（指令，不是建议）**，git.ts 里每条 query
 * 都靠它落到正确的仓——polyrepo 下传的是成员仓根，适配器不得把它覆盖成会话目录
 * （spec/polyrepo.md §ExecFn 适配器契约，task 12-11-fix-exec-cwd-override）。
 */
export type ExecFn = (
  command: string,
  args: string[],
  options?: { cwd?: string; timeout?: number; signal?: AbortSignal },
) => Promise<{ stdout: string; stderr: string; code: number; killed?: boolean }>;

/** 每条 git 查询的超时（毫秒）。 */
const GIT_TIMEOUT_MS = 3000;

/** 扫全历史 grep 比 branch/status 重，单独放宽（spec/commit-workflow.md §任务归属）。 */
const TASK_GREP_TIMEOUT_MS = 10_000;

/** 非阻塞的 git 查询公共实现：code !== 0 或抛异常都返回 null。 */
async function query(
  exec: ExecFn,
  dir: string,
  args: string[],
): Promise<string | null> {
  try {
    const result = await exec("git", args, { cwd: dir, timeout: GIT_TIMEOUT_MS });
    if (result.code !== 0) {
      return null;
    }
    return result.stdout;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch {
    // git 不存在、目录不存在等 —— 全部静默降级
    return null;
  }
}

/**
 * 当前分支名。`git rev-parse --abbrev-ref HEAD`。
 * 非 git 仓库（或 detached HEAD 解析失败）返回 null。
 */
export async function branch(exec: ExecFn, dir: string): Promise<string | null> {
  const out = await query(exec, dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (out === null) {
    return null;
  }
  const name = out.trim();
  return name === "" ? null : name;
}

/**
 * 工作区脏文件数：`git status --porcelain` 的非空行数。
 * 非 git 仓库返回 null（调用方显示 `n/a`）。
 */
export async function dirtyCount(exec: ExecFn, dir: string): Promise<number | null> {
  const out = await query(exec, dir, ["status", "--porcelain"]);
  if (out === null) {
    return null;
  }
  return out.split("\n").filter((line) => line.trim() !== "").length;
}

/**
 * 解析 commit 的 subject：`git show -s --format=%s <oid>`。
 * 供 journal 使用；oid 无法解析时返回 null（调用方整条命令报错，不写占位）。
 */
export async function commitSubject(
  exec: ExecFn,
  dir: string,
  oid: string,
): Promise<string | null> {
  const out = await query(exec, dir, ["show", "-s", "--format=%s", oid]);
  if (out === null) {
    return null;
  }
  const subject = out.trim();
  return subject === "" ? null : subject;
}

/** 一条属于某任务的提交：`archive` 的错误文案需要 oid 才能让人定位。 */
export interface TaskCommit {
  oid: string;
  subject: string;
}

/** git log 的字段分隔符 / 记录分隔符（ / ，正文里不会出现）。 */
const FIELD_SEP = "\u001f";
const RECORD_SEP = "\u001e";

/**
 * 列出「属于某个任务」的提交：`git log --fixed-strings --grep="Task: <task>" --format=%H%x1f%s%x1f%B%x1e`。
 *
 * **归属判定是精确行匹配，不是子串匹配**：任务名只禁 `/ \ \0`（`task-name.ts`），
 * 所以 `12-11-fix-exec` 是 `12-11-fix-exec-cwd-override` 的合法前缀。用 `--grep` 直接当归属依据，
 * 会让归档任务 A 时命中任务 B 的提交——而 `archive` 的守卫是硬拦截，错误文案又引导人
 * `reset --soft`，那会重写 B 的工作提交。所以 `--grep` 只当**预筛**，最终由正文逐行精确比对。
 *
 * 返回 `null` = 查询失败（非 git / 超时）；`[]` = 查到了但一条也不属于本任务。两者严格区分。
 */
export async function taskCommitsFor(
  exec: ExecFn,
  dir: string,
  task: string,
): Promise<TaskCommit[] | null> {
  const trailer = `Task: ${task}`;
  try {
    const result = await exec(
      "git",
      ["log", "--fixed-strings", `--grep=${trailer}`, `--format=%H${FIELD_SEP}%s${FIELD_SEP}%B${RECORD_SEP}`],
      { cwd: dir, timeout: TASK_GREP_TIMEOUT_MS },
    );
    if (result.code !== 0) {
      return null;
    }
    const commits: TaskCommit[] = [];
    for (const record of result.stdout.split(RECORD_SEP)) {
      const [rawOid, rawSubject, ...rest] = record.split(FIELD_SEP);
      if (rawOid === undefined || rawSubject === undefined || rest.length === 0) {
        continue;
      }
      const oid = rawOid.trim();
      if (oid === "") {
        continue;
      }
      const message = rest.join(FIELD_SEP);
      // 精确整行匹配：`Task: <name>` 必须是正文里的独立一行
      const exact = message.split("\n").some((line) => line.trim() === trailer);
      if (exact) {
        commits.push({ oid, subject: rawSubject.trim() });
      }
    }
    return commits;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch {
    return null;
  }
}

/** 中间检查点的提交前缀（spec/commit-workflow.md §中间检查点）。 */
export const WIP_PREFIX = "wip:";

/**
 * 是否是未整理的检查点提交。
 *
 * 容忍全角冒号与空格（`wip：` / `wip 半成品`）：中文输入法下 `wip：` 是高频笔误，
 * 漏识别会让它静默变成"工作提交"，顺手把 `commit_plan` 的笔数核对撑爆。
 */
export function isWipSubject(subject: string): boolean {
  return /^wip\s*[:：]/i.test(subject);
}

/**
 * 把归属本任务的提交分成「工作提交」与「检查点」。
 *
 * 为什么要分：`wip:` 是可丢弃的中间落盘，不是契约里的"那一笔工作提交"；
 * 不排除的话，每做一次检查点就把 `commit_plan` 的核对撑爆一次。
 */
export function classifyTaskCommits(commits: readonly TaskCommit[]): {
  work: TaskCommit[];
  wip: TaskCommit[];
} {
  const work: TaskCommit[] = [];
  const wip: TaskCommit[] = [];
  for (const commit of commits) {
    if (isWipSubject(commit.subject)) {
      wip.push(commit);
    } else {
      work.push(commit);
    }
  }
  return { work, wip };
}
