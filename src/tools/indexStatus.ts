import type { Config } from "../config.js";
import type { ProjectIndex } from "../indexer/index.js";
import type { TokenLedger } from "../tokens.js";
import { type Project, Workspace } from "../workspace.js";
import type { ToolContext } from "./context.js";

function stateLine(name: string, index: ProjectIndex | undefined): string {
  if (!index) return `${name}: not indexed yet (it's indexed the first time it's used)`;
  const s = index.getStats();
  if (s.state === "error") return `${name}: index failed (${s.error})`;
  if (s.state === "ready") return `${name}: ready · ${s.filesIndexed} files, ${s.chunks} sections`;
  return `${name}: indexing · ${s.progressDone}/${s.progressTotal} files`;
}

function sessionLines(ledger: TokenLedger, config: Config): string[] {
  return [
    `This session: ${ledger.calls} tool results, ~${ledger.used.toLocaleString("en-US")} tokens used, ~${ledger.saved.toLocaleString("en-US")} saved vs. pasting files (estimates)`,
    `Mode: ${config.compact ? "compact (free-plan)" : "normal"} · read-only`,
  ];
}

/** Status of one project, with skipped files and the session's token totals. */
export function indexStatus(ctx: ToolContext, name: string): string {
  const s = ctx.index.getStats();
  const lines = [`Index for ${stateLine(name, ctx.index)}`];
  const sk = s.skipped;
  const skippedParts = [
    sk.sensitive && `${sk.sensitive} sensitive (never read)`,
    sk.tooLarge && `${sk.tooLarge} over 1 MB`,
    sk.binary && `${sk.binary} binary`,
  ].filter(Boolean);
  if (skippedParts.length) lines.push(`Skipped files: ${skippedParts.join(", ")}`);
  if (s.truncated) lines.push("The project has more than 20,000 files; only the first 20,000 are indexed.");
  lines.push(...sessionLines(ctx.ledger, ctx.config));
  return lines.join("\n");
}

/** Status of every project, for when there are several. */
export function workspaceStatus(projects: Project[], ledger: TokenLedger, config: Config): string {
  const lines = ["Projects:", ...projects.map((p) => `- ${stateLine(p.name, p.index)}`)];
  lines.push(...sessionLines(ledger, config));
  return lines.join("\n");
}

/** The list of projects, for when there are several and none was named. */
export function workspaceOverview(workspace: Workspace, projects: Project[]): string {
  const lines = [`Frugal can see ${projects.length} projects (read-only):`];
  for (const p of projects) lines.push(`- ${p.name} · ${Workspace.kind(p)} · ${workspace.where(p)}`);
  lines.push(`Pass "project" to the other tools, for example project_overview with project "${projects[0]?.name ?? "name"}".`);
  return lines.join("\n");
}
