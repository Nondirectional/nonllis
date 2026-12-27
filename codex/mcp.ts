/** 独立于 pi 的 stdio 服务。连接可复用，每次调用都从协议元数据重新确定线程和工作区。 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import { coreTools, executeTool, toolDefinitions } from "../extensions/nonllis/tools.ts";
import { delegateMode, delegationChanged, staleDelegation, workflowMode, effectiveWorkflow } from "../delegate/toggle.ts";
import { codexDispatch, codexNotice } from "./guidance.ts";
import { bind, checkInit, mcpTurn, recordTurn, verifyTurn, type Host } from "./session.ts";

// MCP 会直接收到未经 pi schema 校验的 JSON。所有层级都拒绝协议未声明的参数。
function closedSchema(schema: object): Tool["inputSchema"] {
  return JSON.parse(JSON.stringify(schema), (_key, value) => {
    if (value?.type === "object") value.additionalProperties = false;
    return value;
  });
}

const tools: Tool[] = toolDefinitions.map(({ name, description, inputSchema }) => ({
  name, description: name === "nonllis_init" ? "Init here without overwrite. Polyrepo: repos, optional lines." : description,
  inputSchema: closedSchema(inputSchema),
}));

// 插件与 MCP 一起打包，版本来自同一份清单。直接加载源码的测试没有发布版本。
declare const NONLLIS_VERSION: string;
const version = typeof NONLLIS_VERSION === "undefined" ? "0.0.0-dev" : NONLLIS_VERSION;

export function createServer(host: Host) {
  const server = new Server({ name: "nonllis", version }, { capabilities: { tools: {} } });
  // 列表可能先于线程绑定。仅按宿主设置裁剪，执行仍必须核对轮次、当前设置和完整参数。
  const initial = workflowMode("codex", host.env);
  const initialDelegation = delegateMode("codex", host.env);
  const visible = initial === "on" ? tools : Object.entries(coreTools).map(([name, def]) => ({
    name, description: def.description, inputSchema: closedSchema(def.inputSchema),
  }));
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: visible }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    try {
      const { name, arguments: args = {} } = params;
      const tool = tools.find((item) => item.name === name);
      if (!tool || !Value.Check(tool.inputSchema as TSchema, args)) {
        const hint = name === "nonllis_task" && args.action === "close"
          ? " Use name, summary, tests[] and review {kind, outcome, conclusion, commits[], source if independent}. No top-level commits."
          : " Check the input schema.";
        throw new Error(`Unknown tool or invalid arguments for ${name}.${hint}`);
      }
      const turn = mcpTurn(params._meta);
      const bound = await bind(host.cwd, turn.key, host.env);
      verifyTurn(host.dataDir, turn, bound);
      if (!bound.ws && name !== "nonllis_init") throw new Error("No .nonllis directory. Run nonllis_init first.");
      if (name === "nonllis_init") await checkInit(bound, turn.key, args, host.env);
      signal.throwIfAborted();
      const delegation = delegateMode("codex", host.env);
      const workflow = delegationChanged(initialDelegation, delegation) || delegationChanged(bound.delegation, delegation)
        ? { warning: staleDelegation }
        : effectiveWorkflow(initial, effectiveWorkflow(bound.workflow, workflowMode("codex", host.env)));
      const result = await executeTool(name, args, {
        capabilities: { host: "codex", workflow, delegation },
        ...bound, packageRoot: host.packageRoot, signal,
        ...(name === "nonllis_task" && (args.action === "create" || args.action === "start" || args.action === "close")
          ? { startView: { delegation, skillPrefix: "$nonllis:" } }
          : {}),
      });
      if (!result.ok) throw new Error(result.error);
      if (name === "nonllis_init") {
        const after = await bind(host.cwd, turn.key, host.env);
        verifyTurn(host.dataDir, turn, bound);
        recordTurn(host.dataDir, turn, after);
      }
      const text = name === "nonllis_init" ? result.text.replace(/^The extension activates .*$/m, "Codex will refresh the project state on the next prompt.") : result.text;
      // 在空目录启动时没有项目级 SessionStart 提示，首次 init 后同轮就可能开始分工。
      const initialized = name === "nonllis_init" && !bound.ws;
      const guidance = initialized ? codexNotice(delegateMode("codex", host.env)) || codexDispatch : "";
      return { content: [{ type: "text", text: initialized ? text + "\n\n" + guidance : text }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }] };
    }
  });
  return server;
}
