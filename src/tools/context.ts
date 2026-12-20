import path from "node:path";
import type { Config } from "../config.js";
import type { ProjectIndex } from "../indexer/index.js";
import type { FolderLock } from "../safety/paths.js";
import type { TokenLedger } from "../tokens.js";

export interface ToolContext {
  lock: FolderLock;
  index: ProjectIndex;
  config: Config;
  ledger: TokenLedger;
}

const FENCE_LANG: Record<string, string> = {
  ".ts": "ts", ".tsx": "tsx", ".mts": "ts", ".cts": "ts",
  ".js": "js", ".jsx": "jsx", ".mjs": "js", ".cjs": "js",
  ".py": "python", ".pyi": "python",
  ".json": "json", ".md": "md", ".mdx": "md", ".yml": "yaml", ".yaml": "yaml", ".toml": "toml",
  ".css": "css", ".scss": "scss", ".html": "html", ".vue": "vue", ".svelte": "svelte",
  ".sql": "sql", ".sh": "bash", ".ps1": "powershell", ".go": "go", ".rs": "rust", ".java": "java",
  ".kt": "kotlin", ".kts": "kotlin", ".cs": "csharp", ".c": "c", ".h": "c", ".cpp": "cpp", ".hpp": "cpp", ".cc": "cpp",
  ".cxx": "cpp", ".hh": "cpp", ".php": "php", ".rb": "ruby", ".swift": "swift", ".dart": "dart",
};

/** Wrap text in a code fence long enough not to collide with fences inside it. */
export function fence(text: string, filePath: string): string {
  const lang = FENCE_LANG[path.extname(filePath).toLowerCase()] ?? "";
  let ticks = "```";
  while (text.includes(ticks)) ticks += "`";
  return `${ticks}${lang}\n${text}\n${ticks}`;
}

/**
 * Keep whole lines, in order, until the character budget runs out. Each line is
 * first cut to `lineChars`, so one huge line can't take the whole budget.
 * Always keeps at least one line, so the caller can report what was really sent.
 */
export function fitLines(lines: string[], maxChars: number, lineChars: number): { lines: string[]; cutLines: number } {
  const out: string[] = [];
  let used = 0;
  let cutLines = 0;
  for (const raw of lines) {
    let line = raw;
    if (line.length > lineChars) {
      line = `${line.slice(0, lineChars)} …[line cut: ${(raw.length - lineChars).toLocaleString("en-US")} more characters]`;
      cutLines++;
    }
    if (out.length > 0 && used + line.length + 1 > maxChars) break;
    out.push(line);
    used += line.length + 1;
  }
  return { lines: out, cutLines };
}

/** Shorten text to a character budget, cutting at a line break. */
export function clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const cut = text.lastIndexOf("\n", maxChars);
  return `${text.slice(0, cut > maxChars * 0.5 ? cut : maxChars)}\n…`;
}
