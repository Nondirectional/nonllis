/** 用真实 readline 键序列覆盖菜单分支，避免测试依赖交互终端。 */
import { PassThrough } from "node:stream";
import { afterEach, it, expect, vi } from "vitest";
import { menu } from "../../cli/menu.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catalog } from "../../cli/catalog.ts";

const homes: string[] = [];
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "picker-"));
  homes.push(home);
  return home;
}
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true });
});

function session(keys: string, change = vi.fn(), host: "pi" | "codex" = "pi", home = fixture(), current = {}) {
  const input = Object.assign(new PassThrough(), { isRaw: false, setRawMode: vi.fn() });
  const output = new PassThrough();
  const models = { list: vi.fn(), levels: ["low", "high"], change, current };
  const result = menu(models, host, home, input as unknown as NodeJS.ReadStream, output);
  input.end(keys);
  return { input, result, models, output };
}

const down = "\x1b[B";
it("Codex 标记当前值，过滤隐藏项，搜索后确认", async () => {
  const home = fixture();
  const models = [{ slug: "high" }, { slug: "first" }, { slug: "mini", visibility: "list" }, { slug: "private", visibility: "hide" }];
  writeFileSync(join(home, "models_cache.json"), JSON.stringify({ models }));
  const current = { oracle: "other", worker: "first" };
  expect(catalog("codex", home, current, ["high"]).ids).toEqual(["first", "mini", "other"]);
  const s = session("\r\rMIN\r\r" + down + "\r", vi.fn(), "codex", home, current);
  await s.result;
  expect(s.output.read().toString()).toContain("❯ ● 当前  other");
  expect(s.models.change).toHaveBeenLastCalledWith(["set", "oracle", "mini"], false);
});

it("Pi 方向键区分同名模型，保留多段 ID，取消不会写入", async () => {
  const home = fixture();
  const entry = { models: [{ id: "group/m" }, { id: "bad\x1b" }, { id: "m:HiGh" }], apiKey: "secret" };
  writeFileSync(join(home, "models.json"), JSON.stringify({ providers: { a: entry, b: entry } }));
  const s = session("\r\r" + down + "\r\r\r", vi.fn(), "pi", home);
  await s.result;
  expect(s.models.change.mock.calls).toEqual([[["set", "oracle", "b/group/m"], true]]);
  expect(s.output.read().toString()).not.toContain("secret");
  const noMatch = session("\r\rzzz\x03", vi.fn(), "pi", home);
  await noMatch.result;
  expect(noMatch.output.read().toString()).toContain("无匹配");
  expect(noMatch.models.change).not.toHaveBeenCalled();
});

it("损坏的缓存只报告文件名，可取消", async () => {
  const home = fixture();
  writeFileSync(join(home, "models_cache.json"), "secret");
  const s = session("\r\r\x03", vi.fn(), "codex", home);
  await s.result;
  const text = s.output.read().toString();
  expect(text).toContain("无法读取或解析 models_cache.json");
  expect(text).not.toContain("secret");
  expect(s.models.change).not.toHaveBeenCalled();
});
const model = down.repeat(3) + "\r\rlocal/model\r\r";
it("方向键选择 reviewer，预览后显式确认才提交", async () => {
  const { result, models, input } = session(model + down + "\r");
  await result;
  const args = ["set", "reviewer", "local/model"];
  expect(models.change.mock.calls).toEqual([[args, true], [args, false]]);
  expect(input.setRawMode.mock.calls).toEqual([[true], [false]]);
  expect(input.listenerCount("keypress")).toBe(0);
});

it.each(["", "\x03", "\x1b", model + "\r", model + "\x03"])("取消或输入结束时拒绝写入 %j", async keys => {
  const { result, models } = session(keys);
  await result;
  expect(models.change.mock.calls.every(call => call[1])).toBe(true);
});

it("重置单项和批量调级均需确认", async () => {
  const reset = session("\r" + down.repeat(2) + "\r" + down + "\r");
  await reset.result;
  expect(reset.models.change).toHaveBeenLastCalledWith(["reset", "oracle", "model"], false);
  const all = session("\x1b[A\r" + down + "\r" + down + "\r");
  await all.result;
  expect(all.models.change).toHaveBeenLastCalledWith(["thinking", "all", "high"], false);
});

it("预览抛错后恢复终端", async () => {
  const { input, result } = session(model, vi.fn(() => { throw new Error("冲突"); }));
  await expect(result).rejects.toThrow("冲突");
  expect(input.setRawMode).toHaveBeenLastCalledWith(false);
});

it("Pi 模型栏拒绝隐含的等级后缀，保留原值时只提交新模型", async () => {
  const { result, models } = session("\r\rlocal/old:low\rlocal/new\r\r" + down + "\r");
  await result;
  expect(models.change).toHaveBeenLastCalledWith(["set", "oracle", "local/new"], false);
});

it("自动选择预览可取消，显式确认才写入策略", async () => {
  const keys = "\r" + down.repeat(5) + "\r" + down.repeat(3) + "\r" + down + "\r" + down.repeat(2) + "\r";
  const args = ["set", "oracle", "auto", "auto", "--strategy", "balanced", "--max-thinking", "low"];
  const cancel = session(keys + "\r");
  await cancel.result;
  expect(cancel.models.change.mock.calls).toEqual([[args, true]]);
  const save = session(keys + down + "\r");
  await save.result;
  expect(save.models.change.mock.calls).toEqual([[args, true], [args, false]]);
});

it.each(["oracle", "all"])("只改 %s 思考等级为自动时可清除上限，保留模型", async role => {
  const keys = (role === "all" ? down.repeat(5) + "\r" : "\r" + down + "\r") +
    down.repeat(2) + "\r" + down.repeat(3) + "\r" + down + "\r";
  const args = ["thinking", role, "auto", "--strategy", "quality", "--max-thinking", "inherit"];
  const cancel = session(keys + "\r");
  await cancel.result;
  expect(cancel.models.change.mock.calls).toEqual([[args, true]]);
  const save = session(keys + down + "\r");
  await save.result;
  expect(save.models.change.mock.calls).toEqual([[args, true], [args, false]]);
});
