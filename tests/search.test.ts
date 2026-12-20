import { afterAll, describe, expect, it } from "vitest";
import { documentWeight } from "../src/indexer/index.js";
import { expansions, processTerm, stem } from "../src/indexer/tokenize.js";
import { searchCode } from "../src/tools/searchCode.js";
import { cleanup, contextFor, makeDir, NORMAL_LIMITS } from "./helpers.js";

afterAll(cleanup);

describe("stemming", () => {
  it.each([
    ["opened", "open"],
    ["open", "open"],
    ["models", "model"],
    ["parsing", "pars"],
    ["parsed", "pars"],
    ["parse", "pars"],
    ["hashing", "hash"],
    ["entries", "entry"],
    ["class", "class"],
  ])("%s -> %s", (word, expected) => {
    expect(stem(word)).toBe(expected);
  });

  it("drops stop words", () => {
    expect(processTerm("the")).toBeNull();
    expect(processTerm("where")).toBeNull();
  });
});

describe("query expansions", () => {
  it("adds acronyms of consecutive words", () => {
    expect(expansions("train the machine learning model")).toContain("ml");
    expect(expansions("server sent events")).toContain("sse");
    expect(expansions("population stability index")).toContain("psi");
  });

  it("adds common abbreviations", () => {
    expect(expansions("open the database")).toContain("db");
    expect(expansions("load configuration")).toContain("config");
  });
});

describe("document weights", () => {
  it("ranks prose and tests below code", () => {
    expect(documentWeight("src/auth.ts")).toBe(1);
    expect(documentWeight("README.md")).toBeLessThan(1);
    expect(documentWeight("tests/test_auth.py")).toBeLessThan(1);
    expect(documentWeight("src/auth.test.ts")).toBeLessThan(1);
    expect(documentWeight("src/contest.ts")).toBe(1);
  });
});

describe("snippet window", () => {
  it("shows the code that mentions the query most, not the first import that mentions it", async () => {
    const filler = Array.from({ length: 30 }, (_, i) => `const pad${i} = ${i};`).join("\n");
    const file = [
      'import { loginSchema } from "./schemas.js";',
      filler,
      "// Login: check the password, then start a session.",
      "export async function handleLogin(req) {",
      "  const login = parseLogin(req);",
      "  return startSession(login);",
      "}",
    ].join("\n");
    const root = makeDir({ "package.json": "{}", "src/auth.js": file });
    const ctx = await contextFor(root, { ...NORMAL_LIMITS, snippetLines: 10 });
    const out = await searchCode(ctx, "where is login handled");
    expect(out).toMatch(/handleLogin/);
  });
});
