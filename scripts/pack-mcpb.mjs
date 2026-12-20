// Builds the one-click install file: build/frugal.mcpb (the version is inside its manifest).
// The name never changes, so releases/latest/download/frugal.mcpb always works.
// Run `npm run pack:mcpb` (it builds dist/index.js first).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const stage = path.join(root, "build", "mcpb");
const output = path.join(root, "build", "frugal.mcpb");

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, "server"), { recursive: true });

// The manifest's version always follows package.json.
const manifest = JSON.parse(fs.readFileSync(path.join(root, "mcpb", "manifest.json"), "utf8"));
manifest.version = pkg.version;
fs.writeFileSync(path.join(stage, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

// .mjs, so Node treats the bundle as an ES module without a package.json beside it.
fs.copyFileSync(path.join(root, "dist", "index.js"), path.join(stage, "server", "index.mjs"));
fs.copyFileSync(path.join(root, "dist", "THIRD_PARTY_LICENSES.txt"), path.join(stage, "THIRD_PARTY_LICENSES.txt"));
fs.copyFileSync(path.join(root, "assets", "icon.png"), path.join(stage, "icon.png"));
for (const file of ["README.md", "LICENSE"]) {
  if (fs.existsSync(path.join(root, file))) fs.copyFileSync(path.join(root, file), path.join(stage, file));
}

const mcpb = path.join(root, "node_modules", "@anthropic-ai", "mcpb", "dist", "cli", "cli.js");
execFileSync(process.execPath, [mcpb, "validate", path.join(stage, "manifest.json")], { stdio: "inherit" });
fs.rmSync(output, { force: true });
execFileSync(process.execPath, [mcpb, "pack", stage, output], { stdio: "inherit" });
console.log(`\nClaude Desktop install file: ${path.relative(root, output)} (${Math.round(fs.statSync(output).size / 1024)} KB)`);
