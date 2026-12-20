import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readFile } from "../src/tools/readFile.js";
import { searchCode } from "../src/tools/searchCode.js";
import { fitLines } from "../src/tools/context.js";
import { cleanup, contextFor, makeDir, NORMAL_LIMITS } from "./helpers.js";

afterAll(cleanup);

const tokensOf = (text: string) => Number(/~([\d,]+) tokens/.exec(text)?.[1].replace(/,/g, ""));
const fencedLines = (block: string) => {
  const m = /\n(`{3,})\w*\n([\s\S]*?)\n\1/.exec(block);
  return m ? m[2].split("\n").length : 0;
};

describe("fitLines", () => {
  it("cuts very long lines and stops at the character budget", () => {
    const out = fitLines(["a".repeat(1000), "short", "b".repeat(50)], 500, 100);
    expect(out.lines[0]).toContain("line cut: 900 more characters");
    expect(out.cutLines).toBe(1);
    expect(out.lines.join("\n").length).toBeLessThanOrEqual(500);
  });
  it("always keeps at least one line", () => {
    expect(fitLines(["x".repeat(300)], 10, 400).lines).toHaveLength(1);
  });
});

describe("very long lines", () => {
  const blob = "export const DATA = [" + Array.from({ length: 20000 }, (_, i) => `"item${i}"`).join(",") + "];\n";

  it("read_file shortens a one-line file instead of sending all of it", async () => {
    const ctx = await contextFor(makeDir({ "package.json": "{}", "src/data.js": blob }));
    const out = readFile(ctx, "src/data.js");
    expect(out).toContain("very long line was shortened");
    expect(tokensOf(out)).toBeLessThan(500);
  });

  it("read_file stops at its character budget and says where to continue", async () => {
    const wide = Array.from({ length: 150 }, (_, i) => `const row${i} = "${"x".repeat(300)}";`).join("\n");
    const ctx = await contextFor(makeDir({ "package.json": "{}", "src/wide.js": wide }));
    const out = readFile(ctx, "src/wide.js");
    const m = /src\/wide\.js:1-(\d+) of 150 lines \(size limit reached; ask for (\d+)-/.exec(out);
    expect(m).not.toBeNull();
    expect(Number(m![2])).toBe(Number(m![1]) + 1);
    expect(fencedLines(out)).toBe(Number(m![1]));
  });

  it("search_code stays small on a one-line file", async () => {
    const ctx = await contextFor(makeDir({ "package.json": "{}", "src/data.js": blob }));
    expect(tokensOf(await searchCode(ctx, "item DATA"))).toBeLessThan(1600);
  });
});

describe("snippet headers", () => {
  it("name exactly the lines that were sent, even when the budget cuts a snippet short", async () => {
    const body = Array.from({ length: 40 }, (_, i) => `  total += payment${i}; // payment refund ${"z".repeat(120)}`);
    const code = ["export function settlePayments() {", "  let total = 0;", ...body, "  return total;", "}"].join("\n");
    const ctx = await contextFor(makeDir({ "package.json": "{}", "src/pay.js": code }), { ...NORMAL_LIMITS, searchChars: 1500 });
    const out = await searchCode(ctx, "payment refund");
    const head = /### src\/pay\.js:(\d+)-(\d+)/.exec(out)!;
    expect(fencedLines(out.slice(head.index))).toBe(Number(head[2]) - Number(head[1]) + 1);
  });
});

describe("definitions used by a snippet", () => {
  const quota = [
    "const User = require('../models/User');",
    "const httpError = require('../utils/httpError');",
    "",
    "const DAILY_AI_LIMIT = Number(process.env.AI_DAILY_LIMIT) || 30;",
    "const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });",
    "",
    ...Array.from({ length: 30 }, (_, i) => `// filler ${i}`),
    "async function chargeAi(userId, cost = 1) {",
    "  const day = today();",
    "  const user = await User.findOne({ _id: userId, day });",
    "  if (!user) throw httpError(429, 'Daily AI limit reached. It resets at midnight.');",
    "  return DAILY_AI_LIMIT - user.count;",
    "}",
  ].join("\n");

  it("adds the constants the code uses, with their line numbers, but not imports", async () => {
    const ctx = await contextFor(makeDir({ "package.json": "{}", "src/quota.js": quota }));
    const out = await searchCode(ctx, "when does the daily AI limit reset");
    expect(out).toContain("Defined elsewhere in this file:");
    expect(out).toContain("4: const DAILY_AI_LIMIT");
    expect(out).toContain("5: const today = () =>");
    expect(out).not.toMatch(/\d+: const User = require/);
    expect(out.split("4: const DAILY_AI_LIMIT").length - 1).toBe(1); // never repeated under a second snippet
  });
});

describe("index refresh", () => {
  it("doesn't rebuild search when nothing changed, and does after an edit", async () => {
    const root = makeDir({ "package.json": "{}", "src/a.js": "export function alpha() { return 1; }\n" });
    const ctx = await contextFor(root);
    const index = ctx.index as unknown as { stats: { lastScan: Date | null; rebuilds?: number }; refreshIfStale(): Promise<void> };
    const before = index.stats.rebuilds ?? 0;

    index.stats.lastScan = new Date(0); // pretend the last scan is old
    await index.refreshIfStale();
    expect(index.stats.rebuilds ?? 0).toBe(before);

    fs.writeFileSync(path.join(root, "src", "a.js"), "export function alphaBeta() { return 2; }\n");
    fs.utimesSync(path.join(root, "src", "a.js"), new Date(), new Date(Date.now() + 5000));
    index.stats.lastScan = new Date(0);
    await index.refreshIfStale();
    expect(index.stats.rebuilds ?? 0).toBe(before + 1);
    expect(await searchCode(ctx, "alphaBeta")).toContain("alphaBeta");
  });
});
