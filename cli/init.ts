/** 使用发行包模板，所有项目输出均相对调用者的当前目录。 */
import { runInit } from "../extensions/nonllis/init.ts";

export async function initialize(cwd: string, root: string) {
  const result = await runInit(cwd, root);
  if (!result.ok) throw new Error(result.error);
  console.log("项目目录", cwd);
  for (const file of result.created) console.log("创建", file);
  for (const file of result.skipped) console.log("跳过", file);
  console.log(result.agentsMd === "created" ? "创建" : "更新", "AGENTS.md 受管块");
}
