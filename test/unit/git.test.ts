/**
 * git.ts 的 countTaskCommits 单测（任务 12-14-batch-gates）。
 *
 * 锁住 grep 的**确切命令行**——`archive` 的核对全靠它，改了参数（少 `--fixed-strings`、
 * 少了 `Task: ` 前缀）就会静默统计错，而错的方向是“看起来像零匹配 → 跳过校验”，
 * 也就是悄悄失去保护。所以这里断言 argv，而不只断言返回值。
 */

import { describe, expect, it } from "vitest";
import { countTaskCommits, type ExecFn } from "../../extensions/nonllis/git.ts";

/** 记录调用参数、返回给定 stdout 的假 exec。 */
function recordingExec(stdout: string, code = 0): { exec: ExecFn; calls: Array<{ args: string[]; cwd?: string }> } {
  const calls: Array<{ args: string[]; cwd?: string }> = [];
  const exec: ExecFn = async (_command, args, options) => {
    calls.push({ args, cwd: options?.cwd });
    return { stdout, stderr: "", code, killed: false };
  };
  return { exec, calls };
}

describe("countTaskCommits", () => {
  it("用 --fixed-strings + `Task: <name>` 前缀，cwd 由调用方决定", async () => {
    const { exec, calls } = recordingExec("aaa\nbbb\n");
    const count = await countTaskCommits(exec, "/repo/backend", "12-14-demo");
    expect(count).toBe(2);
    expect(calls[0].args).toEqual([
      "log",
      "--fixed-strings",
      "--grep=Task: 12-14-demo",
      "--format=%H",
    ]);
    // cwd 是契约（spec/polyrepo.md §ExecFn 适配器契约）：必须是调用方给的目录
    expect(calls[0].cwd).toBe("/repo/backend");
  });

  it("空输出算 0 条（调用方据此跳过校验）", async () => {
    const { exec } = recordingExec("\n\n");
    expect(await countTaskCommits(exec, "/repo", "12-14-demo")).toBe(0);
  });

  it("命令失败返回 null（与 0 条区分开）", async () => {
    const { exec } = recordingExec("", 128);
    expect(await countTaskCommits(exec, "/repo", "12-14-demo")).toBeNull();
  });

  it("exec 抛异常也返回 null，不冒泡", async () => {
    const exec: ExecFn = async () => {
      throw new Error("git not found");
    };
    expect(await countTaskCommits(exec, "/repo", "12-14-demo")).toBeNull();
  });
});
