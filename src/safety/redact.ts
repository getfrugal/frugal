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
];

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
      const value = rule.kind === "url-password" ? args[2] : rule.kind === "secret" ? args[3] : null;
      if (typeof value === "string" && PLACEHOLDER.test(value)) return match;
      count++;
      if (!rule.replace) return `[REDACTED:${rule.kind}]`;
      // Expand $1..$9 from the capture groups.
      return rule.replace.replace(/\$(\d)/g, (_, n: string) => String(args[Number(n)] ?? ""));
    });
  }
  return { text: out, count };
}
