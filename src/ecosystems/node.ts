import fs from "node:fs";
import path from "node:path";
import type { FolderLock } from "../safety/paths.js";

export interface PackageJson {
  name?: string;
  version?: string;
  description?: string;
  types?: string;
  typings?: string;
  main?: string;
  exports?: unknown;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

const NPM_NAME = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;

export function isValidNpmName(name: string): boolean {
  return NPM_NAME.test(name) && !name.includes("..");
}

export function readJson<T>(abs: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(abs, "utf8")) as T;
  } catch {
    return null;
  }
}

export function projectPackageJson(lock: FolderLock, dir: string = lock.root): PackageJson | null {
  return readJson<PackageJson>(path.join(dir, "package.json"));
}

/**
 * Folders with their own package.json: the project root, then its direct
 * subfolders (for layouts like frontend/ + server/). At most 5.
 */
export function nodeProjectDirs(lock: FolderLock): string[] {
  const dirs: string[] = [];
  if (fs.existsSync(path.join(lock.root, "package.json"))) dirs.push(lock.root);
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(lock.root, { withFileTypes: true });
  } catch {
    // unreadable root: nothing more to add
  }
  for (const e of entries) {
    if (dirs.length >= 5) break;
    if (!e.isDirectory() || e.isSymbolicLink() || e.name.startsWith(".") || e.name === "node_modules") continue;
    const dir = path.join(lock.root, e.name);
    if (fs.existsSync(path.join(dir, "package.json"))) dirs.push(dir);
  }
  return dirs;
}

/**
 * Real path of node_modules/<name>, looked up from `from` and then from the
 * project root, only if it exists and stays inside the project.
 */
export function nodePackageDir(lock: FolderLock, name: string, from: string = lock.root): string | null {
  if (!isValidNpmName(name)) return null;
  const bases = from === lock.root ? [lock.root] : [from, lock.root];
  for (const base of bases) {
    const candidate = path.join(base, "node_modules", ...name.split("/"));
    try {
      const real = fs.realpathSync.native(candidate);
      if (lock.isInside(real) && fs.statSync(real).isDirectory()) return real;
    } catch {
      // not installed here
    }
  }
  return null;
}

export function installedNodeVersion(lock: FolderLock, name: string, from?: string): string | null {
  const dir = nodePackageDir(lock, name, from);
  if (!dir) return null;
  return readJson<PackageJson>(path.join(dir, "package.json"))?.version ?? null;
}

/** The @types package name for a package: @scope/pkg -> @types/scope__pkg. */
export function typesPackageName(name: string): string {
  return name.startsWith("@") ? `@types/${name.slice(1).replace("/", "__")}` : `@types/${name}`;
}

function firstDtsInExports(exportsField: unknown): string | null {
  if (typeof exportsField === "string") return /\.d\.[cm]?ts$/.test(exportsField) ? exportsField : null;
  if (exportsField && typeof exportsField === "object") {
    const obj = exportsField as Record<string, unknown>;
    // Prefer the root export, then "types" conditions, then anything else.
    const ordered = [obj["."], obj.types, ...Object.values(obj)];
    for (const value of ordered) {
      const found = firstDtsInExports(value);
      if (found) return found;
    }
  }
  return null;
}

/** Path of the main type-definition file of a package directory, if any. */
export function typesEntry(dir: string, pkg: PackageJson | null): string | null {
  const candidates = [
    pkg?.types,
    pkg?.typings,
    firstDtsInExports(pkg?.exports),
    "index.d.ts",
    pkg?.main ? pkg.main.replace(/\.[cm]?js$/, ".d.ts") : undefined,
  ].filter((c): c is string => typeof c === "string");
  for (const c of candidates) {
    const abs = path.resolve(dir, c);
    if (abs.startsWith(dir) && fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
  }
  return null;
}

/** Known frameworks, by the package that signals them. */
export const NODE_FRAMEWORKS: Record<string, string> = {
  next: "Next.js",
  react: "React",
  vue: "Vue",
  nuxt: "Nuxt",
  svelte: "Svelte",
  "@sveltejs/kit": "SvelteKit",
  "@angular/core": "Angular",
  astro: "Astro",
  "solid-js": "Solid",
  express: "Express",
  fastify: "Fastify",
  "@nestjs/core": "NestJS",
  hono: "Hono",
  vite: "Vite",
  tailwindcss: "Tailwind CSS",
  "react-native": "React Native",
  expo: "Expo",
  electron: "Electron",
  prisma: "Prisma",
  "drizzle-orm": "Drizzle",
  mongoose: "Mongoose",
  typescript: "TypeScript",
  vitest: "Vitest",
  jest: "Jest",
};
