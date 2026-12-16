/** 模型命令不根据当前项目选择配置，避免把项目目录当作用户目录写入。 */
import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export function modelHome(host: "codex" | "pi", cwd = process.cwd(), env = process.env) {
  const key = host === "codex" ? "CODEX_HOME" : "PI_CODING_AGENT_DIR";
  const user = realpathSync(homedir());
  const fallback = join(user, host === "codex" ? ".codex" : ".pi/agent");
  const path = env[key] ?? fallback;
  if (!isAbsolute(path)) throw new Error(key + " 必须为绝对路径");
  const home = resolve(path);
  const invalid = () => new Error("拒绝使用项目配置、链接或非目录作为全局目录 " + home);
  // 解析可能尚未创建的后缀。允许系统的临时目录别名，拒绝用户目录内部的链接跳转。
  let parent = home;
  while (!lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
  if (!lstatSync(parent).isDirectory()) throw invalid();
  const canonical = resolve(realpathSync(parent), relative(parent, home));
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
