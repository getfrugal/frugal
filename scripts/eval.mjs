// Search-quality check: does the right code land in search_code's top 3?
// Usage: node scripts/eval.mjs <questions.json> [--compact]
// questions.json: [{ "project": "C:/code/app", "query": "...", "file": "src/x.ts", "line": 42 }, ...]
// A question counts as a hit when a returned snippet is from `file` and covers `line`.
// "Exact line" is stricter: the text of that line must appear in what Claude receives.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const questions = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const compact = process.argv.includes("--compact");
const lineText = (q) => {
  if (!q.line) return null;
  const text = fs.readFileSync(path.join(q.project, q.file), "utf8").split(/\r?\n/)[q.line - 1]?.trim();
  return text ? text.slice(0, 80) : null;
};
const byProject = Map.groupBy(questions, (q) => q.project);

const rows = [];
for (const [project, qs] of byProject) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(here, "..", "dist", "index.js"), path.resolve(project)],
    stderr: "ignore",
    env: { ...process.env, FRUGAL_COMPACT: compact ? "1" : "" },
  });
  const client = new Client({ name: "frugal-eval", version: "0.0.0" });
  await client.connect(transport);
  for (const q of qs) {
    const t = Date.now();
    const res = await client.callTool({ name: "search_code", arguments: { query: q.query } });
    const ms = Date.now() - t;
    const text = res.content.map((c) => c.text).join("\n");
    // Split at Frugal's own snippet headers ("### path:start-end"), not at headings inside Markdown files.
    const heads = [...text.matchAll(/^### (\S+?):(\d+)-(\d+)(?: · .*)?$/gm)];
    const snippets = heads.map((m, i) => ({
      file: m[1], start: +m[2], end: +m[3], text: text.slice(m.index, heads[i + 1]?.index ?? text.length),
    }));
    const want = lineText(q);
    // A hit: the snippet covers the line, or shows it under "Defined elsewhere in this file".
    const rank = snippets.findIndex(
      (s) => s.file === q.file && (!q.line || (s.start <= q.line && q.line <= s.end) || (want && s.text.includes(`${q.line}: ${want}`))),
    );
    const fileRank = snippets.findIndex((s) => s.file === q.file);
    const exact = rank >= 0 && (!want || text.includes(want));
    const tokens = Number(/~([\d,]+) tokens/.exec(text)?.[1].replace(/,/g, "") ?? 0);
    rows.push({ project: path.basename(project), q, rank, exact, fileRank, ms, tokens, got: snippets.map((s) => `${s.file}:${s.start}-${s.end}`) });
  }
  await client.close();
}

let hits = 0;
let exactHits = 0;
for (const r of rows) {
  const ok = r.rank >= 0;
  if (ok) hits++;
  if (r.exact) exactHits++;
  const mark = ok ? `HIT #${r.rank + 1}${r.exact ? "" : "*"}` : r.fileRank >= 0 ? "FILE ONLY" : "MISS";
  console.log(`${mark.padEnd(9)} ${String(r.tokens).padStart(5)} tok ${String(r.ms).padStart(4)} ms  [${r.project}] ${r.q.query}`);
  if (!ok) console.log(`          want ${r.q.file}:${r.q.line}  got ${r.got.join(" | ") || "(nothing)"}`);
}
const tokens = rows.map((r) => r.tokens).sort((a, b) => a - b);
const median = tokens[Math.floor(tokens.length / 2)];
const slowest = Math.max(...rows.map((r) => r.ms));
console.log(`\nMode: ${compact ? "free-plan (compact)" : "normal"}`);
console.log(`Top-3 hit rate: ${hits}/${rows.length} = ${Math.round((hits / rows.length) * 100)}%  (target 80%)`);
console.log(`Exact answer line sent: ${exactHits}/${rows.length} = ${Math.round((exactHits / rows.length) * 100)}%  (* = range claimed but line text missing)`);
console.log(`Tokens per result: median ${median}, max ${tokens.at(-1)}  (target under 1,500)`);
console.log(`Slowest search: ${slowest} ms  (target under 1,000)`);
