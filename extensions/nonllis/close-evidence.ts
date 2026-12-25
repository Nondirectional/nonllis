/**
 * close-evidence.ts — `nonllis_task` close 的评审与 Git 工作提交证据核实。
 *
 * 门禁判据见 `workflow.md` §Task tiers、§Sub-agent dispatch 与 `skills/nonllis-check/SKILL.md`，
 * 背景见 `spec/tier.md` §各档差异和 `spec/delegation.md` §职责与证据。
 * - 所有校验错误一律抛 Error，写盘前把问题还给调用方，不降级、不猜测。
 * - 只使用注入的 exec；每条工作提交的 root 已是所属仓绝对路径，exec 的 cwd 按它执行。
 */

import { isAbsolute, resolve } from "node:path";
import type { ExecFn, TaskCommit } from "./git.ts";
import type { TaskJson } from "./tasks.ts";
import type { Workspace } from "./workspace.ts";
import type { DelegateMode } from "../../delegate/toggle.ts";
import { tierRank, type Tier } from "./tier.ts";

/** close 的完整入参（由主会话提供，工具侧只核实证据）。 */
export type CloseInput = {
  name: string;
  summary: string;
  tests: string[];
  decisions?: string[];
  next?: string[];
  review: {
    kind: "independent" | "self";
    outcome: "passed";
    source?: string;
    conclusion: string;
    commits: string[];
  };
};

const FULL_OID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const INVARIANT_FILES = new Set(["pointers.ts", "context.ts", "worktree.ts", "git.ts"]);
const TASK_META_RE = /^\.nonllis\/tasks\//;
// 明确要求结果，不从“没提到失败”推断通过。主会话仍须核实宿主返回的原文。
const PASS = /通过|(?:未发现|无)(?:遗留|阻断|未解决)?(?:问题|缺陷)|(?<![\w./-])(?:pass(?:ed)?|ok|approved|no (?:issues|findings))(?![\w/-]|\.\w)/i;
const FAILED_EN = /(?<![\w./-])(?:fail(?:ed|ures?)?|block(?:ed|ing)|pending|awaiting|in progress|not (?:yet )?(?:verified|approved|pass(?:ed)?|ok)|unable to verify|rejected|unresolved|abort(?:ed)?|cancel(?:led|ed)?|defer(?:red)?|hold|pause[ds]?)(?![\w/-]|\.\w)/i;
const FAILED_CN = /失败|(?:未|没|没有|不|无法|不能|并非|尚未)(?:能|予以|全部|完全|正常|顺利|正式|确认|获得|被)*通过|阻塞|阻断|暂缓|搁置|待评审|待补充|等待|进行中|尚未|无法(?:验证|核实|确认)|未解决|未完成|发现缺陷|存在缺陷|有缺陷|遗留问题|有问题|需(?:要)?修复|中止|取消/;
const LAUNCH = /(?:评审|复核|审查)(?:已|刚)?(?:启动|开始|派发)|(?:启动|开始|派发)(?:独立)?(?:评审|复核|审查)|\b(?:started|launched|spawned)\b/i;
const EMPTY_SOURCE = /^(done|pass(?:ed)?|ok|通过|已完成|完成|reviewer|review|self|check|test|independent|独立|评审|自检|已?启动|started|launched|失败|阻塞)+$/i;

function fail(message: string): never {
  throw new Error(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 测试文件判据；`.nonllis/spec/` 是项目规范文档，不算测试覆盖。 */
function isTestFile(file: string): boolean {
  if (file.startsWith(".nonllis/")) return false;
  return /(^|\/)(test|tests|spec|specs)\//.test(file) || /\.(test|spec)\.[^/]+$/.test(file);
}

/** 收集互不依赖的字段错误。未通过校验的值只用于诊断，绝不补默认通过结论。 */
export function validateCloseInput(params: Record<string, unknown>): CloseInput {
  if (!isRecord(params)) fail("close params must be an object.");
  const errors: string[] = [];
  const allowed = new Set(["action", "name", "summary", "tests", "review", "decisions", "next"]);
  if (Object.keys(params).some(key => !allowed.has(key))) errors.push("Unexpected close parameter.");
  if (params.action !== undefined && params.action !== "close") errors.push("Unexpected action for close.");

  function text(value: unknown, label: string) {
    if (typeof value === "string" && value.trim()) return value.trim();
    errors.push(`${label} must be a non-empty string.`);
    return "";
  }
  function strings(value: unknown, label: string, required = false) {
    if (!Array.isArray(value)) {
      errors.push(`${label} must be an array of strings.`);
      return [];
    }
    if (required && !value.length) errors.push(`${label} must not be empty.`);
    return Array.from(value, (entry, index) => text(entry, `${label}[${index}]`));
  }

  const name = text(params.name, "name");
  const summary = text(params.summary, "summary");
  const tests = strings(params.tests, "tests", true);
  const invalid = tests.flatMap((value, index) => !hasDetail(value) || !passed(value) ? [index] : []);
  if (invalid.length) errors.push(`Each test must name a check and its passing result. Check tests indices ${invalid.join(", ")} (e.g. "npm test passed").`);
  const decisions = params.decisions === undefined ? undefined : strings(params.decisions, "decisions");
  const next = params.next === undefined ? undefined : strings(params.next, "next");
  if (!isRecord(params.review)) {
    fail([...errors, "review must be an object with kind, outcome, conclusion, commits and (if independent) source."].join("\n"));
  }
  const { kind, outcome } = params.review;
  if (kind !== "independent" && kind !== "self") errors.push('review.kind must be "independent" or "self".');
  if (outcome !== "passed") errors.push('review.outcome must be "passed". Stop until the review passes.');
  const conclusion = text(params.review.conclusion, "review.conclusion");
  const problem = conclusion && conclusionProblem(conclusion);
  if (problem) errors.push(problem);
  const source = params.review.source === undefined ? undefined : text(params.review.source, "review.source");
  if (kind === "independent" && (!source || EMPTY_SOURCE.test(source))) errors.push("independent review requires review.source (thread or report ID).");
  const commits = strings(params.review.commits, "review.commits", true);
  if (commits.some(oid => !FULL_OID_RE.test(oid))) {
    errors.push("review.commits contains an incomplete OID. Use git show -s --format=%H <OID> for each reviewed work commit.");
  }
  if (new Set(commits.map(oid => oid.toLowerCase())).size !== commits.length) {
    errors.push("review.commits contains a duplicate OID.");
  }
  if (errors.length || (kind !== "independent" && kind !== "self") || outcome !== "passed") fail(errors.join("\n"));
  return { name, summary, tests, ...(decisions ? { decisions } : {}), ...(next ? { next } : {}),
    review: { kind, outcome, ...(source ? { source } : {}), conclusion, commits } };
}

export function conclusionProblem(conclusion: string): string | undefined {
  if (!hasDetail(conclusion)) return "review.conclusion must be a substantive description, not just DONE or passed.";
  if (LAUNCH.test(conclusion) || !passed(conclusion) || /\b(?:wip|todo)\b/i.test(conclusion))
    return "review.conclusion must describe the verified scope and a passing result.";
}

/** 执行 git 命令，失败或异常一律抛 Error（close 的证据核实不降级）。 */
async function git(exec: ExecFn, root: string, args: string[]): Promise<string> {
  let result: Awaited<ReturnType<ExecFn>>;
  try {
    result = await exec("git", args, { cwd: root, timeout: 10_000 });
  } catch (error) {
    fail(`git ${args.join(" ")} failed in ${root}: ${(error as Error).message}`);
  }
  if (result.code !== 0 || result.killed) fail(`git ${args.join(" ")} failed in ${root}: ${result.stderr.trim() || `exit ${result.code}`}`);
  return result.stdout;
}

/** 按仓根+文件去重累加 `--numstat -z`，只排除 `.nonllis/tasks/<name>/` 元数据。 */
async function diffFacts(
  exec: ExecFn,
  work: Array<TaskCommit & { root: string }>,
): Promise<{ files: number; layers: number; lines: number; addedTests: number; invariant: boolean }> {
  const unique = new Set<string>();
  const layers = new Set<string>();
  let lines = 0;
  let addedTests = 0;
  let invariant = false;
  for (const commit of work) {
    const root = resolve(commit.root);
    const raw = await git(exec, root, [
      "diff-tree", "--no-commit-id", "--numstat", "-z", "-r", "--root", "--no-renames", commit.oid,
    ]);
    // --numstat -z 的每条记录形如 `added\tdeleted\tfile\0`，记录之间用 \0 分隔。
    for (const record of raw.split("\u0000")) {
      if (!record) continue;
      const sep = record.indexOf("\t");
      const second = record.indexOf("\t", sep + 1);
      if (sep < 0 || second < 0) fail("Invalid Git diff. Check the work commits.");
      const file = record.slice(second + 1);
      if (!file || TASK_META_RE.test(file)) continue;
      const added = record.slice(0, sep) === "-" ? 0 : Number(record.slice(0, sep)) || 0;
      const deleted = record.slice(sep + 1, second) === "-" ? 0 : Number(record.slice(sep + 1, second)) || 0;
      lines += added + deleted;
      if (added > 0 && isTestFile(file)) addedTests += added;
      const base = file.split("/").pop() ?? file;
      if (INVARIANT_FILES.has(base)) invariant = true;
      // 去重按仓根+文件，避免跨仓同名文件合并，同时保留同一文件多次提交的增删累计。
      unique.add(root + "\0" + file);
      layers.add(root + "\0" + (file.includes("/") ? file.split("/")[0] : "."));
    }
  }
  return { files: unique.size, layers: layers.size, lines, addedTests, invariant };
}

function triggers(tier: Tier, facts: Awaited<ReturnType<typeof diffFacts>>): string[] {
  if (tier === "trivial") {
    if (facts.layers > 1 || facts.files > 2 || facts.lines > 300 || facts.invariant) {
      fail("trivial 判据已越界，须升档并按对应门禁复核");
    }
    return [];
  }
  const found: string[] = [];
  if (facts.layers >= 2) found.push("跨层改动");
  if (facts.addedTests === 0) found.push("无新增测试覆盖");
  if (facts.lines > 300) found.push(`diff 超过 300 行（${facts.lines} 行）`);
  if (facts.invariant) found.push("碰不变量");
  return found;
}

/** 结论与测试采用同一标准。去除标点、计数和通用状态，至少还应有被检查的对象。 */
export function hasDetail(value: string): boolean {
  const detail = value
    .replace(/\b(?:the|all|has|have|was|is|done|pass(?:ed)?|ok|success(?:ful)?|approved|review(?:er)?|self|check(?:ed)?|tests?|independent|no|issues?|findings|failed|failures?)\b/gi, "")
    .replace(/未发现|无(?:遗留)?问题|独立|评审|审查|复核|检查|自检|验证|校验|测试|验收|全部|已经|已|均|完成|通过|成功|启动|失败|项|个|条|次/g, "");
  return /\p{L}/u.test(detail);
}

/** 同时消费通过和失败的计数。“通过 2 项 失败 0 项”中 2 属于通过，不能被下一项借用。 */
export function passed(value: string): boolean {
  // “未通过 1 项”必须整体归为失败。先取正向计数再检查文本会丢失否定关系。
  const normalized = value.normalize("NFKC")
    .replace(/(?:未|没|没有|不|无法|不能|并非)(?:能|予以|全部|完全|正常|顺利|正式|确认|获得|被)*\s*通过/g, "失败")
    .replace(/\b(?:not|didn't|hasn't|couldn't|cannot|unable to)\s+(?:yet\s+)?(?:pass(?:ed)?|approved|ok|verified)\b/gi, "failed");
  if (!PASS.test(normalized)) return false;
  const counts = /(\d+)\s*(?:项|个|条|次)?\s*(通过|失败|错误|passed|failed|failures?|errors?)|(通过|失败(?:用例)?|错误|passed|failures?|failed|errors?)\s*[:=：]?\s*(\d+)\s*(?:项|个|条|次)?/gi;
  for (const [, before, right, left, after] of normalized.matchAll(counts)) {
    const success = /^(?:通过|passed)$/i.test(left ?? right);
    if (success !== (Number(before ?? after) > 0)) return false;
  }
  const result = normalized.replace(counts, " ")
    .replace(/\b(?:no|without|zero|0|none|free of)\s+(?:unresolved|blocking|blocked|failed|failures?|issues?|defects?|errors?|problems?|risks?|pending)\b/gi, " ")
    .replace(/(?:无|没有|零|未发现|未见|不存在)(?:发现|任何|明显|重大)?(?:遗留|未解决|阻断|阻塞)?(?:问题|缺陷|失败|阻塞|阻断|错误)/g, " ")
    .replace(/失败(?:路径|分支|场景)(?=(?:验证|测试|复核)通过)/g, " ");
  return !FAILED_EN.test(result) && !FAILED_CN.test(result) &&
    !/(?:exit(?: code)?|退出码)\s*[:=：]?\s*-?[1-9]\d*/i.test(result);
}

/**
 * 核实 close 的评审依据与工作提交证据；任何不满足都抛 Error，成功无返回值。
 *
 * - `work` 必须与 `input.review.commits` 严格相等，全部已入对应目标 HEAD 且带精确 `Task:` 归属行；
 * - 按 `mode`、`tier` 和 Git diff 可判定的触发项核对评审类型；
 * - 明确失败、暂缓或 DONE / passed 一类空话不能放行，独立评审需可追溯 source。
 */
export async function verifyEvidence(
  input: CloseInput,
  task: TaskJson,
  ws: Workspace,
  exec: ExecFn,
  mode: DelegateMode,
  work: Array<TaskCommit & { root: string }>,
): Promise<void> {
  if (typeof mode === "object") fail(`delegation configuration is invalid: ${mode.warning}`);
  if (mode !== "on" && mode !== "review" && mode !== "off") fail(`unknown delegation mode: ${String(mode)}`);
  if (ws.isWorktree) fail("close is a repo-level action; run it in the main checkout.");
  if (task.name !== input.name) fail(`task.json name "${task.name}" does not match close name "${input.name}".`);

  const tier = task.tier ?? "normal";
  const floor = task.tier_base !== undefined && tierRank(task.tier_base) > tierRank(tier) ? task.tier_base : tier;
  if (tier !== floor) fail(`task tier was lowered (${floor} -> ${tier}); restore it before close.`);

  const supplied = new Set(input.review.commits.map((oid) => oid.toLowerCase()));
  const seen = new Set<string>();
  for (const commit of work) {
    const oid = commit.oid.toLowerCase();
    if (!FULL_OID_RE.test(commit.oid)) fail(`work commit OID is incomplete: ${commit.oid}`);
    if (typeof commit.root !== "string" || !isAbsolute(commit.root)) fail(`work commit ${commit.oid} needs an absolute root.`);
    if (seen.has(oid)) fail(`work commit ${commit.oid} is listed more than once.`);
    if (!supplied.has(oid)) fail(`work commit ${commit.oid} is not listed in review.commits.`);
    seen.add(oid);
    const root = resolve(commit.root);
    await git(exec, root, ["merge-base", "--is-ancestor", commit.oid, "HEAD"]);
    const raw = await git(exec, root, ["show", "-s", "--format=%H%x1f%s%x1f%b", commit.oid]);
    const [rawOid, rawSubject, ...rest] = raw.trimEnd().split("\u001f");
    if (rawOid === undefined || rawOid.trim().toLowerCase() !== oid || rawSubject === undefined || rest.length === 0) {
      fail(`cannot read work commit ${commit.oid} in ${root}.`);
    }
    if (rawSubject.trim() !== commit.subject.trim()) fail(`work commit ${commit.oid} subject differs from the supplied list.`);
    // 归属只看正文，避免把同名的提交标题当作 Task 行。
    const body = rest.join("\u001f");
    const trailers = body.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("Task: "));
    if (!trailers.includes(`Task: ${input.name}`)) {
      fail(`work commit ${commit.oid} is missing the exact "Task: ${input.name}" line.`);
    }
    if (trailers.some((line) => line !== `Task: ${input.name}`)) {
      fail(`work commit ${commit.oid} has a conflicting Task trailer.`);
    }
  }
  if (seen.size !== supplied.size) fail("review.commits must match the verified work commits exactly.");

  const problem = conclusionProblem(input.review.conclusion.trim());
  if (problem) fail(problem);
  const source = input.review.source?.trim();
  if (input.review.kind === "independent" && !source) fail("independent review requires a traceable review.source.");
  if (mode === "off" && input.review.kind !== "self") fail("delegation is off; self-check evidence is required for every tier.");
  if (mode !== "off" && floor === "large" && input.review.kind !== "independent") {
    fail("independent review is required (tier=large).");
  }
  if (floor !== "trivial" && (mode === "off" || input.review.kind === "independent")) return;
  const found = triggers(floor, await diffFacts(exec, work));
  if (found.length > 0) {
    fail(`independent review is required (tier=${floor}, ${found.join(", ")}).`);
  }
}
