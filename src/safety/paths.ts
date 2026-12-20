import fs from "node:fs";
import path from "node:path";

/** A request the folder lock refused. The message is safe to show to Claude. */
export class PathError extends Error {}

const isWindows = process.platform === "win32";

/**
 * Keeps every file access inside one project folder.
 *
 * Checks happen in two stages:
 * 1. Lexical, before touching the disk: rejects UNC and device paths (touching
 *    them can open network connections), alternate data streams, `..`, and any
 *    path that is not inside the root as written.
 * 2. Real path: resolves symlinks, junctions and 8.3 short names with the OS,
 *    then checks containment again.
 */
export class FolderLock {
  /** The project root as a real, canonical path. */
  readonly root: string;

  constructor(root: string) {
    const abs = path.resolve(root);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(abs);
    } catch {
      throw new Error(`Project folder not found: ${abs}`);
    }
    if (!stat.isDirectory()) throw new Error(`Project path is not a folder: ${abs}`);
    this.root = fs.realpathSync.native(abs);
  }

  /** True when `absPath` (already absolute) is the root or inside it. */
  isInside(absPath: string): boolean {
    const norm = (p: string) => (isWindows ? p.toLowerCase() : p);
    const root = norm(this.root);
    const target = norm(path.resolve(absPath));
    if (target === root) return true;
    const prefix = root.endsWith(path.sep) ? root : root + path.sep;
    return target.startsWith(prefix);
  }

  /** Project-relative path with forward slashes. */
  toRel(absPath: string): string {
    return path.relative(this.root, absPath).split(path.sep).join("/");
  }

  /**
   * Resolve a path from Claude (relative to the project, or absolute inside it)
   * to a real path inside the project. Throws PathError otherwise.
   */
  resolve(input: string): { real: string; rel: string } {
    if (typeof input !== "string" || input.trim() === "") throw new PathError("Path is empty.");
    if (input.includes("\0")) throw new PathError("Path contains a null byte.");

    const slashed = input.trim().replace(/\\/g, "/");

    // UNC (\\server\share), device paths (\\?\, \\.\) and protocol-relative paths.
    if (slashed.startsWith("//")) {
      throw new PathError("Network and device paths are not allowed.");
    }

    if (isWindows) {
      // A colon is only valid right after a drive letter; anywhere else it names
      // an alternate data stream (file.txt:hidden).
      const withoutDrive = /^[a-zA-Z]:/.test(slashed) ? slashed.slice(2) : slashed;
      if (withoutDrive.includes(":")) {
        throw new PathError("Alternate data streams are not allowed.");
      }
    }

    if (slashed.split("/").includes("..")) {
      throw new PathError("Paths with '..' are not allowed.");
    }

    const candidate = path.resolve(this.root, slashed);
    if (!this.isInside(candidate)) {
      throw new PathError("That path is outside the project folder.");
    }

    let real: string;
    try {
      real = fs.realpathSync.native(candidate);
    } catch {
      throw new PathError(`File not found: ${slashed}`);
    }
    if (!this.isInside(real)) {
      throw new PathError("That path leads outside the project folder.");
    }
    return { real, rel: this.toRel(real) };
  }
}
