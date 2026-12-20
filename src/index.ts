#!/usr/bin/env node
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parseConfig } from "./config.js";
import { createServer, createSetupServer, VERSION } from "./server.js";
import type { ToolContext } from "./tools/context.js";

// stdout carries MCP messages, so every log line goes to stderr.
async function main(): Promise<void> {
  let server: McpServer;
  let ctx: ToolContext | undefined;
  let label: string;
  try {
    const config = parseConfig(process.argv.slice(2));
    ({ server, ctx } = createServer(config));
    label = `serving ${config.root} (read-only${config.compact ? ", compact" : ""})`;
  } catch (err) {
    const problem = err instanceof Error ? err.message : String(err);
    server = createSetupServer(problem);
    label = `needs setup: ${problem}`;
  }
  await server.connect(new StdioServerTransport());
  console.error(`[frugal] ${VERSION} ${label}`);
  // Index in the background so the app sees the server start immediately.
  if (ctx) {
    const index = ctx.index;
    void index.start().then(() => {
      const s = index.getStats();
      console.error(`[frugal] index ${s.state}: ${s.filesIndexed} files, ${s.chunks} sections`);
    });
  }
}

main().catch((err: unknown) => {
  console.error(`[frugal] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
