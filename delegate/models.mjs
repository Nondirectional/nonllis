/** 项目只声明跨设备的角色偏好。这里不读取用户目录，宿主再将结果叠加到自己的默认值上。 */
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const roleNames = Object.freeze(["oracle", "planner", "researcher", "reviewer", "worker"]);
const common = ["minimal", "low", "medium", "high", "xhigh", "max"];
const levels = { omp: [...common, "off"], pi: [...common, "off"], codex: [...common, "none", "ultra", "persistent"] };

function record(value, path) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(path + " 需要 JSON 对象");
  return Object.entries(value);
}

export function validateAuto(auto, allowed, path = "auto") {
  for (const [key, value] of record(auto, path)) {
    if (key === "strategy" && ["economy", "balanced", "quality"].includes(value)) continue;
    if (key === "maxThinking" && allowed.includes(value)) continue;
    throw new Error(path + "." + key + " 无效");
  }
}

function validate(value, path, host) {
  for (const [key, setting] of record(value, path)) {
    if (!host && Object.hasOwn(levels, key)) {
      validate(setting, path + "." + key, key);
    } else if (key === "auto" && host !== "omp") {
      validateAuto(setting, host ? levels[host] : common, path + ".auto");
    } else if (key === "model") {
      if ((host === "omp" && setting === "auto") || typeof setting !== "string" || !setting || /[\s\x00-\x1f\x7f]/u.test(setting)) {
        throw new Error(path + ".model 需要非空模型 ID");
      }
    } else if (key === "thinking") {
      const allowed = host ? levels[host] : common;
      if (!(setting === "auto" && host !== "omp") && !allowed.includes(setting)) throw new Error(path + ".thinking 仅支持 " + allowed.join("、"));
    } else {
      throw new Error("未知模型配置字段 " + path + "." + key);
    }
  }
}

/** 只在调用方已解析出的项目根查找，不能从子任务提供的任意路径搜索配置。 */
export function readProjectModels(root, host) {
  if (!Object.hasOwn(levels, host)) throw new Error("未知宿主 " + host);
  const dir = join(root, ".nonllis");
  const parent = lstatSync(dir, { throwIfNoEntry: false });
  if (!parent) return {};
  if (!parent.isDirectory()) throw new Error(dir + " 必须为普通目录");
  const file = join(dir, "agents.json");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return {};
  if (!stat.isFile()) throw new Error(file + " 必须为普通文件");
  let source;
  try {
    source = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error("无法读取或解析 " + file);
  }
  const result = {};
  for (const [name, config] of record(source, file)) {
    if (!roleNames.includes(name)) throw new Error(file + " 未知角色 " + name);
    validate(config, host === "omp" ? file + ":" + name : name);
    const effective = {};
    for (const key of ["model", "thinking"]) {
      const value = config[host]?.[key] ?? config[key];
      if (value !== undefined && !(host === "omp" && value === "auto")) effective[key] = value;
    }
    if (host !== "omp" && (config.auto || config[host]?.auto)) {
      effective.auto = { ...config.auto, ...config[host]?.auto };
    }
    if (Object.keys(effective).length) result[name] = effective;
  }
  return result;
}
