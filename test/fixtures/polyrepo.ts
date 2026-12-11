/**
 * polyrepo 测试夹具（任务 12-11-polyrepo-support，design.md §10）。
 *
 * 用途：在调用方给的临时目录里搭出 PRD 描述的样本结构——
 *   纪律根（根仓，含 .nonllis/repos.json）+ 两个独立 git 成员仓（backend/frontend）
 *   + 每条客户线一份常驻检出（lines/<line>/{backend,frontend}，它们是成员仓的
 *   linked worktree，不是根仓的）。供后续 workspace / context / tasks 的 polyrepo
 *   用例复用；本文件只搭场景，**不含任何 vitest 用例**（夹具自测在
 *   test/unit/polyrepo-fixture.test.ts）。
 *
 * ⚠️ 禁止用于真实项目：本夹具会对目标目录执行 git init / worktree add 等写操作。
 *    严禁对 /home/non/Projects/biohub-platform 等任何真实项目做任何操作（连只读也不需要）；
 *    所有 git 写操作只允许发生在调用方 mkdtempSync 创建的临时目录里。
 *
 * 使用约定：每条用例用独立 tmp（mkdtempSync），用完 cleanup() 递归删除；
 *    无 git 环境下 import 本文件不报错（git 只在 makePolyrepo 被调用时才执行，
 *    测试侧用 GIT_AVAILABLE 守卫跳过，与 test/unit/worktree.test.ts 同款模式）。
 */

import { spawn, spawnSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import type { ExecFn } from "../../extensions/nonllis/git.ts";

/** 夹具里每个仓都用同一对测试身份提交，避免依赖机器上的全局 git 配置。 */
const TEST_GIT_EMAIL = "test@example.com";
const TEST_GIT_NAME = "test";

/**
 * 默认 manifest，逐字段照抄 prd.md R1 / design.md §2.1 的契约示例：
 * root="."（各仓 path 的基准：成员仓就在纪律根之下）、backend/frontend 两仓、
 * lines.dir=lines、lines.env=NONLLIS_LINE。
 * 导出它是为了让测试能直接对比盘上 repos.json 的解析结果。
 */
export const DEFAULT_REPOS_JSON = {
  root: ".",
  repos: [
    { id: "backend", path: "backend", label: "后端" },
    { id: "frontend", path: "frontend", label: "前端" },
  ],
  lines: {
    dir: "lines",
    env: "NONLLIS_LINE",
    repos: [
      { id: "backend", path: "backend" },
      { id: "frontend", path: "frontend" },
    ],
  },
} as const;

/**
 * 成员仓的线分支：backend 按样本口径 `DMS/<LINE大写>/main`。
 * 为什么用大写：样本里 hy 线的 backend 分支是 DMS/HY/main（线目录小写、分支大写）。
 */
function backendBranchFor(line: string): string {
  return `DMS/${line.toUpperCase()}/main`;
}

/** 前端分支：样本 hy 线是历史名 obio（dev/stand-alone-obio），其余线按 dev/stand-alone-<line> 推。 */
function frontendBranchFor(line: string): string {
  return line === "hy" ? "dev/stand-alone-obio" : `dev/stand-alone-${line}`;
}

/** 夹具对外暴露的路径与工具句柄（语义见各字段注释）。 */
export interface PolyrepoFixture {
  /** 临时根目录（已 realpath），cleanup 删的就是它。 */
  tmp: string;
  /** 纪律根 = 根仓 <tmp>/platform 的绝对路径。 */
  platform: string;
  /** backend 成员仓主检出的绝对路径。 */
  backend: string;
  /** frontend 成员仓主检出的绝对路径。 */
  frontend: string;
  /** 第 <line> 条线的检出目录 <platform>/lines/<line>。 */
  lineDir: (line: string) => string;
  /** 线下某个成员仓的检出 <platform>/lines/<line>/<repoId>。 */
  lineRepo: (line: string, repoId: "backend" | "frontend") => string;
  /** <platform>/.nonllis/repos.json 的绝对路径（单仓开关文件）。 */
  reposJson: string;
  /** 覆盖写 repos.json（测试「非法 manifest」用；JSON.stringify 缩进 2，带换行）。 */
  writeReposJson(cfg: unknown): void;
  /** 删掉 repos.json（测试「单仓模式 / 回归锚点」用）。 */
  removeReposJson(): void;
  /** 在 repoRoot 下写一个未跟踪文件制造脏（默认 dirty.txt；传绝对路径则写到那里）。 */
  makeDirty(repoRoot: string, relFile?: string): void;
  /** 真 exec：满足 git.ts 的 ExecFn 签名（cwd 由调用方传），失败不抛、返回非零 code。 */
  exec: ExecFn;
  /** 夹具自用的 git 包装：失败抛出带 stderr 的错误（夹具搭坏了要在搭建期就暴露）。 */
  git(args: string[], cwd: string): Promise<void>;
  /** 递归删除临时根目录。 */
  cleanup(): void;
}

/**
 * 同步跑一条 git 命令，失败直接抛错。
 * 为什么同步：搭建过程是一串有先后依赖的步骤，同步写法简单可靠，出错时堆栈直指搭建代码。
 */
function gitSync(args: string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error !== undefined) {
    throw new Error(`polyrepo fixture: 无法执行 git（可能未安装）：${String(result.error.message)}`);
  }
  if (result.status !== 0) {
    throw new Error(`polyrepo fixture: git ${args.join(" ")} 在 ${cwd} 失败 (code ${result.status}): ${result.stderr.trim()}`);
  }
  return result.stdout;
}

/**
 * 用 spawn 实现的 ExecFn：与运行时 pi.exec 一样「不抛异常、返回 code」，
 * 供后续用例把 fx.exec 注入 resolvePolyWorkspace / dirtyCount 等被测函数。
 * killed 在子进程被信号终止（超时 / abort）时为 true，与 ExecFn 的可选项对齐。
 */
function spawnExec(
  command: string,
  args: string[],
  options?: { cwd?: string; timeout?: number; signal?: AbortSignal },
): Promise<{ stdout: string; stderr: string; code: number; killed: boolean }> {
  return new Promise((resolvePromise) => {
    // error 和 close 可能先后都触发，只让第一个结果生效
    let settled = false;
    const finish = (result: { stdout: string; stderr: string; code: number; killed: boolean }): void => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };
    const child = spawn(command, args, {
      cwd: options?.cwd,
      timeout: options?.timeout,
      signal: options?.signal,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      // spawn 本身失败（比如 git 没装）：按 ExecFn 惯例返回非零 code，不抛异常
      finish({ stdout, stderr: stderr + String(error), code: 127, killed: false });
    });
    child.on("close", (code, signal) => {
      finish({ stdout, stderr, code: code ?? 1, killed: signal !== null });
    });
  });
}

/** 建一个独立成员仓：git init -b main + 一个提交（含一个 README）。 */
function makeMemberRepo(dir: string, name: string): void {
  mkdirSync(dir, { recursive: true });
  // 至少一个文件 + 一个提交：git worktree add 需要仓里有 commit 才能检出
  writeFileSync(join(dir, "README.md"), `# ${name}\n`, "utf8");
  gitSync(["init", "-q", "-b", "main"], dir);
  gitSync(["config", "user.email", TEST_GIT_EMAIL], dir);
  gitSync(["config", "user.name", TEST_GIT_NAME], dir);
  gitSync(["add", "-A"], dir);
  gitSync(["commit", "-q", "-m", `init ${name}`], dir);
}

/**
 * 给一条线建常驻检出：`git -C backend worktree add <platform>/lines/<line>/backend -b <分支> main`。
 * 注意：worktree 是挂在**成员仓**上的（第二三个参数的 cwd 是成员仓），不是根仓——这正是 PRD
 * 强调的样本结构；path 放在 -b 前面是 git worktree add 的合法参数顺序（已实测）。
 */
function addLineWorktrees(platform: string, backend: string, frontend: string, line: string): void {
  // git worktree add 会自己创建中间目录（lines/<line>/），不用预先 mkdir
  gitSync(["worktree", "add", join(platform, "lines", line, "backend"), "-b", backendBranchFor(line), "main"], backend);
  gitSync(["worktree", "add", join(platform, "lines", line, "frontend"), "-b", frontendBranchFor(line), "main"], frontend);
}

/**
 * 搭出完整 polyrepo 结构（全部在调用方给的 tmp 之下）：
 *   <tmp>/platform/                 根仓：.gitignore + .nonllis/repos.json + spec 空壳 + tasks 空目录
 *   <tmp>/platform/backend|frontend  两个独立成员仓（各一个提交）
 *   <tmp>/platform/lines/<line>/…    每条线的成员仓检出（linked worktree）
 * 根仓 .gitignore 忽略 /backend/ /frontend/ /lines/，模拟「成员仓被根仓忽略」的样本结构，
 * 这样根仓 git add -A 时不会把子仓当嵌套仓，根仓 status 保持干净。
 */
export function makePolyrepo(tmp: string, opts?: { lines?: string[]; withReposJson?: boolean }): PolyrepoFixture {
  // withReposJson:false → 不写 manifest，用来验证「文件缺失 = 单仓模式」这条总回滚点
  const withManifest = opts?.withReposJson ?? true;
  const lines = opts?.lines ?? ["hy", "yt"];

  mkdirSync(tmp, { recursive: true });
  // realpath：macOS 上 /var 是 /private/var 的软链，git porcelain 输出的是真实路径，
  // 先归一才能让测试里的路径断言与 worktree list 的输出对得上
  const root = realpathSync(tmp);
  const platform = join(root, "platform");
  const backend = join(platform, "backend");
  const frontend = join(platform, "frontend");
  const reposJsonPath = join(platform, ".nonllis", "repos.json");

  // —— 根仓（纪律根）——
  mkdirSync(join(platform, ".nonllis", "spec"), { recursive: true });
  mkdirSync(join(platform, ".nonllis", "tasks"), { recursive: true });
  writeFileSync(join(platform, ".gitignore"), "/backend/\n/frontend/\n/lines/\n", "utf8");
  writeFileSync(join(platform, ".nonllis", "spec", "index.md"), "", "utf8"); // 空壳即可
  if (withManifest) {
    writeFileSync(reposJsonPath, `${JSON.stringify(DEFAULT_REPOS_JSON, null, 2)}\n`, "utf8");
  }
  gitSync(["init", "-q", "-b", "main"], platform);
  gitSync(["config", "user.email", TEST_GIT_EMAIL], platform);
  gitSync(["config", "user.name", TEST_GIT_NAME], platform);
  gitSync(["add", "-A"], platform);
  gitSync(["commit", "-q", "-m", "init platform"], platform);

  // —— 两个独立成员仓（不是 submodule：根仓没有 .gitmodules，靠 .gitignore 忽略）——
  makeMemberRepo(backend, "backend");
  makeMemberRepo(frontend, "frontend");

  // —— 客户线检出：每个成员仓各挂一份 linked worktree ——
  for (const line of lines) {
    addLineWorktrees(platform, backend, frontend, line);
  }

  const exec = spawnExec;

  return {
    tmp: root,
    platform,
    backend,
    frontend,
    lineDir: (line) => join(platform, "lines", line),
    lineRepo: (line, repoId) => join(platform, "lines", line, repoId),
    reposJson: reposJsonPath,
    writeReposJson: (cfg: unknown) => {
      writeFileSync(reposJsonPath, `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
    },
    removeReposJson: () => {
      rmSync(reposJsonPath, { force: true });
    },
    makeDirty: (repoRoot: string, relFile?: string) => {
      const file = relFile !== undefined && isAbsolute(relFile) ? relFile : join(repoRoot, relFile ?? "dirty.txt");
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, "dirty by polyrepo fixture\n", "utf8");
    },
    exec,
    git: async (args: string[], cwd: string) => {
      const result = await exec("git", args, { cwd });
      if (result.code !== 0) {
        throw new Error(`polyrepo fixture: git ${args.join(" ")} 在 ${cwd} 失败 (code ${result.code}): ${result.stderr.trim()}`);
      }
    },
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
