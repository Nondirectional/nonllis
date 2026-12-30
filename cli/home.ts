/** 用户偏好命令不根据当前项目选择配置，避免把项目目录当作用户目录写入。 */
import { lstatSync, realpathSync, statSync } from "node:fs";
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
