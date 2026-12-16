/**
 * provision.ts 的单测：slot 分配（env 文件反推 / 端口探测 / occupied.command）、
 * env 渲染（set / inherit / 目标已存在拒绝 / 先校验后写盘）、steps 失败即停、状态文件读写。
 * 不碰 git；命令用 `bash -c` 占位。
 */

import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allocateSlot,
  listWorktreeStates,
  parseEnvText,
  parseOccupiedStdout,
  portMap,
  probePortFree,
  readWorktreeState,
  removeWorktreeState,
  renderEnvFiles,
  renderEnvText,
  runSteps,
  slotFromEnvText,
  worktreeStateFile,
  writeWorktreeState,
} from "../../extensions/nonllis/provision.ts";
import type { EnvConfig, SlotsConfig } from "../../extensions/nonllis/worktree-config.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

function tmp(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-test-prov-")));
  cleanedDirs.push(dir);
  return dir;
}

const exec: ExecFn = async (command, args, opts) => {
  try {
    const { execFileSync } = await import("node:child_process");
    const stdout = execFileSync(command, args, { cwd: opts?.cwd, encoding: "utf8", timeout: opts?.timeout, stdio: ["ignore", "pipe", "pipe"] });
    return { stdout, stderr: "", code: 0, killed: false };
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string };
    return { stdout: String(err.stdout ?? ""), stderr: String(err.stderr ?? ""), code: typeof err.status === "number" ? err.status : 1, killed: false };
  }
};

const SLOTS: SlotsConfig = { range: [1, 4], ports: { pg: 5432, api: 8080 } };
const ENV: EnvConfig = {
  template: "deploy/.env.example",
  target: "deploy/.env",
  set: { HTTP_PORT: "{port.api}", POSTGRES_PORT: "{port.pg}", COMPOSE_PROJECT_NAME: "{project}" },
};

describe("parseEnvText", () => {
  it("跳过注释与空行，剥 export 前缀与成对引号，后者覆盖前者", () => {
    expect(
      parseEnvText("# c\n\nA=1\nexport B = \"x y\"\nB='z'\nC=  v # note\n"),
    ).toEqual({ A: "1", B: "z", C: "v # note" });
  });

  it("无 = 的行忽略", () => {
    expect(parseEnvText("garbage\nK=v")).toEqual({ K: "v" });
  });
});

describe("slotFromEnvText", () => {
  it("按 set 里 {port.<group>} 的键反推 slot，落在 range 内才算", () => {
    expect(slotFromEnvText("HTTP_PORT=8082\nPOSTGRES_PORT=5434\n", ENV, SLOTS)).toEqual({ slot: 2, key: "HTTP_PORT", port: 8082 });
  });

  it("越界 / 非数字 / 无 set → null", () => {
    expect(slotFromEnvText("HTTP_PORT=8090\n", ENV, SLOTS)).toBeNull();
    expect(slotFromEnvText("HTTP_PORT=x\n", ENV, SLOTS)).toBeNull();
    expect(slotFromEnvText("HTTP_PORT=8082\n", { template: "a", target: "b" }, SLOTS)).toBeNull();
  });
});

describe("parseOccupiedStdout", () => {
  it("空白 / 逗号分隔的整数，忽略非数字 token", () => {
    expect(parseOccupiedStdout("1 2\n3,4\nx 5y")).toEqual([1, 2, 3, 4]);
  });
});

describe("probePortFree", () => {
  it("被监听的端口 → false，空闲端口 → true", async () => {
    const server = createServer();
    await new Promise<void>((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
    const port = (server.address() as { port: number }).port;
    expect(await probePortFree(port)).toBe(false);
    server.close();
    expect(await probePortFree(port)).toBe(true);
  });
});

describe("portMap", () => {
  it("基数 + slot，顺序与配置一致", () => {
    expect(portMap(SLOTS, 3)).toEqual({ pg: 5435, api: 8083 });
  });
});

describe("allocateSlot", () => {
  it("其他 worktree 的 env 文件占了 slot 2 → 分配 1（最小空号）", async () => {
    const main = tmp();
    const wt = tmp();
    mkdirSync(join(wt, "deploy"));
    writeFileSync(join(wt, "deploy", ".env"), "HTTP_PORT=8082\n", "utf8");
    const result = await allocateSlot(exec, main, SLOTS, [ENV], [wt]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.slot).toBe(1);
      expect(result.value.ports).toEqual({ pg: 5433, api: 8081 });
      expect(result.value.evidence.join("\n")).toContain("slot 2");
    }
  });

  it("occupied.command 报的 slot 跳过；命令失败 → 失败关闭", async () => {
    const main = tmp();
    const slots: SlotsConfig = { ...SLOTS, occupied: { command: ["bash", "-c", "echo 1 2"], timeout_seconds: 10 } };
    const ok = await allocateSlot(exec, main, slots, [ENV], []);
    expect(ok.ok && ok.value.slot).toBe(3);
    const bad: SlotsConfig = { ...SLOTS, occupied: { command: ["bash", "-c", "exit 3"], timeout_seconds: 10 } };
    const failed = await allocateSlot(exec, main, bad, [ENV], []);
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error).toContain("slots.occupied.command failed");
    }
  });

  it("端口被监听的 slot 跳过；全占用 → 报错并列证据", async () => {
    const main = tmp();
    const server = createServer();
    await new Promise<void>((resolvePromise) => server.listen(5433, "127.0.0.1", resolvePromise));
    try {
      const result = await allocateSlot(exec, main, { range: [1, 1], ports: { pg: 5432 } }, [ENV], []);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain("no free slot in [1, 1]");
        expect(result.error).toContain("pg:5433");
      }
    } finally {
      server.close();
    }
  });
});

describe("renderEnvText", () => {
  const env: EnvConfig = {
    template: "a",
    target: "b",
    set: { HTTP_PORT: "{port.api}", NEW_KEY: "x" },
    inherit: { from: "m", keys: ["GOPROXY", "MISSING"] },
  };

  it("替换已有 KEY= 行（保留缩进与注释行），追加未出现的键；set 优先于 inherit", () => {
    const template = "# head\nHTTP_PORT=8080\n  export GOPROXY = \"old\"\nKEEP=1\n";
    const out = renderEnvText(template, env, { "port.api": "8082" }, { GOPROXY: "https://goproxy.cn" });
    expect(out).toBe("# head\nHTTP_PORT=8082\n  GOPROXY=https://goproxy.cn\nKEEP=1\nNEW_KEY=x\n");
  });

  it("inherit 的键在模板里但主 checkout 没给值 → 行原样保留", () => {
    const out = renderEnvText("GOPROXY=default\n", env, { "port.api": "8082" }, {});
    expect(out).toBe("GOPROXY=default\nHTTP_PORT=8082\nNEW_KEY=x\n");
  });

  it("无尾随换行的模板不会凭空多出空行", () => {
    expect(renderEnvText("K=1", { template: "a", target: "b" }, {}, {})).toBe("K=1");
  });
});

describe("renderEnvFiles", () => {
  it("按序写盘，返回 applied；目标已存在 → 拒绝且零写盘", () => {
    const wt = tmp();
    const main = tmp();
    mkdirSync(join(wt, "deploy"));
    mkdirSync(join(main, "deploy"));
    writeFileSync(join(wt, "deploy", ".env.example"), "HTTP_PORT=8080\n", "utf8");
    writeFileSync(join(main, "deploy", ".env"), "GOPROXY=https://goproxy.cn\n", "utf8");
    const env: EnvConfig[] = [
      { template: "deploy/.env.example", target: "deploy/.env", set: { HTTP_PORT: "{port.api}" }, inherit: { from: "deploy/.env", keys: ["GOPROXY"] } },
    ];
    const result = renderEnvFiles(wt, main, env, { "port.api": "8082" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0].applied).toEqual({ GOPROXY: "https://goproxy.cn", HTTP_PORT: "8082" });
      expect(readFileSync(join(wt, "deploy", ".env"), "utf8")).toBe("HTTP_PORT=8082\nGOPROXY=https://goproxy.cn\n");
    }
    const again = renderEnvFiles(wt, main, env, { "port.api": "8083" });
    expect(again.ok).toBe(false);
    if (!again.ok) {
      expect(again.error).toContain("env target already exists: deploy/.env");
    }
  });

  it("第二条目标已存在 → 第一条也不落盘（先校验后写盘）", () => {
    const wt = tmp();
    writeFileSync(join(wt, "t1"), "A=1\n", "utf8");
    writeFileSync(join(wt, "t2"), "B=1\n", "utf8");
    writeFileSync(join(wt, "out2"), "exists\n", "utf8");
    const env: EnvConfig[] = [
      { template: "t1", target: "out1", set: { A: "2" } },
      { template: "t2", target: "out2", set: { B: "2" } },
    ];
    const result = renderEnvFiles(wt, wt, env, {});
    expect(result.ok).toBe(false);
    expect(existsSync(join(wt, "out1"))).toBe(false);
  });

  it("模板缺失 → 报错", () => {
    const wt = tmp();
    const result = renderEnvFiles(wt, wt, [{ template: "nope", target: "out" }], {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("env template not found");
    }
  });
});

describe("runSteps", () => {
  it("按序执行，argv 与 cwd 渲染占位符；报告带 step 名", async () => {
    const root = tmp();
    const result = await runSteps(exec, "up", [{ name: "one", command: ["bash", "-c", "echo {slot}"], cwd: ".", timeout_seconds: 10 }], { slot: "7" }, root);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]).toContain("Step one: exit 0");
      expect(result.value[0]).toContain("7");
    }
  });

  it("失败即停：第二条失败 → error 含两条报告", async () => {
    const root = tmp();
    const steps = [
      { name: "ok", command: ["bash", "-c", "echo fine"], timeout_seconds: 10 },
      { name: "boom", command: ["bash", "-c", "echo bad >&2; exit 4"], timeout_seconds: 10 },
      { name: "never", command: ["bash", "-c", "touch never"], timeout_seconds: 10 },
    ];
    const result = await runSteps(exec, "up", steps, {}, root);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('step "boom" failed');
      expect(result.error).toContain("Step ok: exit 0");
      expect(result.error).toContain("exit 4");
      expect(result.error).toContain("bad");
    }
    expect(existsSync(join(root, "never"))).toBe(false);
  });
});

describe("状态文件", () => {
  it("写 → 读 → 列 → 删；损坏 / 缺字段读出 null", () => {
    const root = tmp();
    mkdirSync(join(root, ".nonllis", "RUNTIME", "worktrees"), { recursive: true });
    writeFileSync(join(root, ".nonllis", "RUNTIME", "worktrees", "12-16-bad.json"), "{not json", "utf8");
    writeWorktreeState(root, { task: "12-16-foo", slug: "foo", path: "../wt/foo", branch: "feat/foo", slot: 2, ports: { api: 8082 }, project: "erp-wt-foo", env: ["deploy/.env"] });
    const state = readWorktreeState(root, "12-16-foo");
    expect(state).toEqual({ task: "12-16-foo", slug: "foo", path: "../wt/foo", branch: "feat/foo", slot: 2, ports: { api: 8082 }, project: "erp-wt-foo", env: ["deploy/.env"] });
    expect(readWorktreeState(root, "12-16-bad")).toBeNull();
    expect(readWorktreeState(root, "12-16-missing")).toBeNull();
    expect(listWorktreeStates(root).map((s) => s.task)).toEqual(["12-16-foo"]);
    expect(readFileSync(worktreeStateFile(root, "12-16-foo"), "utf8")).toContain('"slot": 2');
    removeWorktreeState(root, "12-16-foo");
    expect(existsSync(worktreeStateFile(root, "12-16-foo"))).toBe(false);
  });

  it("缺必需字段的对象读出 null", () => {
    const root = tmp();
    mkdirSync(join(root, ".nonllis", "RUNTIME", "worktrees"), { recursive: true });
    writeFileSync(worktreeStateFile(root, "x"), JSON.stringify({ task: "x" }), "utf8");
    expect(readWorktreeState(root, "x")).toBeNull();
  });
});
