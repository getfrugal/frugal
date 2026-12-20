import { describe, expect, it } from "vitest";
import { documentWeight } from "../src/indexer/index.js";
import { expansions, processTerm, stem } from "../src/indexer/tokenize.js";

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
