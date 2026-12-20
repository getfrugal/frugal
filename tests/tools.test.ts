import { afterAll, describe, expect, it } from "vitest";
import { PathError } from "../src/safety/paths.js";
import { indexStatus } from "../src/tools/indexStatus.js";
import { lookupApi, parseSymbol } from "../src/tools/lookupApi.js";
import { projectOverview } from "../src/tools/overview.js";
import { readFile } from "../src/tools/readFile.js";
import { searchCode } from "../src/tools/searchCode.js";
import { cleanup, contextFor, makeDir } from "./helpers.js";

afterAll(cleanup);

const fakeToken = "ghp_" + "x".repeat(36);
const longFile = Array.from({ length: 500 }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n");

const PROJECT: Record<string, string> = {
  "package.json": JSON.stringify({
    name: "demo-app",
    scripts: { dev: "vite", test: "vitest" },
    dependencies: { axios: "^1.7.0", react: "^19.0.0", lodash: "^4.17.0" },
    devDependencies: { typescript: "^5.6.0", missingpkg: "^1.0.0" },
  }),
  "src/auth/login.ts": [
    "import axios from 'axios';",
    "",
    "/** Sign a user in and store the session. */",
    "export async function loginUser(email: string, password: string) {",
    "  const res = await axios.post('/api/login', { email, password });",
    "  saveSession(res.data.token);",
    "  return res.data.user;",
    "}",
    "",
    "export function saveSession(token: string) {",
    "  localStorage.setItem('session', token);",
    "}",
  ].join("\n"),
  "src/cart/checkout.ts": [
    "export class CheckoutService {",
    "  calculateTotal(items: Array<{ price: number; qty: number }>) {",
    "    return items.reduce((sum, i) => sum + i.price * i.qty, 0);",
    "  }",
    "",
    "  applyDiscount(total: number, code: string) {",
    "    return code === 'SAVE10' ? total * 0.9 : total;",
    "  }",
    "}",
  ].join("\n"),
  "src/config.ts": `export const githubToken = "${fakeToken}";\n`,
  "src/big.ts": longFile,
  "app/models.py": [
    "class Invoice:",
    "    def __init__(self, amount):",
    "        self.amount = amount",
    "",
    "    def add_tax(self, rate):",
    "        \"\"\"Return the amount with tax added.\"\"\"",
    "        return self.amount * (1 + rate)",
  ].join("\n"),
  ".env": `SECRET_TOKEN=${fakeToken}\n`,
  // Installed JS packages
  "node_modules/axios/package.json": JSON.stringify({ name: "axios", version: "1.7.9", types: "index.d.ts", description: "Promise based HTTP client" }),
  "node_modules/axios/index.d.ts": [
    "export interface AxiosRequestConfig { url?: string; timeout?: number; }",
    "export interface AxiosInstance {",
    "  /** Send a GET request. */",
    "  get<T = any>(url: string, config?: AxiosRequestConfig): Promise<T>;",
    "  post<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<T>;",
    "}",
    "/**",
    " * Create a new instance of Axios with a custom config.",
    " */",
    "export declare function create(config?: AxiosRequestConfig): AxiosInstance;",
    "declare const axios: AxiosInstance;",
    "export default axios;",
  ].join("\n"),
  "node_modules/react/package.json": JSON.stringify({ name: "react", version: "19.0.0" }),
  "node_modules/typescript/package.json": JSON.stringify({ name: "typescript", version: "5.6.3" }),
  "node_modules/lodash/package.json": JSON.stringify({ name: "lodash", version: "4.17.21", main: "lodash.js" }),
  "node_modules/lodash/lodash.js": "module.exports = {};",
  "node_modules/@types/lodash/package.json": JSON.stringify({ name: "@types/lodash", version: "4.17.13", types: "index.d.ts" }),
  "node_modules/@types/lodash/index.d.ts": "export declare function debounce<T>(func: T, wait?: number): T;\n",
  // Installed Python packages (Windows venv layout)
  ".venv/pyvenv.cfg": "home = C:\\Python312\nversion = 3.12.4\n",
  ".venv/Lib/site-packages/pandas-2.2.3.dist-info/top_level.txt": "pandas\n",
  ".venv/Lib/site-packages/pandas/__init__.py": '"""pandas - data analysis."""\nfrom pandas.core.frame import DataFrame\n',
  ".venv/Lib/site-packages/pandas/core/__init__.py": "",
  ".venv/Lib/site-packages/pandas/core/frame.py": [
    "class DataFrame:",
    "    def merge(",
    "        self,",
    "        right,",
    "        how: str = \"inner\",",
    "        on=None,",
    "    ) -> \"DataFrame\":",
    "        \"\"\"Merge DataFrame or named Series objects with a database-style join.\"\"\"",
    "        return self",
    "",
    "def merge(left, right):",
    "    \"\"\"Module-level merge.\"\"\"",
  ].join("\n"),
  ".venv/Lib/site-packages/pandas/tests/test_frame.py": "class DataFrame:\n    def merge(self):\n        pass\n",
  // A package whose import name differs from its distribution name, with RECORD but no top_level.txt
  ".venv/Lib/site-packages/scikit_learn-1.9.1.dist-info/RECORD":
    "sklearn/__init__.py,sha256=abc,100\nsklearn/ensemble/__init__.py,sha256=abc,10\nscikit_learn-1.9.1.dist-info/RECORD,,\n",
  ".venv/Lib/site-packages/sklearn/__init__.py": "",
  ".venv/Lib/site-packages/sklearn/ensemble/__init__.py": "class IsolationForest:\n    \"\"\"Isolation Forest Algorithm.\"\"\"\n",
  // A type stub with overloads that end in ": ..."
  ".venv/Lib/site-packages/numpy-2.5.3.dist-info/top_level.txt": "numpy\n",
  ".venv/Lib/site-packages/numpy/__init__.pyi": [
    "@overload",
    "def histogram(",
    "    a: ArrayLike,",
    "    bins: int = 10,",
    ") -> tuple[NDArray, NDArray]: ...",
    "@overload",
    "def histogram(a: ArrayLike, bins: str) -> tuple[NDArray, NDArray]: ...",
    "def other() -> None: ...",
  ].join("\n"),
  // An untyped JavaScript package
  "node_modules/pg/package.json": JSON.stringify({ name: "pg", version: "8.23.1", main: "lib/index.js" }),
  "node_modules/pg/lib/index.js": "module.exports = { Client: require('./client') };\n",
  "node_modules/pg/lib/client.js": [
    "class Client {",
    "  /** Run a query. */",
    "  query(config, values, callback) {",
    "    return this._send(config, values, callback);",
    "  }",
    "}",
    "module.exports = Client;",
  ].join("\n"),
  // A sub-project with its own package.json and node_modules
  "frontend/package.json": JSON.stringify({ name: "web", dependencies: { vue: "^3.5.0" } }),
  "frontend/node_modules/vue/package.json": JSON.stringify({ name: "vue", version: "3.5.13" }),
  "requirements.txt": "pandas>=2.0\nrequests==2.32.0\n",
};

describe("tools on a sample project", async () => {
  const root = makeDir(PROJECT);
  const ctx = await contextFor(root);

  it("indexes project code and skips sensitive and dependency folders", () => {
    const files = ctx.index.listFiles().map((f) => f.rel);
    expect(files).toContain("src/auth/login.ts");
    expect(files).toContain("app/models.py");
    expect(files).not.toContain(".env");
    expect(files.some((f) => f.startsWith("node_modules/") || f.startsWith(".venv/"))).toBe(false);
  });

  describe("search_code", () => {
    it("finds a function by plain words", async () => {
      const out = await searchCode(ctx, "where is the user login handled");
      expect(out.split("###")[1]).toContain("src/auth/login.ts");
      expect(out).toContain("loginUser");
      expect(out).toMatch(/~[\d,]+ tokens/);
    });

    it("finds a method by camelCase parts", async () => {
      const out = await searchCode(ctx, "apply discount");
      expect(out).toContain("src/cart/checkout.ts");
      expect(out).toContain("applyDiscount");
    });

    it("finds Python code", async () => {
      const out = await searchCode(ctx, "add_tax");
      expect(out).toContain("app/models.py");
    });

    it("says so when nothing matches", async () => {
      const out = await searchCode(ctx, "kubernetes helm chart");
      expect(out).toMatch(/No good match/);
    });

    it("asks for specifics when the query is only filler words", async () => {
      expect(await searchCode(ctx, "where is the code")).toMatch(/Add specific words/);
    });

    it("never returns secrets", async () => {
      const out = await searchCode(ctx, "githubToken");
      expect(out).toContain("src/config.ts");
      expect(out).not.toContain(fakeToken);
      expect(out).toContain("[REDACTED:");
    });

    it("keeps results within the size cap", async () => {
      const out = await searchCode(ctx, "line250 line251 line252");
      expect(out.length).toBeLessThan(6000 + 400);
    });
  });

  describe("read_file", () => {
    it("reads a line range", () => {
      const out = readFile(ctx, "src/auth/login.ts", 4, 8);
      expect(out).toContain("src/auth/login.ts:4-8 of 12 lines");
      expect(out).toContain("export async function loginUser");
      expect(out).not.toContain("import axios");
    });

    it("caps long reads at 200 lines", () => {
      const out = readFile(ctx, "src/big.ts", 1, 500);
      expect(out).toContain("src/big.ts:1-200 of 500 lines");
      expect(out).toContain("line200 ");
      expect(out).not.toContain("line201 ");
    });

    it("refuses sensitive files even when asked directly", () => {
      expect(() => readFile(ctx, ".env")).toThrow(PathError);
    });

    it("redacts secrets", () => {
      const out = readFile(ctx, "src/config.ts");
      expect(out).not.toContain(fakeToken);
    });

    it("lists a folder without sensitive entries", () => {
      const out = readFile(ctx, ".");
      expect(out).toContain("src/");
      expect(out).not.toMatch(/^\.env$/m);
    });

    it("refuses paths outside the project", () => {
      expect(() => readFile(ctx, "../../outside.txt")).toThrow(PathError);
    });
  });

  describe("project_overview", () => {
    it("reports languages, frameworks and installed versions", async () => {
      const out = await projectOverview(ctx);
      expect(out).toContain("TypeScript");
      expect(out).toContain("Python");
      expect(out).toContain("React 19.0.0");
      expect(out).toContain("axios 1.7.9");
      expect(out).toContain("missingpkg");
      expect(out).toContain("Python 3.12.4");
      expect(out).toContain("pandas 2.2.3");
      expect(out).toMatch(/Declared but not installed: requests/);
    });

    it("reports Node packages in subfolders", async () => {
      const out = await projectOverview(ctx);
      expect(out).toContain("Node package in frontend/: web");
      expect(out).toContain("Vue 3.5.13");
    });
  });

  describe("lookup_api", () => {
    it("returns a function signature from the installed types", async () => {
      const out = await lookupApi(ctx, "axios.create");
      expect(out).toContain("axios 1.7.9");
      expect(out).toContain("export declare function create(config?: AxiosRequestConfig): AxiosInstance;");
      expect(out).toContain("Create a new instance of Axios");
    });

    it("finds an interface method through its parent", async () => {
      const out = await lookupApi(ctx, "axios.AxiosInstance.get");
      expect(out).toContain("get<T = any>(url: string, config?: AxiosRequestConfig): Promise<T>;");
    });

    it("summarizes a package", async () => {
      const out = await lookupApi(ctx, "axios");
      expect(out).toContain("Promise based HTTP client");
      expect(out).toMatch(/Exports: .*create/);
    });

    it("falls back to @types", async () => {
      const out = await lookupApi(ctx, "lodash.debounce");
      expect(out).toContain("lodash 4.17.21");
      expect(out).toContain("@types/lodash 4.17.13");
      expect(out).toContain("debounce<T>(func: T, wait?: number): T;");
    });

    it("finds a Python method in the right class, not in tests", async () => {
      const out = await lookupApi(ctx, "pandas.DataFrame.merge");
      expect(out).toContain("pandas 2.2.3");
      expect(out).toContain(".venv/Lib/site-packages/pandas/core/frame.py:2");
      expect(out).toContain('how: str = "inner"');
      expect(out).toContain("database-style join");
    });

    it("maps a distribution to its import name through RECORD", async () => {
      const out = await lookupApi(ctx, "sklearn.ensemble.IsolationForest");
      expect(out).toContain("sklearn 1.9.1");
      expect(out).toContain("Isolation Forest Algorithm");
    });

    it("stops a stub signature at ': ...'", async () => {
      const out = await lookupApi(ctx, "numpy.histogram");
      expect(out).toContain(") -> tuple[NDArray, NDArray]: ...");
      expect(out).not.toContain("def other");
    });

    it("reads JavaScript source when a package has no types", async () => {
      const out = await lookupApi(ctx, "pg.Client.query");
      expect(out).toContain("pg 8.23.1");
      expect(out).toContain("no type definitions");
      expect(out).toContain("query(config, values, callback) {");
      expect(out).toContain("Run a query.");
    });

    it("says when a package is not installed", async () => {
      const out = await lookupApi(ctx, "requests.get");
      expect(out).toMatch(/not installed/);
    });

    it("rejects path tricks in package names", async () => {
      await expect(lookupApi(ctx, "../../etc.passwd")).rejects.toThrow(PathError);
      const viaHint = await lookupApi(ctx, "x", "../../outside");
      expect(viaHint).toMatch(/not installed/);
    });
  });

  it("index_status reports the session totals", async () => {
    const out = indexStatus(ctx, "demo");
    expect(out).toMatch(/ready/);
    expect(out).toMatch(/1 sensitive \(never read\)/);
    expect(out).toMatch(/tokens used/);
  });
});

describe("parseSymbol", () => {
  it.each([
    ["axios.create", { pkg: "axios", subpath: "", members: ["create"] }],
    ["@tanstack/react-query.useQuery", { pkg: "@tanstack/react-query", subpath: "", members: ["useQuery"] }],
    ["next/navigation.useRouter", { pkg: "next", subpath: "navigation", members: ["useRouter"] }],
    ["pandas.DataFrame.merge", { pkg: "pandas", subpath: "", members: ["DataFrame", "merge"] }],
    ["zod", { pkg: "zod", subpath: "", members: [] }],
  ])("%s", (input, expected) => {
    expect(parseSymbol(input)).toEqual(expected);
  });
});
