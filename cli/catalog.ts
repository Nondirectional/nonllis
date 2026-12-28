import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseModelSpec } from "../extensions/delegate/model-edit.ts";
import { splitModelSpec } from "../extensions/delegate/config.ts";

/** 目录仅提供建议。缓存可能缺失或过期，因此也保留角色已在用的模型。 */
export function catalog(host: "codex" | "pi", home: string, current: Record<string, string | undefined>,
  levels: readonly string[]) {
  const ids = new Set<string>();
  function add(id: unknown) {
    if (id === "auto" || typeof id !== "string" || !id || /[\s\x00-\x1f\x7f-\x9f]/u.test(id)) return;
    if (host === "pi") {
      const parsed = parseModelSpec(id, undefined);
      if ("error" in parsed || splitModelSpec(id).thinking) return;
    } else if (levels.includes(id)) return;
    ids.add(id);
  }
  const file = host === "pi" ? "models.json" : "models_cache.json";
  const path = join(home, file);
  let warning = "";
  try {
    if (!lstatSync(path).isFile()) throw new Error();
    const data = JSON.parse(readFileSync(path, "utf8"));
    if (host === "codex") {
      if (Array.isArray(data?.models)) {
        for (const model of data.models) {
          if (!model?.visibility || model.visibility === "list") add(model?.slug);
        }
      }
    } else {
      for (const [provider, entry] of Object.entries(data?.providers ?? {})) {
        if (!provider || provider.includes("/") || !entry || typeof entry !== "object" ||
            !("models" in entry) || !Array.isArray(entry.models)) continue;
        for (const model of entry.models) {
          if (typeof model?.id === "string") add(provider + "/" + model.id);
        }
      }
    }
    if (!ids.size) warning = file + " 中没有可列出的模型";
  } catch {
    // 解析错误可能包含配置文件中的凭据片段。
    warning = "无法读取或解析 " + file;
  }
  Object.values(current).forEach(add);
  return { ids: [...ids], warning };
}
