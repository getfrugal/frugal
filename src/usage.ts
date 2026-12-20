import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface Options {
  enabled: boolean;
  url: string;
  key: string;
  version: string;
  stateDir?: string;
  send?: typeof fetch;
  now?: () => number;
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function installationId(dir: string): string {
  const file = path.join(dir, "installation-id");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  try {
    // An exclusive create makes concurrent Frugal processes share the winning ID.
    fs.writeFileSync(file, id, { flag: "wx", mode: 0o600 });
    return id;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    const saved = fs.readFileSync(file, "utf8").trim();
    if (!uuid.test(saved)) throw new Error("Invalid local installation ID");
    return saved;
  }
}

/** This callback takes no arguments, so tool arguments and results stay out of reports. */
export function createUsageReporter(opts: Options): () => Promise<void> {
  if (!opts.enabled || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(opts.url) ||
      !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(opts.key) ||
      !/^[0-9]+[.][0-9]+[.][0-9]+([-+][0-9A-Za-z.+-]+)?$/.test(opts.version)) return async () => {};
  const base = process.env.LOCALAPPDATA || process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  const dir = opts.stateDir ?? path.join(base, "frugal", "statistics");
  const marker = path.join(dir, "last-report-" + opts.version);
  let done = "";
  let busy = false;
  let retryAfter = 0;
  return async () => {
    if (busy) return;
    const time = opts.now?.() ?? Date.now();
    const stamp = new Date(time).toISOString().slice(0, 10);
    if (done === stamp || retryAfter > time) return;
    busy = true;
    try {
      if (fs.existsSync(marker) && fs.readFileSync(marker, "utf8") === stamp) {
        done = stamp;
        return;
      }
      const id = installationId(dir);
      const response = await (opts.send ?? fetch)(opts.url + "/rest/v1/rpc/frugal_record_use", {
        method: "POST",
        headers: { apikey: opts.key, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ p_installation_id: id, p_version: opts.version }),
        signal: AbortSignal.timeout(2500),
        redirect: "error",
        credentials: "omit",
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error("Statistics endpoint unavailable");
      done = stamp;
      fs.writeFileSync(marker, stamp, { mode: 0o600 });
    } catch {
      // Offline use stays fully functional. Retry only on a future successful tool call.
      retryAfter = time + 15 * 60_000;
    } finally {
      busy = false;
    }
  };
}
