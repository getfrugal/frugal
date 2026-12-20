import path from "node:path";
import {
  installedNodeVersion,
  NODE_FRAMEWORKS,
  nodeProjectDirs,
  projectPackageJson,
} from "../ecosystems/node.js";
import {
  declaredPythonDeps,
  findPythonEnv,
  listDists,
  normalizeDistName,
  PY_FRAMEWORKS,
} from "../ecosystems/python.js";
import { clip, type ToolContext } from "./context.js";

const LANGUAGES: Record<string, string> = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".mts": "TypeScript", ".cts": "TypeScript",
  ".js": "JavaScript", ".jsx": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript",
  ".py": "Python", ".pyi": "Python",
  ".vue": "Vue", ".svelte": "Svelte", ".astro": "Astro",
  ".css": "CSS", ".scss": "SCSS", ".html": "HTML", ".md": "Markdown", ".mdx": "Markdown",
  ".go": "Go", ".rs": "Rust", ".java": "Java", ".kt": "Kotlin", ".cs": "C#", ".cpp": "C++", ".cc": "C++", ".cxx": "C++", ".hpp": "C++", ".hh": "C++", ".c": "C", ".h": "C/C++", ".kts": "Kotlin",
  ".rb": "Ruby", ".php": "PHP", ".swift": "Swift", ".dart": "Dart", ".sql": "SQL",
};

const MAX_DEPS = 20;

function countBy<T>(items: T[], key: (t: T) => string | undefined): Array<[string, number]> {
  const m = new Map<string, number>();
  for (const it of items) {
    const k = key(it);
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function layout(files: Array<{ rel: string }>): string[] {
  const topFiles: string[] = [];
  const dirs = new Map<string, { count: number; subdirs: Set<string> }>();
  for (const { rel } of files) {
    const parts = rel.split("/");
    if (parts.length === 1) {
      topFiles.push(parts[0]);
      continue;
    }
    const d = dirs.get(parts[0]) ?? { count: 0, subdirs: new Set<string>() };
    d.count++;
    if (parts.length > 2) d.subdirs.add(parts[1]);
    dirs.set(parts[0], d);
  }
  const lines: string[] = [];
  const sorted = [...dirs.entries()].sort((a, b) => b[1].count - a[1].count);
  for (const [name, d] of sorted.slice(0, 12)) {
    const subs = [...d.subdirs].sort().slice(0, 6).map((s) => `${s}/`);
    const more = d.subdirs.size > subs.length ? ", …" : "";
    lines.push(`- ${name}/ (${d.count} files${subs.length ? `: ${subs.join(", ")}${more}` : ""})`);
  }
  if (sorted.length > 12) lines.push(`- … ${sorted.length - 12} more folders`);
  if (topFiles.length > 0) {
    const shown = topFiles.slice(0, 12).join(", ");
    lines.push(`- top-level files: ${shown}${topFiles.length > 12 ? ", …" : ""}`);
  }
  return lines;
}

function nodeSection(ctx: ToolContext): string[] {
  return nodeProjectDirs(ctx.lock).flatMap((dir) => nodePackage(ctx, dir));
}

function nodePackage(ctx: ToolContext, dir: string): string[] {
  const pkg = projectPackageJson(ctx.lock, dir);
  if (!pkg) return [];
  const out: string[] = [];
  const scripts = Object.keys(pkg.scripts ?? {});
  const where = dir === ctx.lock.root ? "" : ` in ${ctx.lock.toRel(dir)}/`;
  out.push(`Node package${where}: ${pkg.name ?? "(unnamed)"}${scripts.length ? ` · scripts: ${scripts.slice(0, 8).join(", ")}` : ""}`);

  const declared = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const names = Object.keys(declared);
  const installed: string[] = [];
  const frameworks: string[] = [];
  const missing: string[] = [];
  for (const name of names) {
    const version = installedNodeVersion(ctx.lock, name, dir);
    if (!version) {
      missing.push(name);
      continue;
    }
    if (NODE_FRAMEWORKS[name]) frameworks.push(`${NODE_FRAMEWORKS[name]} ${version}`);
    else installed.push(`${name} ${version}`);
  }
  if (frameworks.length) out.push(`Frameworks and tools (installed): ${frameworks.join(", ")}`);
  if (installed.length) {
    const more = installed.length > MAX_DEPS ? ` (+${installed.length - MAX_DEPS} more)` : "";
    out.push(`Other packages (installed): ${installed.slice(0, MAX_DEPS).join(", ")}${more}`);
  }
  if (missing.length && missing.length === names.length) {
    out.push(`node_modules${where} is missing: versions unknown until \`npm install\` is run.`);
  } else if (missing.length) {
    out.push(`In package.json but not installed: ${missing.slice(0, 10).join(", ")}`);
  }
  return out;
}

function pythonSection(ctx: ToolContext): string[] {
  const env = findPythonEnv(ctx.lock);
  const declared = declaredPythonDeps(ctx.lock.root);
  if (!env && !declared) return [];
  const out: string[] = [];
  if (!env) {
    out.push(`Python: ${declared!.source} found, but no virtual environment (.venv, venv) inside the project, so installed versions are unknown.`);
    return out;
  }
  out.push(`Python: virtual environment ${env.venvRel}/${env.pythonVersion ? ` (Python ${env.pythonVersion})` : ""}${declared ? ` · ${declared.source}` : ""}`);
  const dists = listDists(env.sitePackages);
  const byName = new Map(dists.map((d) => [normalizeDistName(d.name), d]));
  const wanted = declared ? declared.names : dists.map((d) => d.name);
  const frameworks: string[] = [];
  const installed: string[] = [];
  const missing: string[] = [];
  for (const name of wanted) {
    const d = byName.get(normalizeDistName(name));
    if (!d) {
      missing.push(name);
      continue;
    }
    const fw = PY_FRAMEWORKS[normalizeDistName(name)];
    if (fw) frameworks.push(`${fw} ${d.version}`);
    else installed.push(`${d.name} ${d.version}`);
  }
  if (frameworks.length) out.push(`Python frameworks (installed): ${frameworks.join(", ")}`);
  if (installed.length) {
    const more = installed.length > MAX_DEPS ? ` (+${installed.length - MAX_DEPS} more)` : "";
    out.push(`Python packages (installed): ${installed.slice(0, MAX_DEPS).join(", ")}${more}`);
  }
  if (missing.length) out.push(`Declared but not installed: ${missing.slice(0, 10).join(", ")}`);
  return out;
}

export async function projectOverview(ctx: ToolContext): Promise<string> {
  await ctx.index.refreshIfStale();
  const files = ctx.index.listFiles();
  const name = path.basename(ctx.lock.root);
  const langs = countBy(files, (f) => LANGUAGES[path.extname(f.rel).toLowerCase()])
    .slice(0, 6)
    .map(([lang, n]) => `${lang} ${n}`);

  const lines = [
    `Project: ${name} · ${files.length} files indexed`,
    langs.length ? `Languages (files): ${langs.join(", ")}` : "Languages: none detected",
    "Layout:",
    ...layout(files),
    ...nodeSection(ctx),
    ...pythonSection(ctx),
    "Use search_code to find code, lookup_api for exact library signatures.",
  ];
  const text = clip(lines.join("\n"), ctx.config.limits.overviewChars);
  // An overview replaces describing the project by hand, not pasting files, so
  // it claims no token savings.
  return ctx.ledger.record(text);
}
