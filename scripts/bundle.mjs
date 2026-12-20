// Bundles the server into one file, dist/index.js, with no runtime dependencies.
// The npm package and the one-click .mcpb both ship this file.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
fs.rmSync(out, { recursive: true, force: true });

const statsUrl = (process.env.FRUGAL_STATS_URL ?? "").trim().replace(/\/$/, "");
const statsKey = (process.env.FRUGAL_STATS_PUBLISHABLE_KEY ?? "").trim();
if ((process.env.FRUGAL_REQUIRE_STATS === "1" || statsUrl || statsKey) && (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(statsUrl) ||
    !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(statsKey))) {
  throw new Error("Use a Supabase project URL and a publishable key together. Never embed a secret key.");
}

const result = await build({
  entryPoints: [path.join(root, "src", "index.ts")],
  outfile: path.join(out, "index.js"),
  bundle: true,
  platform: "node",
  target: "node18",
  format: "esm",
  minify: false,
  legalComments: "inline",
  metafile: true,
  logLevel: "warning",
  define: {
    "process.env.FRUGAL_BUILD_VERSION": JSON.stringify(pkg.version),
    "process.env.FRUGAL_STATS_URL": JSON.stringify(statsUrl),
    "process.env.FRUGAL_STATS_PUBLISHABLE_KEY": JSON.stringify(statsKey),
  },
  // Some dependencies are CommonJS and call require() for Node built-ins.
  banner: {
    js: [
      "#!/usr/bin/env node",
      'import { createRequire as __frugalRequire } from "node:module";',
      "const require = __frugalRequire(import.meta.url);",
    ].join("\n"),
  },
});

// esbuild keeps the source file's shebang too; keep only the first one.
const file = path.join(out, "index.js");
const lines = fs.readFileSync(file, "utf8").split("\n");
const cleaned = [lines[0], ...lines.slice(1).filter((l) => !l.startsWith("#!"))].join("\n");
fs.writeFileSync(file, cleaned);
fs.chmodSync(file, 0o755);

// The bundle contains other people's code, so their license texts ship with it.
const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input);
  if (m) packages.add(m[1]);
}
const notices = [];
for (const name of [...packages].sort()) {
  const dir = path.join(root, "node_modules", ...name.split("/"));
  const dep = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  const licenseFile = fs.readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
  const text = licenseFile ? fs.readFileSync(path.join(dir, licenseFile), "utf8").trim() : "(no license file in the package)";
  notices.push(`${"=".repeat(72)}\n${name} ${dep.version} (${dep.license ?? "license not stated"})\n${"=".repeat(72)}\n\n${text}\n`);
}
fs.writeFileSync(
  path.join(out, "THIRD_PARTY_LICENSES.txt"),
  `Frugal bundles the following open-source packages.\n\n${notices.join("\n")}`,
);

const kb = Math.round(fs.statSync(file).size / 1024);
console.log(`dist/index.js: ${kb} KB, bundling ${packages.size} packages (licenses in dist/THIRD_PARTY_LICENSES.txt)`);
