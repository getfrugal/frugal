// Call Frugal tools on any project over stdio, the way Claude Desktop does.
// Usage: node scripts/probe.mjs <folder[;folder...]> <tool> '<json-args>' [<tool> '<json-args>' ...]
//   e.g. node scripts/probe.mjs C:\code\app search_code '{"query":"login"}' index_status '{}'
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [project, ...rest] = process.argv.slice(2);
if (!project || rest.length % 2 !== 0) {
  console.error("Usage: node scripts/probe.mjs <project-folder> <tool> '<json-args>' ...");
  process.exit(1);
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(here, "..", "dist", "index.js"), ...project.split(";").map((p) => path.resolve(p))],
  env: { ...process.env, FRUGAL_REQUIRE_FOLDER: "1" },
  stderr: "inherit",
});
const client = new Client({ name: "frugal-probe", version: "0.0.0" });
const t0 = Date.now();
await client.connect(transport);
console.log(`connected in ${Date.now() - t0} ms`);

for (let i = 0; i < rest.length; i += 2) {
  const name = rest[i];
  const args = JSON.parse(rest[i + 1]);
  const t = Date.now();
  const res = await client.callTool({ name, arguments: args });
  const text = res.content.map((c) => c.text).join("\n");
  console.log(`\n===== ${name} ${JSON.stringify(args)} · ${Date.now() - t} ms${res.isError ? " · ERROR" : ""}\n${text}`);
}
await client.close();
