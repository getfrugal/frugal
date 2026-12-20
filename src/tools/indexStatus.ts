import path from "node:path";
import type { ToolContext } from "./context.js";

export function indexStatus(ctx: ToolContext): string {
  const s = ctx.index.getStats();
  const name = path.basename(ctx.lock.root);
  const lines: string[] = [];
  if (s.state === "error") lines.push(`Index for ${name}: failed (${s.error})`);
  else if (s.state === "ready") lines.push(`Index for ${name}: ready · ${s.filesIndexed} files, ${s.chunks} sections`);
  else lines.push(`Index for ${name}: building · ${s.progressDone}/${s.progressTotal} files`);

  const sk = s.skipped;
  const skippedParts = [
    sk.sensitive && `${sk.sensitive} sensitive (never read)`,
    sk.tooLarge && `${sk.tooLarge} over 1 MB`,
    sk.binary && `${sk.binary} binary`,
  ].filter(Boolean);
  if (skippedParts.length) lines.push(`Skipped files: ${skippedParts.join(", ")}`);
  if (s.truncated) lines.push("The project has more than 20,000 files; only the first 20,000 are indexed.");

  const l = ctx.ledger;
  lines.push(
    `This session: ${l.calls} tool results, ~${l.used.toLocaleString("en-US")} tokens used, ~${l.saved.toLocaleString("en-US")} saved vs. pasting files (estimates)`,
  );
  lines.push(`Mode: ${ctx.config.compact ? "compact (free-plan)" : "normal"} · read-only`);
  return lines.join("\n");
}
