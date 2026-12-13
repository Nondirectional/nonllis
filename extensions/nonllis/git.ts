/**
 * git.ts — 只读 git 查询（branch / dirtyCount / commitSubject / countTaskCommits）。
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

/**
 * 统计「属于某个任务」的提交数：`git log --fixed-strings --grep="Task: <task>" --format=%H`。
 *
 * 依据：`Task: <name>` 是工作提交正文里的任务归属行（spec/commit-workflow.md §任务归属）。
 *
 * 返回值的两种失败必须区分清楚（`archive` 的校验靠这个区分决定是“跳过”还是“不符”）：
 * - `null`：查询本身失败（非 git 仓库 / git 不存在 / 超时）——无法统计；
 * - `0`：查询成功但一条也没匹配——典型是旧任务没写这一行，同样是“无法统计”，
 *   不能当作“零提交”去判它不符。
 */
export async function countTaskCommits(
  exec: ExecFn,
  dir: string,
  task: string,
): Promise<number | null> {
  try {
    const result = await exec(
      "git",
      ["log", "--fixed-strings", `--grep=Task: ${task}`, "--format=%H"],
      { cwd: dir, timeout: TASK_GREP_TIMEOUT_MS },
    );
    if (result.code !== 0) {
      return null;
    }
    return result.stdout.split("\n").filter((line) => line.trim() !== "").length;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch {
    return null;
  }
}
