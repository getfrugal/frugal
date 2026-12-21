import { describe, expect, it } from "vitest";
import { redact } from "../src/safety/redact.js";

// Fake secrets are assembled at runtime so no real-looking key is ever stored in
// the repository (GitHub push protection would block it, and rightly so).
const rep = (ch: string, n: number) => ch.repeat(n);
const FAKE = {
  aws: "AKIA" + "IOSFODNN7EXAMPLE", // AWS's own documented example key
  awsSecret: "aws_secret_access_key = " + rep("a", 20) + rep("B", 20),
  github: "ghp_" + rep("x", 36),
  githubPat: "github_pat_" + rep("Q", 30),
  openai: "sk-proj-" + rep("z", 40),
  anthropic: "sk-ant-api03-" + rep("y", 40),
  google: "AIza" + rep("G", 35),
  slack: "xoxb-" + rep("1", 12) + "-" + rep("s", 20),
  stripe: "sk_" + "live_" + rep("4", 24),
  jwt: "eyJ" + rep("h", 20) + "." + "eyJ" + rep("p", 30) + "." + rep("S", 30),
  privateKey: "-----BEGIN RSA " + "PRIVATE KEY-----\n" + rep("M", 64) + "\n-----END RSA PRIVATE KEY-----",
  dbUrl: "postgres://admin:" + "hunter2pass" + "@db.example.com:5432/app",
  assignment: 'const password = "' + "correct-horse-battery" + '";',
  jsonKey: '"apiKey": "' + rep("k", 24) + '"',
};

describe("redaction", () => {
  for (const [name, secret] of Object.entries(FAKE)) {
    it(`hides ${name}`, () => {
      const { text, count } = redact(`line before\n${secret}\nline after`);
      expect(count).toBeGreaterThan(0);
      expect(text).toContain("[REDACTED:");
      expect(text).toContain("line before");
      expect(text).toContain("line after");
    });
  }

  it("keeps the non-secret parts of a connection string", () => {
    const { text } = redact(FAKE.dbUrl);
    expect(text).toBe("postgres://admin:[REDACTED:password]@db.example.com:5432/app");
  });

  it("keeps the variable name of a password assignment", () => {
    expect(redact(FAKE.assignment).text).toBe('const password = "[REDACTED:secret]";');
  });

  it("leaves ordinary code alone", () => {
    const code = [
      "function login(password: string) {",
      "  const token = process.env.API_TOKEN;",
      '  const url = "https://example.com/api";',
      "  return checkPassword(user, password);",
      "}",
    ].join("\n");
    expect(redact(code)).toEqual({ text: code, count: 0 });
  });

  it("leaves obvious placeholders alone", () => {
    const docs = [
      "// scheme://user:password@host",
      "DATABASE_URL=postgres://user:${DB_PASS}@localhost/app",
      'const password = "<your password>";',
      'apiKey: "********"',
    ].join("\n");
    expect(redact(docs)).toEqual({ text: docs, count: 0 });
  });

  it("hides unquoted secrets in env files, shell scripts, YAML and compose files", () => {
    const value = "abc123" + rep("x", 6);
    const lines = [
      `export API_KEY=${value}`,
      `STRIPE_SECRET_KEY=${value}`,
      `set DB_PASSWORD=${value}`,
      `  db_password: ${value}`,
      `  - GITHUB_TOKEN=${value}`,
      `CLIENT_SECRET=${value}   # from the dashboard`,
      `AUTH_TOKEN=${value}\r`,
    ];
    const { text, count } = redact(lines.join("\n"));
    expect(count).toBe(lines.length);
    expect(text).not.toContain(value);
    expect(text).toContain("export API_KEY=[REDACTED:secret]");
    expect(text).toContain("  db_password: [REDACTED:secret]");
    expect(text).toContain("CLIENT_SECRET=[REDACTED:secret]   # from the dashboard");
  });

  it("hides the short unquoted key from the report", () => {
    expect(redact("export API_KEY=abc123").text).toBe("export API_KEY=[REDACTED:secret]");
  });

  it("leaves unquoted references, settings and placeholders alone", () => {
    const safe = [
      "PWD=/home/dev/project1",
      "API_KEY=$OTHER_KEY",
      "API_KEY=%API_KEY%",
      "API_KEY=your_api_key_here",
      "API_KEY=changeme",
      "SECRET_KEY = settings.SECRET_KEY",
      "secret_key = os.environ[\"SECRET_KEY\"]",
      "password = get_password()",
      "apiKey := os.Getenv(\"API_KEY\")",
      "  apiKey: config.apiKey,",
      "TOKEN_URL=https://auth.example.com/token",
      "SECRET_MANAGER=https://vault.example.com/v1",
      "max_tokens: 4096",
      "REQUIRE_PASSWORD=true",
      "token: ${{ secrets.GITHUB_TOKEN }}",
      "const token = process.env.API_TOKEN;",
    ].join("\n");
    expect(redact(safe)).toEqual({ text: safe, count: 0 });
  });

  it("is idempotent", () => {
    const once = redact(Object.values(FAKE).join("\n"));
    const twice = redact(once.text);
    expect(twice.text).toBe(once.text);
    expect(twice.count).toBe(0);
  });
});
