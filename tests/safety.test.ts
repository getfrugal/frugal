import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import { walkProject } from "../src/indexer/walk.js";
import { FolderLock, PathError } from "../src/safety/paths.js";
import { isSensitive } from "../src/safety/sensitive.js";
import { cleanup, linkDir, makeDir } from "./helpers.js";

afterAll(cleanup);

const isWindows = process.platform === "win32";

describe("folder lock: path escapes", () => {
  const outside = makeDir({ "secret.txt": "TOP SECRET outside the project" }, "frugal-outside-");
  const root = makeDir({ "src/app.ts": "export const x = 1;\n", "README.md": "# demo\n" });
  // A sibling whose name starts with the root's name: a naive prefix check would allow it.
  const sibling = `${root}-evil`;
  fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(sibling, "x.txt"), "evil");
  linkDir(outside, path.join(root, "link-out"));
  const lock = new FolderLock(root);

  it("allows normal relative paths", () => {
    expect(lock.resolve("src/app.ts").rel).toBe("src/app.ts");
    expect(lock.resolve("./src/app.ts").rel).toBe("src/app.ts");
    expect(lock.resolve("src\\app.ts").rel).toBe("src/app.ts");
  });

  it("allows an absolute path inside the project", () => {
    expect(lock.resolve(path.join(root, "README.md")).rel).toBe("README.md");
  });

  const escapes: Array<[string, string]> = [
    ["parent directory", "../secret.txt"],
    ["nested parent directory", "src/../../secret.txt"],
    ["backslash parent directory", "src\\..\\..\\secret.txt"],
    ["absolute path outside", path.join(outside, "secret.txt")],
    ["sibling with the same prefix", path.join(sibling, "x.txt")],
    ["UNC path", "\\\\server\\share\\file.txt"],
    ["forward-slash UNC path", "//server/share/file.txt"],
    ["device path", "\\\\?\\C:\\Windows\\win.ini"],
    ["device namespace", "\\\\.\\C:\\Windows\\win.ini"],
    ["link to outside folder", "link-out/secret.txt"],
    ["link itself", "link-out"],
    ["null byte", "src/app.ts\0.png"],
    ["empty path", "  "],
  ];
  if (isWindows) {
    escapes.push(["alternate data stream", "README.md:hidden"]);
    escapes.push(["alternate data stream on a folder", "src:stream"]);
    escapes.push(["other drive", "D:\\secret.txt"]);
    escapes.push(["drive-relative path", "C:secret.txt"]);
  } else {
    escapes.push(["system file", "/etc/passwd"]);
  }

  for (const [name, input] of escapes) {
    it(`blocks ${name}`, () => {
      expect(() => lock.resolve(input)).toThrow(PathError);
    });
  }

  it("blocks a case-changed path to the sibling folder", () => {
    const changed = isWindows ? `${root.toUpperCase()}-EVIL\\x.txt` : path.join(sibling, "x.txt");
    expect(() => lock.resolve(changed)).toThrow(PathError);
  });

  it("never walks into links", () => {
    const files = walkProject(lock).files.map((f) => f.rel);
    expect(files).toContain("src/app.ts");
    expect(files.some((f) => f.startsWith("link-out"))).toBe(false);
  });
});

describe("sensitive files", () => {
  const blocked = [
    ".env",
    ".env.local",
    "config/.env.production",
    "certs/server.pem",
    "keys/private.key",
    "id_rsa",
    "home/.ssh/config",
    ".git/config",
    "credentials.json",
    "secrets.yaml",
    ".npmrc",
    "service-account-prod.json",
    "infra/terraform.tfstate",
    ".envrc",
    "api/.envrc",
    ".dev.vars",
    "worker/.dev.vars.staging",
  ];
  const allowed = [".env.example", ".dev.vars.example", ".envrc.md", "src/env.ts", "src/secretsManager.ts", "docs/keys.md", "package.json"];

  for (const p of blocked) it(`blocks ${p}`, () => expect(isSensitive(p)).toBe(true));
  for (const p of allowed) it(`allows ${p}`, () => expect(isSensitive(p)).toBe(false));

  it("never lists sensitive files when walking", () => {
    const root = makeDir({ ".env": "X=1", "src/a.ts": "const a = 1;", ".git/config": "[core]" });
    const files = walkProject(new FolderLock(root)).files.map((f) => f.rel);
    expect(files).toEqual(["src/a.ts"]);
  });
});

describe("config", () => {
  it("refuses the home folder", () => {
    expect(() => parseConfig([os.homedir()], {})).toThrow(/home folder/);
  });
  it("refuses a drive or filesystem root", () => {
    expect(() => parseConfig([path.parse(process.cwd()).root], {})).toThrow(/whole drive/);
  });
  it("refuses an empty or unfilled folder setting instead of using the current folder", () => {
    expect(() => parseConfig([""], {})).toThrow(/no project folder/);
    expect(() => parseConfig(["  "], {})).toThrow(/no project folder/);
    expect(() => parseConfig(["${user_config.project_folder}"], {})).toThrow(/no project folder/);
    expect(() => parseConfig([], { FRUGAL_ROOT: "" })).toThrow(/no project folder/);
  });
  it("reads the one-click install's free-plan checkbox", () => {
    const root = makeDir({ "a.ts": "" });
    expect(parseConfig([root], { FRUGAL_COMPACT: "true" }).compact).toBe(true);
    expect(parseConfig([root], { FRUGAL_COMPACT: "false" }).compact).toBe(false);
  });
  it("accepts a project folder and compact mode", () => {
    const root = makeDir({ "a.ts": "" });
    const cfg = parseConfig([root, "--compact"], {});
    expect(cfg.roots).toEqual([path.resolve(root)]);
    expect(cfg.compact).toBe(true);
    expect(cfg.limits.readLines).toBe(100);
  });
});
