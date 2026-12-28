/** Pi 扩展与独立 CLI 共用字段编辑和参数校验，保持此模块不依赖宿主 SDK。 */
import { validateAuto, type AutoPolicy } from "../../delegate/models.mjs";
import { isDeepStrictEqual } from "node:util";
import { splitModelSpec, THINKING_LEVELS, type ThinkingLevel } from "./config.ts";

// Markdown frontmatter（只动目标行，其余行含注释、顺序原样保留）
// ---------------------------------------------------------------------------

interface Frontmatter {
  has: boolean;
  lines: string[];
  body: string;
  /** 文件原本的换行风格，重拼时沿用（CRLF 文件不该被改成混合换行）。 */
  eol: "\n" | "\r\n";
  /** 文件头是否带 BOM，重拼时放回去。 */
  bom: string;
}

/**
 * 与 pi 自带的 extractFrontmatter（dist/utils/frontmatter.js）同口径：
 * 先去 BOM，文件必须以 `---` 开头，结束定界符是 `\n---`，行尾允许空白。
 * 之前用的 /^---\r?\n…/ 对 BOM 文件和 `---  ` 结束行都判定为"没有 frontmatter"，
 * 然后在文件最前面新建一块——pi 读到的是新的、只有 model: 的那块，name/description 丢失，
 * 角色被跳过（reviewer 实测复现）。
 */
const FM_RE = /^\uFEFF?---[^\S\n]*\n([\s\S]*?)\n---[^\S\n]*(?:\n|$)/;

export function splitFrontmatter(src: string): Frontmatter {
  const bom = src.startsWith("\uFEFF") ? "\uFEFF" : "";
  const m = FM_RE.exec(src);
  if (!m) return { has: false, lines: [], body: src, eol: src.includes("\r\n") ? "\r\n" : "\n", bom };
  const eol: "\n" | "\r\n" = m[0].includes("\r\n") ? "\r\n" : "\n";
  // CRLF 文件里 `\n---` 前面那个 \r 会留在捕获组末尾，split 前先剥掉，否则最后一行变成 "key: value\r"
  return { has: true, lines: m[1].replace(/\r$/, "").split(/\r?\n/), body: src.slice(m[0].length), eol, bom };
}

function joinFrontmatter(fm: Frontmatter): string {
  if (!fm.has && fm.lines.length === 0) return fm.body;
  return `${fm.bom}---${fm.eol}${fm.lines.join(fm.eol)}${fm.eol}---${fm.eol}${fm.body}`;
}

/** 只有正文完整等于该标记时才跟随内置提示词，避免误判旧角色或用户写的说明。 */
export const BUILTIN_PROMPT = "<!-- nonllis:use-builtin -->";

/** 首次从包模板创建模型偏好时仅复制头部。已有用户和项目正文必须原样保留。 */
export function builtinPreference(src: string): string {
  const fm = splitFrontmatter(src);
  if (!fm.has) throw new Error("内置角色缺少 frontmatter");
  return joinFrontmatter({ ...fm, body: BUILTIN_PROMPT + fm.eol });
}

function fieldRe(key: string): RegExp {
  return new RegExp(`^${key}\\s*:(.*)$`);
}

/** 纯函数：返回改好后的文件全文。value=null 表示删除该字段。 */
export function setFrontmatterField(src: string, key: string, value: string | null): string {
  const fm = splitFrontmatter(src);
  const re = fieldRe(key);
  const idx = fm.lines.findIndex((l) => re.test(l));
  // 行编辑器无法删除多行标量的续行，残留缩进可能被 YAML 合并到相邻字段。
  if (idx >= 0 && (/^[^:]+:\s*[>|]/.test(fm.lines[idx]) ||
      /^\s/.test(fm.lines.slice(idx + 1).find(line => line.trim() && !line.trim().startsWith("#")) ?? ""))) {
    throw new Error("拒绝按行修改多行字段 " + key);
  }
  if (value === null) {
    if (idx >= 0) fm.lines.splice(idx, 1);
    if (fm.lines.length === 0) return fm.body; // frontmatter 空了就整段移除
  } else if (idx >= 0) {
    fm.lines[idx] = `${key}: ${value}`;
  } else {
    fm.lines.push(`${key}: ${value}`);
  }
  return joinFrontmatter(fm);
}

// ---------------------------------------------------------------------------
// 解析与校验
// ---------------------------------------------------------------------------

export const THINKING_TEXT = [...THINKING_LEVELS, "auto"].join(" | ");

/** undefined = 不改；null = 清除；string = 设置 */
export interface Change {
  strategy?: string;
  maxThinking?: string;
  model?: string | null;
  thinking?: string | null;
}

export function isThinkingLevel(v: unknown): v is ThinkingLevel {
  return typeof v === "string" && (THINKING_LEVELS as readonly string[]).includes(v);
}

/** 解析 "provider/id[:thinking]" + 可选 thinking 参数。 */
export function parseModelSpec(spec: string, thinking: string | undefined): Change | { error: string } {
  let model = spec.trim();
  let suffix: string | undefined;
  const colon = model.lastIndexOf(":");
  if (colon > model.indexOf("/") && colon > 0) {
    const cand = model.slice(colon + 1);
    if (isThinkingLevel(cand)) {
      suffix = cand;
      model = model.slice(0, colon);
    }
  }
  if (!model) return { error: "model 不能为空" };
  const th = thinking?.trim() || suffix;
  if (th !== undefined && th !== "auto" && !isThinkingLevel(th)) return { error: `无效 thinking "${th}"，可选：${THINKING_TEXT}` };
  if (model !== "auto" && !/^[^\s/]+\/\S+$/.test(model)) return { error: `model 需为 provider/id 格式，收到 "${model}"` };
  return th !== undefined ? { model, thinking: th } : { model };
}

/** bc:thinking 目标：参数即 thinking 等级。 */
export function parseThinkingSpec(spec: string | undefined): Change | { error: string } {
  const level = spec?.trim();
  if (!level) return { error: `需要 thinking 等级，可选：${THINKING_TEXT}` };
  if (level !== "auto" && !isThinkingLevel(level)) return { error: `无效 thinking "${level}"，可选：${THINKING_TEXT}` };
  return { thinking: level };
}

export function policyFlags(args: string[]): Change {
  const policy: Change = {};
  for (const [flag, key] of [["--strategy", "strategy"], ["--max-thinking", "maxThinking"]] as const) {
    const i = args.indexOf(flag);
    if (i === -1) continue;
    if (i < 2 || !args[i+1] || args.lastIndexOf(flag) !== i) throw new Error("无效参数 " + flag);
    policy[key] = args.splice(i, 2)[1];
  }
  return policy;
}

function nextPolicy(before: Record<string, unknown>, change: Change): AutoPolicy | null | undefined {
  if (change.model === null && change.thinking === null) return null;
  if (change.strategy === undefined && change.maxThinking === undefined) return;
  if (before.auto !== undefined) validateAuto(before.auto, THINKING_LEVELS);
  const auto = { ...before.auto };
  if (change.strategy !== undefined) auto.strategy = change.strategy;
  if (change.maxThinking === "inherit") delete auto.maxThinking;
  else if (change.maxThinking !== undefined) auto.maxThinking = change.maxThinking;
  validateAuto(auto, THINKING_LEVELS);
  return Object.keys(auto).length ? auto : null;
}

/** 保留未指定字段，包括旧式模型后缀里的等级。 */
export function editModelFields(src: string, frontmatter: Record<string, unknown>, change: Change): string {
  let after = src;
  // 先拆出旧式 model 后缀，否则单字段 reset 会清掉另一个偏好或让已删除的 thinking 复活。
  if (typeof frontmatter.model === "string") {
    const old = splitModelSpec(frontmatter.model);
    if (old.model && old.thinking) {
      after = setFrontmatterField(after, "model", old.model);
      if (frontmatter.thinking === undefined) after = setFrontmatterField(after, "thinking", old.thinking);
    }
  }
  if (change.model !== undefined) after = setFrontmatterField(after, "model", change.model);
  if (change.thinking !== undefined) after = setFrontmatterField(after, "thinking", change.thinking);
  const policy = nextPolicy(frontmatter, change);
  if (policy !== undefined) after = setFrontmatterField(after, "auto", policy && JSON.stringify(policy));
  return after;
}

/** 对比完整语义，保证 YAML 重新解析后未修改的字段也没有被吞并或改写。 */
export function verifyModelFields(before: Record<string, unknown>, after: Record<string, unknown>, change: Change, path: string) {
  const expected = { ...before };
  const old = typeof before.model === "string" ? splitModelSpec(before.model) : {};
  if (old.model && old.thinking) {
    expected.model = old.model;
    expected.thinking ??= old.thinking;
  }
  for (const key of ["model", "thinking"] as const) {
    if (change[key] === null) delete expected[key];
    else if (change[key] !== undefined) expected[key] = change[key];
  }
  const policy = nextPolicy(before, change);
  if (policy === null) delete expected.auto;
  else if (policy) expected.auto = policy;
  const auto = expected.auto;
  if (auto !== undefined) {
    validateAuto(auto, THINKING_LEVELS);
    if (expected.model === "auto" && auto.maxThinking && isThinkingLevel(expected.thinking) &&
        THINKING_LEVELS.indexOf(expected.thinking) > THINKING_LEVELS.indexOf(auto.maxThinking as ThinkingLevel)) {
      throw new Error("固定思考等级超过自动策略上限");
    }
  }
  if (!isDeepStrictEqual(expected, after)) throw new Error(path + " 的角色字段无法安全写回");
}
