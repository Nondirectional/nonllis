/** 入口在 dist/ 下，资源始终以真实包根为准，独立于 npm 的 bin 链接。 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCommand } from "./args.ts";
import { stats, printStats } from "./stats.mjs";
import { precheck, printCheck } from "./check.mjs";
import { previewContext, printContext } from "./context.mjs";
import { draftSpec, printDraft } from "./draft.mjs";
import { matchSpecs, printMatches } from "./spec.mjs";
import { setOmpSetting, setDelegation, setWorkflow } from "./delegate.ts";
import { manageOmp } from "./omp.mjs";
import { modelHome, ompHome } from "./home.ts";
import { initialize } from "./init.ts";
import { menu } from "./menu.ts";
import { piModels } from "./pi.ts";
import { applyChanges, codexModels } from "../codex/delegate/installer.mjs";
import { loadBundle } from "../codex/delegate/source.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

async function main(cmd) {
  switch (cmd.kind) {
    case "omp": {
      const home = ompHome(root, cmd.profile);
      return console.log(cmd.action ? setOmpSetting(home.agent, cmd.command, cmd.action) : manageOmp(root, home, cmd));
    }
    case "draft": return console.log(printDraft(draftSpec(), cmd.json));
    case "stats":
    case "explain":
    case "check":
    case "specDoctor":
    case "match":
    case "context":
      try {
        if (cmd.kind === "stats") return console.log(printStats(stats(cmd.run), cmd.json));
        if (cmd.kind === "check" || cmd.kind === "explain") {
          const result = await precheck(root, cmd);
          if (cmd.kind === "check" && result.blockers.length) process.exitCode = 2;
          return console.log(printCheck(result, cmd.json));
        }
        if (cmd.kind !== "context") return console.log(printMatches(await matchSpecs(root, cmd), cmd.json));
        return console.log(printContext(await previewContext(root, cmd), cmd.json));
      } catch (error) {
        if (!cmd.json) throw error;
        process.exitCode = 1;
        return console.log(JSON.stringify({ version: 1, host: cmd.host, error: error.message }));
      }
    case "help": return console.log(cmd.usage);
    case "version": return console.log(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version);
    case "init": return initialize(process.cwd(), root);
    case "workflow": return console.log(setWorkflow(cmd.action, cmd.host, root, process.env));
    case "delegate": return console.log(setDelegation(cmd.action, cmd.host, root, process.env));
    case "manage":
      return execFileSync(process.execPath, [join(root, "install.mjs"), ...cmd.params], {
        cwd: process.cwd(), stdio: "inherit",
      });
    case "models": {
      const home = modelHome(cmd.host);
      if (home === resolve(root) || home.startsWith(resolve(root) + sep)) {
        throw new Error("全局配置目录不能位于发行包内");
      }
      const models = cmd.host === "pi" ? piModels(root, home, applyChanges) : codexModels(loadBundle(), home);
      console.log("仅管理用户全局偏好，项目覆盖仍可能影响派发。仅校验格式，请在宿主确认模型可用性。");
      if (!cmd.args.length && process.stdin.isTTY && process.stdout.isTTY) return menu(models, cmd.host, home);
      if (!cmd.args.length || cmd.args[0] === "list") return models.list();
      return models.change(cmd.args, cmd.dryRun);
    }
  }
}

try {
  await main(parseCommand(process.argv.slice(2)));
} catch (error) {
  if (error.status === undefined) console.error(error.message, "\n用法请见 nonllis --help");
  process.exitCode = 1;
}
