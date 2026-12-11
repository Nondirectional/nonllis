/**
 * journal.ts — `nonllis_journal` 工具 + `/nonllis-journal` 命令的共用实现（design.md §4）。
 *
 * 设计（design.md §0 / §4）：
 * - tool（模型在 finish 流程中调）与命令（用户手动入口）复用同一个 runJournal，
 *   保证格式与轮转只有一个事实源——命令的价值就是"不经过模型也得到同样正确的落盘"。
 * - 簿记先于写盘：commit 证据、session 号全部解析成功后才开始写文件；
 *   任一 oid 解析失败 → 整条 ok:false，一个字节都不写（design.md §9：不写占位）。
 * - 条目模板与 index.md 三个 @@@auto 区块和 Trellis 原版逐字节一致（D5：保留原结构），
 *   用户的现有工具/阅读习惯可以延续。
 * - 原子写复用 tasks.ts 的 writeFileAtomic；日期复用 localDate；错误一律 { ok: false } 不抛。
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { branch, commitSubject, type ExecFn } from "./git.ts";
import {
  isValidTaskName,
  readActiveTask,
  readTaskJson,
  TASKS_DIR,
  taskRootsFor,
  writeFileAtomic,
  localDate,
} from "./tasks.ts";
import { repoLevelActionError, relativeCheckout, type Workspace } from "./workspace.ts";
import { loadReposConfig } from "./repos-config.ts";

/** journal 条目参数：tool schema 与命令行解析后都归一成这个形状。 */
export interface JournalParams {
  /** 条目标题（必填）。 */
  title: string;
  /** 逗号分隔的 commit oid；省略 = planning session。 */
  commits?: string;
  /** 一句话摘要（必填）。 */
  summary: string;
  /** 决策清单（可多条）。 */
  decisions?: string[];
  /** 测试清单（可多条）。 */
  tests?: string[];
  /** 下一步清单（可多条）。 */
  next?: string[];
  /** 任务目录名；省略取 active 指针，无 active 则用 title。 */
  task?: string;
}

/** runJournal 的返回值；ok=false 时 index.ts / 命令直接展示 error，不写任何文件。 */
export type JournalResult =
  | { ok: true; text: string; session: number; file: string }
  | { ok: false; error: string };

/** journal 文件行数上限：达到后轮转到下一个 Part（Trellis 惯例 2000）。 */
const MAX_JOURNAL_LINES = 2000;

/** workspace 固定路径（design.md §2）。 */
const WORKSPACE_DIR = ".nonllis/workspace/non";
const INDEX_FILE = "index.md";

// ---------------------------------------------------------------------------
// 格式化工具
// ---------------------------------------------------------------------------

/**
 * 让任意文本安全地放进 markdown 表格单元：折叠空白 + 转义 `|`（与 Trellis 的
 * escape_markdown_cell 一致，add_session.py:433）。
 */
function escapeMarkdownCell(text: string): string {
  return text.split(/\s+/).join(" ").replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

/** 可选 bullet 节：无内容时整个节省略（与 Trellis _render_bullet_section 一致）。 */
function renderBulletSection(header: string, items: string[] | undefined, bulletPrefix = "- "): string {
  if (items === undefined || items.length === 0) {
    return "";
  }
  const bullets = items.map((item) => `${bulletPrefix}${item}`).join("\n");
  return `\n\n### ${header}\n\n${bullets}`;
}

// ---------------------------------------------------------------------------
// journal 文件定位 / session 号
// ---------------------------------------------------------------------------

/** 列出 workspace 下所有 journal-N.md，按 N 升序。 */
function listJournalFiles(dir: string): { file: string; n: number }[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const files: { file: string; n: number }[] = [];
  for (const name of entries) {
    const m = /^journal-(\d+)\.md$/.exec(name);
    if (m !== null) {
      files.push({ file: name, n: Number(m[1]) });
    }
  }
  files.sort((a, b) => a.n - b.n);
  return files;
}

/** 统计文本行数（与 wc -l 一致：换行符个数；context.ts 的 readJournalInfo 同语义）。 */
function countLines(text: string): number {
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** 从文本里数出 `## Session N` 的最大 N；没有条目返回 null。 */
function maxSessionInText(text: string): number | null {
  let max: number | null = null;
  for (const m of text.matchAll(/^## Session (\d+):/gm)) {
    const n = Number(m[1]);
    if (max === null || n > max) max = n;
  }
  return max;
}

/**
 * 推断下一个 session 号 = max(index.md 历史表最大号, 所有 journal 文件里 `## Session N` 最大值) + 1。
 * 取两者最大是为了 index 被人为回滚时不写出重复的 Session 号（review-v0.1 D6）；
 * index 读不到时退化为只看 journal，并在结果里标记 degraded 供调用方提示。
 */
function resolveNextSession(dir: string, files: { file: string; n: number }[]): { next: number; degraded: boolean } {
  // index 历史表：截取 session-history 区块内的数据行
  let maxFromIndex: number | null = null;
  try {
    const index = readFileSync(join(dir, INDEX_FILE), "utf8");
    const m = /<!--\s*@@@auto:session-history\s*-->([\s\S]*?)<!--\s*@@@\/auto:session-history\s*-->/m.exec(index);
    if (m !== null) {
      for (const line of m[1].split("\n")) {
        const row = /^\|\s*(\d+)\s*\|/.exec(line);
        if (row !== null) {
          const n = Number(row[1]);
          if (maxFromIndex === null || n > maxFromIndex) maxFromIndex = n;
        }
      }
    }
  } catch {
    // index 缺失 → 只看 journal
  }

  // journal 文件里的 Session 标题：与 index 取最大，避免回滚后重号
  let maxFromJournal: number | null = null;
  for (const { file } of files) {
    try {
      const n = maxSessionInText(readFileSync(join(dir, file), "utf8"));
      if (n !== null && (maxFromJournal === null || n > maxFromJournal)) maxFromJournal = n;
    } catch {
      // 单个文件读不了就跳过
    }
  }
  const next = Math.max(maxFromIndex ?? 0, maxFromJournal ?? 0) + 1;
  return { next, degraded: maxFromIndex === null };
}

// ---------------------------------------------------------------------------
// 条目渲染
// ---------------------------------------------------------------------------

/**
 * journal 的 commit 证据：单仓只有 oid + subject；polyrepo（ws.repos 存在）多记 repo，
 * 纪律根命中为 null、成员仓命中为仓 id，供 Git Commits 表标注 @<repoId>。
 */
type CommitEvidence = { oid: string; subject: string; repo?: string | null };

/**
 * 解析 oid 并返回（subject, 命中仓 id 或 null）。
 *
 * polyrepo：按 [checkoutRoot, ...members] 顺序逐仓 commitSubject，第一个命中即返回。
 * 提交只存在于一个仓里，顺序无碰撞风险；返回 dir 是为了错误文案能列出尝试过的仓。
 * 单仓：行为与原实现完全一致 —— dir = [checkoutRoot]，repo 恒为 null（不带 @ 后缀）。
 */
async function resolveCommitEvidence(
  exec: ExecFn,
  oid: string,
  dirs: { dir: string; repo: string | null }[],
): Promise<{ subject: string; repo: string | null } | null> {
  for (const { dir, repo } of dirs) {
    const subject = await commitSubject(exec, dir, oid);
    if (subject !== null) {
      return { subject, repo };
    }
  }
  return null;
}

/**
 * 渲染一条 journal 条目（与 Trellis generate_session_content 同构，design.md §4）：
 * Session N / marker / Date / Task / Branch / Summary / Decisions（可选）/
 * Git Commits / Testing（可选）/ Status / Next Steps（可选）。
 *
 * evidence 带 repo 时（polyrepo）subject 后追加 ` @<repoId>`；repo 为 null/缺省（单仓，
 * 或 polyrepo 里命中纪律根）时行尾保持原样 —— 单仓字节不变由这一处保证。
 */
function renderEntry(params: {
  session: number;
  title: string;
  date: string;
  task: string;
  branch: string | null;
  summary: string;
  evidence: CommitEvidence[];
  decisions?: string[];
  tests?: string[];
  next?: string[];
}): string {
  const commitTable =
    params.evidence.length === 0
      ? "(No commits - planning session)"
      : [
          "| Hash | Message |",
          "|------|---------|",
          ...params.evidence.map((e) => {
            const suffix = e.repo != null ? ` @${e.repo}` : "";
            return `| \`${e.oid}\` | ${escapeMarkdownCell(e.subject)}${suffix} |`;
          }),
        ].join("\n");

  const branchLine = params.branch === null ? "" : `\n**Branch**: \`${params.branch}\``;

  // 与 Trellis generate_session_content 同构：节与节之间恰好一个空行，
  // 可选节（Decisions/Testing/Next Steps）不提供时整个节省略，不留空壳
  return (
    `\n\n## Session ${params.session}: ${params.title}\n` +
    `<!-- nonllis:session ${params.session} -->\n` +
    `\n` +
    `**Date**: ${params.date}\n` +
    `**Task**: ${params.task}${branchLine}\n` +
    `\n` +
    `### Summary\n` +
    `\n` +
    params.summary +
    renderBulletSection("Decisions", params.decisions) +
    `\n\n### Git Commits\n\n${commitTable}` +
    renderBulletSection("Testing", params.tests, "- [OK] ") +
    `\n\n### Status\n\n[OK] **Completed**` +
    renderBulletSection("Next Steps", params.next) +
    `\n`
  );
}

/** 新 journal Part 的头部（design.md §4，与 Trellis create_new_journal_file 一致；
 *  尾部 `---\n\n` 加上条目前的 `\n\n`，保证 `---` 与首条之间隔三个空行，与初始 journal-1 同形态）。 */
function renderJournalHeader(n: number, date: string): string {
  return `# Journal - non (Part ${n})\n\n> Continuation from \`journal-${n - 1}.md\` (archived at ~${MAX_JOURNAL_LINES} lines)\n> Started: ${date}\n\n---\n\n`;
}

// ---------------------------------------------------------------------------
// index.md 区块替换
// ---------------------------------------------------------------------------

/**
 * 重建 index.md 的三个 @@@auto 区块内容（design.md §4）。
 * 返回 null 表示区块标记缺失（损坏）→ 调用方整条失败不写。
 */
function rebuildIndex(input: {
  original: string;
  activeFile: string;
  totalSessions: number;
  lastActive: string;
  filesTable: string;
  historyRow: string;
}): string | null {
  const lines = input.original.split("\n");
  const out: string[] = [];
  let section: "current-status" | "active-documents" | "session-history" | null = null;
  // B3：session-history 区块内是否已经插入过新行（保证只插一次）
  let historyRowInserted = false;
  // B3：是否已跳过表头行，正拿着第一条数据行/结束标记的位置等插入
  let historyHeaderSeen = false;

  for (const line of lines) {
    if (line.includes("@@@auto:current-status")) {
      section = "current-status";
      out.push(line);
      out.push(`- **Active File**: \`${input.activeFile}\``);
      out.push(`- **Total Sessions**: ${input.totalSessions}`);
      out.push(`- **Last Active**: ${input.lastActive}`);
      continue;
    }
    if (line.includes("@@@/auto:current-status")) {
      section = null;
      out.push(line);
      continue;
    }
    if (line.includes("@@@auto:active-documents")) {
      section = "active-documents";
      out.push(line);
      out.push("| File | Lines | Status |");
      out.push("|------|-------|--------|");
      out.push(input.filesTable);
      continue;
    }
    if (line.includes("@@@/auto:active-documents")) {
      section = null;
      out.push(line);
      continue;
    }
    if (line.includes("@@@auto:session-history")) {
      section = "session-history";
      historyRowInserted = false;
      historyHeaderSeen = false;
      out.push(line);
      continue;
    }
    if (line.includes("@@@/auto:session-history")) {
      // B3 回退：扫完整个区块都没有可锚定的行（表头也被删了）→ 紧贴结束标记前补上，
      // 新行必须出现在区块内，不允许静默丢失
      if (!historyRowInserted) {
        out.push(input.historyRow);
        historyRowInserted = true;
      }
      section = null;
      out.push(line);
      continue;
    }
    // 区块内的旧内容全部丢弃（current-status / active-documents 直接重算）；
    // session-history 保留表头与分隔行，新条目插在分隔行之后（最新在上）
    if (section === "session-history") {
      if (historyRowInserted) {
        out.push(line); // 新行已插入，旧行原样保留
        continue;
      }
      if (!historyHeaderSeen && /^\|\s*#\s*\|/.test(line)) {
        // 表头行 | # | ...：先原样收下，新行要插在它后面（第一条数据行之前）
        historyHeaderSeen = true;
        out.push(line);
        continue;
      }
      if (/^\|[\s:|-]+\|\s*$/.test(line)) {
        // 分隔行 |---|------| / |:---|:----:|...（B3：放宽到 :---: 对齐语法）：其后插入新行
        historyRowInserted = true;
        out.push(line);
        out.push(input.historyRow);
        continue;
      }
      if (line.trim() === "") {
        out.push(line); // 区块内的空行不属于数据行，不触发回退插入
        continue;
      }
      // B3 回退：分隔行没了，这是区块内第一条数据行（或任何非表头非分隔的内容）
      // → 插在它前面；之后旧行原样保留，新行绝不落到区块外
      historyRowInserted = true;
      out.push(input.historyRow);
      out.push(line);
      continue;
    }
    if (section !== null) {
      continue; // current-status / active-documents 区块内的旧行丢弃
    }
    out.push(line);
  }

  // 三个结束标记都必须出现过，否则视为区块损坏（design.md §4：ok:false 不写）
  const text = out.join("\n");
  const hasAll =
    text.includes("@@@auto:current-status") &&
    text.includes("@@@/auto:current-status") &&
    text.includes("@@@auto:active-documents") &&
    text.includes("@@@/auto:active-documents") &&
    text.includes("@@@auto:session-history") &&
    text.includes("@@@/auto:session-history");
  return hasAll ? text : null;
}

/** active-documents 表：所有 journal 文件按号倒序，目标文件 Active，其余 Archived。
 *  行数由调用方算好传入——轮转时新文件尚未落盘，不能在这里读盘。 */
function buildFilesTable(entries: { file: string; n: number; lines: number }[], activeNum: number): string {
  const rows = [...entries]
    .sort((a, b) => b.n - a.n)
    .map(({ file, n, lines }) => `| \`${file}\` | ~${lines} | ${n === activeNum ? "Active" : "Archived"} |`);
  return rows.join("\n");
}

// ---------------------------------------------------------------------------
// /nonllis-journal 命令行解析
// ---------------------------------------------------------------------------

/**
 * 解析命令行参数：`-t <title> -c <oid,oid> -s <summary> [-d <decision>]... [-T <test>]... [-n <next>]... [--task <name>]`。
 * 支持单/双引号（含空格的标题/摘要必须引起来）；返回 JournalParams 或错误。
 * tool 与命令共用 runJournal，参数在这里归一成同一个形状。
 */
export function parseJournalArgs(args: string): { ok: true; params: JournalParams } | { ok: false; error: string } {
  const tokens = tokenize(args);
  const params: JournalParams = { title: "", summary: "" };
  let i = 0;
  while (i < tokens.length) {
    const flag = tokens[i];
    const value = tokens[i + 1];
    if (value === undefined) {
      return { ok: false, error: `flag ${flag} needs a value` };
    }
    switch (flag) {
      case "-t":
        params.title = value;
        break;
      case "-c":
        params.commits = value;
        break;
      case "-s":
        params.summary = value;
        break;
      case "-d": // 可重复：追加到决策清单
        params.decisions = [...(params.decisions ?? []), value];
        break;
      case "-T": // 可重复：追加到测试清单
        params.tests = [...(params.tests ?? []), value];
        break;
      case "-n": // 可重复：追加到下一步清单
        params.next = [...(params.next ?? []), value];
        break;
      case "--task":
        params.task = value;
        break;
      default:
        return { ok: false, error: `unknown flag: ${flag} (expected -t -c -s -d -T -n --task)` };
    }
    i += 2;
  }
  if (params.title.trim() === "") {
    return { ok: false, error: "missing -t <title>" };
  }
  if (params.summary.trim() === "") {
    return { ok: false, error: "missing -s <summary>" };
  }
  return { ok: true, params };
}

/**
 * 按 shell 风格切分参数串：空白分隔，单/双引号内的空白不切分。
 * 只做这一件事——不做转义、不做变量替换（journal 参数用不上）。
 */
function tokenize(args: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: string | null = null;
  let started = false; // 空串 token（如 ''）也保留，行为与 shell 一致
  for (const ch of args) {
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started || current !== "") {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += ch;
    started = true;
  }
  if (quote !== null) {
    // 引号没闭合：照样收下当前片段，让后面的校验报错（title/summary 为空时能看到）
    tokens.push(current);
  } else if (started || current !== "") {
    tokens.push(current);
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

/**
 * 解析显式传入的 task 名到任务目录：按 taskRootsFor(ws) 的候选序先扫活任务区
 * （polyrepo 下先线目录再平铺），B2：找不到再扫 `tasks/archive/<YYYY-MM>/<name>`
 * （任务已归档时，Task/Branch 行仍取自归档后的 task.json）。
 * 返回 null 表示活任务与归档目录里都没有。archive 全局唯一，不按线分。
 */
function resolveTaskDir(ws: Workspace, taskName: string): string | null {
  for (const candidate of taskRootsFor(ws)) {
    const dir = join(candidate.root, taskName);
    if (existsSync(dir)) {
      return dir;
    }
  }
  const archiveRoot = join(ws.checkoutRoot, TASKS_DIR, "archive");
  let months: string[];
  try {
    months = readdirSync(archiveRoot);
  } catch {
    return null; // 没有 archive/ 目录 → 没有归档任务
  }
  for (const month of months) {
    const dir = join(archiveRoot, month, taskName);
    if (existsSync(dir)) {
      return dir;
    }
  }
  return null;
}

/** Task 行取值失败的提示（task 参数指向不存在的任务时）。 */
function taskLineFallback(taskName: string | undefined, ws: Workspace, title: string): { task: string; error?: string } {
  if (taskName !== undefined) {
    const dir = resolveTaskDir(ws, taskName);
    if (dir === null) {
      return { task: title, error: `Task directory not found: .nonllis/tasks/${taskName}` };
    }
    const read = readTaskJson(join(dir, "task.json"));
    return { task: read.ok ? read.task.name : taskName };
  }
  const active = readActiveTask(ws);
  if (active !== null) {
    // B2：指针指向的任务可能刚被归档（目录已移入 archive/、活区已找不到）——
    // 用同名目录在活区/归档区各找一次，找到则 Task 行仍是任务目录名（stale 指针已在 readActiveTask 清理）
    const dir = active.dir ?? resolveTaskDir(ws, active.name);
    if (dir !== null) {
      const read = readTaskJson(join(dir, "task.json"));
      return { task: read.ok ? read.task.name : active.name };
    }
    return { task: title };
  }
  return { task: title };
}

/**
 * 写一条 journal 条目（tool 与命令共用）。
 *
 * 顺序（design.md §4）：
 * 1. 解析 commit 证据（任一 oid 失败 → ok:false，不写任何文件）；
 * 2. 定位目标 journal 文件（行数 ≥ 2000 或写入后超限 → 轮转新 Part）；
 * 3. 推断 session 号（index 历史表最大号 + 1，损坏则回退 journal 标题最大值 + 1）；
 * 4. 追加条目（原子写）+ 重建 index.md 三个区块（原子写）。
 *
 * @param params 条目内容
 * @param ws     工作区视图（checkout 根 + 主 checkout 根 + sessionKey）
 * @param exec   git 查询（commitSubject 用），运行时传 pi.exec
 */
export async function runJournal(params: JournalParams, ws: Workspace, exec: ExecFn): Promise<JournalResult> {
  const title = params.title.trim();
  const summary = params.summary.trim();
  if (title === "" || summary === "") {
    return { ok: false, error: "nonllis_journal requires non-empty `title` and `summary`." };
  }
  // 收口守卫：journal 是仓库级动作，只在主 checkout 执行（worktree 里的 journal 是分叉副本）
  if (ws.isWorktree) {
    return { ok: false, error: await repoLevelActionError(exec, ws, "journal", params.task) };
  }
  const root = ws.checkoutRoot;

  const dir = join(root, WORKSPACE_DIR);
  const files = listJournalFiles(dir);
  if (files.length === 0) {
    return {
      ok: false,
      error: `No journal file in ${WORKSPACE_DIR}/. Run /nonllis-init to create the skeleton first.`,
    };
  }

  // --- 1) commit 证据：先全部解析成功，才允许动盘（design.md §4）---
  const date = localDate();
  const evidence: CommitEvidence[] = [];
  // polyrepo（ws.repos 存在）：oid 按 [纪律根, ...成员仓] 顺序逐仓尝试，任一命中即通过。
  // 提交只会存在于其中一个仓里，顺序无碰撞风险。单仓 dirs 只有一项，行为与原实现相同。
  const memberRepos = ws.repos ?? [];
  const commitDirs = [
    { dir: root, repo: null as string | null },
    ...memberRepos.map((repo) => ({ dir: repo.root, repo: repo.id })),
  ];
  if (params.commits !== undefined && params.commits.trim() !== "") {
    for (const token of params.commits.split(",")) {
      const oid = token.trim();
      if (oid === "") continue;
      const hit = await resolveCommitEvidence(exec, oid, commitDirs);
      if (hit === null) {
        // 单仓（ws.repos === undefined）：文案逐字保持既有形态（无 "in ." 字样，既有
        // journal 用例按子串断言）。polyrepo 才列出试过的仓：纪律根记 "."（相对纪律根
        // 就是自己），成员仓记相对纪律根的 posix 路径（spec §journal 跨仓 oid）。
        // 仓标签取**主检出** rel 而不是 RepoView.rel：有线时后者指向线检出
        // （lines/hy/backend），而错误文案要让人知道「该去哪个仓补提交」，仓的身份由
        // 主检出路径表达（spec 样本形态即 `., backend, frontend`）。主检出根从 manifest
        // 反推（root + path 的合成规则与 repoViewsFor 一致）；manifest 读不到（配置在
        // 会话启动后被破坏）时退化为 RepoView.rel，不阻塞报错。
        if (ws.repos !== undefined) {
          const manifest = loadReposConfig(root);
          const labels = ws.repos.map((repo, index) => {
            if (manifest.ok) {
              const entry = manifest.config.repos[index];
              if (entry !== undefined) {
                return relativeCheckout(root, resolve(root, manifest.config.root, entry.path));
              }
            }
            return relativeCheckout(root, repo.root);
          });
          const tried = [".", ...labels].join(", ");
          return {
            ok: false,
            error: `Cannot resolve commit ${oid}: git show failed or commit not found in ${tried}. Nothing was written.`,
          };
        }
        return {
          ok: false,
          error: `Cannot resolve commit ${oid}: git show failed or commit not found. Nothing was written.`,
        };
      }
      evidence.push({ oid, subject: hit.subject, repo: hit.repo });
    }
  }

  // --- Task 行：显式 task > active 指针 > title；Branch 行：task.json.branch > 当前分支，非 git 省略 ---
  // B2：显式 task 先过名称校验，非法（路径穿越等）直接拒绝，不写文件
  if (params.task !== undefined && !isValidTaskName(params.task)) {
    return { ok: false, error: "invalid task name" };
  }
  const fallback = taskLineFallback(params.task, ws, title);
  if (fallback.error !== undefined) {
    return { ok: false, error: `${fallback.error}. Nothing was written.` };
  }
  let branchName: string | null = null;
  // task.json 里记录的 branch 优先（它是任务 start 时记录的分支，比执行时刻更准确）；
  // 取不到（无任务 / branch 为 null / task.json 损坏）才退到当前分支；非 git 仓库两者都 null → 省略 Branch 行
  if (params.task !== undefined || fallback.task !== title) {
    // B2：fallback.task 可能是归档任务，用 resolveTaskDir 找到实际目录再读
    const taskDir = resolveTaskDir(ws, fallback.task);
    const read = taskDir !== null ? readTaskJson(join(taskDir, "task.json")) : { ok: false as const, problem: "" };
    branchName = read.ok ? read.task.branch : null;
  }
  if (branchName === null) {
    branchName = await branch(exec, root);
  }

  // --- 2) 目标文件与轮转（Trellis 预判：当前行数 + 新条目行数 > 2000 → 新 Part）---
  const latest = files[files.length - 1];
  let currentText: string;
  try {
    currentText = readFileSync(join(dir, latest.file), "utf8");
  } catch {
    return { ok: false, error: `Cannot read ${WORKSPACE_DIR}/${latest.file}.` };
  }

  // --- 3) session 号：index 优先，journal 标题回退 ---
  const { next: session, degraded } = resolveNextSession(dir, files);

  const entry = renderEntry({
    session,
    title,
    date,
    task: fallback.task,
    branch: branchName,
    summary,
    evidence,
    decisions: params.decisions,
    tests: params.tests,
    next: params.next,
  });

  let targetFile = latest.file;
  let targetNum = latest.n;
  let newContent = currentText + entry;
  if (countLines(currentText) >= MAX_JOURNAL_LINES || countLines(newContent) > MAX_JOURNAL_LINES) {
    targetNum = latest.n + 1;
    targetFile = `journal-${targetNum}.md`;
    newContent = renderJournalHeader(targetNum, date) + entry;
  }

  // --- 4) index.md：区块缺失/损坏 → 整条失败不写 ---
  const indexPath = join(dir, INDEX_FILE);
  let indexOriginal: string;
  try {
    indexOriginal = readFileSync(indexPath, "utf8");
  } catch {
    return { ok: false, error: `Cannot read ${WORKSPACE_DIR}/${INDEX_FILE}.` };
  }
  const branchCell = branchName === null ? "-" : `\`${branchName}\``;
  const commitCell =
    evidence.length === 0 ? "-" : evidence.map((e) => `\`${e.oid}\``).join(", ");
  // active-documents 的行数：以本次写入后的最终状态为准（与 Trellis 一致——update_index
  // 在追加之后跑，读到的是追加后的行数）。其他文件读盘；当前文件用追加后的内容算；
  // 轮转产生的新文件还没落盘，也用 newContent 算
  const rotated = targetNum !== latest.n;
  const tableEntries: { file: string; n: number; lines: number }[] = files.map((f) => ({
    ...f,
    lines:
      f.n === latest.n
        ? countLines(rotated ? currentText : newContent)
        : countLines(readFileSync(join(dir, f.file), "utf8")),
  }));
  if (rotated) {
    tableEntries.push({ file: targetFile, n: targetNum, lines: countLines(newContent) });
  }
  const rebuilt = rebuildIndex({
    original: indexOriginal,
    activeFile: targetFile,
    totalSessions: session,
    lastActive: date,
    filesTable: buildFilesTable(tableEntries, targetNum),
    historyRow: `| ${session} | ${date} | ${escapeMarkdownCell(title)} | ${commitCell} | ${branchCell} |`,
  });
  if (rebuilt === null) {
    return {
      ok: false,
      error: `@@@auto markers missing or broken in ${WORKSPACE_DIR}/${INDEX_FILE}. Fix the markers manually, then retry. Nothing was written.`,
    };
  }

  // --- 落盘：journal 先写、index 后写（两步都原子；index 写失败极罕见，journal 已落盘可重试修 index）---
  writeFileAtomic(join(dir, targetFile), newContent);
  writeFileAtomic(indexPath, rebuilt);

  const rotationNote = targetNum === latest.n ? "" : `\nRotated: created ${targetFile} (previous journal reached ~${MAX_JOURNAL_LINES} lines).`;
  const degradedNote = degraded ? "\nNote: session number fell back to scanning journal entries (index history was missing or empty)." : "";
  return {
    ok: true,
    session,
    file: `${WORKSPACE_DIR}/${targetFile}`,
    text: [
      `Recorded session ${session} in ${WORKSPACE_DIR}/${targetFile}`,
      `Task: ${fallback.task}${branchName === null ? "" : ` | branch ${branchName}`}`,
      `Commits: ${evidence.length === 0 ? "(none - planning session)" : evidence.map((e) => e.oid).join(", ")}`,
      `index.md updated: current-status / active-documents / session-history.`,
      `Next: mention the entry location in your finish report (design.md /nonllis-finish step 5).${rotationNote}${degradedNote}`,
    ].join("\n"),
  };
}
