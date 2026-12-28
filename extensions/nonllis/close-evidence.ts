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
const failureWord = /fail(?:ed|ures?)?|block(?:ed|ing)|pending|awaiting|in progress|not (?:yet )?(?:verified|approved|pass(?:ed)?|ok)|unable to verify|rejected|unresolved|abort(?:ed)?|cancel(?:led|ed)?|defer(?:red)?|hold|pause[ds]?/.source;
const FAILED_EN = new RegExp(String.raw`(?<![\w./-])(?:${failureWord})(?![\w/-]|\.\w)`, "i");
const FAILED_CN = /失败|(?:未|没|没有|不|无法|不能|并非|尚未)(?:能|予以|全部|完全|正常|顺利|正式|确认|获得|被)*通过|阻塞|阻断|暂缓|搁置|待评审|待补充|等待|进行中|尚未|无法(?:验证|核实|确认)|未解决|未完成|发现缺陷|存在缺陷|有缺陷|遗留问题|有问题|需(?:要)?修复|中止|取消/;
const LAUNCH = /\b(?:started|launched|spawned)\b/i;

// 来源与正文使用同一组评审主体、动作和否定表达。调换主体、动作的
// 次序不应把“未安排复审”变成一条可用的报告编号。
const reviewName = /(?:评审|审核|审查|复审|复核|初审|自检|验收)(?:员|人|者|任务)?(?:结果|结论|意见|回执|状态|证据)?/.source;
// 否定修饰“跳过”时保留实际复审，不能只看动词前一个字（如“不曾”）。
const skipDenial = /(?:没有|从未|未曾|不曾|[无不免未没])/.source;
const skipObject = /(?:重新|再次|补充|独立|新的|本次|此次|这次|任何| )*/.source;
const dispatch = /(?:启动|开始|发起|派发|分配|指派)/.source;
const reviewAction = String.raw`(?:${dispatch}|获得?|做|进行|开展|执行|安排|完成|提交|取得|确认|返回|核实|验证|收到|出具|出)(?:过|完毕)?(?:结果|结论|意见|回执|证据)?`;
const reviewMissing = String.raw`(?:没有|没|未|不曾|从未) *(?:能|曾|被)? *${reviewAction}`;
const assignment = /(?:initiated|assigned|dispatched|requested|scheduled|launched|started|spawned)/.source;

// 状态标记既不能充当可追溯标识，也不能作为有效通过结论。
const statusNoun = /(?:status|state|verdict|result|outcome|conclusion|decision)/.source;
const noStatus = /none|zero|n\/?a|undefined|unset|unspecified|maybe|unk|tbd|not[ _-](?:applicable|set|specified)/.source;
// 结论标签用于定位状态，本身不能证明检查过什么。允许报告中常用的
// reviewStatus、review_status 等键，普通标题后仍须另核对状态值的边界。
const STATUS_FIELD = new RegExp(String.raw`(?:\b(?:(?:review|approval|tests?|checks?)[ _-]?)?${statusNoun}\b|\b(?:review|approval)\b|状态|结论|结果|(?:评审|复审|复核|审查|审核|验收)(?:情况|意见)?)`, "i");
const cnUnresolved = String.raw`过期|失效|无效|缺失|不明|不确定|未知|未定|待(?:处理|定|确认|核实|完成|修改|决策)|跳过|未运行|错误|异常|中断|超时|暂停|未决|未审|被?(?:拒绝|驳回)|部分(?:完成|通过)|需要?(?:决策|修改|复审)|不完整|不可用|不通过|${reviewMissing}`;
const stopped = /err(?:or(?:s|ed)?)?|timed?[ _-]?out|denied|declined|unapproved|reject(?:ed)?|waiting|false|null|blocked/.source;
const uncertain = /inconclusive|unknown|absent|unavailable|unconfirmed|unverified|missing|stale|expired|outdated|invalid(?:ated)?|revoked|no[ _-]longer[ _-]valid|incomplete|required|needed|necessary|overdue|skip(?:ped)?/.source;

// 只拦明确的占位内容。各宿主的线程名、路径与报告标识没有统一格式，仍由主会话验真。
function missingSource(source?: string): boolean {
  // 只在比较副本中去掉排版。保留数字和各语言文字，允许 “reviewer #17”
  // 和 “./review.md”。角色、状态或空值换用另一种分隔符仍不是来源。
  const id = source?.normalize("NFKC")
    .replace(/(?:\b(?:thread|report|source)(?:[ _-]?id)?|线程|报告|来源)\s*[:=#]/gi, "")
    // 先处理复数，不能把 “review skipped” 开头的 s 拼进 reviews。
    .replace(/\breviews\b/gi, "review")
    .replace(/([a-z])([A-Z])/g, "$1 $2");
  if (!id) return true;
  const roles = /(?:(?:acp|nonllis)[ _.-]*)?(?:re[ _.-]?)?review(?:er|ed)?|independent(?:ly)?|approval|self|check(?:ed|s)?|tests?|fresh|new|evidence|独立|重新|再次|补充|新的/.source;
  // 宿主协议状态、是否执行的声明也可能跟在角色名之后。无论怎样
  // 排版，这些词本身都不提供线程号或报告位置。
  const state = /done|pass(?:ed)?|ok|approved|fail(?:ed|ures?)?|partial(?:ly)?|needs?|work|revision|changes?|request(?:ed)?|pending|cancel(?:led|ed)|inprogress|通过|失败|阻塞|取消|暂缓|待/.source;
  const action = /attempted|finished|performed|conducted|provided|executed|run|yet|received|completed?|tookplace|takenplace|happened|carriedout|confirmed|available|accepted|verified|无法|结论|结果|回执|证据|意见|状态|尚未/.source;
  const empty = /not(?:applicable|set|specified)|only|true|without(?:an?)?|been|was|is|were|are|have|has|had|never|ever|actually|not|no|没有|暂无|无|未知|缺失|未|已|来源/.source;
  const aspect = /已经|刚刚|曾经|本次|此次|这次|任何|曾|被|了/.source;
  const terms = [aspect, reviewMissing, reviewName, FAILED_CN.source, reviewAction, cnUnresolved, statusNoun, failureWord,
    stopped, uncertain, noStatus, roles, state, action, assignment, skipDenial, empty];
  // 先按原来的词界核实，再兼容 N/A、NEEDS_DECISION 等紧缩格式。
  // 只看拼接结果会把 review ERROR 的首两个字母分给 reviewer。
  const known = new RegExp(terms.join("|"), "gi");
  const compact = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "");
  return !compact(id.replace(/[^\p{L}\p{N}]+/gu, " ").replace(known, "")) || !compact(id).replace(known, "");
}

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
  const problem = conclusion && conclusionProblem(conclusion, kind === "self" ? "self" : "independent");
  if (problem) errors.push(problem);
  const source = params.review.source === undefined ? undefined : text(params.review.source, "review.source");
  if (kind === "independent" && missingSource(source)) errors.push("independent review requires review.source (thread or report ID).");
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

// 数量可以出现在四种表头的任一侧。识别状态、范围和数量时不能各列一份同义词。
const CHANGE_COUNT = /\b(?:(?:further|additional|more) )?(?:changes? (?:required|requested)|(?:required|requested) changes?)\b/i;
// 先统一解析计数，再区分“结果是否通过”和“是否写明了对象”。
// 两处各列一遍数量格式会把退出码或零项失败当成测试名或评审对象。
const EXIT_CODE = /(?:(?<![\w./-])(?:exit(?:[ _-]?(?:code|status))?|return[ _-]?code|rc)\b|退出(?:码|状态码?))["']?[ \t]*[:=]?[ \t]*["']?([+-]?\d+)/gi;
function countPatterns() {
  const status = [
    CHANGE_COUNT,
    /(?:校验|测试|检查)(?:通过|失败|执行|未执行|未运行|已?被?跳过)|通过|失败(?:用例)?|错误|未执行|未运行|已?跳过/,
    /\b(?:tests?|checks?) (?:(?:was|were) )?(?:pass(?:ed)?|run|not run|skip(?:ped)?|fail(?:ed)?)\b/,
    /(?<![\w./-])(?:pass(?:ed)?|fail(?:ed|ures?)?|errors?|skip(?:ped)?|not run)\b/,
  ].map(pattern => pattern.source).join("|");
  const amount = /\d+(?:(?: ?[/⁄] ?| (?:out )?of )\d+|(?:\.\d+)? ?%)?/.source;
  const unit = / ?[项个条次]?/.source;
  // “passed: 12 / 0 failed” 用斜线分隔两个已标注的字段。先保留后一项的数量。
  const separate = String.raw`\d+(?= / \d+${unit} ?(?:${status})(?! ?[:=\d]))`;
  const counts = new RegExp(String.raw`(?<!\d)(${amount})${unit} ?(${status})|(${status}) ?[:=]? ?(${separate}|${amount})${unit}`, "gi");
  const label = new RegExp(`^(?:${status})`, "i");
  return { counts, label, status, amount, unit };
}
const { counts, label: countLabel, status: countStatus, amount, unit } = countPatterns();

// 只有显式为真的正向标志能提供通过依据。零失败、无跳过只消除对应的
// 负面字段；不能把 {"passed":false} 的键名或 {"failed":false} 当作成功。
const flagKey = /(?<![\w./-])["']?(pass(?:ed)?|ok|approved|fail(?:ed|ures?)?|skip(?:ped)?|errors?|not (?:run|passed|approved)|(?:未|没有|没|不|无法|不能|并非)?通过|失败|已?跳过|未执行|未运行|错误)["']?[ \t]*[:=][ \t]*/;
// 相邻字段必须从紧邻的词开始。不能把 “no issues found skipped=0” 的
// “issues found skipped” 整段当作下一键，也不能吞掉 “expired approved=yes” 的 expired。
const checkKind = /(?:unit|integration|regression|e2e|end[- ]to[- ]end)[ -]/.source;
const checkName = /(?:test[ -]?(?:cases?|suites?)|cases?|testing|tests?|checks?)/.source;
const checkType = `(?:${checkKind})?${checkName}`;
const typedCheck = new RegExp(String.raw`\b(${checkKind})?(${checkName})\b`, "gi");
const resultWord = /pass(?:ed)?|approved|ok|fail(?:ed)?|skip(?:ped)?|not run/.source;
const checkResult = `(?:${resultWord}|not (?:passed|approved)|failures?|errors?)`;
const cnSuite = /(?:(?:单元|集成|回归|端到端) ?)?(?:测试(?:用例)?|用例|检查|校验)/.source;
const cnResult = /(?:未|没有|没|不|无法|不能|并非)?通过|失败|已?跳过|未执行|未运行|错误/.source;
// 能写明状态值的键同时决定上一字段的边界。解析前后共用，避免
// approved=expired 后的检查项把过期状态变成普通说明。
// 直接给测试项赋值也在此处处理，如 tests=skipped、{"checks":"not run"}。
const suiteKey = String.raw`(?:(?<![\w./-])${checkType}\b|${cnSuite})`;
const assignedResult = String.raw`(?:${STATUS_FIELD.source}|(?<![\w./-])(?:pass(?:ed)?|approved|ok)\b|通过|${suiteKey})`;
// 倒装只在显式赋值前交换。“Passed unit checks: false” 和正序
// 进入同一套计数与真假值处理，并保留单元、集成等检查范围。
// 紧邻的上一字段可能以结果词结尾。保留 “status=ERROR tests=passed”
// 与 “no tests skipped tests=passed” 的第一项，不能把它换到下一项里。
const reversedCheck = new RegExp(String.raw`(?<![\w./-])(?<!\bnot )(${checkResult}) (${checkType})(?=["']? ?[:=])`, "gi");
const reversedChineseCheck = new RegExp(String.raw`(${cnResult}) ?(${cnSuite})(?=["']? ?[:=])`, "g");
const precedingStatus = new RegExp(String.raw`${assignedResult}["']? ?[:=] ?["']?$`, "i");

function orderCheck(field: string, result: string, suite: string, index: number, text: string): string {
  const before = text.slice(0, index);
  const after = text.slice(index + field.length);
  if (/^["']? ?[:=] ?["']?(?:(?:pass(?:ed)?|approved|ok)\b|通过)/i.test(after)) return field;
  // “no tests skipped” 否定整个短语。“failed=no Failed tests: 0”
  // 的 no 有自己的键，不能吞掉后面的倒装表头。
  if (/\b(?:no|without) (?:tests? |checks? )?$/i.test(before) && !/[:=] ?no $/i.test(before)) return field;
  // “Review: Passed unit tests: false” 是标题和一个复合表头。
  // “review_status=ERROR tests=0” 的 tests 是另一个独立键。
  // build=passed tests=0 skipped 中 passed 是上一项的值。
  if (/= ?["']?$/.test(before) || (precedingStatus.test(before) && /^["']? ?=/.test(after))) return field;
  return suite + (/^[a-z]/i.test(result) ? " " : "") + result;
}
const testLabel = `(?:${checkType}) (?:${resultWord})|(?:${resultWord}) (?:${checkType})`;
// 键值在按标点拆句前读取，避免 “passed=?” 或空数组只剩下通过的键名。
// 独占一行的标题后可以接正文。字段明确留空时才拒绝。
const counter = String.raw`(?<![\w./-])(?:${testLabel}|${countStatus}|${resultWord})(?!\w)`;
const placeholder = /(?:\[\s*\]|\{\s*\}|["'][ \t]*(?:(?:[?.…—–_-]+|\[\s*\]|\{\s*\})[ \t]*)?["']|[?.…—–_-]+(?=$|[\s,;!|}\]])|(?=$|[,;。|}\]]))/.source;
// “Tests passed: zero” 和 “Errors: none” 都是数量。只在计数表头后
// 归一，保留 “reviewStatus=none” 的未决含义。后接完整的零项说明
// （如 “Passed: zero errors”）时，数量属于后一个表头。
const headingCount = new RegExp(String.raw`(${counter})["']?(?:[ \t]*[:=][ \t]*|[ \t]+)["']?((?:zero|none)\b|${amount})["']?`, "giu");
// 只问表头是否含通过词。“npm test passed” 中的 test 同时可能
// 归入表头。把它当成普通通过项，不能令命令末尾的词改变后续数量含义。
const positiveHeading = /\b(?:pass(?:ed)?|approved|ok)\b|通过/i;
// 结果中的数字、单位和描述动作都不能替代检查对象。识别表头和核实
// 范围共用中英文名词，正序、倒序及“未发现”不能各有一组例外。
const enFinding = /\b(?:issues?|defects?|problems?|risks?|findings?|warnings?|blockers?|errors?|failures?|bugs?)\b/.source;
const cnFinding = /(?:问题|缺陷|风险|警告|告警|错误|失败|异常)/.source;
const finding = enFinding + "|" + cnFinding;
const countSubject = String.raw`(?:${counter}|${finding})`;
const enFindingWord = new RegExp(enFinding, "i");
const cnFindingWord = new RegExp(cnFinding);
const reportAction = /found|reported|detected|identified|noted|observed|remaining/.source;
const findingStatement = new RegExp(String.raw`(?<![\w./-])(?:${enFinding}|${reportAction}|counts?|totals?|zero|none|were|are|been|known|any|more|additional|further|blocking|outstanding|unresolved|out)(?![\w/-]|\.\w)`, "gi");
const cnFindingStatement = new RegExp(String.raw`(?:${cnFinding})(?:数量?|总数|合计)?(?:为|是)?|(?:评审|复核|审查|检查)后|未发现|没有发现|没有|未见|无|发现|任何|明显|遗留|未解决|阻断|阻塞|零`, "g");

// “Errors found: 0”和“失败数为零”中的数量仍须对照同一计数规则。
const enReported = new RegExp(String.raw`\b(errors?|failures?) (?:${reportAction}|count) *(?:[:=] *)?(?=\d|none\b|zero\b)`, "gi");
// 原有“0 失败 12 通过”中两个数字分属两项，只处理带数量后缀、
// 明确赋值或文字零的表头，不能在“失败”和“12”之间补冒号。
const cnReported = /(错误|失败)(?:(?:数量?|总数|合计) *(?:[:=为是] *)?| *[为是] *)(?=\d|零)/g;
const trailingSubject = new RegExp(String.raw`^(?:[ \t]*[项个条次][ \t]*|[ \t]+|(?=\p{Script=Han}))(?:(?:out )?of \d+ )?(?!${countSubject}["']?[ \t]*[:=\d])${countSubject}`, "iu");
const suiteAfterCount = new RegExp(String.raw`^ ?[项个条次]? ?${suiteKey}`, "iu");
const beforeSuite = new RegExp(String.raw`^(?:pass(?:ed)?|approved|ok) ${checkType}$`, "i");
const zeroPrefix = new RegExp(String.raw`\b(?:none|zero) (?=(?:(?:out )?of \d+ )?${counter})`, "giu");
const keyStart = String.raw`(?:${STATUS_FIELD.source}|${CHANGE_COUNT.source}|${testLabel}|${checkType}|[\p{L}_][\p{L}\p{N}_-]*)["']?[ \t]*`;
const nextKey = keyStart + "[:=]";
// 反向标志为假时会被移除。先分隔已写明的状态及后面的完整表头，
// 不能让 “expired unit tests failed=false” 只剩 “expired unit tests”。
// 不把 “expired token handling” 一类说明截断成单独的过期声明。
const explicitCheck = `(?:${checkType} ${checkResult}|${checkResult} ${checkType}|(?:${cnResult}) ?${cnSuite}|${cnSuite} ?(?:${cnResult}))`;
// 只在已知状态后截断。任意多词匹配会拆开 “no failures” 或把
// “passed=no unit tests passed: 12” 的 unit 误划到上一项。
const partial = /partial(?:ly)?(?:[ _-](?:completed?|finished|reviewed|pass(?:ed)?|approved|success))?|needs[ _-](?:decision|work|revision)|changes[_-]requested|done[ _-]fail|in[ _-]progress/.source;
const revision = /(?:request(?:ed)?|required|needs?) changes?|changes? (?:requested|required)/.source;
const declaredStatus = `(?:${partial}|${revision}|${stopped}|${uncertain}|${noStatus}|no(?! (?:errors?|failures?)\\b)|否|[已仍为是尚均暂还并]*?(?:${cnUnresolved}))`;
const statusThenCheck = new RegExp(String.raw`(${assignedResult}["']? ?[:=] ?["']?${declaredStatus}["']?)(?= ["']?${explicitCheck}["']? ?[:=])`, "giu");
// “passed= yes: reason” 已给出真假值。空赋值后只把另一项明确的赋值当成新字段。
const emptyResult = new RegExp(String.raw`(?:${assignedResult}|${counter})["']?[ \t]*(?:[:=]\s*${placeholder}|=[ \t]+(?=${keyStart}=))`, "giu");
// 计数也可省略冒号。这里的输入还未做数量归一，因此要保留 OK 和 approved。
const nextCount = String.raw`(?:\d|(?:zero|none)[ \t]+${counter}|(?:${countStatus}|${resultWord}|${testLabel})[ \t]+\d)`;
const nextField = String.raw`(?=[ \t]+(?:${nextKey}|${nextCount}))`;
// 表格和括号里的结论与句号分隔的结论等价。保留百分比中的小数点，
// 数量和状态分开判定时也不能采用不同的字段边界。
const clauseBreak = /[。,!?;、\r\n\u2028\u2029()【】\[\]{}—–|]|\.(?!\d)/;
// tests=0 与 tests=4/12 明确给出执行结果。只在值完整时判定，
// tests: 0 errors、tests: 0/12 skipped 的零仍属于后面的表头。
const suiteCount = new RegExp(String.raw`${suiteKey}["']? ?[:=] ?["']?(${amount})["']?(?= ?(?:$|${clauseBreak.source})| (?=${nextKey}))`, "giu");
// DONE PASS 和已归一的通过标志也能开始下一项。占位值、修改要求和
// 否决状态共用右边界，不能只因第二项由键值改写成通过词就改变第一项。
const anotherResult = String.raw`(?=[ \t]+(?:(?:${checkType}|review|done)[ \t]+)?(?:pass(?:ed)?|approved|ok)(?=$|[^\p{L}\p{N}_-]))|(?=[ \t]+(?:测试|评审|检查)?通过)`;
const adjacent = `(?:${nextField}|${anotherResult})`;
// “status=passed 0 errors” 的零归后一字段。只有数字后面确有结果表头时
// 才分隔，不能把 “passed 0” 当成成功，也不能拆开 “skipped 0 files”。
const statusThenCount = new RegExp(String.raw`(${STATUS_FIELD.source}["']?[ \t]*[:=][ \t]*["']?(?:done[ \t]+)?[\p{L}_-]+["']?)(?=[ \t]+${amount}${unit} ?(?:${countStatus}|${testLabel}|${resultWord}))`, "giu");
// yes/no 和是/否后可接标点、原因或下一字段。单独修饰名词时保留原句。
const flagSeparator = /(?:(?![ \t]*[\p{L}\p{N}_])|(?=[ \t]+(?:because|since|due to|reason|but|until)\b|[ \t]*(?:因|原因|理由|但)))/u;
const flagEnd = `(?:${flagSeparator.source}|${adjacent})`;
const flagValue = /"[^"\r\n\u2028\u2029]*"|'[^'\r\n\u2028\u2029]*'|\[[ \t]*\]|\{[ \t]*\}|-\d+|true\b|false\b|null\b|unknown\b/.source;
const flag = new RegExp(flagKey.source + "(" + flagValue + "|(?:yes|no|是|否)" + flagEnd + ")", "gimu");
const negativeFlag = new RegExp("^(?:no|否)" + flagEnd, "iu");

function flagResult(_field: string, key: string, raw: string): string {
  const value = raw.replace(/^["']|["']$/g, "").trim();
  // 引号内的数量仍由同一计数器核实。其他值只接受明确的真假，
  // 避免把 {"passed":"skipped"} 的键名或无意义的字符串当成成功。
  if (/^\d[\d ,.'’_٬]*(?:(?:[/⁄]|(?:out )?of) *\d[\d ,.'’_٬]*|%)?$/i.test(value)) return key + ": " + value;
  const positive = /^(?:pass(?:ed)?|ok|approved|通过)$/i.test(key);
  // 保留字段边界。避免与前一字段的零拼成“0 failed”，也避免在
  // “passed=yes 0 failed” 中把后面的零当作通过数量。
  if (/^(?:true|yes|是)$/i.test(value)) return positive ? "passed," : ", failed,";
  if (/^(?:false|no|否)$/i.test(value)) return positive ? ", failed," : ",";
  return ", failed,";
}

// 只识别约定的可执行文件名，路径本身可以带引号或空格。
// 各种引用方式都读到文件名末尾，避免右引号被当作第一个参数。
function executable(binary: string): string {
  const bare = String.raw`(?:[\w./\\:+@-]+[/\\])?${binary}(?![\w./\\-])`;
  return String.raw`(?<![\w./\\-])(?:"(?:[^"\r\n\u2028\u2029]*[/\\])?${binary}"|'(?:[^'\r\n\u2028\u2029]*[/\\])?${binary}'|${bare})`;
}

const nodeBinary = executable(/node(?:\.exe)?/.source);
const packageTool = executable(/(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?/.source);
const runner = executable(/(?:vitest|jest|mocha|pytest)(?:\.cmd|\.exe|\.m?js)?/.source);
// 包管理器的子命令和选项都可能作为独立的带引号参数传入。
function argument(word: string): string {
  return `(?:"${word}"|'${word}'|${word})`;
}
const script = argument(/test(?::[\w.-]+)?/.source);
const testTool = String.raw`(?:${packageTool}(?:[ \t]+${argument("run")})?[ \t]+${script}(?![\w-])|${runner})`;
const testCommand = String.raw`(?:${nodeBinary} --test\b|${testTool})`;
// Node 的 --test 是可换序的选项。读取参数要从可执行文件之后开始，
// 否则会把 --test-name-pattern 的前缀当成一个已经读完的 --test。
const commandStart = String.raw`${nodeBinary}(?=[ \t]+["']?-)|${testTool}`;
const inlineCommand = new RegExp(commandStart, "i");
const option = /(?:-[tkg]|--testNamePattern|--test-(?:name|skip)-pattern|--grep)/.source;
const selector = new RegExp(String.raw`[ \t]+${argument(option)}(?:=|[ \t]+|(?=["']|$))`, "iy");
const quotedSelector = new RegExp(String.raw`[ \t]+(?=["']${option}=)`, "iy");
const quotedWord = /"(?:[^"\\\r\n\u2028\u2029]|\\.)*"|'[^'\r\n\u2028\u2029]*'/.source;
const wholeOption = new RegExp(quotedWord, "uy");
const commandWord = new RegExp(String.raw`[ \t]+(?:[^\s"'\\;|&,。]|\\.|${quotedWord})+(?=$|[\s;|&,。])`, "uy");
// 参数只取一个值。引号内允许标点，右引号外或命令结束后的状态另行核对。
const selectorValue = new RegExp(String.raw`(?:${quotedWord}|(?:[^\s"'\\;|&,:。()[\]{}【】!?—–]|\\.)+)`, "uy");
// 行内代码已有明确的外边界，未加引号的 foo:passed 仍是同一个筛选值。
const codeSelectorValue = new RegExp(String.raw`(?:${quotedWord}|(?:[^\s"'\\;|&,。()[\]{}【】!?—–]|\\.)+)`, "uy");

function inlineText(_span: string, _mark: string, body: string): string {
  // 标识符和字段名仍原样拼接，行内命令与紧贴的中文结论之间要有边界。
  return inlineCommand.test(body) ? withoutSelectors(body, true) + " " : body;
}

// -t "handles exit code 1" 是筛选名，不能充当结果。只在已知命令中
// 逐个读取参数，遇到其他语句或未闭合的引号就停止，不执行命令。
function withoutSelectors(value: string, inCode = false): string {
  const simple = inCode ? codeSelectorValue : selectorValue;
  const commands = new RegExp(commandStart, "gi");
  let kept = "", start = 0;
  while (commands.exec(value)) {
    for (;;) {
      const from = commands.lastIndex;
      // "--test-name-pattern=a b" 与 --test-name-pattern="a b" 各为一个筛选项。
      quotedSelector.lastIndex = selector.lastIndex = from;
      const whole = quotedSelector.test(value);
      if (whole || selector.test(value)) {
        kept += value.slice(start, from) + " ";
        const name = whole ? wholeOption : simple;
        name.lastIndex = whole ? quotedSelector.lastIndex : selector.lastIndex;
        if (!name.test(value)) {
          // 缺值或引号未闭合，不能把后面的 passed 当作证据。
          kept += ", failed,";
          start = from;
          break;
        }
        start = commands.lastIndex = name.lastIndex;
        continue;
      }
      commandWord.lastIndex = from;
      if (!commandWord.test(value)) break;
      commands.lastIndex = commandWord.lastIndex;
    }
  }
  return kept + value.slice(start);
}

// 主动句和被动句共用动作与否定。先规范语序，再结合数量解释。
// “0 tests were not executed” 和 “No tests have been run” 的结论相反。
const auxiliary = /(?:have|has|had|did|does|do|were|was|are|is|could|can|will|would)/.source;
const action = /(?:run(?:ning)?|ran|execut(?:e[ds]?|ing)|perform(?:ed|ing)?|start(?:ed|ing)?|carr(?:y|ied|ying) out|complet(?:e[ds]?|ing)|finish(?:ed|ing)?|attempted)/.source;
const unperformed = String.raw`(?:(?:${auxiliary} )*(?:not|never|cannot)|(?:${auxiliary}|ca|wo)n['’]t|unable to|without)(?: (?:yet|ever|actually|been|be|able to))* ${action}\b`;
// 动作和检查项之间可以有数量及限定词。把主动句的数量带到同一
// 计数器，不能因为识别了 did not run 就把后面的 0 或 2 吞掉。
const determiner = /(?:(?:all|any|the|our|my|remaining|these|those|of|a|an|single|several|some|other|more|additional|automated|manual|relevant) )*/.source;
const quantity = String.raw`(?:${amount}|[1-9]\d*(?:[,_]\d{3})+|zero|one|two|three|four|five|six|seven|eight|nine|ten)`;
const checkObject = String.raw`${determiner}(?:(${quantity}) ${determiner})?(?:(${suiteKey})|${testCommand})`;
const skipAction = /skip(?:ped)? (?:running|executing|performing)/.source;
const unrunChecks = new RegExp(String.raw`(${suiteKey}) *(?:[:=] *)?${unperformed}|\b(?:${unperformed}|${skipAction}) ${checkObject}`, "giu");
const partialChecks = new RegExp(String.raw`\bnot all (?:of )?(?:the )?(?:${amount} )?${checkType} (?:(?:have|has|been|were|are|had) )*(?:${action}|passed)\b`, "gi");

// 只需区分零与非零。英文、中文量词不用于还原精确的报告数值。
function omitted(check: string, n?: string): string {
  const statement = check + (/\p{Script=Han}/u.test(check) ? "未执行" : " not run");
  if (!n) return statement;
  const zero = /^(?:zero|零)$/i.test(n) || (/^\d/.test(n) && validCount(n.replace(/[,_]/g, ""), false));
  return zero ? ", 0 " + statement : ", failed,";
}

const skippedCommand = new RegExp(String.raw`(?:未能?|没有|没能?|无法|不能) ?(?:执行|运行|跑) ?${testCommand}`, "gi");

/** 只在检查副本上归一排版、退出码与显式真假值。宿主首行、回执原文、日志和恢复请求都保持原值。 */
export function evidenceText(value: string): string {
  // 先去掉行首列表符，避免 “* **PARTIAL**” 的第一个星号参与行内配对。
  // 星号须成组匹配且紧贴内容，命令中的 *.ts 才不会吃掉后面的加粗字段。
  const plain = value.normalize("NFKC")
    .replace(/^[ \t]*(?:(?:[-+*]|\d+[.)]|#{1,6})[ \t]+|>[ \t]*)+/gm, "")
    .replace(/(?<!\x60)(\x60{1,3})([^\x60\r\n\u2028\u2029]+)\1(?!\x60)/g, inlineText)
    .replace(/(?<!\*)(\*{1,3})(?![\s*])([^*\r\n\u2028\u2029]+)(?<!\s)\1(?!\*)/g, inlineText)
    // 单下划线只能在词外配对，保留 NEEDS_DECISION 中的分隔符。
    .replace(/(?<![\p{L}\p{N}_])(_{1,3})(?![_\s])([^\r\n\u2028\u2029]+?)(?<![\s_])\1(?![\p{L}\p{N}_])/gu, inlineText);
  const commands = withoutSelectors(plain.replace(/[ \t]+/g, " ")).replace(/[ \t]+/g, " ");
  return finalReviewState(commands)
    // “0 tests were not started” 的 started 不是派发状态。
    .replace(unrunChecks, (_value, first, n, last) => omitted(first ?? last ?? "tests", n))
    // 中文“没有执行 0 项测试”含有与“没有执行评审”相同的前缀。
    // 在检查未决评审前，先将明确的测试对象和数量一并识别。
    .replace(/单测/g, "单元测试")
    // 保留尾部分隔，防止“未执行 测试通过”倒装后把两项拼成“未执行通过”。
    .replace(cnUnrun, (match, first, n, last, at, text) => {
      const joined = last && /\p{L}/u.test(text[at + match.length] ?? "");
      return omitted(first ?? last, n) + (joined ? " " : "");
    })
    .replace(partialChecks, ", failed,")
    .replace(skippedCommand, "测试未执行")
    .replace(enReported, "$1: ")
    .replace(cnReported, "$1: ")
    .replace(/发现缺陷(?:数量?|总数|合计)? *(?:[:=为是] *)?(?=\d|零)/g, "错误: ")
    .replace(/(错误|失败) *(?:[:=] *)?零/g, "$1: 0")
    .replace(statusThenCheck, "$1,")
    .replace(reversedCheck, orderCheck)
    .replace(/(未执行|未运行)的(?=(?:单元|集成|回归|端到端)?(?:测试|用例|检查|校验) *[:=])/g, "$1")
    .replace(reversedChineseCheck, orderCheck)
    .replace(emptyResult, ", failed,")
    // 数量属于后面的完整表头时，先保留前面的通过结论。数字和
    // 文字共用边界，不能把 “OK: 0 errors” 改写成通过了零项。
    .replace(headingCount, (field, key: string, raw: string, offset: number, text: string) => {
      const words = /^(?:zero|none)$/i.test(raw);
      const rest = text.slice(offset + field.length);
      // “passed 0 tests” 或 “通过 0 项检查” 已写明零通过。
      // 紧接的 skipped 等词不能把这个数字借走。OK 则只表示状态。
      const counted = !words && /\bpass(?:ed)?\b|通过/i.test(key) && suiteAfterCount.test(rest);
      if (!field.includes("=") && positiveHeading.test(key) && !counted &&
          (words || validCount(raw, false)) && trailingSubject.test(rest)) {
        return key + ", " + (words ? "0" : raw);
      }
      // 无赋值符的倒装表头也核对数量，但不调换词序，保留 not approved。
      if (!words && !/[:=]/.test(field) && beforeSuite.test(key) && !validCount(raw, true)) return ", failed,";
      return words ? key + ": 0" : field;
    })
    .replace(suiteCount, (field, value: string) => validCount(value, true) ? field : ", failed,")
    // 在真假值之前将独立退出码换成明确边界，让 “passed=no exit-code=0” 中的 no
    // 一次归给它自己的键。后续范围和状态检查使用同一份归一结果。
    .replace(EXIT_CODE,
      (_field, code: string) => /[1-9]/.test(code) ? ", failed," : ",")
    .replace(statusThenCount, "$1,")
    .replace(flag, flagResult);
}

// 协议的未完成状态可单独占行，也可用作字段值。普通英文首词不是状态。
function unfinishedMarker(marker: string): boolean {
  return /^PARTIAL(?=$|\s|[:.,。!?])/.test(marker) || /^(?:BLOCKED|NEEDS_DECISION)\b/i.test(marker) ||
    /^partial(?:$| *[:.,。!?–—]| +- )/i.test(marker) ||
    /^partial (?:review|delivery|result)(?: only)?(?:$|[.,:;!])/i.test(marker);
}

// 对否定词的豁免同样是结果，不能充当检查范围。“未发现错误”与“0 errors”一致。
const NO_FAILURE_EN = /\b(?:no|without|zero|0|none|free of)\s+(?:unresolved|blocking|blocked|failed|failures?|issues?|defects?|errors?|problems?|risks?|pending)\b/gi;
const NO_FAILURE_CN = /(?:无|没有|零|未发现|未见|不存在)(?:发现|任何|明显|重大)?(?:遗留|未解决|阻断|阻塞)?(?:问题|缺陷|失败|阻塞|阻断|错误)/g;
const NO_MORE_REVIEW = /\bno (?:further|additional|more) (?:independent )?(?:re-?)?reviews? (?:(?:is|are) )?(?:required|needed|necessary)\b/gi;

const reviewSubject = String.raw`\b(?:(?:re-?)?review(?:er)?s?|approval|verdict|evidence)(?:[ _-]?(?:${statusNoun}|evidence))?\b`;
// 在按标点拆句前，只合并同一评审动作紧接的明确完成说明。
// “已发起并完成”有终态，“未发起”或“已发起，构建完成”仍缺少终态。
const noReview = /\b(?:no|without) (?:an? )?(?:(?:new|fresh|independent) )*/.source;
const reviewAux = /(?:(?:was|is|were|are|has|have|had|been|since|just|already|successfully|subsequently|now) )*/.source;
const completedReview = new RegExp(String.raw`(${noReview})?${reviewSubject}["']? *(?:[:=] *["']?)?${reviewAux}${assignment}(?:, *| and )(?:and )?(?:then )?${reviewAux}(completed?|finished|approved|passed)\b(?=$|[^\s\w]|\s+(?:and|with|for|on|by|after|before|without|successfully)\b)`, "gi");
const cnProgress = String.raw`(?:${reviewName}["']? *(?:[:=] *["']?)?(?:已经|已)? *${dispatch}|(?<=^|[已,。;:\n])${dispatch} *(?:独立 *)?${reviewName})`;
const cnCompletedReview = new RegExp(String.raw`${cnProgress}(?:了)? *(?:, *(?:并且?|且)?|并且?|且) *(?:随后|然后|现在|现)? *(?:已经|已)? *(完成|通过)(?:了)?(?=$|[^\p{L}\p{N}]|并|且|但|后)`, "gu");

// “没有复审被跳过”否定整个动作，先识别完整句，避免只截出“没有复审”。
const noSkippedReview = new RegExp(String.raw`(?:没有|无) *(?:任何 *)?(?:独立 *)?${reviewName} *被 *跳过了?(?=$|[。.,!?;、\r\n])`, "g");

function finalReviewState(text: string): string {
  // 字段和动作都不是检查范围。只保留已有的终态，不能把完成升级为通过。
  return text.replace(/\bno (?:independent )?(?:re-?)?reviews? (?:(?:was|were|have|has|had|been|ever) )*skipped(?=$|[.,!?;:\n])/gi, ",")
    .replace(noSkippedReview, ",")
    .replace(cnCompletedReview, "评审$1")
    .replace(completedReview, (_match, denied, done) => denied ? ", failed," : "review " + (/^finished$/i.test(done) ? "completed" : done));
}

// 字段和普通陈述从同一处读取状态。完成时、被动语态和缩写不改变
// 本次评审是否缺失，也不能抹去 not 或 never 所否定的动作。
const prefixVerbs = /^(?:(?:has|have|had|is|was|are|were|do|does|did|be|been|being|become|became|already|just|still|since|ever|actually|currently|now|deemed|marked(?:[ _-]as)?)[ _-])+/i;
const contracted = /^(?:(?:has|have|had|is|was|are|were|do|does|did|could|ca|wo)n['’]t|cannot)(?=[ _-])/i;

function reviewPredicate(value: string): string {
  const state = value.replace(prefixVerbs, "").replace(contracted, "not");
  const negative = /^(?:not|never)[ _-]/i.exec(state);
  return negative ? "not " + state.slice(negative[0].length).replace(prefixVerbs, "") : state;
}

// 测试或旧版通过，不能消除同一回执中缺失、失效或仍待处理的评审。
// 只匹配明确的状态，避免将“已过期的会话”或“缺失数据的处理”当成评审状态。
function unresolvedStatus(value: string, isReview: boolean): boolean {
  // 测试和复核共用显式状态字段与独立成句的结论。仅复核要求解释评审动作和协议首行。
  if (isReview && value.split(/[\r\n\u2028\u2029]/).some(line => unfinishedMarker(line.trim()))) return true;
  // “未开展复审” 和 “复审未开展” 共用同一组词和边界，避免只拦一种语序。
  const review = reviewName;
  const missing = reviewMissing;
  const boundary = /(?=$|[:\s/]|但|需|且|并需|因)/.source;
  // 只说明派发或启动不能证明取得了结论。两种语序共用动作和右边界，
  // 保留“检查未派发评审的处理”等以该情形为检查对象的说明。
  const launched = String.raw`(?:已经|刚刚|刚|已|待|正在|还未|从未|未|没有|没)? *(?:被 *)?${dispatch}(?:了|中)?`;
  const launchEnd = `(?:${boundary}|(?=给|至|到|并|后续|(?:测试|构建|检查)通过))`;
  const cnLaunch = new RegExp(String.raw`^[:\s]*${launched}${launchEnd}`);
  const launchFirst = new RegExp(String.raw`${launched} *(?:独立 *)?${review}${launchEnd}`);
  const cnSubject = new RegExp(`${review}|结论|回执|证据|^状态`, "g");
  const cnState = new RegExp(String.raw`^(?:已经|仍然|目前|现在|刚刚|曾经|[曾已仍为是尚均暂还并被:\s])*(?:${cnUnresolved})了?${boundary}`);
  const cnMissing = new RegExp(String.raw`(?<![无不免])(?:需要?|须|待|缺少?|${missing}|没有|无(?=独立)|未)(?:重新|再次|补充|独立|新的|\s)*${review}${boundary}`);
  const enMissing = /\b(?:no|missing|without|needs?|requires?) (?:(?:an?|the) )?(?:(?:new|fresh|independent) )*(?:re-?)?review(?: evidence| result)?(?=$|[:/]| -| (?:because|since|due to|after|for)\b)/i;
  // “0 项跳过 评审状态=通过”的数量说明属于上一项。先消去已识别的
  // 计数，再把其余明确的“跳过评审”当作缺失，非零项仍由数量检查拒绝。
  const skipFirst = new RegExp(String.raw`(?<!${skipDenial} *)跳过了?${skipObject}${review}${boundary}|(?<!not )(?<!n['’]t )\bskipped (?:(?:an?|the) )?(?:(?:new|fresh|independent) )*(?:re-?)?review(?=$|[:/]| -| (?:because|since|due to|after|for)\b)`, "i");
  // 否定可落在主体或动作前。“No review was performed” 和 “Review was
  // not performed” 都缺少评审，而 “No review issues” 只否定问题。
  const noAction = new RegExp(String.raw`${noReview}(?:re-?)?reviews? (?:is|was|were|are|has|have|had|ever|yet|actually|done|conducted|performed|provided|received|completed|took place|happened|carried out)\b`, "i");
  // Review: 可以引出检查对象。仅当状态词有明确结束边界时才按结论处理，
  // 否则 “Review: expired session handling passed” 会被误读为评审已过期。
  // “approved=expired” 与 “status=expired” 同样明确。只有标志带值
  // 时才检查它的内容，不把普通通过词或文件名当成状态字段。
  const field = new RegExp(String.raw`${assignedResult}["']?: ["']?`, "gi");
  const enSubject = new RegExp(String.raw`${reviewSubject}:? `, "gi");
  // 字段名和普通语句只在定位主体时有区别。状态用同一套规则，避免
  // review status: skipped 被拦截而 {"reviewStatus":"skipped"} 被接受。
  const notReviewed = new RegExp(String.raw`^(?:not|never)[ _-](?:(?:yet|been|ever|actually)[ _-])*(?:${assignment}|run|done|executed|attempted|finished|performed|conducted|carried out|happened|confirmed|received|available|completed?|provided|accepted|approved|verified|reviewed|pass(?:ed)?|ok)\b`, "i");
  // 无计数的判定独立识别。带冒号的修改数交给后面的数量校验，允许明确的零项。
  const revisionCode = /^(?:(?:request(?:ed)?|required|needs?)[_-]changes?|changes?[_-](?:requested|required))\b/i;
  const numbered = new RegExp("^" + CHANGE_COUNT.source + /: (?:\d|none\b|zero\b)/.source, "i");
  // 显式状态可能出自日志或对象。先按完整值核对，不能依赖引号外的标点。
  // 保留右边界，避免把 “error handling” 和 “timeout handling” 当成结论。
  // 真假值在这里已被替换成独立结论。显式状态后接其他已知字段、数量或
  // 结论时，仍按字段结束处理。保留 “expired token handling passed” 等检查对象。
  const endState = /(?=$|:| *\/| [+&•-]| (?:only|and|but|so|after|before|since|because|for|as|due to|on|at|by|until)\b|但|且|因)/.source;
  const boundaryAfter = `(?:${endState}|${adjacent})`;
  // 派发和完成是字段值的属性，不能只检查 review_status 而漏掉 review_result。
  const enLaunch = new RegExp(String.raw`^${assignment}(?! changes?\b)(?:${boundaryAfter}|(?= (?:to|or)\b))`, "iu");
  const enState = new RegExp(`^(?:${partial}|${stopped}|${uncertain})${boundaryAfter}`, "iu");
  const needsChange = new RegExp(String.raw`^(?:${revision})(?:${boundaryAfter}|(?= to\b))`, "iu");
  const noValue = new RegExp(String.raw`^(?:${noStatus})${boundaryAfter}`, "iu");
  // 独立结论、列表项和状态字段共用判定。带计数的错误、跳过和未执行留给
  // remainingStatus 逐项核实，避免把“Skipped: 0”当作整项未执行。
  const unresolved = (state: string) => {
    // 中文主体匹配后可能还留有“结论为：”的分隔部分，先去掉再辨认数量。
    const fieldValue = state.replace(/^[已仍为是尚均暂还并:\s]*/, "");
    if (/^异常 *:? *(?:零|0+(?!\d))/.test(fieldValue)) return false;
    if (/^(?:errors?|skip(?:ped)?|not run|错误|跳过|未执行|未运行) *:? *\d/i.test(fieldValue)) return false;
    // “Not run test cases: 0” 也是数量表头，不能先让 notReviewed 拦截。
    if (numbered.test(fieldValue)) return false;
    if (/^(?:not run|skip(?:ped)?) /i.test(fieldValue) &&
        /^(?:tests?|checks?) (?:not run|skip(?:ped)?) ?[:=] ?\d/i.test(normalizeCounts(fieldValue))) return false;
    return cnState.test(state) || cnLaunch.test(state) || enLaunch.test(state) ||
      notReviewed.test(state) || enState.test(state) ||
      revisionCode.test(state) || needsChange.test(state);
  };
  // 对象末字段与逗号前的字段采用相同边界，嵌套对象也不把右花括号算入状态。
  for (const clause of value.split(clauseBreak)) {
    // “No further review required” 只否定追加复审，不能抹掉同一句其他要求。
    const keyed = clause.trim().replace(/\s+/g, " ").replace(/ *[:=] */g, ": ");
    // 字段值内外留白等价，显式空值已在分句前处理。
    const text = keyed.replace(/(^|[\s:])["']|["'](?=$|[\s:/])/g, "$1").replace(/ +/g, " ").trim()
      .replace(/\bself[- ]?(?:check|review)\b/gi, "review")
      .replace(NO_MORE_REVIEW, " ");
    if (unresolved(reviewPredicate(text))) return true;
    if (isReview) {
      if (cnMissing.test(text) || enMissing.test(text) || noAction.test(text) || launchFirst.test(text)) return true;
      if (skipFirst.test(text) && skipFirst.test(normalizeCounts(text).replace(counts, ", "))) return true;
    }
    for (const subject of isReview ? [cnSubject, enSubject, field] : [field]) {
      for (const match of text.matchAll(subject)) {
        const state = reviewPredicate(text.slice(match.index + match[0].length));
        if (unresolved(state) || (subject === field && (unfinishedMarker(state) || negativeFlag.test(state) || noValue.test(state)))) return true;
      }
    }
  }
  return false;
}

// 自检可如实说明没有做独立评审。只略过独立成句的事实说明，不能免去
// 自检本身、后续复审或档位门槛，也不能把说明当作检查范围或结果。
function selfReport(value: string): string {
  const absent = String.raw`(?:没有|未|没) *(?:被 *)?(?:进行|开展|执行|做|${dispatch})(?:过)?`;
  const subject = /独立(?:评审|审查|审核|复核)/.source;
  const cn = new RegExp(`^(?:(?:${absent}|没有|无|未) *${subject}|${subject} *${absent})$`);
  return value.normalize("NFKC").replace(/[^。.,!?;、\r\n()【】\[\]—–|]+/g, clause => {
    const text = clause.trim().replace(/\s+/g, " ");
    if (cn.test(text)) return "";
    if (/^no independent review(?: (?:(?:was|is) )?(?:done|conducted|performed|carried out|assigned|dispatched|required|needed|necessary))?$/i.test(text) ||
        /^(?:an )?independent review was not (?:done|conducted|performed|carried out|assigned|dispatched)$/i.test(text)) return "";
    return clause;
  });
}

/** 拒绝不含范围或有矛盾结论的复核摘要。仅检查已知格式，宿主身份仍由主会话核实。 */
export function conclusionProblem(value: string, kind: CloseInput["review"]["kind"] = "independent"): string | undefined {
  const plain = evidenceText(value);
  const conclusion = kind === "self" ? selfReport(plain) : plain;
  if (!hasDetail(conclusion)) return "review.conclusion must be a substantive description, not just DONE or passed.";
  if (unresolvedStatus(conclusion, true)) return "review.conclusion indicates an unresolved review. Revalidate the candidate and obtain a fresh review.";
  // “复核未完成的任务列表” 中的未完成修饰检查对象。只在核对结论的
  // 通用失败词时排除该修饰，不改变回执、测试报告或其他明确的未完成声明。
  const report = conclusion.replace(/((?:核对|检查|评审|复核|审核|审查|复审)了?)(?:尚)?未完成的(任务|会话|记录)(?!评审|审查|审核|复审|复核|验收)/g, "$1$2");
  if (LAUNCH.test(conclusion) || !passed(report) || /\b(?:wip|todo)\b/i.test(conclusion))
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

/** 计划与实际提交共用路径判据。计划没有行数或测试增量，不能用零补齐。 */
export function reviewPaths() {
  const unique = new Set<string>();
  const layers = new Set<string>();
  let invariant = false;
  return {
    add(root: string, file: string) {
      if (!file || TASK_META_RE.test(file)) return;
      const base = file.split("/").pop() ?? file;
      if (INVARIANT_FILES.has(base)) invariant = true;
      // 去重按仓根+文件，避免跨仓同名文件合并，同时保留同一文件多次提交的增删累计。
      unique.add(root + "\0" + file);
      layers.add(root + "\0" + (file.includes("/") ? file.split("/")[0] : "."));
    },
    facts: () => ({ files: unique.size, layers: layers.size, invariant }),
  };
}

/** 按仓根+文件去重累加 `--numstat -z`，只排除 `.nonllis/tasks/<name>/` 元数据。 */
async function diffFacts(
  exec: ExecFn,
  work: Array<TaskCommit & { root: string }>,
): Promise<{ files: number; layers: number; lines: number; addedTests: number; invariant: boolean }> {
  const paths = reviewPaths();
  let lines = 0;
  let addedTests = 0;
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
      paths.add(root, file);
    }
  }
  return { ...paths.facts(), lines, addedTests };
}

/** 只返回证据已覆盖的触发项。正式收尾始终传入完整的 Git 统计。 */
export function reviewTriggers(tier: Tier, facts: { files: number; layers: number; invariant: boolean; lines?: number; addedTests?: number }): string[] {
  if (tier === "trivial") {
    if (facts.layers > 1 || facts.files > 2 || facts.lines !== undefined && facts.lines > 300 || facts.invariant) {
      fail("trivial 判据已越界，须升档并按对应门禁复核");
    }
    return [];
  }
  const found: string[] = [];
  if (facts.layers >= 2) found.push("跨层改动");
  if (facts.addedTests === 0) found.push("无新增测试覆盖");
  if (facts.lines !== undefined && facts.lines > 300) found.push(`diff 超过 300 行（${facts.lines} 行）`);
  if (facts.invariant) found.push("碰不变量");
  return found;
}

/** 结论与测试采用同一标准。去除标点、计数和通用状态，至少还应有被检查的对象。 */
export function hasDetail(value: string): boolean {
  // “Status checks passed” 的对象是状态检查。“Status: PASS” 只报告了结果。
  const label = new RegExp(STATUS_FIELD.source + /(?:\s*[为是])?(?=["']?\s*(?:[:=]|(?:is|was|done|ok|pass(?:ed)?|approved)\b|已?通过|未发现|无|没有))/.source, "gi");
  const detail = evidenceText(value)
    .replace(label, "")
    .split(/[\r\n\u2028\u2029]/)
    .map(line => normalizeCounts(line, true))
    // 只在含问题类名词的说明中去除 found、count 等修饰词。
    .map(clause => {
      if (enFindingWord.test(clause)) clause = clause.replace(findingStatement, " ");
      if (cnFindingWord.test(clause)) clause = clause.replace(cnFindingStatement, " ");
      return clause.replace(counts, " ");
    })
    .join(" ")
    .replace(NO_MORE_REVIEW, " ")
    .replace(NO_FAILURE_EN, " ")
    .replace(NO_FAILURE_CN, " ")
    .replace(/\b(?:files?|count|total)["']?\s*[:=]\s*(?=\d)/gi, "")
    // 键名不充当范围。空数组或对象去掉键名后只剩标点，真实内容仍参与检查。
    .replace(/(?:\bscope|范围)["']?\s*[:=]\s*["']?(?:(?:none|null|true|false|n\/a|无|未填写)(?=["']?\s*(?:$|[.,;。}\]])))?/gi, "")
    .replace(/\b(?:the|all|has|have|was|is|in|with|of|completed?|done|pass(?:ed)?|ok|success(?:ful)?|approved|review(?:ed|er)?|self|check(?:ed|s)?|tests?|independent|no|issues?|findings|failed|failures?|skip(?:ped)?)\b/gi, "")
    .replace(/未发现|无(?:遗留)?问题|独立|评审|复审|审查|审核|复核|检查|自检|验证|校验|测试|验收|全部|已经|已|均|完成|通过|成功|启动|失败|项|个|条|次/g, "");
  // 连接两个结果的词也不是检查对象。先消除完整的状态表述，避免将
  // “and” 从“0 failed and 0 skipped”留下，或把连词拼入相邻的单词。
  const subject = detail
    .replace(/\b(?:as well as|and|or|but|also|then|plus|yet|both|successfully)\b/gi, " ")
    .replace(/同时|以及|并且|所有|且|并|及|也|和|或|都/g, " ");
  return /\p{L}/u.test(subject);
}

const ranChecks = /\b(tests|checks) (?:(?:have|has|had|been|were|was|are|is|ever|already|actually|successfully) )*(?:run|ran|executed|performed|carried out|completed|finished)\b/gi;
const ranCount = new RegExp(String.raw`\b(?:ran|executed|performed|carried out|completed|finished) (no|zero|${amount}) (${checkType})\b`, "gi");
const cnRun = /(?:执行|运行|开展|进行|跑|做)/.source;
const cnMissed = String.raw`(?:未能?|未曾|没有|没能?|无法|不能) ?${cnRun}`;
const cnCondition = /(?!的|时|后|场景|分支)/.source;
const cnQuantifier = /(?:(?:任何|相关|全部|所有|另|其余的?|剩余的?) *)*/.source;
const cnObject = String.raw`${cnQuantifier}(?:(${amount}|零|[一二两三四五六七八九十百千]+)${unit} *)?(${cnSuite})`;
const cnUnrun = new RegExp(String.raw`(${cnSuite}) *(?:均|都)?${cnMissed}${cnCondition}|${cnMissed} *${cnObject}${cnCondition}`, "g");
const cnRunCount = new RegExp(String.raw`(?:(?<![未没能有曾法])${cnRun}了? *(${amount}|零)${unit} *(${cnSuite})|(${cnSuite}) *(?:已经?|被|均|都)*${cnRun}了?)${cnCondition}`, "g");

// 一行内先识别千位组，避免 “1,000 tests failed” 只读到末尾三个零。
// 否定整个跳过短语等同于该项为零，不消除后续失败或与该零矛盾的显式计数。
function normalizeCounts(line: string, retainSuite = false): string {
  return line.replace(/\s+/g, " ")
    // 带引号的计数字段也按同一规则核对，如 {"passed":0} 与 {"failed":"0"}。
    .replace(/(["'])([^"']+)\1 *: *["']?(?=\d|none\b|zero\b)/gi, "$2: ")
    // PASS 同时认 ok、approved 和 passed，计数也必须用同一个判据。
    .replace(/(?<![\w./-])(?:ok|approved)(?![\w/-]|\.\w)/gi, "passed")
    // 先统一用例名称，再处理倒装、否定和数量。否则 “0/12 test cases
    // passed” 中的数量会与通过状态断开，正序和倒序还会产生不同结论。
    // “集成测试”指明了检查对象。判定通过数时只看数量，找对象时保留具体类型。
    .replace(ranCount, ", $1 $2 run")
    .replace(cnRunCount, (_value, n, first, last) => n ? ", " + n + " 项" + first + "执行" : last + "执行")
    .replace(typedCheck, (_, kind: string | undefined, name: string) =>
      (retainSuite ? kind ?? "" : "") + (/^checks?$/i.test(name) ? "checks" : "tests"))
    .replace(ranChecks, "$1 run")
    .replace(/\b(tests|checks) *(?:未能?|未曾|没有|没)(?:执行|运行|进行|开展)(?!的)/gi, "$1 not run")
    .replace(/\b(tests|checks?) (?:(?:has|have|had|are|is|was|were|been|successfully|all) )+(?=passed|failed|skip(?:ped)?|not run)/gi, "$1 ")
    .replace(/(单元|集成|回归|端到端)?(?:测试 *用例|用例|测试|检查|校验)/g, retainSuite ? "$1测试" : "测试")
    // 只合并紧贴结果的助词和空格，不跳过否定或其他字段。
    .replace(/(?:无|没有|零)(?:任何)?(?= *[项个条次]? *测试执行)/g, ",0")
    .replace(/测试执行 *(?:[:=] *)?零/g, "测试执行: 0")
    .replace(/(测试|检查|校验|[项个条次\d%]) *(?:(?:已经?|均|全部|都|被) *)*(?=通过|失败|跳过|未执行|未运行)/g, "$1")
    .replace(/(?<!\d)[1-9]\d*(?:[,.'’_٬ ]\d{3})+(?!\d| ?%)/g, n => n.replace(/\D/g, ""))
    // “2 requested changes were verified” 明确说明已处理。仅忽略本项，
    // 不能让否定、历史修复或前一个零消去下一项未决要求。
    .replace(new RegExp(CHANGE_COUNT.source + / (?:have been|has been|were|are|was|is) (?:addressed|verified|resolved)\b/.source, "gi"), ", ")
    .replace(zeroPrefix, ", 0 ")
    .replace(new RegExp(String.raw`\bno (?=${CHANGE_COUNT.source})`, "gi"), ", 0 ")
    .replace(/\b(?:no|zero|without)(?: any)? skip(?:ped)? (tests?|checks?)\b/gi, ", 0 $1 skipped")
    .replace(/\b(?:no|zero) (?=(?:tests?|checks?) )/gi, ", 0 ")
    .replace(/(?:未|没有|无)跳过(?:任何|任一)?(?:集成|单元|回归)?(测试|检查|校验)/g, ",0 项$1已跳过")
    .replace(/(?:没有|无)(?:任何)?(?:集成|单元|回归)?(测试|检查|校验)(?:被|已被|已)?跳过/g, ",0 项$1已跳过");
}

// 数量要整体读取。“0/12 tests skipped” 的实际数量为零。明确报告总数时，
// 只通过部分用例不能证明整项通过。逐位比较也避免大整数舍入。
function validCount(value: string, positive: boolean): boolean {
  if (value.endsWith("%")) return positive ? /^0*100(?:\.0+)? ?%$/.test(value) : !/[1-9]/.test(value);
  const [part, total] = value.split(/ ?[/⁄] ?| (?:out )?of /i).map(n => n.replace(/^0+(?=\d)/, ""));
  return positive ? part !== "0" && (total === undefined || part === total) : part === "0";
}

// 已经标注通过、跳过或失败的数量先按各自的表头处理。只有独立成项的
// “0 tests” 和 “3/12 tests” 才按测试总数判断，不能误拒“0 tests skipped”。
const totalChecks = new RegExp(String.raw`^(${amount}|no|zero|没有|无|零)(?: (?:total )?(?:tests|checks)(?: (?:found|to run))?|${unit} ?测试)$`, "i");
const resultBreak = new RegExp(clauseBreak.source + "|:");

// 同一行内按书写顺序消费完整字段，让 “failed: 0 tests passed: 5” 的零只归前一项。
// 分开匹配通过和跳过会把相邻字段的数量用两次，既可能误拒也可能掩盖失败。
function remainingStatus(line: string): string | undefined {
  const text = normalizeCounts(line);
  const positive = /通过$|测试执行$|\bpass(?:ed)?$|^(?:tests?|checks?) (?:(?:was|were) )?run$/i;
  const fields = [...text.matchAll(counts)];
  for (const [index, match] of fields.entries()) {
    const [, before, right, left, after] = match;
    const state = left ?? right;
    const end = match.index + match[0].length;
    const tail = text.slice(end).trimStart();
    // 分组数字也可能是两个相邻的数量。只检查下一完整字段之前的空隙，
    // 避免因 “skipped in 2s” 带有耗时就忽略跳过，或误拒 “skipped: 0”。
    const gap = text.slice(end, fields[index + 1]?.index).trimStart();
    const orphan = countLabel.exec(gap)?.[0];
    if (after && orphan && !positive.test(orphan)) return undefined;
    // 只豁免明确的文件等对象，数量放在前后均可。不能把下一个字段或原因
    // 当成对象，否则 “skipped: 1 passed: 5” 的首项会被当作无关描述删掉。
    if (!/[:=]/.test(match[0]) && (
      (/^skip(?:ped)?$/i.test(state) && /^(?:(?:generated|temporary|ignored|untracked) )?(?:files?|director(?:y|ies)|folders?|lines?)\b/i.test(tail)) ||
      (/^已?跳过$/.test(state) && /^(?:的 *)?(?:临时|生成的?|无关)?(?:文件夹?|目录|代码行)(?=$|[ \t.,;!?。、])/.test(tail))
    )) continue;
    if (!validCount(before ?? after, positive.test(state))) return undefined;
    // “0 tests skipped: 1” 双侧给数，不能只取一端。保留 “2 passed 0 failed”。
    if (before && /^(?:[:=] ?\d|\d+ ?[项个条次]?(?= ?(?:$|[.,;!?。])))/.test(tail)) return undefined;
  }
  // “passed: 100 100 skipped” 存在数字分组歧义。保留字段边界，
  // 不让合并计数后剩下的独立失败或跳过标签失去作用。
  const rest = text.replace(counts, ", ");
  if (/\bchanges? (?:requested|required)\b/i.test(rest)) return undefined;
  for (const part of rest.split(resultBreak)) {
    const field = part.trim();
    const total = totalChecks.exec(field)?.[1];
    if (total && (!/^\d/.test(total) || !validCount(total, true))) return undefined;
    if (/^(?:skip(?:ped)?|not run|errors?|已?跳过|未执行|未运行|错误)$/i.test(field)) return undefined;
  }
  return rest;
}

/** 明确的失败、零通过和未执行不能由同一份报告中的其他通过项抵消。 */
export function passed(value: string): boolean {
  // “未通过 1 项”必须整体归为失败。先取正向计数再检查文本会丢失否定关系。
  const normalized = evidenceText(value)
    .replace(/(?:未|没|没有|不|无法|不能|并非)(?:能|予以|全部|完全|正常|顺利|正式|确认|获得|被)*\s*通过/g, "失败")
    .replace(/\b(?:not|didn't|hasn't|couldn't|cannot|unable to)\s+(?:yet\s+)?(?:pass(?:ed)?|approved|ok|verified)\b/gi, "failed");
  if (!PASS.test(normalized) || unresolvedStatus(normalized, false) || /(?:\bpass(?:ed)?\b|通过)\s*[:=]\s*0+(?!\d)/i.test(normalized)) return false;
  const lines = normalized.split(/[\r\n\u2028\u2029]/).map(remainingStatus);
  if (lines.includes(undefined)) return false;
  const rest = lines.join("\n");
  if (/\b(?:(?:tests?|checks?)\s+(?:(?:was|were)\s+)?(?:not run|skip(?:ped)?)|skip(?:ped)? (?:tests?|checks?))\b/i.test(rest) ||
      /(?:(?:校验|测试|检查)(?:未执行|未运行|已?被?跳过)|(?:未执行|未运行|已?跳过)(?:集成|单元|回归)?(?:测试|校验|检查))(?=$|[.,!?;:。、=\d\s(【\[]|因|但|需|已)/.test(rest)) return false;
  const result = rest
    .replace(NO_FAILURE_EN, " ")
    .replace(NO_FAILURE_CN, " ")
    .replace(/失败(?:路径|分支|场景)(?=(?:验证|测试|复核)通过)/g, " ");
  return !FAILED_EN.test(result) && !FAILED_CN.test(result);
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
    if (!supplied.has(oid)) fail(`work commit ${commit.oid} is not listed in review.commits. Check the reviewed scope. If it changed, revalidate and review again.`);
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
  if (seen.size !== supplied.size) {
    fail(`review.commits must match the verified work commits exactly. Check ${supplied.size - seen.size} extra OID(s) against Task lines and the reviewed patch.`);
  }

  const problem = conclusionProblem(input.review.conclusion.trim(), input.review.kind);
  if (problem) fail(problem);
  const source = input.review.source?.trim();
  if (input.review.kind === "independent" && missingSource(source)) fail("independent review requires a traceable review.source.");
  if (mode === "off" && input.review.kind !== "self") fail("delegation is off; self-check evidence is required for every tier.");
  if (mode !== "off" && floor === "large" && input.review.kind !== "independent") {
    fail("independent review is required (tier=large).");
  }
  if (floor !== "trivial" && (mode === "off" || input.review.kind === "independent")) return;
  const found = reviewTriggers(floor, await diffFacts(exec, work));
  if (found.length > 0) {
    fail(`independent review is required (tier=${floor}, ${found.join(", ")}).`);
  }
}
