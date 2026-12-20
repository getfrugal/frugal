import path from "node:path";

/** A searchable piece of one file. Lines are 1-based and inclusive. */
export interface Chunk {
  id: string;
  path: string;
  start: number;
  end: number;
  /** Names declared in this chunk, first one is the main symbol. */
  symbols: string[];
  text: string;
}

interface SymbolLine {
  line: number; // 0-based
  name: string;
  indent: number;
}

const MAX_CHUNK_LINES = 60;
const WINDOW_LINES = 40;

const JS_EXTS = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte", ".astro"]);
const PY_EXTS = new Set([".py", ".pyi"]);
const MD_EXTS = new Set([".md", ".mdx"]);

const JS_PATTERNS: RegExp[] = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:declare\s+)?(?:interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/,
];
// Class methods: indented `name(...) {` that is not a control-flow keyword.
const JS_METHOD = /^\s+(?:(?:public|private|protected|static|readonly|async|override|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^)]*\)\s*(?::\s*[^{=]+)?\{\s*$/;
const JS_KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "function", "return", "with", "else"]);

const PY_PATTERNS: RegExp[] = [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, /^\s*class\s+([A-Za-z_]\w*)/];
const MD_HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

function indentOf(line: string): number {
  const m = /^[ \t]*/.exec(line);
  return m ? m[0].replace(/\t/g, "    ").length : 0;
}

function findSymbols(lines: string[], ext: string): SymbolLine[] {
  const out: SymbolLine[] = [];
  const isJs = JS_EXTS.has(ext);
  const isPy = PY_EXTS.has(ext);
  const isMd = MD_EXTS.has(ext);
  if (!isJs && !isPy && !isMd) return out;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 400) continue;
    if (isMd) {
      const m = MD_HEADING.exec(line);
      if (m) out.push({ line: i, name: m[2], indent: m[1].length - 1 });
      continue;
    }
    const patterns = isJs ? JS_PATTERNS : PY_PATTERNS;
    let name: string | undefined;
    for (const re of patterns) {
      const m = re.exec(line);
      if (m) {
        name = m[1];
        break;
      }
    }
    if (!name && isJs) {
      const m = JS_METHOD.exec(line);
      if (m && !JS_KEYWORDS.has(m[1])) name = m[1];
    }
    if (name) out.push({ line: i, name, indent: indentOf(line) });
  }
  return out;
}

/** Split [start, end) into pieces of at most MAX_CHUNK_LINES, preferring nested symbol starts. */
function splitLong(start: number, end: number, cuts: number[]): Array<[number, number]> {
  const pieces: Array<[number, number]> = [];
  let s = start;
  const inner = cuts.filter((c) => c > start && c < end);
  while (end - s > MAX_CHUNK_LINES) {
    const limit = s + MAX_CHUNK_LINES;
    const cut = [...inner].reverse().find((c) => c > s + 10 && c <= limit) ?? s + WINDOW_LINES;
    pieces.push([s, cut]);
    s = cut;
  }
  if (end > s) pieces.push([s, end]);
  return pieces;
}

/** Break a file into chunks at function, class and heading boundaries. */
export function chunkFile(relPath: string, text: string): Chunk[] {
  const lines = text.split(/\r?\n/);
  const ext = path.extname(relPath).toLowerCase();
  const symbols = findSymbols(lines, ext);

  let ranges: Array<[number, number]>;
  if (symbols.length === 0) {
    ranges = [];
    for (let s = 0; s < lines.length; s += WINDOW_LINES) ranges.push([s, Math.min(s + WINDOW_LINES, lines.length)]);
  } else {
    const minIndent = Math.min(...symbols.map((s) => s.indent));
    const top = symbols.filter((s) => s.indent === minIndent).map((s) => s.line);
    const bounds = [0, ...top.filter((l) => l > 0), lines.length];
    const all = symbols.map((s) => s.line);
    ranges = [];
    for (let i = 0; i < bounds.length - 1; i++) {
      if (bounds[i + 1] > bounds[i]) ranges.push(...splitLong(bounds[i], bounds[i + 1], all));
    }
  }

  const chunks: Chunk[] = [];
  for (const [s, e] of ranges) {
    const body = lines.slice(s, e).join("\n");
    if (body.trim() === "") continue;
    const names = symbols.filter((sym) => sym.line >= s && sym.line < e).map((sym) => sym.name);
    chunks.push({
      id: `${relPath}#${s + 1}`,
      path: relPath,
      start: s + 1,
      end: e,
      symbols: names,
      text: body,
    });
  }
  return chunks;
}
