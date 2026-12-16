/** 用真实 readline 键序列覆盖菜单分支，避免测试依赖交互终端。 */
import { PassThrough } from "node:stream";
import { it, expect, vi } from "vitest";
import { menu } from "../../cli/menu.ts";

function session(keys: string, change = vi.fn()) {
  const input = Object.assign(new PassThrough(), { isRaw: false, setRawMode: vi.fn() });
  const output = new PassThrough();
  const models = { list: vi.fn(), levels: ["low", "high"], change };
  const result = menu(models, "pi", input as unknown as NodeJS.ReadStream, output);
  input.end(keys);
  return { input, result, models };
}

const down = "\x1b[B";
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
