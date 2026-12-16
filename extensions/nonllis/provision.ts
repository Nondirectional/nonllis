/**
 * provision.ts — 声明式装配：slot 分配、环境文件渲染、步骤执行、worktree 状态文件。
 *
 * 这四件事是 non-erp 的 `wt_up.py` 里与项目无关的那部分：算端口、填 env 文件、按序跑命令、
 * 记住装配结果。docker 容器 / 卷这类项目语义不在这里——需要时由 `slots.occupied.command`
 * 以命令形式声明，nonllis 只读它的 stdout。
 *
 * 约束：
 * - 全部失败返回 `{ ok:false, error }`，不抛异常；写盘一律原子（与 pointers/tasks 一致）。
 * - env 目标已存在即拒绝：覆盖手改的 `.env` 是不可恢复的损失。
 * - 状态文件是注入 `Worktree env:` 行的唯一数据源，所以它只放确定值（无时间戳）。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { writeFileAtomic } from "./atomic.ts";
import type { ExecFn } from "./git.ts";
import {
  renderTemplate,
  type EnvConfig,
  type SlotsConfig,
  type StepConfig,
  type TemplateVars,
} from "./worktree-config.ts";

/** 状态文件子目录（相对 repoRoot 的 `.nonllis/RUNTIME/`）。 */
export const WORKTREES_SUBDIR = "worktrees";

/** hook / step 输出回传上限（每个流）。 */
const OUTPUT_LIMIT = 4096;

/** TCP 端口探测超时（毫秒）：本机回环上的 bind 不该慢。 */
const PROBE_TIMEOUT_MS = 2000;

/** worktree 状态文件的内容（字段顺序即写盘顺序，全部确定值）。 */
export interface WorktreeState {
  task: string;
  slug: string;
  /** 相对 repoRoot 的 posix 路径。 */
  path: string;
  branch: string;
  slot?: number;
  /** 端口组：`name -> 端口`，顺序与配置一致。 */
  ports?: Record<string, number>;
  project?: string;
  /** 已渲染的环境文件（相对 worktree 根）。 */
  env?: string[];
}

export type ProvisionResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * 运行期渲染：校验期用样本值过了占位符白名单，但真实 vars 可能缺值（配置了 `{slot}` 却没配 `slots`、
 * 单仓模板用了 `{line}`）。`renderTemplate` 对缺值原样保留 `{...}`，写进 env 文件 / 命令行就是
 * 一个字面量花括号（compose project 名变成 `{project}` 这种错很难事后发现），所以渲染后复核一次。
 */
function renderStrict(template: string, vars: TemplateVars, where: string): { ok: true; text: string } | { ok: false; error: string } {
  const text = renderTemplate(template, vars);
  const missing = [...text.matchAll(/\{([A-Za-z0-9_.-]+)\}/g)].map((m) => m[1]!);
  if (missing.length > 0) {
    return { ok: false, error: `placeholder {${missing[0]}} has no value in ${where} — configure it in worktree.json (slots / project) or drop it from the template` };
  }
  return { ok: true, text };
}

/** 取文本尾部并加截断标记。 */
function tail(text: string, limit = OUTPUT_LIMIT): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) {
    return trimmed;
  }
  return `… (truncated)\n${trimmed.slice(-limit)}`;
}

/** 一条命令的执行结果（hook / step 共用）。 */
export interface CommandRun {
  ok: boolean;
  code: number;
  killed: boolean;
  stdout: string;
  stderr: string;
  seconds: number;
}

/** 跑一条 argv（不经 shell）。异常收敛为 code=-1。 */
export async function runCommand(
  exec: ExecFn,
  argv: string[],
  cwd: string,
  timeoutSeconds: number,
  signal?: AbortSignal,
): Promise<CommandRun> {
  const started = Date.now();
  try {
    const result = await exec(argv[0], argv.slice(1), { cwd, timeout: timeoutSeconds * 1000, signal });
    return {
      ok: result.code === 0 && result.killed !== true,
      code: result.code,
      killed: result.killed ?? false,
      stdout: result.stdout,
      stderr: result.stderr,
      seconds: (Date.now() - started) / 1000,
    };
  } catch (error) {
    return {
      ok: false,
      code: -1,
      killed: false,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
      seconds: (Date.now() - started) / 1000,
    };
  }
}

/** 命令结果的展示块（与 worktree.ts 的 hookReport 同形）。 */
export function commandReport(label: string, run: CommandRun): string {
  const lines = [`Step ${label}: exit ${run.code} (${run.seconds.toFixed(1)}s)`];
  const out = tail(run.stdout);
  const err = tail(run.stderr);
  if (out !== "") {
    lines.push(`--- stdout ---\n${out}`);
  }
  if (err !== "") {
    lines.push(`--- stderr ---\n${err}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// slot 分配
// ---------------------------------------------------------------------------

/** 其他 worktree 的 env 文件里能反推出的 slot 占用：`<worktree 相对路径> <键>=<端口>`。 */
interface SlotEvidence {
  slot: number;
  evidence: string;
}

/** 解析 `KEY=VALUE` 文本（跳过空行与 `#` 注释，剥成对引号与 `export ` 前缀，不做变量展开）。 */
export function parseEnvText(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of text.split("\n")) {
    let line = rawLine.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    if (line.startsWith("export ") || line.startsWith("export\t")) {
      line = line.slice("export".length).trimStart();
    }
    const eq = line.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2) || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

/**
 * 从 env 文件文本反推 slot：对 `set` 里值为 `{port.<group>}` 的键读出端口，
 * `slot = port - ports[group]`，落在 range 内才算。
 */
export function slotFromEnvText(
  text: string,
  env: EnvConfig,
  slots: SlotsConfig,
): { slot: number; key: string; port: number } | null {
  if (env.set === undefined) {
    return null;
  }
  for (const [key, template] of Object.entries(env.set)) {
    const m = /^\{port\.([A-Za-z0-9_-]+)\}$/.exec(template);
    if (m === null) {
      continue;
    }
    const base = slots.ports[m[1]];
    if (base === undefined) {
      continue;
    }
    const value = parseEnvText(text)[key];
    if (value === undefined || !/^\d+$/.test(value)) {
      continue;
    }
    const port = Number(value);
    const slot = port - base;
    if (slot >= slots.range[0] && slot <= slots.range[1]) {
      return { slot, key, port };
    }
  }
  return null;
}

/**
 * 端口是否空闲：在 127.0.0.1 上独占 bind 一次。EADDRINUSE → 占用；
 * 其它错误保守视为占用（不知道就不分配，失败关闭）。
 */
export function probePortFree(port: number): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const server = createServer();
    const timer = setTimeout(() => {
      server.close();
      resolvePromise(false);
    }, PROBE_TIMEOUT_MS);
    server.once("error", () => {
      clearTimeout(timer);
      resolvePromise(false);
    });
    try {
      server.listen({ port, host: "127.0.0.1", exclusive: true }, () => {
        clearTimeout(timer);
        server.close(() => resolvePromise(true));
      });
    } catch {
      // 越界端口是同步 throw 而不是 error 事件；按占用处理（失败关闭）
      clearTimeout(timer);
      resolvePromise(false);
    }
  });
}

/** 解析 `slots.occupied.command` 的 stdout：空白/逗号分隔的整数。 */
export function parseOccupiedStdout(stdout: string): number[] {
  const out: number[] = [];
  for (const token of stdout.split(/[\s,]+/)) {
    if (/^\d+$/.test(token)) {
      out.push(Number(token));
    }
  }
  return out;
}

export interface SlotAllocation {
  slot: number;
  ports: Record<string, number>;
  /** 占用证据（给人看的文本，进 up 返回）。 */
  evidence: string[];
}

/**
 * 分配 slot：range 内最小的、三个来源都没说占用的号。
 * ① `occupied.command`（项目自定义，如 docker 容器）；② 其他 worktree 的 env 目标文件；
 * ③ 本机端口 bind 探测。
 */
export async function allocateSlot(
  exec: ExecFn,
  mainRoot: string,
  slots: SlotsConfig,
  env: EnvConfig[] | undefined,
  otherWorktrees: string[],
  options: { signal?: AbortSignal } = {},
): Promise<ProvisionResult<SlotAllocation>> {
  const occupied = new Set<number>();
  const evidence: string[] = [];
  const [lo, hi] = slots.range;

  if (slots.occupied !== undefined) {
    const run = await runCommand(exec, slots.occupied.command, mainRoot, slots.occupied.timeout_seconds, options.signal);
    if (!run.ok) {
      return {
        ok: false,
        error: [
          `slots.occupied.command failed${run.killed ? " (timeout or cancelled)" : ""}: ${slots.occupied.command.join(" ")}`,
          commandReport("slots.occupied", run),
        ].join("\n"),
      };
    }
    for (const slot of parseOccupiedStdout(run.stdout)) {
      occupied.add(slot);
      evidence.push(`slots.occupied.command reports slot ${slot}`);
    }
  }

  for (const wtPath of otherWorktrees) {
    for (const envEntry of env ?? []) {
      const file = join(wtPath, envEntry.target);
      if (!existsSync(file)) {
        continue;
      }
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      const hit = slotFromEnvText(text, envEntry, slots);
      if (hit !== null) {
        occupied.add(hit.slot);
        evidence.push(`worktree ${wtPath}: ${envEntry.target} ${hit.key}=${hit.port} (slot ${hit.slot})`);
      }
    }
  }

  for (let slot = lo; slot <= hi; slot += 1) {
    if (occupied.has(slot)) {
      continue;
    }
    const ports = portMap(slots, slot);
    const probes = await Promise.all(Object.values(ports).map((port) => probePortFree(port)));
    const busy = Object.entries(ports).filter((_, i) => !probes[i]).map(([name, port]) => `${name}:${port}`);
    if (busy.length > 0) {
      occupied.add(slot);
      evidence.push(`ports in use for slot ${slot}: ${busy.join(", ")}`);
      continue;
    }
    return { ok: true, value: { slot, ports, evidence } };
  }
  return {
    ok: false,
    error: [`no free slot in [${lo}, ${hi}]`, ...evidence.map((line) => `  ${line}`)].join("\n"),
  };
}

/** slot N 的端口组（顺序与配置一致）。 */
export function portMap(slots: SlotsConfig, slot: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, base] of Object.entries(slots.ports)) {
    out[name] = base + slot;
  }
  return out;
}

// ---------------------------------------------------------------------------
// env 渲染
// ---------------------------------------------------------------------------

/**
 * 渲染一个 env 文件：模板逐行处理，`KEY=` 行按生效键值替换；未出现在模板的键追加到末尾。
 * 生效键值 = `set`（渲染后）∪ `inherit`（从主 checkout 读），`set` 优先。纯函数，便于单测。
 *
 * 行识别口径与 parseEnvText 对齐：允许 `export ` 前缀与 `KEY = VALUE` 两侧空白；
 * 替换后统一写成 `KEY=value`（缩进保留）——compose dotenv 读的就是这种形态。
 */
export function renderEnvText(
  template: string,
  env: EnvConfig,
  vars: TemplateVars,
  inherited: Record<string, string>,
): string {
  const effective: Record<string, string> = {};
  for (const key of env.inherit?.keys ?? []) {
    if (inherited[key] !== undefined) {
      effective[key] = inherited[key];
    }
  }
  for (const [key, template2] of Object.entries(env.set ?? {})) {
    // 这里不 strict：纯函数签名不便返回错误；renderEnvFiles 在调用前已对 set 值做过 renderStrict
    effective[key] = renderTemplate(template2, vars);
  }
  const seen = new Set<string>();
  const out = template.split("\n").map((line) => {
    const match = /^(\s*)(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (match === null) {
      return line;
    }
    const [, indent, key] = match;
    if (!(key in effective)) {
      return line;
    }
    seen.add(key);
    return `${indent}${key}=${effective[key]}`;
  });
  // split("\n") 在尾随换行的文本上会多出一个空串元素；追加前先去掉它，追加后再补回换行
  const trailingNewline = out.length > 0 && out[out.length - 1] === "";
  const body = trailingNewline ? out.slice(0, -1) : out;
  const appended: string[] = [];
  for (const [key, value] of Object.entries(effective)) {
    if (!seen.has(key)) {
      appended.push(`${key}=${value}`);
    }
  }
  body.push(...appended);
  if (body.length === 0) {
    return "";
  }
  // 尾随换行只跟随模板原形或本次追加水到末尾；无尾随换行且没追加时不多出空行
  return body.join("\n") + (trailingNewline || appended.length > 0 ? "\n" : "");
}

/** 读主 checkout 的 env 文件（`inherit.from`）；缺失返回空对象。 */
export function readInheritedEnv(mainRoot: string, from: string): Record<string, string> {
  const file = join(mainRoot, from);
  if (!existsSync(file)) {
    return {};
  }
  try {
    return parseEnvText(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

export interface EnvRendered {
  file: string;
  target: string;
  written: string[];
  /** 每条 env 实际生效的键值（供 up 返回与状态文件；不含未渲染的占位符）。 */
  applied: Record<string, string>;
}

/**
 * 按序渲染全部 env 文件到 worktree。目标已存在即拒绝（防覆盖手改）；模板缺失即报错。
 * 先全部校验再写盘：第 2 条的目标已存在时，第 1 条也不该落盘。
 */
export function renderEnvFiles(
  wtRoot: string,
  mainRoot: string,
  env: EnvConfig[],
  vars: TemplateVars,
): ProvisionResult<EnvRendered[]> {
  const planned: Array<EnvRendered & { text: string }> = [];
  for (const entry of env) {
    const templatePath = resolve(wtRoot, entry.template);
    const targetPath = resolve(wtRoot, entry.target);
    if (!existsSync(templatePath)) {
      return { ok: false, error: `env template not found in the worktree: ${entry.template}` };
    }
    if (existsSync(targetPath)) {
      return { ok: false, error: `env target already exists: ${entry.target} — refusing to overwrite` };
    }
    let template: string;
    try {
      template = readFileSync(templatePath, "utf8");
    } catch (error) {
      return { ok: false, error: `cannot read env template ${entry.template}: ${error instanceof Error ? error.message : String(error)}` };
    }
    const inherited = entry.inherit !== undefined ? readInheritedEnv(mainRoot, entry.inherit.from) : {};
    // 与 renderEnvText 的生效键值同序（inherit 先、set 后覆盖）：追加到文件末尾的顺序由它决定
    const applied: Record<string, string> = {};
    for (const key of entry.inherit?.keys ?? []) {
      if (inherited[key] !== undefined) {
        applied[key] = inherited[key];
      }
    }
    for (const [key, value] of Object.entries(entry.set ?? {})) {
      const rendered = renderStrict(value, vars, `env[${entry.target}].set.${key}`);
      if (!rendered.ok) {
        return rendered;
      }
      applied[key] = rendered.text;
    }
    planned.push({ file: targetPath, target: entry.target, written: [], applied, text: renderEnvText(template, entry, vars, inherited) });
  }
  const rendered: EnvRendered[] = [];
  for (const entry of planned) {
    mkdirSync(dirname(entry.file), { recursive: true });
    writeFileAtomic(entry.file, entry.text);
    rendered.push({ file: entry.file, target: entry.target, written: [entry.target], applied: entry.applied });
  }
  return { ok: true, value: rendered };
}

// ---------------------------------------------------------------------------
// steps
// ---------------------------------------------------------------------------

/**
 * 按序执行一个相位的 steps。失败即停：返回失败 step 的报告，已成功的 step 报告也在 error 里
 * （模型需要知道哪一步成功了才知道怎么恢复）。
 */
export async function runSteps(
  exec: ExecFn,
  phase: string,
  steps: StepConfig[],
  vars: TemplateVars,
  cwdRoot: string,
  options: { signal?: AbortSignal } = {},
): Promise<ProvisionResult<string[]>> {
  const reports: string[] = [];
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const label = step.name ?? `${phase}[${i}]`;
    const argv: string[] = [];
    for (const part of step.command) {
      const rendered = renderStrict(part, vars, `steps.${phase}[${i}].command`);
      if (!rendered.ok) {
        return rendered;
      }
      argv.push(rendered.text);
    }
    const cwdRendered = renderStrict(step.cwd ?? ".", vars, `steps.${phase}[${i}].cwd`);
    if (!cwdRendered.ok) {
      return cwdRendered;
    }
    const cwd = resolve(cwdRoot, cwdRendered.text);
    const run = await runCommand(exec, argv, cwd, step.timeout_seconds, options.signal);
    reports.push(commandReport(label, run));
    if (!run.ok) {
      return {
        ok: false,
        error: [
          `step "${label}" failed${run.killed ? " (timeout or cancelled)" : ""} (exit ${run.code}); stopped there.`,
          ...reports,
        ].join("\n"),
      };
    }
  }
  return { ok: true, value: reports };
}

// ---------------------------------------------------------------------------
// 状态文件
// ---------------------------------------------------------------------------

/** 状态文件路径（repo 级，跨 checkout 共享）。 */
export function worktreeStateFile(repoRoot: string, task: string): string {
  return join(repoRoot, ".nonllis", "RUNTIME", WORKTREES_SUBDIR, `${task}.json`);
}

/** 读状态文件；缺失 / 损坏 / 字段不合法 → null（注入静默跳过，status 另行报 anomaly）。 */
export function readWorktreeState(repoRoot: string, task: string): WorktreeState | null {
  const file = worktreeStateFile(repoRoot, task);
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.task !== "string" || typeof obj.path !== "string" || typeof obj.branch !== "string") {
    return null;
  }
  const state: WorktreeState = {
    task: obj.task,
    slug: typeof obj.slug === "string" ? obj.slug : "",
    path: obj.path,
    branch: obj.branch,
  };
  if (typeof obj.slot === "number" && Number.isInteger(obj.slot)) {
    state.slot = obj.slot;
  }
  if (typeof obj.ports === "object" && obj.ports !== null && !Array.isArray(obj.ports)) {
    const ports: Record<string, number> = {};
    for (const [name, value] of Object.entries(obj.ports as Record<string, unknown>)) {
      if (typeof value === "number") {
        ports[name] = value;
      }
    }
    if (Object.keys(ports).length > 0) {
      state.ports = ports;
    }
  }
  if (typeof obj.project === "string" && obj.project !== "") {
    state.project = obj.project;
  }
  if (Array.isArray(obj.env)) {
    state.env = obj.env.filter((item): item is string => typeof item === "string");
  }
  return state;
}

/** 写状态文件（原子）。 */
export function writeWorktreeState(repoRoot: string, state: WorktreeState): void {
  const file = worktreeStateFile(repoRoot, state.task);
  mkdirSync(dirname(file), { recursive: true });
  const ordered: Record<string, unknown> = {
    task: state.task,
    slug: state.slug,
    path: state.path,
    branch: state.branch,
    ...(state.slot !== undefined ? { slot: state.slot } : {}),
    ...(state.ports !== undefined ? { ports: state.ports } : {}),
    ...(state.project !== undefined ? { project: state.project } : {}),
    ...(state.env !== undefined && state.env.length > 0 ? { env: state.env } : {}),
  };
  writeFileAtomic(file, `${JSON.stringify(ordered, null, 2)}\n`);
}

/** 删状态文件；不存在不报错。 */
export function removeWorktreeState(repoRoot: string, task: string): void {
  rmSync(worktreeStateFile(repoRoot, task), { force: true });
}

/** 列出 repoRoot 下全部状态文件（status 用）。损坏文件跳过。 */
export function listWorktreeStates(repoRoot: string): WorktreeState[] {
  const dir = join(repoRoot, ".nonllis", "RUNTIME", WORKTREES_SUBDIR);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: WorktreeState[] = [];
  for (const name of names.sort()) {
    if (!name.endsWith(".json")) {
      continue;
    }
    const state = readWorktreeState(repoRoot, name.slice(0, -".json".length));
    if (state !== null) {
      out.push(state);
    }
  }
  return out;
}

/** 状态文件指向的 worktree 绝对路径（相对 repoRoot）。 */
export function worktreeStatePath(repoRoot: string, state: WorktreeState): string {
  const abs = resolve(repoRoot, state.path);
  return existsSync(abs) ? realpathSync(abs) : abs;
}

/** 相对路径安全形态（与 context.ts 的 safeWorktreePath 同口径，供 polyrepo 读 task.json.worktree_path）。 */
export function safeRelativePath(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === "" || isAbsolute(trimmed) || trimmed.includes("\\")) {
    return null;
  }
  if (/[\u0000-\u001f]/.test(trimmed)) {
    return null;
  }
  if (trimmed.split("/").some((part) => part === "..")) {
    return null;
  }
  return trimmed;
}

/** posix 相对路径（注入与状态文件用；Windows 分隔符统一成 `/`）。 */
export function toPosix(p: string): string {
  return p.split("\\").join("/");
}

/** 判定路径是否在根之下（含相等）。 */
export function isUnder(root: string, child: string): boolean {
  const rel = relative(root, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
