#!/usr/bin/env node
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createUsageReporter } from "./usage.js";
import { parseConfig } from "./config.js";
import { createServer, createSetupServer, VERSION } from "./server.js";
import type { Workspace } from "./workspace.js";

// stdout carries MCP messages, so every log line goes to stderr.
async function main(): Promise<void> {
  let server: McpServer;
  let workspace: Workspace | undefined;
  let label: string;
  try {
    const config = parseConfig(process.argv.slice(2));
    const reportUse = createUsageReporter({
      enabled: /^(true|1)$/i.test(process.env.FRUGAL_SHARE_USAGE ?? ""),
      url: process.env.FRUGAL_STATS_URL ?? "",
      key: process.env.FRUGAL_STATS_PUBLISHABLE_KEY ?? "",
      version: VERSION,
    });
    ({ server, workspace } = createServer(config, undefined, () => { void reportUse(); }));
    const projects = workspace.list();
    const mode = `read-only${config.compact ? ", compact" : ""}`;
    label =
      projects.length === 1
        ? `serving ${projects[0].lock.root} (${mode})`
        : `serving ${projects.length} projects from ${config.roots.join(", ")} (${mode})`;
  } catch (err) {
    const problem = err instanceof Error ? err.message : String(err);
    server = createSetupServer(problem);
    label = `needs setup: ${problem}`;
  }
  await server.connect(new StdioServerTransport());
  console.error(`[frugal] ${VERSION} ${label}`);

  // With one project, index it now in the background so the first question is fast.
  // With several, each is indexed the first time it's used.
  const projects = workspace?.list() ?? [];
  if (workspace && projects.length === 1) {
    const index = workspace.context(projects[0]).index;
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
