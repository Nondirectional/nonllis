/**
 * init.ts — `nonllis_init` 工具的实现：创建 `.nonllis/` 骨架 + AGENTS.md 标记块（design.md §3.6）。
 *
 * 设计（design.md §0 / §2 / §3.6）：
 * - 一个 extension、一个数据目录：项目里只有 `.nonllis/`，由本模块生成骨架。
 * - 做成 tool 而非扩展命令：扩展命令只能由用户输入触发，而 init 要被 `/nonllis-init` prompt
 *   指引模型调用、也可能被模型自主触发；tool 在 run 中随时可调。
 * - **不覆盖已有文件**：重复 init 是幂等的（已存在的列入 skipped）——骨架生成只补缺，
 *   绝不动用户已有的 task / journal / spec。
 * - M6：模板先全部读入内存，任一缺失 → 整条 ok:false，一个目录/文件都不建（不留半套骨架）。
 * - AGENTS.md 用 `<!-- NONLLIS:START/END -->` 托管块：块内可以反复更新，块外内容一字不动。
 *   M7：只有 START 没 END（或 END 在 START 前）视为残缺块，从 START 起整体替换，不留第二个 START。
 * - polyrepo：init 是 manifest（`.nonllis/repos.json`）的**生成器**——校验复用
 *   repos-config.ts 的 validateReposConfig，不另写一套；写盘写的是校验规范化后的
 *   config，不是用户传的原始参数（`docs/design.md §0 / §2 / §3`）。
 * - AGENTS.md 块与盘上 manifest 同源：有参数用本次校验规范化后的 config，无参数读盘上
 *   `.nonllis/repos.json` 的形态——避免幂等重跑把 polyrepo 行降级回单仓块
 *   （已有 polyrepo 块的项目无参重跑，块里 `- Repos:` 行必须还在）。
 * - 所有落盘操作包 try/catch：任何异常都转成 `{ ok: false, error }` 返回，绝不向上抛。
 * - 纯函数 + 显式 cwd（与其他模块一致），I/O 只在本模块；单测用临时目录。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { localDate, writeFileAtomic } from "./tasks.ts";
import { validateReposConfig, loadReposConfig, type ReposConfig } from "./repos-config.ts";

/** runInit 的返回值：created = 本次新建的文件，skipped = 已存在而跳过的文件。 */
export type InitResult =
  | { ok: true; created: string[]; agentsMd: string; skipped: string[] }
  | { ok: false; error: string };

/**
 * nonllis_init 的 repos 参数形态：比 manifest 允许更省——
 * label 可省（校验期回填 id）、lines 整体可省（多仓但无线）、lines 内的 dir / env /
 * repos 及其 path 都可省（补缺规则见 buildManifestInput）。所以它是独立类型，
 * 不直接复用 repos-config.ts 的 ReposConfig（那是校验规范化后的形态，root / label /
 * lines.dir 等都已补齐）。
 */
export interface ReposManifestInput {
  repos: { id: string; path: string; label?: string }[];
  lines?: { dir?: string; env?: string; repos?: { id: string; path?: string }[] };
}

/** runInit 的可选参数：省略 repos = 单仓项目，走既有路径（逐字节不变）。 */
export interface InitOptions {
  repos?: ReposManifestInput;
}

/**
 * AGENTS.md 托管块的起止标记与单仓内容（design.md §3.6，四行正文原样使用）。
 * 单仓块的字符串只此一份：managedBlockContent(undefined) 原样返回它，
 * 保证不传 repos 时不插入多仓行（零退化护栏，背景见 `spec/polyrepo.md` §单仓 ↔ polyrepo 行为差异）。
 */
const BLOCK_START = "<!-- NONLLIS:START -->";
const BLOCK_END = "<!-- NONLLIS:END -->";
const BLOCK_CONTENT = [
  BLOCK_START,
  "## nonllis",
  "- Workflow: `.nonllis/workflow.md` if present, else package default when enabled; see /nonllis-start status.",
  "- Specs: `.nonllis/spec/index.md` — read before coding.",
  "- Tasks: `.nonllis/tasks/<name>/` — with Workflow enabled, create via nonllis_task before modifying files when no small-edit exception applies; formal close via nonllis_task close.",
  "- Journal: `.nonllis/workspace/non/journal-*.md`.",
  BLOCK_END,
].join("\n");

/** 骨架里的固定路径（相对项目根，design.md §2）。 */
const GITIGNORE_PATH = ".nonllis/.gitignore";

/** 骨架依赖的三份模板（相对 packageRoot/templates/）→ 落盘目标；.gitignore 内容固定，不算模板。 */
const TEMPLATES: { template: string; file: string[] }[] = [
  { template: "spec-index.md", file: ["spec", "index.md"] },
  { template: "workspace-index.md", file: ["workspace", "non", "index.md"] },
  { template: "workspace-journal.md", file: ["workspace", "non", "journal-1.md"] },
];

/**
 * 把 init 的 repos 参数补缺成 validateReposConfig 的 raw 输入（design.md §2 补缺表）。
 *
 * 为什么只补缺、不校验：校验统一在 validateReposConfig，错误文案是逐字契约
 * （spec/polyrepo.md 的错误表），在这里复写会出现第二套真相。补缺规则：
 * - repos[i].label 不补——校验期会回填为 id；
 * - lines 整体省略 → 不生成 lines 键（多仓但无线）；
 * - lines.dir 缺省 "lines"；lines.env 省略 → 不生成该键（线只由 cwd 推断）；
 * - lines.repos 缺省 = 全部成员仓（样本结构里「所有仓都在线内」是常态）；
 * - lines.repos[i].path 回填为同 id 成员仓的 path；找不到同 id → 不补，
 *   交给校验报 "is not declared in repos"。
 */
export function buildManifestInput(options: ReposManifestInput): unknown {
  const repos = options.repos.map((r) => ({ id: r.id, path: r.path, ...(r.label !== undefined ? { label: r.label } : {}) }));
  let lines: { dir: string; env?: string; repos: { id: string; path?: string }[] } | undefined;
  if (options.lines !== undefined) {
    const entries = (options.lines.repos ?? repos.map(({ id, path }) => ({ id, path }))).map((entry) => {
      // path 省略 → 回填同 id 成员仓的 path；找不到同 id 就保持省略，让校验去报「未声明」
      const path = entry.path ?? repos.find((r) => r.id === entry.id)?.path;
      return path !== undefined ? { id: entry.id, path } : { id: entry.id };
    });
    lines = {
      dir: options.lines.dir ?? "lines",
      ...(options.lines.env !== undefined ? { env: options.lines.env } : {}),
      repos: entries,
    };
  }
  // 键序固定 repos → lines；真正写盘的是 validateReposConfig 规范化后的 config，
  // 那边的键序才是盘上契约，这里只保证 raw 输入形态稳定。
  return { repos, ...(lines !== undefined ? { lines } : {}) };
}

/**
 * 生成 AGENTS.md 托管块内容，按 config 形态分叉（design.md §3）：
 * - config 为 undefined（单仓）：原样返回 BLOCK_CONTENT；
 * - 有 config（polyrepo）：在 `- Journal:` 行之前插一行 `- Repos: …`，行尾按 lines 配置分叉：
 *   lines 省略 → `<n> repo(s).`；lines 有但 env 省略 → `… under <dir>/.`；
 *   env 有 → `… under <dir>/ or <env>.`。
 * 入参是**已规范化的 ReposConfig**（root / label / lines.dir 都已补齐），不是 init 的原始参数：
 * 块内容必须与盘上 repos.json 同源——调用方要么传本次校验规范化后的 config（显式 init），
 * 要么传 loadReposConfig 读回的盘上 config（无参重跑）。这样「无参重跑已 polyrepo 的项目」
 * 才不会把 `- Repos:` 行降级掉。
 * upsert 仍是「找到完整块就整块替换」：polyrepo 行在块内，已有块也会被整块换成新形态，
 * 不需要识别单行（`docs/design.md §3` 的结论）。
 */
export function managedBlockContent(config?: ReposConfig): string {
  if (config === undefined) return BLOCK_CONTENT;
  const n = config.repos.length;
  const reposLine = config.lines === undefined
    ? `- Repos: .nonllis/repos.json — ${n} repo(s).`
    : `- Repos: .nonllis/repos.json — ${n} repo(s); line from cwd under ${config.lines.dir ?? "lines"}/${
      config.lines.env !== undefined ? ` or ${config.lines.env}` : ""
    }.`;
  const journalIdx = BLOCK_CONTENT.indexOf("- Journal:");
  return `${BLOCK_CONTENT.slice(0, journalIdx)}${reposLine}\n${BLOCK_CONTENT.slice(journalIdx)}`;
}

/**
 * 决定本次写入 AGENTS.md 的块内容：块与盘上 manifest 同源。
 * - 有 repos 参数且校验通过 → 用**本次规范化后的 config** 构造块（首次创建与显式重传都走这条）；
 * - 无 repos 参数 → 读盘上 `.nonllis/repos.json`：
 *     - ok → 用盘上 config 构造 polyrepo 块（幂等重跑不降级，`- Repos:` 行保留）；
 *     - missing（没启用 polyrepo）→ 单仓块；
 *     - 非法（manifest 坏了但文件在）→ 单仓块——与注入侧「非法 manifest = 单仓模式」的
 *       降级口径一致，块的形态跟着运行时视图走。
 * 为什么只在无参分支读盘：有参数时块内容由本次 config 决定，盘上是什么无关紧要；
 * loadReposConfig 是同步纯读盘，开销可忽略。
 */
function blockForDisk(cwd: string, options?: InitOptions): string {
  if (options?.repos !== undefined) {
    // 调用点保证走到这里时校验已通过（runInit 在校验失败时提前返回），这里重新校验一次
    // 是为了拿到规范化 config 而不把 validated 穿透进本函数：校验是纯函数，重复一次无副作用。
    const validated = validateReposConfig(buildManifestInput(options.repos), cwd);
    if (validated.ok) return managedBlockContent(validated.config);
  }
  const disk = loadReposConfig(cwd);
  return managedBlockContent(disk.ok ? disk.config : undefined);
}

/**
 * 在 cwd 创建 `.nonllis/` 骨架并维护 AGENTS.md 标记块。
 *
 * 骨架清单（design.md §2 / §3.6）：
 *   .nonllis/spec/index.md
 *   .nonllis/tasks/                     （目录）
 *   .nonllis/workspace/non/index.md
 *   .nonllis/workspace/non/journal-1.md
 *   .nonllis/RUNTIME/                   （目录）
 *   .nonllis/.gitignore                 （内容 `RUNTIME/`）
 *   .nonllis/repos.json                 （仅 polyrepo：传 repos 参数时；写校验规范化后的 config）
 *   AGENTS.md 标记块
 *
 * - options.repos 省略 → 行为与历史上逐字节一致（不创建 repos.json）。
 * - AGENTS.md 块与盘上 manifest 同源：有参数用参数（本次校验规范化后的 config），
 *   无参数读 `.nonllis/repos.json` 的形态——幂等重跑不把 polyrepo 行降级掉。
 * 模板从 <packageRoot>/templates/ 读。M6：所有待写内容（模板 + manifest）全部备齐后
 * 才开始落盘；任一缺失 / manifest 非法 → ok:false，磁盘上不留任何新目录/新文件
 * （避免半套骨架让人误以为已 init）。已存在的文件不覆盖，列入 skipped。
 */
export async function runInit(cwd: string, packageRoot: string, options?: InitOptions): Promise<InitResult> {
  const nonllisDir = join(cwd, ".nonllis");
  const created: string[] = [];
  const skipped: string[] = [];

  // --- 1) M6：先把所有待写内容备齐（模板 + .gitignore + journal 的 {{DATE}} 填充），
  //     任一缺失 / 读失败 → ok:false，此时磁盘一个字节都没动 ---
  const date = localDate();
  const pending: { file: string; content: string }[] = [];
  for (const { template, file } of TEMPLATES) {
    let content: string;
    try {
      content = readFileSync(join(packageRoot, "templates", template), "utf8");
    } catch {
      return {
        ok: false,
        error: `Package template missing: templates/${template}. Nothing was created; reinstall the nonllis package.`,
      };
    }
    // journal 模板里的 {{DATE}} 占位在这里统一填充（M6：备料阶段不做任何盘上操作）
    pending.push({ file: join(nonllisDir, ...file), content: content.replaceAll("{{DATE}}", date) });
  }
  // .gitignore 没有"模板"，内容固定：忽略 RUNTIME/（design.md §2）
  pending.push({ file: join(cwd, GITIGNORE_PATH), content: "RUNTIME/\n" });

  // polyrepo：传了 repos 参数才生成 manifest（不传 → 本段整体跳过，与历史路径一字不差）。
  // 为什么校验放在 M6 备料阶段：manifest 非法与模板缺失是同一道门——发生在任何写盘之前，
  // 一个目录/文件都不建（不留半套骨架），错误文案透传 validateReposConfig 原文（不另写一套）。
  if (options?.repos !== undefined) {
    const validated = validateReposConfig(buildManifestInput(options.repos), cwd);
    if (!validated.ok) return { ok: false, error: validated.error };
    // 写「规范化后的 config」而不是用户原始参数：manifest 的显式形态（root 缺省 "."、
    // label / lines.repos[i].path 回填）才是盘上契约，loadReposConfig 读回的就是它。
    pending.push({
      file: join(nonllisDir, "repos.json"),
      content: `${JSON.stringify(validated.config, null, 2)}\n`,
    });
  }

  // 已存在的文件从 pending 里剔除（不覆盖，列入 skipped）——判定也发生在任何写盘之前
  const toCreate = pending.filter(({ file }) => {
    if (existsSync(file)) {
      skipped.push(rel(cwd, file));
      return false;
    }
    return true;
  });

  // --- 2) 落盘：目录 + 文件全部包 try/catch（review：mkdirSync 原先不在 try 内，异常会直接抛） ---
  try {
    mkdirSync(join(nonllisDir, "spec"), { recursive: true });
    mkdirSync(join(nonllisDir, "tasks"), { recursive: true });
    mkdirSync(join(nonllisDir, "workspace", "non"), { recursive: true });
    mkdirSync(join(nonllisDir, "RUNTIME"), { recursive: true });
    for (const { file, content } of toCreate) {
      // 原子写（tmp + rename）；`.nonllis` 本身是普通文件时 mkdirSync 在这里失败 → 整条 ok:false
      writeFileAtomic(file, content);
      created.push(rel(cwd, file));
    }
  } catch (e) {
    return { ok: false, error: `Cannot create .nonllis skeleton: ${(e as Error).message}` };
  }

  // --- 3) AGENTS.md 标记块：文件不存在则创建（只含块）；块存在则原位替换；块外内容不动 ---
  // 块内容与盘上 manifest 同源（blockForDisk）：有参数用本次规范化 config，无参数读盘——
  // 保证无参幂等重跑不会把 polyrepo 块降级回单仓块；纯单仓路径拿到的仍是与历史逐字节
  // 相同的单仓块（loadReposConfig missing → undefined → BLOCK_CONTENT）。
  // 走到这里有参数分支必已校验通过（校验失败在上面的备料阶段就提前返回了）。
  const blockContent = blockForDisk(cwd, options);
  const agentsMdPath = join(cwd, "AGENTS.md");
  let agentsMd: string;
  try {
    if (existsSync(agentsMdPath)) {
      const original = readFileSync(agentsMdPath, "utf8");
      // 块已存在（含 M7 残缺块形态）：原位替换/修复后写回磁盘（原子写，块外内容不变）
      writeFileAtomic(agentsMdPath, upsertManagedBlock(original, blockContent));
      agentsMd = "updated";
    } else {
      // 只含块（尾随一个换行，常规文本文件形态）
      writeFileSync(agentsMdPath, `${blockContent}\n`, "utf8");
      agentsMd = "created";
    }
  } catch (e) {
    return { ok: false, error: `Cannot update AGENTS.md: ${(e as Error).message}` };
  }

  return { ok: true, created, agentsMd, skipped };
}

/**
 * 在 AGENTS.md 原文中插入或替换 NONLLIS 托管块；原文里没有块时，在末尾追加
 * （前面以空行分隔，块外原有内容一字不动）。
 *
 * M7 残缺块规则：找到 START 后，END 不存在、或位置在 START 之前 → 替换范围取
 * START 到文件末尾（把残缺块整体换掉）。这样无论原文什么形态，结果里最多只有
 * 一个 START，不会留下「新块在前、旧 START 尾巴在后」的半个块。
 */
function upsertManagedBlock(original: string, blockContent: string): string {
  const startIdx = original.indexOf(BLOCK_START);
  const endIdx = original.indexOf(BLOCK_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    // 块完整：整块原位替换（块内本来就是我们托管的区域；polyrepo 分叉也靠整块换新形态）
    return original.slice(0, startIdx) + blockContent + original.slice(endIdx + BLOCK_END.length);
  }
  if (startIdx !== -1) {
    // M7 残缺块：有 START 但 END 缺失或在它前面 → 从 START 切到文件末尾整体替换
    return original.slice(0, startIdx) + blockContent + "\n";
  }
  // 无块：追加到末尾；原文不以换行结尾时先补一个
  const sep = original === "" || original.endsWith("\n\n") ? "" : original.endsWith("\n") ? "\n" : "\n\n";
  return original + sep + blockContent + "\n";
}

/** 绝对路径 → 项目内相对路径展示（都在 cwd 下，direct join 即可）。 */
function rel(cwd: string, file: string): string {
  return file.startsWith(cwd + "/") ? file.slice(cwd.length + 1) : file;
}
