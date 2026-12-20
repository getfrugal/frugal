import fs from "node:fs";
import path from "node:path";
import {
  isValidNpmName,
  nodePackageDir,
  nodeProjectDirs,
  readJson,
  typesEntry,
  typesPackageName,
  type PackageJson,
} from "../ecosystems/node.js";
import { findPythonEnv, isValidImportName, listDists } from "../ecosystems/python.js";
import { PathError } from "../safety/paths.js";
import { redact } from "../safety/redact.js";
import { clip, fence, type ToolContext } from "./context.js";

const MAX_SCAN_FILES = 3000;
const MAX_SCAN_BYTES = 60_000_000;

interface Match {
  file: string; // absolute
  line: number; // 0-based
  score: number;
  lines: string[];
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Files under `dir` with one of the suffixes, skipping nested node_modules. Never follows links. */
function collectFiles(dir: string, suffixes: string[]): string[] {
  const out: string[] = [];
  let bytes = 0;
  const stack = [dir];
  while (stack.length > 0 && out.length < MAX_SCAN_FILES && bytes < MAX_SCAN_BYTES) {
    const d = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const abs = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && e.name !== "__pycache__") stack.push(abs);
      } else if (suffixes.some((s) => e.name.endsWith(s))) {
        try {
          bytes += fs.statSync(abs).size;
        } catch {
          continue;
        }
        out.push(abs);
      }
    }
  }
  return out;
}

function readLines(abs: string): string[] {
  try {
    return fs.readFileSync(abs, "utf8").split(/\r?\n/);
  } catch {
    return [];
  }
}

function isTestPath(p: string): boolean {
  return /[\\/](tests?|_testing|testing|__tests__)[\\/]|[\\/]test_[^\\/]*$|conftest\.py$|\.test\.d\.ts$/i.test(p);
}

/** Split a query like "pandas.DataFrame.merge", "@scope/pkg.fn" or "next/navigation.useRouter". */
export function parseSymbol(query: string, pkgHint?: string): { pkg: string; subpath: string; members: string[] } {
  const q = query.trim().replace(/\(\)$/, "");
  if (pkgHint) {
    const hint = pkgHint.trim();
    const rest = q.startsWith(hint) ? q.slice(hint.length).replace(/^[./]/, "") : q;
    return { pkg: hint, subpath: "", members: rest ? rest.split(".").filter(Boolean) : [] };
  }
  let head: string;
  let rest: string;
  if (q.startsWith("@")) {
    const slash = q.indexOf("/");
    const afterScope = q.slice(slash + 1);
    const cut = afterScope.search(/[./]/);
    head = cut < 0 ? q : q.slice(0, slash + 1 + cut);
    rest = cut < 0 ? "" : afterScope.slice(cut);
  } else {
    const cut = q.search(/[./]/);
    head = cut < 0 ? q : q.slice(0, cut);
    rest = cut < 0 ? "" : q.slice(cut);
  }
  let subpath = "";
  if (rest.startsWith("/")) {
    const m = /^\/([^.]+)(.*)$/.exec(rest);
    subpath = m?.[1] ?? "";
    rest = m?.[2] ?? "";
  }
  const members = rest.replace(/^\./, "").split(".").filter(Boolean);
  return { pkg: head, subpath, members };
}

// ---------------------------------------------------------------- JavaScript / TypeScript

function resolveDts(fromDir: string, spec: string): string | null {
  const base = path.resolve(fromDir, spec).replace(/\.(?:[cm]?js|d\.[cm]?ts)$/, "");
  for (const candidate of [`${base}.d.ts`, `${base}.d.cts`, `${base}.d.mts`, path.join(base, "index.d.ts")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Files whose declarations the package's main entry re-exports directly
 * (`export * from`, `export { a } from`). Namespaced re-exports such as
 * `export * as coerce from` are left out: they are not the main API.
 */
function reExportedFiles(entry: string | null): Map<string, Set<string> | "all"> {
  const exported = new Map<string, Set<string> | "all">();
  if (!entry) return exported;
  exported.set(entry, "all");
  const queue = [entry];
  const visited = new Set<string>();
  while (queue.length > 0 && visited.size < 200) {
    const file = queue.shift()!;
    if (visited.has(file)) continue;
    visited.add(file);
    for (const line of readLines(file)) {
      const m = /^\s*export\s+(?:type\s+)?(\*|\{[^}]*\})\s+from\s+["'](\.[^"']*)["']/.exec(line);
      if (!m) continue;
      const next = resolveDts(path.dirname(file), m[2]);
      if (!next) continue;
      const prev = exported.get(next);
      if (m[1] === "*") {
        exported.set(next, "all");
        queue.push(next);
      } else if (prev !== "all") {
        // `export { a, b as c } from`: only the original names a and b come from that file.
        const names = prev ?? new Set<string>();
        for (const part of m[1].slice(1, -1).split(",")) {
          const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]?.trim();
          if (name) names.add(name);
        }
        exported.set(next, names);
      }
    }
  }
  return exported;
}

const TS_TYPE_HEADER = /^\s*(?:export\s+)?(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:interface|class|namespace|module|type)\s+([A-Za-z_$][\w$]*)/;

function tsEnclosingType(lines: string[], at: number): string | null {
  const indent = /^\s*/.exec(lines[at])![0].length;
  for (let i = at - 1; i >= 0 && i >= at - 2000; i--) {
    const m = TS_TYPE_HEADER.exec(lines[i]);
    if (m && /^\s*/.exec(lines[i])![0].length < indent) return m[1];
  }
  return null;
}

function jsDocAbove(lines: string[], at: number): string[] {
  let i = at - 1;
  while (i >= 0 && lines[i].trim() === "") i--;
  if (i < 0 || !lines[i].trim().endsWith("*/")) return [];
  const end = i;
  while (i >= 0 && !lines[i].includes("/**") && end - i < 40) i--;
  if (i < 0 || !lines[i].includes("/**")) return [];
  const doc = lines.slice(i, end + 1);
  return doc.length > 14 ? [...doc.slice(0, 13), "   * …", lines[end]] : doc;
}

function tsDeclaration(lines: string[], at: number): string[] {
  const first = lines[at];
  const isBlockType = /\b(interface|class|enum|namespace)\b/.test(first) && !/\bfunction\b/.test(first);
  const out: string[] = [];
  if (isBlockType) {
    const indent = /^\s*/.exec(first)![0].length;
    for (let i = at; i < lines.length && out.length < 30; i++) {
      out.push(lines[i]);
      if (i > at && /^\s*}/.test(lines[i]) && /^\s*/.exec(lines[i])![0].length <= indent) return out;
    }
    out.push("  // …");
    return out;
  }
  let depth = 0;
  for (let i = at; i < lines.length && out.length < 20; i++) {
    const line = lines[i];
    out.push(line);
    for (const ch of line) {
      if (ch === "(" || ch === "<" || ch === "{") depth++;
      else if (ch === ")" || ch === ">" || ch === "}") depth--;
    }
    if (depth <= 0 && /[;{,]\s*$|\)\s*$/.test(line.trimEnd())) break;
  }
  return out;
}

function lookupNode(ctx: ToolContext, dir: string, pkgName: string, subpath: string, members: string[]): string {
  const pkg = readJson<PackageJson>(path.join(dir, "package.json"));
  const version = pkg?.version ?? "unknown version";
  let typesDir = dir;
  let entry = typesEntry(dir, pkg);
  let typesNote = "";
  if (!entry && collectFiles(dir, [".d.ts"]).length === 0) {
    const tdir = nodePackageDir(ctx.lock, typesPackageName(pkgName));
    if (tdir) {
      typesDir = tdir;
      const tpkg = readJson<PackageJson>(path.join(tdir, "package.json"));
      entry = typesEntry(tdir, tpkg);
      typesNote = ` (types from ${typesPackageName(pkgName)} ${tpkg?.version ?? ""})`.replace(" )", ")");
    }
  }
  const header = `${pkgName} ${version} (installed)${typesNote}`;
  const rel = (abs: string) => ctx.lock.toRel(abs);

  if (members.length === 0) {
    const lines = entry ? readLines(entry) : [];
    const names = new Set<string>();
    for (const l of lines) {
      const m = /^export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/.exec(l);
      if (m) names.add(m[1]);
      const list = /^export\s*(?:type\s*)?\{([^}]*)\}/.exec(l);
      if (list) for (const n of list[1].split(",")) {
        const name = n.trim().split(/\s+as\s+/).pop()?.trim();
        if (name && /^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
      }
    }
    const parts = [header];
    if (pkg?.description) parts.push(pkg.description);
    if (entry) parts.push(`Types: ${rel(entry)}`);
    else parts.push("No type definitions found, so signatures are not available.");
    if (names.size) parts.push(`Exports: ${[...names].slice(0, 50).join(", ")}${names.size > 50 ? ", …" : ""}`);
    parts.push(`Ask lookup_api for "${pkgName}.<name>" to see one signature.`);
    return ctx.ledger.record(clip(parts.join("\n"), ctx.config.limits.lookupChars), entry ? fs.statSync(entry).size : 0);
  }

  const target = members.at(-1)!;
  const parent = members.length >= 2 ? members.at(-2)! : null;
  const t = escapeRe(target);
  const declRe = new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:default\\s+)?(?:async\\s+)?(?:abstract\\s+)?(?:function|const|let|var|class|interface|type|enum|namespace)\\s+${t}\\b`);
  const memberRe = new RegExp(`^\\s+(?:(?:readonly|static|public|protected|abstract|get|set|declare)\\s+)*${t}\\??\\s*[(<:]`);

  const files = collectFiles(typesDir, [".d.ts", ".d.mts", ".d.cts"]);
  if (files.length === 0) return lookupNodeSource(ctx, dir, header, target, parent);
  const mainApi = reExportedFiles(entry);
  const matches: Match[] = [];
  for (const file of files) {
    const lines = readLines(file);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length > 500 || !line.includes(target)) continue;
      let score = 0;
      if (declRe.test(line)) score = 5;
      else if (memberRe.test(line)) score = 3;
      else continue;
      const enclosing = score === 3 ? tsEnclosingType(lines, i) : null;
      if (parent && enclosing === parent) score += 4;
      if (parent && enclosing && enclosing !== parent) score -= 2;
      const exported = mainApi.get(file);
      if (file === entry) score += 2;
      else if (exported === "all" || exported?.has(target)) score += 3;
      if (subpath && rel(file).includes(subpath)) score += 2;
      if (isTestPath(file) || /internal/i.test(file)) score -= 3;
      matches.push({ file, line: i, score, lines });
    }
  }
  return renderMatches(ctx, header, matches, target, "ts", (m) => [...jsDocAbove(m.lines, m.line), ...tsDeclaration(m.lines, m.line)]);
}

/**
 * Packages without type definitions (express, pg, better-sqlite3 …): find the
 * function in the package's own JavaScript and show its JSDoc and first line.
 */
function lookupNodeSource(ctx: ToolContext, dir: string, header: string, target: string, parent: string | null): string {
  const t = escapeRe(target);
  const patterns = [
    new RegExp(`\\bfunction\\s*\\*?\\s*${t}\\s*\\(`),
    new RegExp(`(?:^|[\\s.,{(])${t}\\s*[:=]\\s*(?:async\\s+)?function\\b`),
    new RegExp(`(?:^|[\\s.,{(])${t}\\s*=\\s*(?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*=>`),
    new RegExp(`^\\s+(?:(?:static|async|get|set)\\s+)*${t}\\s*\\([^)]*\\)\\s*\\{`),
    new RegExp(`\\bclass\\s+${t}\\b`),
    new RegExp(`\\b(?:module\\.)?exports\\.${t}\\s*=`),
  ];
  const files = collectFiles(dir, [".js", ".cjs", ".mjs"]).filter((f) => !/\.min\.js$|[\\/](dist|umd)[\\/]/i.test(f));
  const matches: Match[] = [];
  for (const file of files) {
    const lines = readLines(file);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length > 400 || !line.includes(target) || !patterns.some((re) => re.test(line))) continue;
      let score = 4;
      if (parent) {
        const enclosing = tsEnclosingType(lines, i);
        if (line.includes(`${parent}.prototype.${target}`) || enclosing === parent) score += 4;
        else if (enclosing) score -= 2;
      }
      if (/[\\/]lib[\\/]|[\\/]index\.[cm]?js$/.test(file)) score += 1;
      if (isTestPath(file) || /[\\/](examples?|benchmark|docs?)[\\/]/i.test(file)) score -= 3;
      matches.push({ file, line: i, score, lines });
    }
  }
  return renderMatches(
    ctx,
    `${header} · no type definitions`,
    matches,
    target,
    "js",
    (m) => [...jsDocAbove(m.lines, m.line), ...tsDeclaration(m.lines, m.line)],
  );
}

// ---------------------------------------------------------------- Python

function pySignature(lines: string[], at: number): string[] {
  const out: string[] = [];
  // Decorators directly above.
  let d = at - 1;
  const decorators: string[] = [];
  while (d >= 0 && /^\s*@/.test(lines[d]) && decorators.length < 3) decorators.unshift(lines[d--]);
  out.push(...decorators);
  let depth = 0;
  let i = at;
  for (; i < lines.length && out.length < 28; i++) {
    const line = lines[i];
    out.push(line);
    for (const ch of line.replace(/(["'])(?:\\.|(?!\1).)*\1/g, "")) {
      if (ch === "(" || ch === "[" || ch === "{") depth++;
      else if (ch === ")" || ch === "]" || ch === "}") depth--;
    }
    // A definition ends with ":"; a stub (.pyi) ends with ": ..." instead.
    if (depth <= 0 && /:\s*(\.\.\.)?\s*(#.*)?$/.test(line)) break;
  }
  // Docstring.
  let j = i + 1;
  while (j < lines.length && lines[j].trim() === "") j++;
  const open = /^\s*[rRuU]?("""|''')/.exec(lines[j] ?? "");
  if (open) {
    const quote = open[1];
    const doc: string[] = [];
    for (let k = j; k < lines.length && doc.length < 16; k++) {
      doc.push(lines[k]);
      const rest = k === j ? lines[k].slice(lines[k].indexOf(quote) + 3) : lines[k];
      if (rest.includes(quote)) break;
    }
    if (doc.length === 16) doc.push("    …");
    out.push(...doc);
  }
  return out;
}

function lookupPython(ctx: ToolContext, pkg: string, members: string[]): string | null {
  const env = findPythonEnv(ctx.lock);
  if (!env) return null;
  const top = members.length > 0 ? [pkg, ...members] : [pkg];
  const sp = env.sitePackages;
  const safe = (abs: string) => {
    try {
      const real = fs.realpathSync.native(abs);
      return ctx.lock.isInside(real) ? real : null;
    } catch {
      return null;
    }
  };
  let pkgDir = safe(path.join(sp, pkg));
  let moduleFile: string | null = null;
  if (!pkgDir || !fs.statSync(pkgDir).isDirectory()) {
    pkgDir = null;
    moduleFile = safe(path.join(sp, `${pkg}.pyi`)) ?? safe(path.join(sp, `${pkg}.py`));
    if (!moduleFile) return null;
  }
  const dist = listDists(sp).find((d) => d.importNames.includes(pkg));
  const header = `${pkg} ${dist?.version ?? "(version unknown)"} (installed in ${env.venvRel}/)`;

  // Walk into sub-packages and modules as far as the dotted path allows.
  let cur = pkgDir;
  let consumed = 1;
  if (cur) {
    for (const m of top.slice(1)) {
      const asDir = safe(path.join(cur, m));
      if (asDir && fs.statSync(asDir).isDirectory()) {
        cur = asDir;
        consumed++;
        continue;
      }
      const asFile = safe(path.join(cur, `${m}.pyi`)) ?? safe(path.join(cur, `${m}.py`));
      if (asFile) {
        moduleFile = asFile;
        consumed++;
      }
      break;
    }
  }
  const attrs = top.slice(consumed);
  const initFile = cur ? safe(path.join(cur, "__init__.pyi")) ?? safe(path.join(cur, "__init__.py")) : null;

  if (attrs.length === 0) {
    const file = moduleFile ?? initFile;
    const lines = file ? readLines(file) : [];
    const names = new Set<string>();
    for (const l of lines) {
      const m = /^(?:async\s+)?(?:def|class)\s+([A-Za-z]\w*)/.exec(l);
      if (m) names.add(m[1]);
      const imp = /^from\s+\S+\s+import\s+\(?([^)#]+)/.exec(l);
      if (imp) for (const n of imp[1].split(",")) {
        const name = n.trim().split(/\s+as\s+/).pop()?.trim();
        if (name && /^[A-Za-z]\w*$/.test(name)) names.add(name);
      }
    }
    const docStart = lines.findIndex((l) => /^[rRuU]?("""|''')/.test(l));
    const doc = docStart >= 0 && docStart < 10 ? lines.slice(docStart, docStart + 6).join("\n") : "";
    const parts = [header];
    if (file) parts.push(`Module: ${ctx.lock.toRel(file)}`);
    if (doc) parts.push(doc);
    if (names.size) parts.push(`Public names: ${[...names].slice(0, 50).join(", ")}${names.size > 50 ? ", …" : ""}`);
    parts.push(`Ask lookup_api for "${top.join(".")}.<name>" to see one signature.`);
    return ctx.ledger.record(clip(parts.join("\n"), ctx.config.limits.lookupChars), file ? fs.statSync(file).size : 0);
  }

  const target = attrs.at(-1)!;
  const parent = attrs.length >= 2 ? attrs.at(-2)! : null;
  const t = escapeRe(target);
  const defRe = new RegExp(`^(\\s*)(?:async\\s+)?def\\s+${t}\\s*\\(`);
  const classRe = new RegExp(`^(\\s*)class\\s+${t}\\b`);
  const anyClass = /^(\s*)class\s+([A-Za-z_]\w*)/;

  const priority = [moduleFile, initFile].filter((f): f is string => Boolean(f));
  const rest = pkgDir ? collectFiles(cur ?? pkgDir, [".py", ".pyi"]) : [];
  const wide = pkgDir && cur !== pkgDir ? collectFiles(pkgDir, [".py", ".pyi"]) : [];
  const files = [...new Set([...priority, ...rest, ...wide])].slice(0, MAX_SCAN_FILES);

  const matches: Match[] = [];
  for (const file of files) {
    const lines = readLines(file);
    const classStack: Array<{ indent: number; name: string }> = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === "" || /^\s*#/.test(line)) continue;
      const indent = /^\s*/.exec(line)![0].length;
      while (classStack.length && indent <= classStack.at(-1)!.indent) classStack.pop();
      const isDef = defRe.exec(line);
      const isClass = classRe.exec(line);
      if (isDef || isClass) {
        const enclosing = classStack.at(-1)?.name ?? null;
        let score = 3;
        if (parent) score += enclosing === parent ? 5 : enclosing ? -2 : -1;
        else score += enclosing ? -2 : 2;
        if (file === moduleFile) score += 3;
        else if (cur && path.dirname(file) === cur) score += 1;
        if (file.endsWith(".pyi")) score += 1;
        if (isTestPath(file)) score -= 4;
        if (path.basename(file).startsWith("_") && !path.basename(file).startsWith("__init__")) score -= 1;
        matches.push({ file, line: i, score, lines });
      }
      const cls = anyClass.exec(line);
      if (cls) classStack.push({ indent: cls[1].length, name: cls[2] });
    }
  }
  return renderMatches(ctx, header, matches, target, "py", (m) => pySignature(m.lines, m.line));
}

// ---------------------------------------------------------------- shared

function renderMatches(
  ctx: ToolContext,
  header: string,
  matches: Match[],
  target: string,
  ext: "ts" | "py" | "js",
  extract: (m: Match) => string[],
): string {
  if (matches.length === 0) {
    return ctx.ledger.record(`${header}\nNo declaration named "${target}" was found in this package's ${ext === "ts" ? "type definitions" : "source"}. Check the spelling, or ask for the package alone to list its exports.`);
  }
  if (ext === "js") {
    matches.sort((a, b) => b.score - a.score || a.file.length - b.file.length);
    const parts = [`${header}; from the package's JavaScript source:`];
    const seen = new Set<string>();
    let fullChars = 0;
    for (const m of matches) {
      if (seen.size >= 2 || m.score < matches[0].score - 1) break;
      const snippet = redact(extract(m).join("\n")).text;
      if (seen.has(snippet.trim())) continue;
      seen.add(snippet.trim());
      parts.push(`\n${ctx.lock.toRel(m.file)}:${m.line + 1}\n${fence(snippet, "x.js")}`);
      fullChars += m.lines.join("\n").length;
    }
    if (matches.length > seen.size) parts.push(`\n(${matches.length - seen.size} other matches not shown)`);
    return ctx.ledger.record(clip(parts.join("\n"), ctx.config.limits.lookupChars), fullChars);
  }
  matches.sort((a, b) => b.score - a.score || a.file.length - b.file.length);
  // Up to two distinct declarations; packages often ship the same one as .d.ts and .d.cts.
  const shown: Array<{ m: Match; snippet: string }> = [];
  for (const m of matches) {
    if (shown.length >= 2 || m.score < matches[0].score - 1) break;
    const snippet = redact(extract(m).join("\n")).text;
    if (!shown.some((s) => s.snippet.trim() === snippet.trim())) shown.push({ m, snippet });
  }
  const parts = [`${header} · from installed files, not training data:`];
  let fullChars = 0;
  const counted = new Set<string>();
  for (const { m, snippet } of shown) {
    parts.push(`\n${ctx.lock.toRel(m.file)}:${m.line + 1}\n${fence(snippet, `x.${ext}`)}`);
    if (!counted.has(m.file)) fullChars += m.lines.join("\n").length;
    counted.add(m.file);
  }
  if (matches.length > shown.length) parts.push(`\n(${matches.length - shown.length} other declarations with this name not shown)`);
  return ctx.ledger.record(clip(parts.join("\n"), ctx.config.limits.lookupChars), fullChars);
}

export async function lookupApi(ctx: ToolContext, symbol: string, packageName?: string): Promise<string> {
  const { pkg, subpath, members } = parseSymbol(symbol, packageName);
  if (!pkg) throw new PathError("Give a package name, for example \"axios\" or \"pandas.DataFrame.merge\".");

  if (isValidNpmName(pkg)) {
    const froms = [ctx.lock.root, ...nodeProjectDirs(ctx.lock).filter((d) => d !== ctx.lock.root)];
    for (const from of froms) {
      const dir = nodePackageDir(ctx.lock, pkg, from);
      if (dir) return lookupNode(ctx, dir, pkg, subpath, members);
    }
  }
  if (isValidImportName(pkg)) {
    const result = lookupPython(ctx, pkg, members);
    if (result) return result;
  }
  const env = findPythonEnv(ctx.lock);
  const where = ["node_modules/", env ? `${env.venvRel}/` : null].filter(Boolean).join(" and ");
  return ctx.ledger.record(
    `"${pkg}" is not installed in this project (checked ${where}${env ? "" : "; no Python virtual environment found in the project"}). Its version can't be confirmed, so treat any API you write for it as unverified.`,
  );
}
