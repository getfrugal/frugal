import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Config } from "../src/config.js";
import { createServer } from "../src/server.js";

const made: string[] = [];

/** Create a throwaway folder with the given files (paths use forward slashes). */
export function makeDir(files: Record<string, string>, prefix = "frugal-test-"): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  made.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return dir;
}

export function cleanup(): void {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

export const NORMAL_LIMITS: Config["limits"] = {
  snippets: 3,
  snippetLines: 40,
  searchChars: 6000,
  readLines: 200,
  readChars: 16000,
  lineChars: 400,
  overviewChars: 1600,
  lookupChars: 2000,
};

/** A ready-to-use tool context for a project folder, with an isolated cache. */
export async function contextFor(root: string, limits = NORMAL_LIMITS) {
  const cacheDir = makeDir({}, "frugal-cache-");
  const { workspace } = createServer({ roots: [root], compact: false, limits }, cacheDir);
  const projects = workspace.list();
  if (projects.length !== 1) throw new Error(`expected one project in ${root}, found ${projects.length}`);
  const ctx = workspace.context(projects[0]);
  await ctx.index.start();
  return ctx;
}

/** Make a directory link that works without admin rights on Windows (a junction). */
export function linkDir(target: string, linkPath: string): void {
  fs.symlinkSync(target, linkPath, process.platform === "win32" ? "junction" : "dir");
}
