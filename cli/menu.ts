/** 一次菜单只提交一组已确认的改动。终端在成功、取消和校验失败时均恢复原状态。 */
import { emitKeypressEvents, type Key } from "node:readline";
import { splitModelSpec } from "../extensions/delegate/config.ts";
import { roleNames } from "../delegate/models.mjs";
import { catalog } from "./catalog.ts";

interface Models {
  levels: readonly string[];
  current: Record<string, string | undefined>;
  list(): void;
  change(args: string[], dryRun: boolean): void;
}

const cancel = Symbol("cancel");

export async function menu(models: Models, host: "pi" | "codex", home: string,
  input: NodeJS.ReadStream = process.stdin, output: NodeJS.WritableStream & { rows?: number } = process.stdout) {
  const raw = input.isRaw;
  const paused = input.isPaused();
  const write = (text: string) => output.write(text);
  const queue: Key[] = [];
  let pending: (() => void) | undefined;
  function receive(text: string, key: Key) {
    queue.push({ ...key, sequence: text ?? key.sequence });
    pending?.();
  }
  async function next() {
    if (!queue.length) await new Promise<void>(resolve => { pending = resolve; });
    pending = undefined;
    const key = queue.shift()!;
    if (key.name === "escape" || (key.ctrl && ["c", "d"].includes(key.name ?? ""))) throw cancel;
    return key;
  }
  const end = () => receive("", { name: "escape" });
  async function choose(label: string, options: readonly string[]) {
    let index = 0;
    for (;;) {
      write("\r\x1b[2K" + label + "  ‹ " + options[index] + " ›  " + (index + 1) + "/" + options.length);
      const key = await next();
      if (key.name === "return" || key.name === "enter") {
        write("\n");
        return options[index];
      }
      if (key.name === "up" || key.name === "left") index = (index + options.length - 1) % options.length;
      if (key.name === "down" || key.name === "right") index = (index + 1) % options.length;
    }
  }
  async function modelId() {
    let value = "";
    const prompt = host === "pi" ? "模型 ID (provider/id)" : "模型 ID";
    for (;;) {
      write("\r\x1b[2K" + prompt + "  " + value);
      const key = await next();
      if (key.name === "return" || key.name === "enter") {
        if (!value) continue;
        if (host === "pi" && splitModelSpec(value).thinking) {
          write("\n请只输入模型 ID，下一步单独选择思考等级。\n");
          value = "";
          continue;
        }
        write("\n");
        return value;
      }
      if (key.name === "backspace") value = value.slice(0, -1);
      else if (key.sequence && !key.ctrl && !key.meta && !/[\s\x00-\x1f\x7f]/.test(key.sequence)) value += key.sequence;
    }
  }
  async function pickModel(role: string) {
    const { ids, warning } = catalog(host, home, models.current, models.levels);
    const current = models.current[role];
    if (warning) write(warning + "，可手动输入或按 Esc 取消。\n");
    if (!ids.length) return modelId();
    let query = "";
    let index = Math.max(0, ids.indexOf(current ?? ""));
    let lines = 0;
    function clear() {
      if (lines) write("\r\x1b[" + lines + "A\x1b[J");
    }
    for (;;) {
      const matches = ids.filter(id => id.toLowerCase().includes(query.toLowerCase()));
      const options = [...matches, undefined];
      const size = Math.max(1, Math.min(8, (output.rows || 24) - 5));
      const start = Math.max(0, index - size + 1);
      const rows = options.slice(start, start + size).map((id, offset) =>
        (start + offset === index ? "  ❯ " : "    ") +
        (id === undefined ? "手动输入其他模型" : id === current ? "● 当前  " + id : id));
      const count = matches.length ? (index + 1) + "/" + options.length : "无匹配";
      const frame = ["◆ " + role + " · 选择模型  " + count,
        "  搜索  " + (query || "直接键入筛选"), ...rows];
      // 禁止长 ID 折行，否则下一次刷新会留下旧选项。
      write("\x1b[?7l" + frame.join("\n") + "\n↑↓ 选择 · 回车继续 · Esc 取消\x1b[?7h");
      lines = frame.length;
      const key = await next();
      clear();
      if (key.name === "return" || key.name === "enter") {
        const id = options[index];
        if (!id) return modelId();
        write("模型  " + id + "\n");
        return id;
      }
      if (key.name === "up") index = (index + options.length - 1) % options.length;
      else if (key.name === "down") index = (index + 1) % options.length;
      else if (key.name === "backspace") {
        query = Array.from(query).slice(0, -1).join("");
        index = 0;
      } else if (key.sequence && !key.ctrl && !key.meta && !/[\s\x00-\x1f\x7f-\x9f]/u.test(key.sequence)) {
        query += key.sequence;
        index = 0;
      }
    }
  }
  models.list();
  write("\n↑↓ 选择 · 回车继续 · Esc 取消\n");
  try {
    emitKeypressEvents(input);
    input.on("keypress", receive).once("end", end);
    input.setRawMode(true);
    input.resume();
    const role = await choose("角色", [...roleNames, "全部角色"]);
    let args: string[];
    const levels = [...models.levels, "auto"];
    if (role === "全部角色") {
      const choice = await choose("思考等级", [...levels, "模型与思考均自动"]);
      args = choice === "模型与思考均自动" ? ["set", "all", "auto", "auto"] : ["thinking", "all", choice];
    }
    else {
      const op = await choose("操作", ["修改模型", "修改思考等级", "重置模型", "重置思考等级", "重置两项", "自动选择模型"]);
      if (op === "修改模型" || op === "自动选择模型") {
        args = ["set", role, op === "自动选择模型" ? "auto" : await pickModel(role)];
        const level = await choose("思考等级", ["保留原值", ...levels]);
        if (level !== "保留原值") args.push(level);
      } else if (op === "修改思考等级") args = ["thinking", role, await choose("思考等级", levels)];
      else args = ["reset", role, ...({ 重置模型: ["model"], 重置思考等级: ["thinking"] }[op] ?? [])];
    }
    if (args.includes("auto")) {
      const strategy = await choose("自动策略", ["保留原值", "balanced", "economy", "quality"]);
      const cap = await choose("思考上限", ["保留原值", "inherit", ...models.levels]);
      if (strategy !== "保留原值") args.push("--strategy", strategy);
      if (cap !== "保留原值") args.push("--max-thinking", cap);
    }
    models.change(args, true);
    if (await choose("写入全局配置？", ["取消", "确认"]) !== "确认") throw cancel;
    models.change(args, false);
  } catch (error) {
    if (error !== cancel) throw error;
    write("\n已取消，未写入。\n");
  } finally {
    input.off("keypress", receive).off("end", end);
    input.setRawMode(raw);
    if (paused || input === process.stdin) input.pause();
  }
}
