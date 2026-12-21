/**
 * Best-effort secret redaction for known formats. It runs before text is
 * indexed and again before anything is returned to Claude.
 *
 * It cannot catch secrets written in plain prose ("my password is sunflower").
 */

interface Rule {
  kind: string;
  pattern: RegExp;
  /** Replacement; defaults to `[REDACTED:<kind>]` for the whole match. */
  replace?: string;
}

const RULES: Rule[] = [
  {
    kind: "private-key",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  },
  { kind: "anthropic-key", pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: "openai-key", pattern: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g },
  { kind: "github-token", pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g },
  { kind: "github-token", pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}/g },
  { kind: "aws-access-key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  {
    kind: "aws-secret",
    pattern: /(aws_secret_access_key["']?\s*[:=]\s*["']?)[A-Za-z0-9/+=]{40}/gi,
    replace: "$1[REDACTED:aws-secret]",
  },
  { kind: "google-api-key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "slack-token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { kind: "stripe-key", pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { kind: "jwt", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  {
    // scheme://user:password@host -> keep user and host, hide the password
    kind: "url-password",
    pattern: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]+:)([^\s@/'"]+)(@)/gi,
    replace: "$1[REDACTED:password]$3",
  },
  {
    // password = "hunter22", "apiKey": "abc123..." (quoted values only)
    kind: "secret",
    pattern:
      /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key)["']?\s*[:=]\s*)(["'])([^"'\s]{6,})\2/gi,
    replace: "$1$2[REDACTED:secret]$2",
  },
  {
    // Unquoted values on their own line, as in .env files, shell scripts, YAML and
    // docker-compose: `export API_KEY=abc123`, `db_password: hunter2pass`,
    // `- GITHUB_TOKEN=...`. Group 2 is the name and group 3 the value; both are
    // checked in redact() so code such as `password = get_password()` is left alone.
    kind: "secret-unquoted",
    pattern:
      /^(\s*(?:-\s+)?(?:export\s+|set\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*[:=]\s*)([^\s"'`#;(){}[\]<>,]+)(?=[ \t]*(?:#.*)?\r?$)/gm,
    replace: "$1[REDACTED:secret]",
  },
];

/** Names that hold secrets when assigned an unquoted value. */
const SECRET_NAME =
  /password|passwd|pwd|secret|api[_-]?key|access[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|token$/i;
/** Shell variables that only look like secret names. */
const NOT_SECRET_NAME = /^(?:pwd|oldpwd)$/i;

/** True when an unquoted value is a literal secret, not a reference or ordinary setting. */
function looksLikeSecretValue(value: string): boolean {
  if (value.length < 6) return false;
  if (/^(?:true|false|null|nil|none|undefined|yes|no|on|off)$/i.test(value)) return false;
  if (/^[$%]/.test(value) || value.includes("://")) return false; // $OTHER, %VAR%, URLs
  if (/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/.test(value)) return false; // settings.SECRET_KEY
  // Real keys and passwords almost always contain a digit or are long.
  return /\d/.test(value) || value.length >= 16;
}

export interface RedactResult {
  text: string;
  count: number;
}

/** Values that are obviously examples, not secrets: "password", "<token>", "${PASS}", "****". */
const PLACEHOLDER = /^(?:password|passwd|pass|pwd|secret|token|changeme|example|your[_-]?\w*|x+|\*+|<[^>]*>|\$\{[^}]*\}|\{\{[^}]*\}\}|%[^%]*%)$/i;

export function redact(text: string): RedactResult {
  let count = 0;
  let out = text;
  for (const rule of RULES) {
    out = out.replace(rule.pattern, (...args: unknown[]) => {
      const match = args[0] as string;
      if (match.includes("[REDACTED:")) return match;
      // For rules that keep context, group 2 (url-password) or 3 (secret) is the value itself.
      const value =
        rule.kind === "url-password" ? args[2] : rule.kind === "secret" || rule.kind === "secret-unquoted" ? args[3] : null;
      if (typeof value === "string" && PLACEHOLDER.test(value)) return match;
      if (rule.kind === "secret-unquoted") {
        const name = args[2] as string;
        if (!SECRET_NAME.test(name) || NOT_SECRET_NAME.test(name)) return match;
        if (!looksLikeSecretValue(value as string)) return match;
      }
      count++;
      if (!rule.replace) return `[REDACTED:${rule.kind}]`;
      // Expand $1..$9 from the capture groups.
      return rule.replace.replace(/\$(\d)/g, (_, n: string) => String(args[Number(n)] ?? ""));
    });
  }
  return { text: out, count };
}
