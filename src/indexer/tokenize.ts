/**
 * Tokenizer for code and plain-language questions. Identifiers are kept whole
 * and also split into parts, so "getUserById" matches "user" and "get user".
 */

const STOP_WORDS = new Set([
  // English question words and fillers
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for", "from", "how", "i", "in", "is",
  "it", "me", "my", "of", "on", "or", "show", "that", "the", "this", "to", "was", "we", "what", "when", "where",
  "which", "who", "why", "with", "you", "your", "find", "code", "file", "files", "handled", "handle", "used",
  // Keywords that appear everywhere in code
  "const", "let", "var", "function", "return", "import", "export", "default", "def", "class", "self",
  "true", "false", "null", "none", "undefined", "new", "if", "else", "async", "await", "public", "private",
]);

const WORD = /[A-Za-z_$][A-Za-z0-9_$]*|[0-9]+/g;

function splitIdentifier(word: string): string[] {
  return word
    .replace(/[$]/g, "")
    .split(/_+/)
    .flatMap((part) => part.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/))
    .filter(Boolean);
}

export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(WORD)) {
    const word = match[0];
    out.push(word);
    const parts = splitIdentifier(word);
    if (parts.length > 1) out.push(...parts);
  }
  return out;
}

/**
 * A light English stemmer, applied the same way to code and to questions, so
 * "opened" meets openDb, "models" meets models.py and "parsing" meets parse().
 */
export function stem(word: string): string {
  let w = word;
  if (w.length <= 4) return w;
  if (w.endsWith("ies") && w.length > 5) return `${w.slice(0, -3)}y`;
  for (const suffix of ["ing", "ed", "es", "s"]) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3 && !w.endsWith("ss")) {
      w = w.slice(0, -suffix.length);
      break;
    }
  }
  if (w.endsWith("e") && w.length > 3) w = w.slice(0, -1);
  // "stopp" -> "stop", "mapp" -> "map"
  if (w.length > 3 && w.at(-1) === w.at(-2) && !"aeiouls".includes(w.at(-1)!)) w = w.slice(0, -1);
  return w;
}

/** Lowercase and stem a term; drop stop words and one-letter terms. */
export function processTerm(term: string): string | null {
  const t = term.toLowerCase();
  if (t.length < 2 || STOP_WORDS.has(t)) return null;
  return stem(t);
}

/** Common developer abbreviations of words people type in full. */
const ABBREVIATIONS: Record<string, string[]> = {
  database: ["db"],
  authentication: ["auth"],
  authenticate: ["auth"],
  authorization: ["auth", "authz"],
  configuration: ["config", "cfg"],
  environment: ["env"],
  repository: ["repo"],
  message: ["msg"],
  request: ["req"],
  response: ["res", "resp"],
  error: ["err"],
  directory: ["dir"],
  application: ["app"],
  parameter: ["param"],
  parameters: ["params"],
  argument: ["arg"],
  arguments: ["args"],
  temporary: ["tmp", "temp"],
  utilities: ["utils"],
  utility: ["util"],
};

/**
 * Extra terms for a query: acronyms of 2-4 consecutive words ("machine
 * learning" -> ml, "server sent events" -> sse) and common abbreviations
 * ("database" -> db). They are searched separately and weighted lower.
 */
export function expansions(query: string): string[] {
  const words = (query.match(/[A-Za-z]+/g) ?? []).map((w) => w.toLowerCase()).filter((w) => !STOP_WORDS.has(w));
  const own = new Set(words);
  const out = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    for (let n = 2; n <= 4 && i + n <= words.length; n++) {
      const acronym = words.slice(i, i + n).map((w) => w[0]).join("");
      if (!own.has(acronym)) out.add(acronym);
    }
    for (const abbr of ABBREVIATIONS[words[i]] ?? []) if (!own.has(abbr)) out.add(abbr);
  }
  return [...out];
}

/** The meaningful terms of a query, for highlighting and "no match" decisions. */
export function queryTerms(query: string): string[] {
  const seen = new Set<string>();
  for (const t of tokenize(query)) {
    const p = processTerm(t);
    if (p) seen.add(p);
  }
  return [...seen];
}
