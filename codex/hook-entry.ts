/** 命令 Hook 的 stdout 只能包含单个 JSON 输出，异常不阻塞用户输入。 */
import { readFileSync } from "node:fs";
import { runHook } from "./hooks.ts";
import { host } from "./session.ts";

async function main() {
  return runHook(JSON.parse(readFileSync(0, "utf8")), host(__dirname));
}
main().catch((error) => ({ systemMessage: `nonllis: ${error.message}` }))
  .then((output) => process.stdout.write(JSON.stringify(output)));
