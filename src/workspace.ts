import fs from "node:fs";
import path from "node:path";
import type { Config } from "./config.js";
import { ProjectIndex } from "./indexer/index.js";
import { IGNORED_DIRS } from "./indexer/walk.js";
import { FolderLock } from "./safety/paths.js";
import { isSensitiveDir } from "./safety/sensitive.js";
import type { TokenLedger } from "./tokens.js";
import type { ToolContext } from "./tools/context.js";

/** Files or folders that mark a folder as a project of its own. */
const PROJECT_MARKERS = [
  "package.json", "deno.json",
  "pyproject.toml", "requirements.txt", "setup.py", "setup.cfg", "Pipfile",
  "go.mod", "Cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts",
  "composer.json", "Gemfile", "pubspec.yaml", "CMakeLists.txt",
  ".git",
];

/** Most projects Frugal lists from the chosen folders. */
export const MAX_PROJECTS = 50;

/** Re-read the chosen folders at most this often, so new projects appear. */
const REDISCOVER_MS = 5_000;

const KINDS: Array<[string, string]> = [
  ["package.json", "Node"], ["deno.json", "Deno"],
  ["pyproject.toml", "Python"], ["requirements.txt", "Python"], ["setup.py", "Python"], ["Pipfile", "Python"],
  ["go.mod", "Go"], ["Cargo.toml", "Rust"], ["pom.xml", "Java"], ["build.gradle", "Java/Kotlin"],
  ["build.gradle.kts", "Kotlin"], ["composer.json", "PHP"], ["Gemfile", "Ruby"], ["pubspec.yaml", "Dart"],
];

export function isProjectFolder(dir: string): boolean {
  return PROJECT_MARKERS.some((m) => fs.existsSync(path.join(dir, m)));
}

export interface Project {
  /** Short name Claude uses to pick the project, unique in this workspace. */
  name: string;
  lock: FolderLock;
  /** Created the first time the project is used, so unused projects cost nothing. */
  index?: ProjectIndex;
}

const key = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);

/**
 * The projects inside the folders the user chose. A chosen folder is either a
 * project itself (it has a marker such as package.json or .git), or a folder
 * that holds projects, which are found among its direct subfolders.
 *
 * Every project has its own FolderLock, and is always inside a chosen folder:
 * linked subfolders (symlinks, junctions) are never followed.
 */
export class Workspace {
  readonly roots: FolderLock[];
  private known = new Map<string, Project>();
  private order: Project[] = [];
  private lastScan = 0;

  constructor(
    rootPaths: string[],
    private readonly config: Config,
    private readonly ledger: TokenLedger,
    private readonly cacheDir?: string,
  ) {
    this.roots = rootPaths.map((r) => new FolderLock(r));
    this.discover();
  }

  /** All projects, refreshed if the last look is older than a few seconds. */
  list(): Project[] {
    if (Date.now() - this.lastScan > REDISCOVER_MS) this.discover();
    return this.order;
  }

  /** The project with this name, or undefined. Ignores case; a unique partial name also works. */
  find(name: string): Project | undefined {
    const match = () => {
      const wanted = name.trim().toLowerCase();
      const exact = this.order.find((p) => p.name.toLowerCase() === wanted);
      if (exact) return exact;
      const partial = this.order.filter((p) => p.name.toLowerCase().includes(wanted));
      return partial.length === 1 ? partial[0] : undefined;
    };
    let found = match();
    if (!found) {
      this.discover(); // maybe a project created since the last look
      found = match();
    }
    return found;
  }

  /** The tool context for a project. Starts its index on first use. */
  context(project: Project): ToolContext {
    project.index ??= new ProjectIndex(project.lock, this.cacheDir);
    void project.index.start();
    return { lock: project.lock, index: project.index, config: this.config, ledger: this.ledger };
  }

  /** What kind of project a folder looks like, from its marker files. */
  static kind(project: Project): string {
    const kinds = [...new Set(KINDS.filter(([m]) => fs.existsSync(path.join(project.lock.root, m))).map(([, k]) => k))];
    return kinds.join(" + ") || "folder";
  }

  /** Where a project is, shown relative to the chosen folder that holds it. */
  where(project: Project): string {
    for (const root of this.roots) {
      if (key(root.root) === key(project.lock.root)) return path.basename(root.root);
      if (root.isInside(project.lock.root)) return path.join(path.basename(root.root), root.toRel(project.lock.root));
    }
    return project.lock.root;
  }

  discover(): void {
    const locks: FolderLock[] = [];
    for (const root of this.roots) {
      if (isProjectFolder(root.root)) {
        locks.push(root);
        continue;
      }
      const subs = this.subprojects(root);
      locks.push(...(subs.length > 0 ? subs : [root]));
    }

    const seen = new Set<string>();
    const next: Project[] = [];
    for (const lock of locks) {
      const k = key(lock.root);
      if (seen.has(k) || next.length >= MAX_PROJECTS) continue;
      seen.add(k);
      next.push(this.known.get(k) ?? { name: "", lock });
    }

    // Names: the folder name, or "parent/folder" when two projects share it.
    const counts = new Map<string, number>();
    for (const p of next) {
      const base = path.basename(p.lock.root).toLowerCase();
      counts.set(base, (counts.get(base) ?? 0) + 1);
    }
    for (const p of next) {
      const base = path.basename(p.lock.root);
      p.name = (counts.get(base.toLowerCase()) ?? 0) > 1
        ? `${path.basename(path.dirname(p.lock.root))}/${base}`
        : base;
      this.known.set(key(p.lock.root), p);
    }
    this.order = next;
    this.lastScan = Date.now();
  }

  private subprojects(root: FolderLock): FolderLock[] {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root.root, { withFileTypes: true });
    } catch {
      return [];
    }
    const out: FolderLock[] = [];
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      // Never follow links: a linked folder could point outside what the user chose.
      if (!e.isDirectory() || e.isSymbolicLink()) continue;
      const lower = e.name.toLowerCase();
      if (e.name.startsWith(".") || IGNORED_DIRS.has(lower) || isSensitiveDir(lower)) continue;
      const abs = path.join(root.root, e.name);
      if (!isProjectFolder(abs)) continue;
      let lock: FolderLock;
      try {
        lock = new FolderLock(abs);
      } catch {
        continue;
      }
      // Belt and braces: the real path must still be inside the chosen folder.
      if (key(lock.root) === key(root.root) || !root.isInside(lock.root)) continue;
      out.push(lock);
      if (out.length >= MAX_PROJECTS) break;
    }
    return out;
  }
}
