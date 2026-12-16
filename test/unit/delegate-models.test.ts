import { describe, expect, it } from "vitest";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readProjectModels } from "../../delegate/models.mjs";

describe("项目级角色偏好", () => {
  function fixture() {
    const root = mkdtempSync(join(tmpdir(), "nonllis-models-"));
    const dir = join(root, ".nonllis");
    const file = join(dir, "agents.json");
    return { root, dir, file, clean: () => rmSync(root, { recursive: true, force: true }) };
  }
  it("缺少配置不产生目录，项目值按字段叠加，另一宿主的专属角色不污染结果", ({ onTestFinished }) => {
    const { root, dir, file, clean } = fixture();
    onTestFinished(clean);
    expect(readProjectModels(root, "pi")).toEqual({});
    expect(lstatSync(dir, { throwIfNoEntry: false })).toBeUndefined();
    mkdirSync(dir);
    const common = { model: "group/shared", thinking: "medium" };
    writeFileSync(file, JSON.stringify({
      reviewer: { ...common, pi: { model: "provider/model" }, codex: { thinking: "ultra" } },
      worker: { pi: { thinking: "off" } },
      oracle: { codex: { model: "device" } },
    }));
    expect(readProjectModels(root, "pi")).toEqual({
      reviewer: { ...common, model: "provider/model" }, worker: { thinking: "off" },
    });
    expect(readProjectModels(root, "codex")).toEqual({
      reviewer: { ...common, thinking: "ultra" }, oracle: { model: "device" },
    });
  });
  it("拒绝非法输入，诊断不回显配置内容", ({ onTestFinished }) => {
    const { root, dir, file, clean } = fixture();
    onTestFinished(clean);
    mkdirSync(dir);
    for (const raw of ["{", "null", "[]", '{"typo":{}}', '{"worker":{"pi":{"thinking":"ultra"}}}',
      '{"reviewer":{"model":" "}}', '{"worker":{"codex":{"extra":"unused"}}}', '{"__proto__":{}}']) {
      writeFileSync(file, raw);
      expect(() => readProjectModels(root, "pi")).toThrow(/agents.json|worker|reviewer/);
      expect(readFileSync(file, "utf8")).toBe(raw);
    }
    expect(() => readProjectModels(root, "codex")).toThrow(/未知角色/);
  });
  it.skipIf(process.platform === "win32")("不跟随指向项目外的配置链接", ({ onTestFinished }) => {
    const { root, dir, file, clean } = fixture();
    onTestFinished(clean);
    mkdirSync(dir);
    const alias = join(root, "other");
    mkdirSync(alias);
    symlinkSync(dir, join(alias, ".nonllis"), "dir");
    expect(() => readProjectModels(alias, "pi")).toThrow(/普通目录/);
    symlinkSync(join(root, "external"), file);
    expect(() => readProjectModels(root, "codex")).toThrow(/普通文件/);
  });
});
