/** 计划路径只参与字符串匹配。读取和 Git 查询的目录永远来自已绑定的检出。 */
import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { posix, relative, resolve, sep } from "node:path";
import type { DelegateContext } from "../../delegate/context.ts";
import { readMetadataText } from "./atomic.ts";
import { checkedPath } from "./close-files.ts";
import type { ExecFn } from "./git.ts";
import { loadReposConfig, type LinesConfig } from "./repos-config.ts";
import { readAllPointers } from "./pointers.ts";
import { isValidLineName, projectWorktrees, type Workspace } from "./workspace.ts";
import {
  collectChangedFiles, explainSpecs, formatSpecList, loadSpecMetas, SPEC_LIST_LIMIT,
  type CodeRootInput, type SpecCandidate, type SpecMatch,
} from "./spec-routing.ts";

type Scope = Pick<DelegateContext, "root" | "line" | "repos"> & Partial<Pick<DelegateContext, "task" | "dir" | "worktreePath">>;
type Plan = { paths: string[]; skipped: number };

/** 指针中的相对路径不证明是本项目的检出。仅在跨检出时核对 Git 登记，限制后续同步读取。 */
export async function routingWorkspace(ws: Workspace, exec: ExecFn): Promise<Workspace> {
  if (ws.inspectionRoots) return ws;
  const roots = new Set([ws.repoRoot, ws.checkoutRoot]);
  const outside = readAllPointers(ws.repoRoot, true).some(({ pointer }) => !roots.has(resolve(ws.repoRoot, pointer.checkout)));
  if (outside) {
    for (const tree of await projectWorktrees(exec, ws)) roots.add(resolve(tree.path));
  }
  return { ...ws, inspectionRoots: roots };
}

/** 未创建的文件也可以匹配。只接受逻辑路径，禁止把输入当作路径表达式或 Git 参数。 */
export function plannedPath(raw: string): string | null {
  const path = raw.replace(/^\.\//, "").replace(/\/$/, "");
  if (!path || path.length > 1024 || path !== path.trim() || path.startsWith("~") ||
      /[\\:*?`\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(path) ||
      path.split("/").some(part => !part || part === "." || part === ".." || part.toLowerCase() === ".git")) return null;
  return path;
}

/** 只解析约定的小节。示例里的标题、命令中的路径与其他小节的反引号都不代表实施计划。 */
export function plannedPaths(prd: string): Plan {
  let active = false, fence = "", skipped = 0;
  const paths = new Set<string>();
  for (const line of prd.split(/\r?\n/)) {
    if (fence) {
      const end = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (end?.[1].startsWith(fence)) fence = "";
      continue;
    }
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (opening) {
      fence = opening[1];
      continue;
    }
    if (/^ {0,3}#{1,6}(?:\s|$)/.test(line)) {
      active = /^## (?:Planned Paths|计划路径)$/.test(line.trim());
      continue;
    }
    if (!active || !line.trim()) continue;
    const item = /^ {0,3}- `([^`]+)`\s*$/.exec(line);
    const path = item && plannedPath(item[1]);
    if (path) paths.add(path);
    else skipped++;
  }
  return { paths: [...paths].sort(), skipped };
}

function readPlan({ root, dir }: Scope): Plan {
  if (!dir) return { paths: [], skipped: 0 };
  try {
    const file = checkedPath(root, relative(root, dir).split(sep).join("/") + "/prd.md");
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return { paths: [], skipped: 0 };
    if (stat.nlink === 1) return plannedPaths(readMetadataText(file));
  } catch { /* 辅助路由失败时，不改变任务启动或接续结果。 */ }
  return { paths: [], skipped: 1 };
}

function inputsFor({ task, repos, root }: Scope): CodeRootInput[] {
  const bases = (id?: string): string[] => {
    const extras = task?.extra ?? {};
    const perRepo = extras.worktree_bases;
    const base = perRepo !== null && typeof perRepo === "object" && id !== undefined
      ? (perRepo as Record<string, unknown>)[id] : undefined;
    return [base, extras.base_branch, "main", "master"].filter((v): v is string => typeof v === "string" && !v.startsWith("-"));
  };
  const inputs = (repos ?? []).filter(repo => existsSync(repo.root)).map(repo =>
    ({ root: repo.root, prefix: repo.path === "." ? "" : repo.path, bases: bases(repo.id) }));
  // 只有同一检出才去重。异地根成员仍需采集纪律根的元数据。
  if (inputs.some(repo => repo.root === root)) return inputs;
  return [...inputs, { root, bases: bases() }];
}

function layout(ctx: Scope) {
  if (realpathSync(ctx.root) !== resolve(ctx.root)) throw Error("检出路径已变化，请重新查询。");
  if (!ctx.repos) {
    if (existsSync(checkedPath(ctx.root, ".nonllis/repos.json"))) throw Error("成员清单已变化，请重新查询。");
    return { members: [] as string[], lines: undefined };
  }
  const config = loadReposConfig(ctx.root);
  if (!config.ok) throw Error("Cannot verify member paths.");
  const { root, repos, lines } = config.config;
  const members = repos.map(repo => posix.join(root, repo.path).replace(/\/$/, "")).sort((a, b) => b.length - a.length);
  if (new Set(members).size !== members.length) throw Error("成员路径重复，无法确认规范命中归属。");
  // 一个改动只能有一个来源。不同的逻辑成员也可能被选线配置映射到同一个实际检出。
  if (ctx.line && lines && new Set(lines.repos.map(repo => repo.id)).size !== lines.repos.length) {
    throw Error("线成员标识重复，无法确认规范命中归属。");
  }
  if (new Set(ctx.repos.map(repo => resolve(repo.root))).size !== ctx.repos.length) {
    throw Error("实际检出重复，无法确认规范命中归属。");
  }
  // 成员视图保存真实路径。清单内的目录若被链接替换，不能向其目标发起 Git 查询。
  for (const repo of ctx.repos) {
    const spec = repos.find(item => item.id === repo.id);
    if (!spec || posix.join(root, spec.path).replace(/\/$/, "") !== repo.path) throw Error("Verify member manifest path.");
    if (ctx.worktreePath) {
      // 登记由调用方核对。防止两次检查之间成员根被链接或独立仓库替换。
      if (realpathSync(repo.root) !== repo.root || !lstatSync(resolve(repo.root, ".git")).isFile()) {
        throw Error("任务树检出已变化，请重新查询。");
      }
      continue;
    }
    const lineRepo = ctx.line && lines?.repos.find(item => item.id === repo.id);
    const expected = lineRepo && !repo.fallback ? posix.join(lines!.dir, ctx.line!, lineRepo.path) : repo.path;
    const target = expected === "." ? ctx.root : checkedPath(ctx.root, expected.replace(/\/$/, ""), true);
    if (target !== repo.root) throw Error("Verify member checkout.");
  }
  return { members, lines };
}

const under = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + "/");

// 线成员本身是 "." 时，目录首段不能区分代码和客户。只枚举已配置容器，不探测计划里的文件。
function lineCheckouts(ctx: Scope, lines?: LinesConfig) {
  const names = new Set<string>();
  if (ctx.line) names.add(ctx.line);
  if (!lines?.repos.some(repo => posix.normalize(repo.path).replace(/\/$/, "") === ".")) return names;
  const container = lines.dir ? checkedPath(ctx.root, lines.dir, true) : ctx.root;
  if (!existsSync(container)) return names;
  for (const entry of readdirSync(container, { withFileTypes: true })) {
    if (!isValidLineName(entry.name)) continue;
    if (entry.isSymbolicLink() || (entry.isDirectory() &&
        lstatSync(resolve(container, entry.name, ".git"), { throwIfNoEntry: false }))) names.add(entry.name);
  }
  return names;
}

function physicalLine(path: string, member: string | undefined, names: Set<string>, lines?: LinesConfig) {
  if (!lines || (lines.dir && !under(path, lines.dir))) return false;
  if (lines.dir && !member) return true;
  const candidate = path.slice(lines.dir ? lines.dir.length + 1 : 0).split("/")[0];
  return isValidLineName(candidate) && lines.repos.some(repo => {
    const prefix = posix.normalize(repo.path).replace(/\/$/, "");
    return prefix === "." ? names.has(candidate) : under(path, posix.join(lines.dir, candidate, prefix));
  });
}

function otherLine(path: string, line?: string | null) {
  if (line === undefined) return false;
  const match = /^\.nonllis\/(?:spec|tasks)\/lines\/([^/]+)/.exec(path);
  return match !== null && match[1] !== line;
}

/** 查询和路由共用检出归属，避免异地根成员回退到平台的同名文件。传入已校验的逻辑路径。 */
export function specPathResolver(ctx: Scope, scope = layout(ctx)) {
  const { members, lines } = scope;
  const checkouts = lineCheckouts(ctx, lines);
  const line = ctx.repos ? ctx.line ?? null : undefined;
  const tree = ctx.repos && ctx.worktreePath && posix.normalize(ctx.worktreePath).replace(/\/$/, "");
  const memberFor = (path: string) => members.find(p => p !== "." && under(path, p));
  function locate(path: string) {
    // 根成员的代码可在另一条线，纪律文件仍归平台。在两个检出之间按逻辑路径选择唯一的改动来源。
    const member = memberFor(path);
    const owner = member ?? (members.includes(".") && !under(path, ".nonllis") ? "." : undefined);
    const repo = owner ? ctx.repos?.find(repo => repo.path === owner) : undefined;
    if (otherLine(path, line) || physicalLine(path, member, checkouts, lines) || (tree && under(path, tree)) || (owner && !repo)) {
      return null;
    }
    return { member, repo };
  }
  return { locate, memberFor };
}

/** 没有 exec 时只匹配计划，启动回执无须再次运行 Git。完整查询才读取每一项匹配依据。 */
export async function specAdvice(ctx: Scope, exec?: ExecFn, explicit: string[] = [], all = false) {
  const warnings: string[] = [];
  const scope = layout(ctx);
  const { members } = scope;
  const line = ctx.repos ? ctx.line ?? null : undefined;
  const specRoot = () => checkedPath(ctx.root, ".nonllis/spec", true);
  const dir = exec && specRoot();
  const hasSpecs = dir && existsSync(dir) && readdirSync(dir).some(name => name !== "index.md");
  const changes = exec && (hasSpecs || all) ? await collectChangedFiles(exec, inputsFor(ctx)) : undefined;
  // Git 采集不能锁定用户的工作区。先复核布局，再同轮读取 PRD 和规范，避免混用新计划和旧规则。
  if (changes && JSON.stringify(scope) !== JSON.stringify(layout(ctx))) throw Error("成员布局已变化，请重新查询。");
  const { locate } = specPathResolver(ctx, scope);
  const plan = readPlan(ctx);
  const candidates = new Map<string, SpecCandidate>();
  function add(path: string, planned: boolean, from?: string) {
    const target = locate(path);
    if (!target) return false;
    const { member, repo } = target;
    if (!planned && from !== (repo ? repo.root : ctx.root)) return false;
    const old = candidates.get(path);
    if (old) {
      if (!planned && old.source === "planned") old.source = "both";
    } else {
      const memberPath = member && path.slice(member.length + 1);
      candidates.set(path, { path, source: planned ? "planned" : "changed", ...(memberPath && { memberPath }) });
    }
    return true;
  }
  for (const raw of explicit) {
    const path = plannedPath(raw);
    if (!path || !add(path, true)) throw Error("请提供当前项目或任务成员的逻辑相对路径，不能使用通配符、客户线目录或工作树前缀。");
  }
  for (const path of plan.paths) if (!add(path, true)) plan.skipped++;
  if (plan.skipped) warnings.push("部分计划路径无效或不在当前任务范围，请核对 PRD 与代码根。");
  const planned = [...candidates.keys()].sort();
  const matches: SpecMatch[] = [];
  if (exec || planned.length) {
    if (changes) {
      if (changes.roots.some(r => r.incomplete)) warnings.push("部分 Git 改动不可用，规范命中可能不完整。");
      for (const { root, prefix, relative } of changes.files) add(prefix ? prefix + "/" + relative : relative, false, root);
    }
    // 优先给计划里的路径显示依据。追加实际变化时，已计划路径只更新来源。
    const paths = [...candidates.values()].sort((a, b) =>
      Number(a.source === "changed") - Number(b.source === "changed") || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const metas = paths.length ? loadSpecMetas(specRoot(), line) : [];
    for (const match of explainSpecs(metas, paths, all, members)) {
      matches.push({ ...match, file: ".nonllis/spec/" + match.file });
    }
  }
  return { planned, matches, warnings };
}

/** 摘要与规范列表顺序一致。用户输入、Git 路径和 read-when 原文不进入系统指引。 */
export function specReasons(matches: SpecMatch[]): string | undefined {
  const shown = matches.slice(0, SPEC_LIST_LIMIT).map(item => item.hits[0]);
  if (!shown.some(hit => hit.source !== "changed")) return;
  return shown.map(hit => hit.source + "/" + hit.kind).join(", ");
}

export async function startSpecNotes(ctx: DelegateContext) {
  const { matches, warnings } = await specAdvice(ctx);
  const files = formatSpecList(matches.map(match => match.file));
  return [...warnings, ...(files ? ["Specs to read: " + files, "Spec reasons: " + specReasons(matches)] : [])];
}
