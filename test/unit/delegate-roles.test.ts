import { expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { dispatchPolicy, roleGuidelines } from "../../delegate/guidance.ts";
import { modeNotice } from "../../delegate/toggle.ts";
import { roleNames } from "../../delegate/models.mjs";
import { codexDispatch, codexReview, mapping, skillMapping } from "../../codex/guidance.ts";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";

it("两端共用五个角色与通用守则，模板不嵌入宿主专属命令", () => {
  expect(readdirSync("agents").filter(name => name.endsWith(".md")).sort()).toEqual(roleNames.map(n => n + ".md"));
  const shared = readFileSync("agents/_shared/subagent-conduct.md", "utf8");
  expect(shared).toContain("禁止再派发");
  expect(shared).toContain("只读角色不得修改文件");
  for (const status of ["DONE", "PARTIAL", "BLOCKED", "NEEDS_DECISION"]) {
    expect(shared).toContain(status);
    expect(dispatchPolicy).toContain(status);
  }
  for (const name of roleNames) {
    const { frontmatter, body } = parseFrontmatter(readFileSync(join("agents", name + ".md"), "utf8"));
    expect(frontmatter).toMatchObject({ name, include: ["subagent-conduct"] });
    expect(shared + body).not.toMatch(/acp_delegate|spawn_agent|\.session\.jsonl/);
    expect(body.trim()).toMatch(/^你是一名/);
    if (name !== "worker") expect(body).toContain("不修改任何文件");
  }
});

it("主会话指引覆盖两个宿主的全部角色，角色前缀之外使用同一套分工", () => {
  const pi = roleGuidelines("").join("\n");
  const codex = roleGuidelines("acp_").join("\n");
  for (const role of roleNames) {
    expect(pi).toContain(role);
    expect(codex).toContain("acp_" + role);
  }
  expect(codex.replaceAll("acp_", "")).toBe(pi);
  expect(dispatchPolicy.match(/主会话调度/g)).toHaveLength(1);
  expect(dispatchPolicy).toMatch(/简单问答.*小改.*直接完成/);
  expect(dispatchPolicy).toMatch(/交接和复核开销.*降低总成本.*只有一项.*主动派发/);
  expect(dispatchPolicy).toContain("结论冲突");
  expect(dispatchPolicy).toContain("必需评审未通过");
  expect(dispatchPolicy).toContain("同一已验证变更只交接一次范围、改动和结果");
  expect(dispatchPolicy).toContain("主会话只补证据缺口");
  expect(dispatchPolicy).toContain("仅范围、改动、依赖和证据均未变时复用通过结论");
  expect(dispatchPolicy).toContain("变化或失效须复验并以新上下文复审");
  expect(dispatchPolicy).toContain("验证后独立评审");
});

it("review 模式调度文本只鼓励独立 reviewer，保留必需评审与原生宿主能力", () => {
  const notice = modeNotice("review");
  expect(notice).toContain("Delegation: review.");
  expect(notice).toContain("独立只读 reviewer");
  expect(notice).toContain("保留显式用户指令、项目约束和宿主权限");
  expect(notice).not.toMatch(/acp_(researcher|planner|oracle|worker)\b/);
  expect(codexReview).toContain("独立只读 acp_reviewer");
  expect(codexReview).toContain("禁止子代理再派发");
  expect(codexReview).toContain("原生宿主能力");
  expect(codexReview).not.toContain(dispatchPolicy);
  expect(codexReview).not.toMatch(/acp_(researcher|planner|oracle|worker)\b/);
  expect(codexDispatch).toContain(dispatchPolicy);
  expect(skillMapping).not.toContain("Use Codex agents");
  expect(mapping).toContain("Use Codex agents");
});

// 两端可能同时取到错误的角色正文，单测同源性无法发现角色互换。
it.each([
  ["oracle", "什么新证据会改变你的判断"],
  ["planner", "独占可写路径"],
  ["researcher", "交叉核实"],
  ["reviewer", "评审完成度和验收结论"],
  ["worker", "复跑原失败命令"],
])("%s 正文包含对应职责", (name, responsibility) => {
  const { body } = parseFrontmatter(readFileSync(join("agents", name + ".md"), "utf8"));
  expect(body).toContain(responsibility);
});

it("执行者在授权内选反例，交接新旧证据和未测风险", () => {
  const { body } = parseFrontmatter(readFileSync(join("agents", "worker.md"), "utf8"));
  expect(body).toMatch(/相同输入.*旧错.*正常/);
  expect(body).toMatch(/接口.*调用方.*状态.*中断.*重放.*并发/);
  expect(body).toMatch(/权限.*未验证.*主会话/);
  expect(body).toMatch(/能发现旧错.*改前.*改后.*未覆盖/);
  expect(body).toContain("禁止通过删测试、弱化断言");
});

it("Pi 与 Codex 从同一文件生成相同角色正文，各自保留交付规则", async ({ onTestFinished }) => {
  const { builtinAgentTemplates } = await import("../../extensions/delegate/agents.ts");
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "nonllis-role-pair-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, ["codex/delegate/cli.mjs", "install"], {
    env: { HOME: dir, USERPROFILE: dir, CODEX_HOME: join(dir, ".codex") }, encoding: "utf8",
  });
  expect(result.status, result.stderr).toBe(0);
  const skill = readFileSync(join(dir, ".agents/skills/acp-delegate/SKILL.md"), "utf8");
  const { frontmatter, body: instructions } = parseFrontmatter(skill);
  expect(frontmatter.description).toMatch(/降低总成本.*单项只读调研.*acp_researcher.*获批.*acp_worker/);
  expect(frontmatter.description).toMatch(/Delegation: review 时只派发必需评审的独立只读 acp_reviewer.*不主动派发其他角色/);
  expect(instructions).toMatch(/Delegation: off.*停止派发.*nonllis delegate status codex.*nonllis-delegate.disabled/);
  expect(instructions).toMatch(/主动派发.*单项任务.*简单问答.*直接完成/);
  const reviewSection = /^## review 模式\n([\s\S]*?)^## /m.exec(instructions)?.[1] ?? "";
  expect(reviewSection).toContain("独立只读 `acp_reviewer`");
  expect(reviewSection).toContain("禁止子代理再次派发");
  expect(reviewSection).toContain("fork_context=false");
  expect(instructions).toContain("两者都不存在才按 on 处理");
  expect(instructions).toMatch(/同轮启动后尚无摘要.*nonllis_task current.*PRD 绝对路径.*Active task:/);
  expect(reviewSection).toContain("命中风险的 normal 和 large 不得降级或由自检替代");
  expect(reviewSection).toContain("宿主原生能力");
  expect(reviewSection).toContain("停止提交与收尾");
  expect(reviewSection).not.toMatch(/acp_(researcher|planner|oracle|worker)\b/);
  expect(instructions).toContain("`Delegation: review` 不主动派发调研、规划、实现或验证");
  expect(skill).not.toMatch(/至少两项|必须并行/);
  expect(skill).toMatch(/原样复制.*Active task:.*lines\/<line>\//);
  expect(skill).not.toContain("Active task: .nonllis/tasks/<name>");
  const pi = builtinAgentTemplates();
  expect(pi.map(r => r.name).sort()).toEqual(roleNames);
  for (const role of pi) {
    const { body } = parseFrontmatter(readFileSync(join("agents", role.name + ".md"), "utf8"));
    const toml = readFileSync(join(dir, ".codex/agents/acp_" + role.name + ".toml"), "utf8");
    const encoded = body.trim().split("\n").map(line => JSON.stringify(line).slice(1, -1)).join("\n");
    expect(toml).toContain(encoded);
    expect(role.systemPrompt).toContain(body.trim());
    if (role.name === "reviewer") {
      for (const prompt of [role.systemPrompt, toml]) {
        expect(prompt).toContain("DONE PASS");
        expect(prompt).toContain("DONE FAIL");
        expect(prompt).toContain("无法验证");
        expect(prompt).toContain("仅评审选中的补丁");
        expect(prompt).toContain("以本宿主或用户要求的格式为准");
        expect(prompt).toContain("首行只给一次结论");
        expect(prompt).toMatch(/宿主、用户或任务.*严格格式.*评审按角色专用格式.*其余/);
        expect(prompt).not.toContain("评审是否通过另行说明");
        expect(prompt).toContain("版本或证据变化");
      }
    }
    for (const prompt of [toml, role.systemPrompt]) expect(prompt).toContain("禁止再派发");
    expect(toml).not.toContain("acp_delegate_wait");
  }
});
