/** 一次菜单只提交一组已确认的改动。终端在成功、取消和校验失败时均恢复原状态。 */
import { emitKeypressEvents, type Key } from "node:readline";
import { splitModelSpec } from "../extensions/delegate/config.ts";
import { roleNames } from "../delegate/models.mjs";

interface Models {
  levels: readonly string[];
  list(): void;
  change(args: string[], dryRun: boolean): void;
}

const cancel = Symbol("cancel");

export async function menu(models: Models, host: "pi" | "codex",
  input: NodeJS.ReadStream = process.stdin, output: NodeJS.WritableStream = process.stdout) {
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
  models.list();
  write("\n↑↓ 选择 · 回车继续 · Esc 取消\n");
  try {
    emitKeypressEvents(input);
    input.on("keypress", receive).once("end", end);
    input.setRawMode(true);
    input.resume();
    const role = await choose("角色", [...roleNames, "全部角色"]);
    let args: string[];
    if (role === "全部角色") args = ["thinking", "all", await choose("思考等级", models.levels)];
    else {
      const op = await choose("操作", ["修改模型", "修改思考等级", "重置模型", "重置思考等级", "重置两项"]);
      if (op === "修改模型") {
        args = ["set", role, await modelId()];
        const level = await choose("思考等级", ["保留原值", ...models.levels]);
        if (level !== "保留原值") args.push(level);
      } else if (op === "修改思考等级") args = ["thinking", role, await choose("思考等级", models.levels)];
      else args = ["reset", role, ...({ 重置模型: ["model"], 重置思考等级: ["thinking"] }[op] ?? [])];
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
