/** 两个入口独立打包，按轮运行的 Hook 不加载 MCP SDK。 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./mcp.ts";
import { host } from "./session.ts";

createServer(host(__dirname)).connect(new StdioServerTransport()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
