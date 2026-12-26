/** 仅允许已声明的参数进入适配器，避免旧脚本的项目模式或默认 all 被隐式触发。 */
import { parseArgs } from "node:util";
import { roleNames } from "../delegate/models.mjs";

const manage = ["install", "doctor", "update", "uninstall"];
const delegateActions = ["on", "off", "review", "status"];
const delegateHosts = ["codex", "pi", "all"];
const usage = `nonllis install|doctor|update|uninstall <codex|pi|all> [--dry-run]
nonllis install|doctor|update|uninstall omp [--profile name] [--dry-run]
nonllis workflow <on|off|status> omp [--profile name]
nonllis delegate <on|review|off|status> omp [--profile name]
all 仅含 Pi 和 Codex。omp 默认只派发独立评审。
nonllis init                                 初始化当前目录
nonllis submodel <codex|pi>                  交互配置全局偏好，非终端只列出
nonllis submodel <codex|pi> list
nonllis submodel <codex|pi> set <角色> <模型 ID> [等级] [--dry-run]
nonllis submodel <codex|pi> thinking <角色|all> <等级> [--dry-run]
nonllis submodel <codex|pi> reset <角色> [model|thinking] [--dry-run]
nonllis workflow <on|off|status> [codex|pi|all] 切换或查询当前用户的工作流，省略宿主为 all，默认开启
nonllis delegate <on|off|review|status> [codex|pi|all] 切换或查询当前用户的派发模式，省略宿主为 all

角色为 ${roleNames.join("、")}。Pi 模型使用 provider/id 格式。
submodel 只管理当前用户的全局设置，已有项目覆盖仍可能影响派发。
delegate 仅影响 nonllis 管理的派发，review 只启用独立评审，切换后新开会话生效。
update 刷新已安装的宿主集成。升级 CLI 请先全局安装新版 tgz。
nonllis --help | --version`;

export function parseCommand(argv: string[]) {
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
      || (single && action === "set" && [3, 4].includes(args.length))
      || (action === "thinking" && (single || role === "all") && args.length === 3)
      || (single && action === "reset" && (args.length === 2 ||
        (args.length === 3 && ["model", "thinking"].includes(field))));
    if (valid && (!dryRun || args.length >= 2) && args.every(arg => arg.trim().length && !arg.startsWith("--"))) {
      return { kind: "models", host, args, dryRun } as const;
    }
  }
  throw new Error("参数无效。\n" + usage);
}
