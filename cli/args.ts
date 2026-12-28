/** 仅允许已声明的参数进入适配器，避免旧脚本的项目模式或默认 all 被隐式触发。 */
import { parseArgs } from "node:util";
import { roleNames } from "../delegate/models.mjs";
import { entries } from "../delegate/skills.mjs";
import { guideNames } from "../delegate/guides.mjs";

const manage = ["install", "doctor", "update", "uninstall"];
const delegateActions = ["on", "off", "review", "status"];
const delegateHosts = ["codex", "pi", "all"];
const usage = `nonllis — Pi / Codex CLI / omp 共享工程工作流

宿主集成
  nonllis install|doctor|update|uninstall <codex|pi|all> [--dry-run]
      安装 / 体检 / 刷新 / 卸载宿主集成；all 仅含 Pi 和 Codex
  nonllis install|doctor|update|uninstall omp [--profile name] [--dry-run]
      仅 omp 接受 --profile；update 只刷新已安装的宿主集成，升级 CLI 请先全局安装新版 tgz

工作流与派发
  nonllis workflow <on|off|status> [codex|pi|all]
      切换或查询当前用户的工作流；省略宿主为 all，默认开启
  nonllis delegate <on|off|review|status> [codex|pi|all]
      切换或查询当前用户的派发模式；省略宿主为 all
  nonllis workflow <on|off|status> omp [--profile name]
  nonllis delegate <on|review|off|status> omp [--profile name]
      omp 走命名 profile，默认只派发独立评审
      delegate 仅影响 nonllis 管理的派发，review 只启用独立评审，切换后新开会话生效

项目与模型偏好
  nonllis init
      初始化当前目录
  nonllis submodel <codex|pi>
      交互配置全局偏好，非终端只列出
  nonllis submodel <codex|pi> list
  nonllis submodel <codex|pi> set <角色|all> <模型 ID|auto> [等级|auto] [--strategy economy|balanced|quality] [--max-thinking 等级|inherit] [--dry-run]
      set all 指定固定模型时必须同时给出等级或 auto。仅设置自动模型可用 set all auto。
  nonllis submodel <codex|pi> thinking <角色|all> <等级|auto> [--strategy 策略] [--max-thinking 等级|inherit] [--dry-run]
  nonllis submodel <codex|pi> reset <角色|all> [model|thinking] [--dry-run]
      角色为 ${roleNames.join("、")}。Pi 模型使用 provider/id 格式。
      submodel 只管理当前用户的全局设置，已有项目覆盖仍可能影响派发

只读检查（不创建会话、不触发入口操作）
  nonllis context <pi|codex|omp> [--session ID] [--phase start|turn|compact] [--entry 名称 | --guide 类型] [--json]
      只读预览当前包的指引及来源。默认预览新会话普通输入。仅 omp 接受 --profile，只有 turn 可选入口或类型。
      --guide 支持 ${guideNames.join("、")}。
  nonllis explain|check <pi|codex|omp> [--session ID] [--path 路径]... [--json]
      只读解释正式任务的评审要求和收尾前提。check 有已知阻碍时退出 2。仅 omp 接受 --profile。
  nonllis spec draft [--json]
      只读预览当前目录的项目知识草稿，无需初始化
  nonllis spec doctor <pi|codex|omp> [--path 路径]... [--session ID] [--json]
      只读检查规范元数据，按显式路径和计划回查归档与回归测试。仅 omp 接受 --profile。
  nonllis spec match <pi|codex|omp> [--path 路径]... [--session ID] [--json]
      只读匹配相对路径。指定会话时合并本任务 PRD 计划和 Git 改动，否则需显式提供路径。仅 omp 接受 --profile。
  nonllis stats [--run 相对目录] [--json]
      只读汇总当前目录项目日志，或指定的协议 7 真实评测明细

全局
  nonllis --help | --version`;

/** 只读参数独立解析，防止诊断参数误触安装或设置操作。 */
function inspectionCommand(argv: string[], kind: "context" | "match" | "specDoctor" | "check" | "explain") {
  const { positionals, values, tokens } = parseArgs({
    args: argv, allowPositionals: true, tokens: true,
    options: {
      json: { type: "boolean" }, session: { type: "string" }, entry: { type: "string" }, guide: { type: "string" },
      path: { type: "string", multiple: true }, profile: { type: "string" }, phase: { type: "string" }, help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return { kind: "help", usage } as const;
  const [host] = positionals;
  const { session, entry, guide, profile, phase = "turn" } = values;
  const keys = tokens.filter(t => t.kind === "option").map(t => t.name).filter(key => key !== "path");
  const paths = values.path ?? [];
  const invalid = kind !== "context"
    ? (kind === "match" && !session && !paths.length) || [entry, guide, values.phase].some(v => v !== undefined) || paths.some(p => !p)
    : paths.length > 0;
  if (invalid || positionals.length !== 1 || !["pi", "codex", "omp"].includes(host) ||
      new Set(keys).size !== keys.length || (profile !== undefined && host !== "omp") ||
      (entry !== undefined && (!entries.includes(entry) || phase !== "turn")) ||
      (guide !== undefined && (entry !== undefined || !guideNames.includes(guide) || phase !== "turn")) ||
      !["start", "turn", "compact"].includes(phase) ||
      [session, profile].some(v => v !== undefined && (!v || v !== v.trim() || /[\x00-\x1f\x7f]/.test(v)))) {
    throw new Error("参数无效。\n" + usage);
  }
  if (kind !== "context") return { kind, host, session, paths, profile, json: !!values.json } as const;
  return { kind, host, phase, session, entry, guide, profile, json: !!values.json } as const;
}

export function parseCommand(argv: string[]) {
  if (argv[0] === "stats") {
    const { values, tokens } = parseArgs({ args: argv.slice(1), tokens: true, options: {
      run: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
    } });
    if (values.help) return { kind: "help", usage } as const;
    if (tokens.length !== Object.keys(values).length || values.run?.trim() === "") throw Error("参数无效。\n" + usage);
    return { kind: "stats", run: values.run, json: !!values.json } as const;
  }
  if (argv[0] === "spec" && argv[1] === "draft") {
    if (argv.length === 3 && ["-h", "--help"].includes(argv[2])) return { kind: "help", usage } as const;
    if (argv.length === 2 || (argv.length === 3 && argv[2] === "--json")) {
      return { kind: "draft", json: argv.length === 3 } as const;
    }
    throw new Error("参数无效。\n" + usage);
  }
  if (argv[0] === "check" || argv[0] === "explain") return inspectionCommand(argv.slice(1), argv[0]);
  if (argv[0] === "context") return inspectionCommand(argv.slice(1), "context");
  if (argv[0] === "spec" && argv[1] === "doctor") return inspectionCommand(argv.slice(2), "specDoctor");
  if (argv[0] === "spec" && argv[1] === "match") return inspectionCommand(argv.slice(2), "match");
  const policy: string[] = [];
  if (argv[0] === "submodel" && ["set", "thinking"].includes(argv[2])) {
    argv = [...argv];
    for (const key of ["--strategy", "--max-thinking"]) {
      const i = argv.indexOf(key);
      if (i < 0) continue;
      if (i < 5 || !argv[i+1] || argv[i+1].startsWith("-")) throw new Error("参数无效");
      policy.push(...argv.splice(i, 2));
    }
  }
  const { positionals, values } = parseArgs({
    args: argv, allowPositionals: true, options: {
      help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" },
      "dry-run": { type: "boolean" }, profile: { type: "string" },
    },
  });
  const [command, host, ...args] = positionals;
  const dryRun = !!values["dry-run"];
  if (values.help || !argv.length) return { kind: "help", usage } as const;
  const profile = values.profile;
  if (profile !== undefined && (!profile.trim() || profile.trim() !== profile || argv.filter(a => /^--profile(=|$)/.test(a)).length !== 1)) {
    throw new Error("Invalid omp profile");
  }
  if (!values.version && manage.includes(command) && host === "omp" && !args.length) {
    return { kind: "omp", command, profile, dryRun } as const;
  }
  if (!values.version && !dryRun && args.length === 1 && args[0] === "omp" &&
      ((command === "workflow" && ["on", "off", "status"].includes(host)) ||
      (command === "delegate" && ["on", "review", "off", "status"].includes(host)))) {
    return { kind: "omp", command, action: host, profile } as const;
  }
  if (profile !== undefined) throw new Error("Only omp accepts --profile");
  if (values.version && argv.length === 1) return { kind: "version" } as const;
  if (!values.version && command === "init" && positionals.length === 1 && !dryRun) {
    return { kind: "init" } as const;
  }
  if (!values.version && manage.includes(command) && ["pi", "codex", "all"].includes(host) && !args.length) {
    const params = command === "install" ? [host] : [command, host];
    if (dryRun) params.push("--dry-run");
    return { kind: "manage", params } as const;
  }
  if (!values.version && command === "workflow" && ["on", "off", "status"].includes(host)
      && (args.length === 0 || (args.length === 1 && delegateHosts.includes(args[0])))
      && !dryRun) {
    return { kind: "workflow", action: host, host: args[0] ?? "all" } as const;
  }
  if (!values.version && command === "delegate" && delegateActions.includes(host)
      && (args.length === 0 || (args.length === 1 && delegateHosts.includes(args[0])))
      && !dryRun) {
    return { kind: "delegate", action: host, host: args[0] ?? "all" } as const;
  }
  if (!values.version && command === "submodel" && (host === "codex" || host === "pi")) {
    const [action, role, field] = args;
    const single = roleNames.includes(role);
    const valid = !args.length || (action === "list" && args.length === 1)
      || ((single || (role === "all" && (field === "auto" || args.length === 4))) && action === "set" && [3, 4].includes(args.length))
      || (action === "thinking" && (single || role === "all") && args.length === 3)
      || ((single || role === "all") && action === "reset" && (args.length === 2 ||
        (args.length === 3 && ["model", "thinking"].includes(field))));
    if (valid && (!dryRun || args.length >= 2) && args.every(arg => arg.trim().length && !arg.startsWith("--"))) {
      return { kind: "models", host, args: [...args, ...policy], dryRun } as const;
    }
  }
  throw new Error("参数无效。\n" + usage);
}
