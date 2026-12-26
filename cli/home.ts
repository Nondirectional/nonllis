/** 用户偏好命令不根据当前项目选择配置，避免把项目目录当作用户目录写入。 */
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

type Host = "codex" | "pi";

function location(host: Host, env: NodeJS.ProcessEnv) {
  const key = host === "codex" ? "CODEX_HOME" : "PI_CODING_AGENT_DIR";
  const user = realpathSync(homedir());
  const fallback = join(user, host === "codex" ? ".codex" : ".pi/agent");
  const path = env[key] ?? fallback;
  if (!isAbsolute(path)) return null;
  const home = resolve(path);
  // 目录可能尚未创建。先解析已有祖先，保留待创建的相对路径。
  let parent = home;
  while (!lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
  const suffix = relative(parent, home);
  const canonicalParent = realpathSync(parent);
  const canonical = resolve(canonicalParent, suffix);
  return { user, fallback, home, canonical, parent, canonicalParent, suffix };
}

/** 目录身份不随命令所在的项目变化。已有目录还需识别绑定挂载等同一文件系统别名。 */
export function sameHostDirectory(env: NodeJS.ProcessEnv, reserved: ((home: string) => string)[] = []) {
  const a = location("codex", env);
  const b = location("pi", env);
  if (!a || !b) return false; // 相对路径永远不能用作宿主目录。
  // 最深已存在祖先可能是同一目录的不同挂载。把未创建的后缀投影到同一祖先再比较。
  const left = statSync(a.parent);
  const right = statSync(b.parent);
  const sameParent = left.dev === right.dev && left.ino === right.ino;
  const otherHome = sameParent ? resolve(a.canonicalParent, b.suffix) : b.canonical;
  if (a.canonical === otherHome) return true;
  // 路径尚未落盘时不能依赖 realpath 消除大小写别名，保守地保护两种标记。
  if (sameParent && a.suffix.toLowerCase() === b.suffix.toLowerCase()) return true;
  for (const marker of reserved) {
    for (const [home, other] of [[a.canonical, otherHome], [otherHome, a.canonical]]) {
      const path = marker(home);
      if (other.toLowerCase() === path.toLowerCase() || other.toLowerCase().startsWith(path.toLowerCase() + sep)) {
        throw new Error("宿主目录与派发标记重叠 " + path);
      }
    }
  }
  return false;
}

export function modelHome(host: Host, cwd = process.cwd(), env = process.env) {
  const dir = location(host, env);
  if (!dir) throw new Error((host === "codex" ? "CODEX_HOME" : "PI_CODING_AGENT_DIR") + " 必须为绝对路径");
  const { user, fallback, home, canonical, parent } = dir;
  const invalid = () => new Error("拒绝使用项目配置、链接或非目录作为全局目录 " + home);
  if (!lstatSync(parent).isDirectory()) throw invalid();
  if (home.startsWith(user + sep) && canonical !== home) throw invalid();
  if (canonical === fallback) return canonical;
  const current = realpathSync(cwd);
  if (canonical === current || canonical === user) throw invalid();
  // 从目标向上检查，防止将项目的普通子目录伪装成宿主用户目录。
  for (let dir = canonical; dir !== user; dir = dirname(dir)) {
    const parent = dirname(dir);
    if (basename(dir) === ".nonllis" ||
        [".git", ".nonllis"].some(marker => lstatSync(join(dir, marker), { throwIfNoEntry: false }))) throw invalid();
    if ([".codex", ".pi"].includes(basename(dir)) &&
        (parent === current || current.startsWith(parent + sep))) throw invalid();
    if (parent === dir) break;
  }
  return canonical;
}

/** omp 的注册目录和 agent 目录分别受 XDG 和 profile 控制，不能从其中之一反推另一处。 */
export function ompHome(root?: string, requested?: string, env = process.env) {
  const profile = (requested ?? env.OMP_PROFILE ?? env.PI_PROFILE ?? "").trim() || "default";
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(profile) || profile.endsWith(".") ||
      /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(profile)) throw new Error("Invalid omp profile");
  const user = realpathSync(homedir());
  const config = env.PI_CONFIG_DIR || ".omp";
  if (isAbsolute(config) || config.split(/[\\/]/).some(p => !p || p === "." || p === "..")) throw new Error("Invalid PI_CONFIG_DIR");
  if (config.split(/[\\/]/).some(p => p.toLowerCase() === "profiles")) throw new Error("Invalid profile root");
  const suffix = profile === "default" ? "" : join("profiles", profile);
  const base = join(user, config, suffix);
  const standard = join(base, "agent");
  const agent = !suffix && env.PI_CODING_AGENT_DIR || standard;
  if (env.XDG_DATA_HOME && !isAbsolute(env.XDG_DATA_HOME)) throw new Error("Invalid XDG_DATA_HOME");
  const xdg = env.XDG_DATA_HOME && join(env.XDG_DATA_HOME, "omp", suffix);
  const useXdg = ["linux", "darwin"].includes(process.platform) && agent === standard && xdg && lstatSync(xdg, { throwIfNoEntry: false });
  // 创建 agent 或插件目录本身不能改变原生宿主下一次解析时的 XDG 选择。
  if (xdg && !useXdg && agent === standard && base.startsWith(xdg + sep)) {
    throw new Error("Unstable omp XDG directory " + xdg);
  }
  const plugins = join(useXdg && xdg ? xdg : base, "plugins");
  const codex = location("codex", env);
  if (!codex) throw new Error("Invalid CODEX_HOME");
  const protectedDirs = [join(user, ".pi/agent"), codex.fallback, codex.home, codex.canonical];
  // 命名 profile 启动后 omp 会把自身的 agent 导出到 PI_CODING_AGENT_DIR。
  // 启动前该变量仍可能指向用户的独立 Pi 目录，须保护其真实路径和未创建的标记。
  if (env.PI_CODING_AGENT_DIR && env.PI_CODING_AGENT_DIR !== agent) {
    const pi = location("pi", env);
    if (!pi) throw new Error("Invalid PI_CODING_AGENT_DIR");
    protectedDirs.push(pi.home, pi.canonical);
  }
  const overlap = (a: string, b: string) => a === b || a.startsWith(b + sep) || b.startsWith(a + sep);
  for (const dir of [agent, plugins]) {
    if (dir.split(sep).some(p => /^nonllis-(?:omp-)?(?:workflow|delegate)\.(disabled|review|enabled)$/i.test(p)) ||
        !isAbsolute(dir) || resolve(dir) !== dir || (root && overlap(dir, resolve(root))) ||
        protectedDirs.some(p => overlap(dir.toLowerCase(), resolve(p).toLowerCase())) ||
        modelHome("pi", process.cwd(), { PI_CODING_AGENT_DIR: dir }) !== dir) throw new Error("Unsafe omp directory " + dir);
    for (let path = dir; path !== dirname(path); path = dirname(path)) {
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (stat && !stat.isDirectory()) throw new Error("Unsafe omp directory " + path);
    }
  }
  if (overlap(agent, plugins) || (!suffix && agent !== standard && agent.split(sep).some(p => p.toLowerCase() === "profiles"))) {
    throw new Error("Overlapping omp directories");
  }
  // 变更默认 agent 覆盖时，原生插件目录可能不变。不能沿用另一目录的自检授权。
  const receipt = join(plugins, "nonllis-managed.json");
  const entry = lstatSync(receipt, { throwIfNoEntry: false });
  if (entry) {
    if (!entry.isFile() || entry.nlink !== 1) throw new Error("Unsafe omp receipt " + receipt);
    const managed = JSON.parse(readFileSync(receipt, "utf8"));
    if (managed.agent !== agent || managed.profile !== profile || managed.dest !== join(plugins, "nonllis-managed")) {
      throw new Error("Unexpected omp profile " + receipt);
    }
  }
  return { profile, agent, plugins, base };
}
