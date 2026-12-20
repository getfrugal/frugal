import fs from "node:fs";
import path from "node:path";
import ignore, { type Ignore } from "ignore";
import type { FolderLock } from "../safety/paths.js";
import { isSensitive, isSensitiveDir } from "../safety/sensitive.js";

export const MAX_FILE_BYTES = 1_000_000;
export const MAX_FILES = 20_000;

/** Folders that are never project code. */
export const IGNORED_DIRS = new Set([
  "node_modules",
  "bower_components",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".output",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".vercel",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  "env",
  ".tox",
  ".nox",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  "site-packages",
  "target",
  ".idea",
  ".vscode",
  ".gradle",
  "vendor",
]);

const TEXT_EXTENSIONS = new Set([
  ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts",
  ".py", ".pyi",
  ".json", ".jsonc", ".md", ".mdx", ".txt", ".rst",
  ".yml", ".yaml", ".toml", ".ini", ".cfg",
  ".css", ".scss", ".sass", ".less", ".html", ".htm",
  ".vue", ".svelte", ".astro",
  ".sql", ".graphql", ".gql", ".prisma",
  ".sh", ".bash", ".ps1", ".bat",
  ".go", ".rs", ".java", ".kt", ".kts", ".c", ".h", ".cpp", ".hpp", ".cc", ".cxx", ".hh", ".cs", ".rb", ".php", ".swift", ".dart",
  ".xml",
]);

const TEXT_FILENAMES = new Set(["dockerfile", "makefile", "procfile", "readme", "license"]);

/** Generated or huge files that add noise to search. */
const NOISY_FILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "poetry.lock",
  "pipfile.lock",
  "uv.lock",
  "cargo.lock",
  "composer.lock",
]);

export interface WalkedFile {
  abs: string;
  rel: string;
  size: number;
  mtimeMs: number;
}

export interface SkipCounts {
  sensitive: number;
  tooLarge: number;
  notText: number;
  ignored: number;
}

export interface WalkResult {
  files: WalkedFile[];
  skipped: SkipCounts;
  /** True when the project has more than MAX_FILES indexable files. */
  truncated: boolean;
}

function loadGitignore(root: string): Ignore {
  const ig = ignore();
  try {
    ig.add(fs.readFileSync(path.join(root, ".gitignore"), "utf8"));
  } catch {
    // No .gitignore: fine.
  }
  return ig;
}

export function isIndexableName(name: string): boolean {
  const lower = name.toLowerCase();
  if (NOISY_FILES.has(lower)) return false;
  if (lower.endsWith(".min.js") || lower.endsWith(".min.css") || lower.endsWith(".map")) return false;
  const ext = path.extname(lower);
  if (TEXT_EXTENSIONS.has(ext)) return true;
  return ext === "" && TEXT_FILENAMES.has(lower);
}

/**
 * List the project's indexable files. Symlinks and junctions are never followed,
 * sensitive files are never listed, and .gitignore at the project root is respected.
 */
export function walkProject(lock: FolderLock): WalkResult {
  const ig = loadGitignore(lock.root);
  const files: WalkedFile[] = [];
  const skipped: SkipCounts = { sensitive: 0, tooLarge: 0, notText: 0, ignored: 0 };
  let truncated = false;

  const stack: string[] = [lock.root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      // Never follow links: on Windows, junctions also report as symbolic links.
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(dir, entry.name);
      const rel = lock.toRel(abs);

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name) || isSensitiveDir(entry.name)) {
          skipped.ignored++;
          continue;
        }
        if (ig.ignores(rel + "/")) {
          skipped.ignored++;
          continue;
        }
        stack.push(abs);
        continue;
      }
      if (!entry.isFile()) continue;

      if (isSensitive(rel)) {
        skipped.sensitive++;
        continue;
      }
      if (ig.ignores(rel)) {
        skipped.ignored++;
        continue;
      }
      if (!isIndexableName(entry.name)) {
        skipped.notText++;
        continue;
      }
      let stat: fs.Stats;
      try {
        stat = fs.statSync(abs);
      } catch {
        continue;
      }
      if (stat.size > MAX_FILE_BYTES) {
        skipped.tooLarge++;
        continue;
      }
      if (files.length >= MAX_FILES) {
        truncated = true;
        continue;
      }
      files.push({ abs, rel, size: stat.size, mtimeMs: stat.mtimeMs });
    }
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return { files, skipped, truncated };
}

/** True when the buffer looks binary (has a NUL byte in its first 8 KB). */
export function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}
