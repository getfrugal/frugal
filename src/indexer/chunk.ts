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

export interface SymbolLine {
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

// Java, C#, C, C++ and Dart share a shape: "type name(...)" for functions and methods.
const C_FAMILY_EXTS = new Set([".java", ".cs", ".c", ".h", ".cpp", ".hpp", ".cc", ".cxx", ".hh", ".dart"]);
const C_TYPE =
  /^\s*(?:(?:public|private|protected|internal|static|abstract|final|sealed|partial|readonly|unsafe|new|strictfp|export|template\s*<[^>]*>)\s+)*(?:class|interface|enum(?:\s+class)?|record|struct|namespace|mixin|extension)\s+([A-Za-z_][\w.]*)/;
const C_FUNCTION = /^\s*((?:[\w@<>\[\],.?:*&~]+\s+)+)[*&]*([A-Za-z_~][\w:~]*)\s*\(/;
// Words that start statements, not declarations: "return foo(", "new Bar(", "else if (".
const C_STATEMENT = new Set([
  "return", "new", "else", "throw", "case", "goto", "using", "await", "yield", "delete", "sizeof", "typeof",
  "if", "for", "foreach", "while", "switch", "catch", "do", "lock", "fixed", "assert", "print", "echo",
]);

function cFamilySymbol(line: string): string | undefined {
  // Ignore a trailing comment, so "std::vector<int> v(5);  // note" still counts as a statement.
  const trimmed = line.replace(/\s*\/\/.*$/, "").replace(/\s*\/\*.*\*\/\s*$/, "").trim();
  // A call, or a declaration without a body; C# "Name(...) => expr;" members do have one.
  if (trimmed.endsWith(";") && !/\)\s*=>/.test(trimmed)) return undefined;
  const type = C_TYPE.exec(line);
  if (type) return type[1];
  const m = C_FUNCTION.exec(line);
  if (!m) return undefined;
  const firstWord = m[1].trim().split(/\s+/)[0].replace(/^@\w+$/, "");
  if (C_STATEMENT.has(firstWord) || C_STATEMENT.has(m[2])) return undefined;
  if (line.slice(0, line.indexOf("(")).includes("=")) return undefined; // "x = foo(" is a call
  return m[2];
}

const KT_MODS =
  String.raw`(?:(?:public|private|protected|internal|open|abstract|override|suspend|inline|operator|infix|tailrec|external|data|sealed|enum|annotation|inner|value|companion|const|lateinit|actual|expect)\s+)*`;

/** Line patterns whose first group is the declared name, by file extension. */
const PATTERNS: Record<string, RegExp[]> = {
  ".go": [/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, /^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)\b/],
  ".php": [
    /^\s*(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/,
    /^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+&?\s*([A-Za-z_]\w*)/,
  ],
  ".kt": [
    new RegExp(String.raw`^\s*${KT_MODS}(?:class|interface|object)\s+([A-Za-z_]\w*)`),
    new RegExp(String.raw`^\s*${KT_MODS}fun\s+(?:<[^>]*>\s*)?(?:[\w.<>?]+\.)?([A-Za-z_]\w*)\s*\(`),
  ],
  ".rs": [
    /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:async|const|unsafe|extern\s+"[^"]*")\s+)*fn\s+([A-Za-z_]\w*)/,
    /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|union|mod)\s+([A-Za-z_]\w*)/,
    /^\s*impl(?:<[^>]*>)?\s+(?:[\w:<>]+\s+for\s+)?([A-Za-z_][\w:]*)/,
  ],
  ".rb": [/^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)/, /^\s*(?:class|module)\s+([A-Z][\w:]*)/],
  ".swift": [
    /^\s*(?:(?:public|private|fileprivate|internal|open|final|static|class|override|mutating|@\w+)\s+)*func\s+([A-Za-z_]\w*)/,
    /^\s*(?:(?:public|private|fileprivate|internal|open|final)\s+)*(?:class|struct|enum|protocol|extension|actor)\s+([A-Za-z_][\w.]*)/,
  ],
};
PATTERNS[".kts"] = PATTERNS[".kt"];

function indentOf(line: string): number {
  const m = /^[ \t]*/.exec(line);
  return m ? m[0].replace(/\t/g, "    ").length : 0;
}

function firstMatch(line: string, patterns: RegExp[]): string | undefined {
  for (const re of patterns) {
    const m = re.exec(line);
    if (m) return m[1];
  }
  return undefined;
}

/** A function that returns the name declared on a line, or undefined. */
function symbolFinder(ext: string): ((line: string) => string | undefined) | undefined {
  if (JS_EXTS.has(ext)) {
    return (line) => {
      const name = firstMatch(line, JS_PATTERNS);
      if (name) return name;
      const m = JS_METHOD.exec(line);
      return m && !JS_KEYWORDS.has(m[1]) ? m[1] : undefined;
    };
  }
  if (PY_EXTS.has(ext)) return (line) => firstMatch(line, PY_PATTERNS);
  if (C_FAMILY_EXTS.has(ext)) return cFamilySymbol;
  const patterns = PATTERNS[ext];
  return patterns ? (line) => firstMatch(line, patterns) : undefined;
}

export function findSymbols(lines: string[], ext: string): SymbolLine[] {
  const out: SymbolLine[] = [];
  if (MD_EXTS.has(ext)) {
    lines.forEach((line, i) => {
      const m = line.length <= 400 ? MD_HEADING.exec(line) : null;
      if (m) out.push({ line: i, name: m[2], indent: m[1].length - 1 });
    });
    return out;
  }
  const find = symbolFinder(ext);
  if (!find) return out;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 400) continue;
    const name = find(line);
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
