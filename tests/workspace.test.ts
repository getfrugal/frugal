import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import { createServer } from "../src/server.js";
import { cleanup, linkDir, makeDir, NORMAL_LIMITS } from "./helpers.js";

afterAll(cleanup);

const text = (r: { content: Array<{ text: string }> }) => r.content.map((c) => c.text).join("\n");

function serverFor(...roots: string[]) {
  return createServer({ roots, compact: false, limits: NORMAL_LIMITS }, makeDir({}, "frugal-cache-"));
}

/** A folder that holds two projects, some non-projects, and a link to a project outside it. */
function projectsFolder() {
  const outside = makeDir(
    { "package.json": '{"name":"outside"}', "src/leak.js": "export const outsideSecretMarker = 1;\n" },
    "frugal-outside-",
  );
  const root = makeDir({
    "shop/package.json": '{"name":"shop"}',
    "shop/src/cart.js": "export function addToCart(item) { return item; }\n",
    "blog/requirements.txt": "flask==3.0.0\n",
    "blog/app.py": "def publish_post(post):\n    return post\n",
    "notes/todo.txt": "not a project: no marker file\n",
    "node_modules/pkg/package.json": '{"name":"pkg"}',
    ".hidden/package.json": '{"name":"hidden"}',
  });
  linkDir(outside, path.join(root, "linked"));
  return { root, outside };
}

describe("config: several folders", () => {
  it("accepts several folders and drops duplicates", () => {
    const a = makeDir({ "a.js": "" });
    const b = makeDir({ "b.js": "" });
    expect(parseConfig([a, b, a], {}).roots).toEqual([path.resolve(a), path.resolve(b)]);
  });

  it("refuses the whole list if any folder is the home folder", () => {
    const a = makeDir({ "a.js": "" });
    expect(() => parseConfig([a, process.env.USERPROFILE ?? process.env.HOME ?? "/"], {})).toThrow(
      /home folder|whole drive/,
    );
  });

  it("refuses an empty folder list from the Claude Desktop install instead of using the current folder", () => {
    expect(() => parseConfig([], { FRUGAL_REQUIRE_FOLDER: "1" })).toThrow(/no project folder/);
    expect(() => parseConfig(["--compact"], { FRUGAL_REQUIRE_FOLDER: "1" })).toThrow(/no project folder/);
  });
});

describe("workspace: finding projects", () => {
  it("treats a folder with a marker file as one project", () => {
    const root = makeDir({ "package.json": "{}", "web/package.json": "{}", "src/a.js": "" });
    const { workspace } = serverFor(root);
    expect(workspace.list().map((p) => p.lock.root)).toEqual([root]);
  });

  it("finds the projects inside a folder that holds projects", () => {
    const { root } = projectsFolder();
    const { workspace } = serverFor(root);
    expect(workspace.list().map((p) => p.name)).toEqual(["blog", "shop"]);
  });

  it("never follows a linked folder out of the chosen folder", () => {
    const { root } = projectsFolder();
    const { workspace } = serverFor(root);
    expect(workspace.list().some((p) => p.name === "linked")).toBe(false);
    for (const p of workspace.list()) expect(p.lock.root.startsWith(root)).toBe(true);
  });

  it("treats a folder with no projects inside as one project", () => {
    const root = makeDir({ "notes.md": "# notes\n", "scripts/run.py": "print(1)\n" });
    const { workspace } = serverFor(root);
    expect(workspace.list().map((p) => p.lock.root)).toEqual([root]);
  });

  it("gives projects with the same folder name different names", () => {
    const a = makeDir({ "app/package.json": "{}" }, "frugal-a-");
    const b = makeDir({ "app/package.json": "{}" }, "frugal-b-");
    const { workspace } = serverFor(a, b);
    const names = workspace.list().map((p) => p.name);
    expect(new Set(names).size).toBe(2);
    expect(names.every((n) => n.endsWith("/app"))).toBe(true);
  });

  it("lists a project created after start without a restart", () => {
    const { root } = projectsFolder();
    const { workspace } = serverFor(root);
    fs.mkdirSync(path.join(root, "game"));
    fs.writeFileSync(path.join(root, "game", "package.json"), "{}");
    expect(workspace.find("game")?.name).toBe("game");
  });

  it("doesn't index a project until it's used", async () => {
    const { root } = projectsFolder();
    const { workspace, call } = serverFor(root);
    expect(workspace.list().every((p) => p.index === undefined)).toBe(true);
    await call("search_code", { query: "addToCart", project: "shop" });
    expect(workspace.find("shop")?.index).toBeDefined();
    expect(workspace.find("blog")?.index).toBeUndefined();
  });
});

describe("tools with several projects", () => {
  const { root, outside } = projectsFolder();
  const { call } = serverFor(root);

  it("project_overview without a project lists the projects", async () => {
    const out = text(await call("project_overview"));
    expect(out).toMatch(/2 projects/);
    expect(out).toMatch(/shop · Node/);
    expect(out).toMatch(/blog · Python/);
  });

  it("asks which project when a tool gets none", async () => {
    const out = text(await call("search_code", { query: "addToCart" }));
    expect(out).toMatch(/Call this tool again with "project"/);
    expect(out).toMatch(/blog, shop/);
  });

  it("searches only the named project", async () => {
    const shop = text(await call("search_code", { query: "addToCart", project: "shop" }));
    expect(shop).toMatch(/src\/cart\.js/);
    const blog = text(await call("search_code", { query: "addToCart", project: "blog" }));
    expect(blog).not.toMatch(/cart\.js/);
  });

  it("accepts the project name in any case, or a unique part of it", async () => {
    expect(text(await call("search_code", { query: "publish_post", project: "BLOG" }))).toMatch(/app\.py/);
    expect(text(await call("search_code", { query: "publish_post", project: "blo" }))).toMatch(/app\.py/);
  });

  it("names the projects when the project is unknown", async () => {
    expect(text(await call("read_file", { path: "app.py", project: "nope" }))).toMatch(/No project named "nope"\. Projects: blog, shop/);
  });

  it("keeps each project locked to its own folder", async () => {
    const cross = await call("read_file", { path: "../shop/src/cart.js", project: "blog" });
    expect(cross.isError).toBe(true);
    const out = await call("read_file", { path: path.join(outside, "src", "leak.js"), project: "shop" });
    expect(out.isError).toBe(true);
    expect(text(out)).not.toMatch(/outsideSecretMarker/);
  });

  it("finds nothing from the linked outside project", async () => {
    for (const project of ["shop", "blog"]) {
      expect(text(await call("search_code", { query: "outsideSecretMarker", project }))).not.toMatch(/leak\.js/);
    }
  });

  it("index_status without a project shows every project", async () => {
    const out = text(await call("index_status"));
    expect(out).toMatch(/- blog: /);
    expect(out).toMatch(/- shop: ready/);
  });

  it("with one project, tools need no project name", async () => {
    const single = makeDir({ "package.json": "{}", "src/pay.js": "export function chargeCard() {}\n" });
    const one = serverFor(single);
    expect(text(await one.call("search_code", { query: "chargeCard" }))).toMatch(/src\/pay\.js/);
  });
});
