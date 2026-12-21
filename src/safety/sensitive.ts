/**
 * Files and folders Frugal never indexes or reads. Blocking a file outright is
 * stronger than redacting it, so anything that usually holds credentials is here.
 */

const SENSITIVE_DIRS = new Set([
  ".git",
  ".ssh",
  ".aws",
  ".azure",
  ".gnupg",
  ".kube",
  ".docker",
  ".config/gcloud",
]);

const SAFE_ENV_TEMPLATES = /^\.(env|dev\.vars)\.(example|sample|template|dist)$/i;

const SENSITIVE_FILES: RegExp[] = [
  /^\.env(\..+)?$/i, // .env, .env.local, .env.production ...
  /^\.envrc$/i, // direnv
  /^\.dev\.vars(\..+)?$/i, // Cloudflare Wrangler: .dev.vars, .dev.vars.staging ...
  /\.(pem|key|p12|pfx|jks|keystore|ppk|asc|gpg|kdbx)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^credentials(\..+)?$/i,
  /^secrets?(\..+)?$/i,
  /^\.(npmrc|pypirc|netrc|htpasswd|git-credentials)$/i,
  /^service[-_]?account.*\.json$/i,
  /\.tfstate(\.backup)?$/i,
  /^\.?terraformrc$/i,
];

/** True when a project-relative path (forward slashes) must never be read. */
export function isSensitive(relPath: string): boolean {
  const parts = relPath.split("/").filter(Boolean);
  for (let i = 0; i < parts.length - 1; i++) {
    const dir = parts[i].toLowerCase();
    if (SENSITIVE_DIRS.has(dir)) return true;
    if (i + 1 < parts.length - 1 && SENSITIVE_DIRS.has(`${dir}/${parts[i + 1].toLowerCase()}`)) return true;
  }
  const name = parts.at(-1) ?? "";
  if (SAFE_ENV_TEMPLATES.test(name)) return false;
  return SENSITIVE_FILES.some((re) => re.test(name));
}

/** True when a folder name should not be walked into at all. */
export function isSensitiveDir(name: string): boolean {
  return SENSITIVE_DIRS.has(name.toLowerCase());
}
