/**
 * git.ts 的提交归属查询单测（任务 12-14-batch-gates / 12-14-wip-checkpoints）。
 *
 * 锁两件事：
 * 1. grep 的**确切命令行**——`archive` 的核对与守卫全靠它，参数错了会静默统计错；
 * 2. 归属判定是**精确整行匹配**，不是子串/前缀匹配。任务名允许 `12-11-fix-exec` 是
 *    `12-11-fix-exec-cwd-override` 的前缀，子串匹配会让归档任务 A 时命中任务 B 的提交，
 *    而守卫是硬拦截、错误文案还引导 `reset --soft`——那会重写别人的历史。
 */

import { describe, expect, it } from "vitest";
import {
  classifyTaskCommits,
  isWipSubject,
  taskCommitsFor,
  type ExecFn,
  type TaskCommit,
} from "../../extensions/nonllis/git.ts";

/** 记录调用参数、返回给定 stdout 的假 exec。 */
function recordingExec(
  stdout: string,
  code = 0,
): { exec: ExecFn; calls: Array<{ args: string[]; cwd?: string }> } {
  const calls: Array<{ args: string[]; cwd?: string }> = [];
  const exec: ExecFn = async (_command, args, options) => {
    calls.push({ args, cwd: options?.cwd });
    return { stdout, stderr: "", code, killed: false };
  };
  return { exec, calls };
}

/** 按 `git log --format=%H\x1f%s\x1f%B\x1e` 的真实形态拼 stdout。 */
function logOutput(records: Array<{ oid: string; subject: string; body?: string }>): string {
  return records
    .map((r) => `${r.oid}\u001f${r.subject}\u001f${r.subject}\n\n${r.body ?? ""}\n\u001e`)
    .join("");
}

describe("taskCommitsFor", () => {
  it("用 --fixed-strings 预筛 + %H/%s/%B 取全部字段，cwd 由调用方决定", async () => {
    const { exec, calls } = recordingExec("");
    await taskCommitsFor(exec, "/repo/backend", "12-14-demo");
    expect(calls[0].args).toEqual([
      "log",
      "--fixed-strings",
      "--grep=Task: 12-14-demo",
      "--format=%H\u001f%s\u001f%B\u001e",
    ]);
    // cwd 是契约（spec/polyrepo.md §ExecFn 适配器契约）：必须是调用方给的目录
    expect(calls[0].cwd).toBe("/repo/backend");
  });

  it("返回 oid + subject，供归档错误文案定位", async () => {
    const { exec } = recordingExec(
      logOutput([{ oid: "aaa111", subject: "feat(task): 实现", body: "Task: 12-14-demo\n" }]),
    );
    expect(await taskCommitsFor(exec, "/r", "12-14-demo")).toEqual([
      { oid: "aaa111", subject: "feat(task): 实现" },
    ]);
  });

  it("归属行必须是正文里的独立一行——前缀相同的其他任务不算", async () => {
    const { exec } = recordingExec(
      logOutput([
        // 名字更长，前缀相同：不能算作 12-11-fix-exec 的提交
        { oid: "bbb222", subject: "fix: 别人的提交", body: "Task: 12-11-fix-exec-cwd-override\n" },
        // 行内提及但不是独立一行
        { oid: "ccc333", subject: "docs: 提到", body: "见 Task: 12-11-fix-exec 那条\n" },
        // 精确归属
        { oid: "ddd444", subject: "fix: 自己的", body: "Task: 12-11-fix-exec\n" },
      ]),
    );
    const commits = await taskCommitsFor(exec, "/r", "12-11-fix-exec");
    expect(commits?.map((c) => c.oid)).toEqual(["ddd444"]);
  });

  it("允许行首尾空白（正文里的 `  Task: x` 也算）", async () => {
    const { exec } = recordingExec(
      logOutput([{ oid: "eee555", subject: "feat: x", body: "  Task: 12-14-demo  \n" }]),
    );
    expect(await taskCommitsFor(exec, "/r", "12-14-demo")).toHaveLength(1);
  });

  it("空输出 = 空数组（查到了但没有），命令失败 = null（查不了）", async () => {
    const { exec: empty } = recordingExec("\n");
    expect(await taskCommitsFor(empty, "/r", "12-14-demo")).toEqual([]);

    const { exec: failed } = recordingExec("", 128);
    expect(await taskCommitsFor(failed, "/r", "12-14-demo")).toBeNull();
  });

  it("exec 抛异常返回 null，不冒泡", async () => {
    const exec: ExecFn = async () => {
      throw new Error("git not found");
    };
    expect(await taskCommitsFor(exec, "/r", "12-14-demo")).toBeNull();
  });
});

describe("isWipSubject", () => {
  it("认 `wip:` 前缀，大小写不敏感", () => {
    expect(isWipSubject("wip: 半成品")).toBe(true);
    expect(isWipSubject("WIP: 半成品")).toBe(true);
    expect(isWipSubject("feat(task): 正式提交")).toBe(false);
  });

  it("容忍全角冒号与冒号前空格（中文输入法高频笔误）", () => {
    expect(isWipSubject("wip：半成品")).toBe(true);
    expect(isWipSubject("wip  : 半成品")).toBe(true);
  });

  it("没有冒号前缀的 `wip xxx` 不算——宁可漏识别也不误伤正式提交", () => {
    // 约定是显式的：`wip:` / `wip：`。把"以 wip 开头"整类判成检查点，会误伤
    // 形如 "wip the floor" 的正式提交；漏识别的代价（多算一笔工作提交）有
    // archive 的笔数核对兜底，误伤的代价（正式提交被当垃圾丢弃）没有兜底。
    expect(isWipSubject("wip 半成品")).toBe(false);
    expect(isWipSubject("wip-fix")).toBe(false);
  });

  it("前缀出现在 subject 中段不算", () => {
    expect(isWipSubject("chore: 把 wip: 写进说明")).toBe(false);
    expect(isWipSubject("docs: wip")).toBe(false);
  });
});

describe("classifyTaskCommits", () => {
  it("按 subject 前缀分成工作提交与检查点", () => {
    const commits: TaskCommit[] = [
      { oid: "a", subject: "wip: 一" },
      { oid: "b", subject: "feat(task): 正式" },
      { oid: "c", subject: "wip: 二" },
    ];
    const { work, wip } = classifyTaskCommits(commits);
    expect(work.map((c) => c.oid)).toEqual(["b"]);
    expect(wip.map((c) => c.oid)).toEqual(["a", "c"]);
  });

  it("空输入返回两个空数组", () => {
    expect(classifyTaskCommits([])).toEqual({ work: [], wip: [] });
  });
});
