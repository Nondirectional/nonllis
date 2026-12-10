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
 * - 所有落盘操作包 try/catch：任何异常都转成 `{ ok: false, error }` 返回，绝不向上抛。
 * - 纯函数 + 显式 cwd（与其他模块一致），I/O 只在本模块；单测用临时目录。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { localDate, writeFileAtomic } from "./tasks.ts";

/** runInit 的返回值：created = 本次新建的文件，skipped = 已存在而跳过的文件。 */
export type InitResult =
  | { ok: true; created: string[]; agentsMd: string; skipped: string[] }
  | { ok: false; error: string };

/** AGENTS.md 托管块的起止标记与内容（design.md §3.6，四行正文原样使用）。 */
const BLOCK_START = "<!-- NONLLIS:START -->";
const BLOCK_END = "<!-- NONLLIS:END -->";
const BLOCK_CONTENT = [
  BLOCK_START,
  "## nonllis",
  "- Workflow: `.nonllis/workflow.md` if present, else package default; see /nonllis-status.",
  "- Specs: `.nonllis/spec/index.md` — read before coding.",
  "- Tasks: `.nonllis/tasks/<name>/` — create via nonllis_task before modifying files.",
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
 * 在 cwd 创建 `.nonllis/` 骨架并维护 AGENTS.md 标记块。
 *
 * 骨架清单（design.md §2 / §3.6）：
 *   .nonllis/spec/index.md
 *   .nonllis/tasks/                     （目录）
 *   .nonllis/workspace/non/index.md
 *   .nonllis/workspace/non/journal-1.md
 *   .nonllis/RUNTIME/                   （目录）
 *   .nonllis/.gitignore                 （内容 `RUNTIME/`）
 *   AGENTS.md 标记块
 *
 * 模板从 <packageRoot>/templates/ 读。M6：三个模板全部读入内存并就绪后才开始落盘；
 * 任一缺失 → ok:false，磁盘上不留任何新目录/新文件（避免半套骨架让人误以为已 init）。
 * 已存在的文件不覆盖，列入 skipped。
 */
export async function runInit(cwd: string, packageRoot: string): Promise<InitResult> {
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
  const agentsMdPath = join(cwd, "AGENTS.md");
  let agentsMd: string;
  try {
    if (existsSync(agentsMdPath)) {
      const original = readFileSync(agentsMdPath, "utf8");
      // 块已存在（含 M7 残缺块形态）：原位替换/修复后写回磁盘（原子写，块外内容不变）
      writeFileAtomic(agentsMdPath, upsertManagedBlock(original));
      agentsMd = "updated";
    } else {
      // 只含块（尾随一个换行，常规文本文件形态）
      writeFileSync(agentsMdPath, `${BLOCK_CONTENT}\n`, "utf8");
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
function upsertManagedBlock(original: string): string {
  const startIdx = original.indexOf(BLOCK_START);
  const endIdx = original.indexOf(BLOCK_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    // 块完整：整块原位替换（块内本来就是我们托管的区域）
    return original.slice(0, startIdx) + BLOCK_CONTENT + original.slice(endIdx + BLOCK_END.length);
  }
  if (startIdx !== -1) {
    // M7 残缺块：有 START 但 END 缺失或在它前面 → 从 START 切到文件末尾整体替换
    return original.slice(0, startIdx) + BLOCK_CONTENT + "\n";
  }
  // 无块：追加到末尾；原文不以换行结尾时先补一个
  const sep = original === "" || original.endsWith("\n\n") ? "" : original.endsWith("\n") ? "\n" : "\n\n";
  return original + sep + BLOCK_CONTENT + "\n";
}

/** 绝对路径 → 项目内相对路径展示（都在 cwd 下，direct join 即可）。 */
function rel(cwd: string, file: string): string {
  return file.startsWith(cwd + "/") ? file.slice(cwd.length + 1) : file;
}
