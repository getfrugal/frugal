// Live check: start the built server over stdio, the way Claude Desktop does,
// and call every tool once. Usage: npm run smoke -- [project-folder]
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(process.argv[2] ?? path.join(here, ".."));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(here, "..", "dist", "index.js"), project],
  stderr: "inherit",
});
const client = new Client({ name: "frugal-smoke", version: "0.0.0" });

const started = Date.now();
await client.connect(transport);
console.log(`connected in ${Date.now() - started} ms`);

const { tools } = await client.listTools();
console.log(`tools: ${tools.map((t) => t.name).join(", ")}`);

const calls = [
  ["project_overview", {}],
  ["search_code", { query: "redact secrets" }],
  ["read_file", { path: "src/index.ts", start_line: 1, end_line: 12 }],
  ["read_file", { path: "../outside.txt" }],
  ["lookup_api", { symbol: "zod.string" }],
  ["index_status", {}],
];
for (const [name, args] of calls) {
  const t = Date.now();
  const res = await client.callTool({ name, arguments: args });
  const text = res.content.map((c) => c.text).join("\n");
  console.log(`\n===== ${name} ${JSON.stringify(args)} · ${Date.now() - t} ms${res.isError ? " · error" : ""}`);
  console.log(text.length > 1500 ? `${text.slice(0, 1500)}\n…(${text.length} chars)` : text);
}
await client.close();
