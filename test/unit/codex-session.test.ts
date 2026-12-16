/** 协议元数据、每轮工作区核验以及无 shell 执行器的边界。 */
import { afterEach, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bind, makeExec, mcpTurn, recordTurn, sessionKey, verifyTurn } from "../../codex/session.ts";
import { DEFAULT_REPOS_JSON } from "../fixtures/polyrepo.ts";

const temp: string[] = [];
function sandbox() {
  const path = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-session-")));
  temp.push(path);
  return path;
}
afterEach(() => { for (const path of temp.splice(0)) rmSync(path, { recursive: true, force: true }); });

it("同一线程稳定，长 ID 不截断，拒绝缺失、分叉冲突与子代理元数据", () => {
  const id = "x".repeat(100);
  const info = { thread_id: id, session_id: id, turn_id: "t" };
  const meta = { threadId: id, sessionId: id, "x-codex-turn-metadata": info };
  expect(mcpTurn(meta)).toEqual({ key: sessionKey(id), turn: "t" });
  expect(sessionKey(id)).toMatch(/^cx-[a-f0-9]{64}$/);
  expect(sessionKey(id)).not.toBe(sessionKey(id + "2"));
  for (const wrong of [undefined, {}, { ...meta, sessionId: "fork" }, ...[
    { turn_id: "" }, { thread_id: "fork" }, { thread_source: "subagent" },
  ].map((bad) => ({ ...meta, "x-codex-turn-metadata": { ...info, ...bad } }))]) {
    expect(() => mcpTurn(wrong)).toThrow();
  }
});

it("目录、项目、轮次或客户线改变时拒绝复用，不在项目内写入协议记录", async () => {
  const dir = sandbox(), data = sandbox();
  const turn = { key: sessionKey("abc"), turn: "t" };
  const initial = await bind(dir, turn.key, {});
  expect(() => verifyTurn(data, turn, initial)).toThrow(/hooks/);
  recordTurn(data, turn, initial);
  expect(readdirSync(dir)).toEqual([]);
  verifyTurn(data, turn, initial);
  expect(() => verifyTurn(data, { ...turn, turn: "old" }, initial)).toThrow(/mismatch/);
  const elsewhere = await bind(sandbox(), turn.key, {});
  expect(() => verifyTurn(data, turn, elsewhere)).toThrow(/mismatch/);
  mkdirSync(join(dir, ".nonllis"));
  mkdirSync(join(dir, "lines/qa"), { recursive: true });
  writeFileSync(join(dir, ".nonllis/repos.json"), JSON.stringify(DEFAULT_REPOS_JSON));
  const qa = await bind(dir, turn.key, { NONLLIS_LINE: "qa" });
  expect(() => verifyTurn(data, turn, qa)).toThrow(/mismatch/);
  recordTurn(data, turn, qa);
  const unbound = await bind(dir, turn.key, {});
  expect(() => verifyTurn(data, turn, unbound)).toThrow(/mismatch/);
  await expect(bind(dir, turn.key, { NONLLIS_LINE: "wrong" })).rejects.toThrow(/wrong/);
  expect(readdirSync(join(dir, ".nonllis"))).toEqual(["repos.json"]);
});

it("codex-exec respects caller cwd, preserves argv, timeout and cancellation", async () => {
  const first = sandbox(), second = sandbox();
  const exec = makeExec(first);
  const r = await exec(process.execPath, ["-e", "console.log(process.cwd(),process.argv[1])", "$(echo no)"], { cwd: second });
  expect(r.stdout.trim()).toBe(`${second} $(echo no)`);
  const wait = ["-e", "setTimeout(()=>{}, 30000)"];
  expect((await exec(process.execPath, wait, { cwd: first, timeout: 25 })).killed).toBe(true);
  expect((await exec(process.execPath, wait, { cwd: first, signal: AbortSignal.abort() })).code).not.toBe(0);
});
