import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createUsageReporter } from "../src/usage.js";
import { createServer } from "../src/server.js";
import { makeDir, cleanup, NORMAL_LIMITS } from "./helpers.js";

afterEach(cleanup);

function fixture() {
  const send = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }));
  const stateDir = path.join(makeDir({}), "statistics");
  return { enabled: true, url: "https://example.supabase.co", key: "sb_publishable_test",
    version: "0.1.2", stateDir, send, now: () => Date.UTC(2026, 11, 20, 12) };
}

it("does nothing without consent, a valid build version and a publishable key", async () => {
  const opts = fixture();
  for (const change of [{ enabled: false }, { version: "dev" }, { url: "" }, { key: "sb_secret_test" },
    { url: "https://example.supabase.co.invalid" }]) {
    await createUsageReporter({ ...opts, ...change })();
  }
  expect(opts.send).not.toHaveBeenCalled();
  expect(fs.existsSync(opts.stateDir)).toBe(false);
});

it("keeps an ID through restarts and upgrades, sending only the ID and version", async () => {
  const opts = fixture();
  const report = createUsageReporter(opts);
  await Promise.all([report(), report()]);
  await report();
  await createUsageReporter(opts)();
  expect(opts.send).toHaveBeenCalledTimes(1);
  const [url, init] = opts.send.mock.calls[0];
  expect(url).toBe(opts.url + "/rest/v1/rpc/frugal_record_use");
  expect(init.method).toBe("POST");
  expect(init.redirect).toBe("error");
  expect(init.headers).toMatchObject({ apikey: opts.key });
  const body = JSON.parse(String(init.body));
  expect(body).toEqual({ p_installation_id: expect.stringMatching(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/), p_version: opts.version });
  await createUsageReporter({ ...opts, version: "0.1.3" })();
  await createUsageReporter(opts)();
  expect(opts.send).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(opts.send.mock.calls[1][1].body))).toEqual({ ...body, p_version: "0.1.3" });
});

it("reports again on the next UTC day", async () => {
  const opts = fixture();
  let time = Date.UTC(2026, 11, 20, 23, 59, 59);
  const report = createUsageReporter({ ...opts, now: () => time });
  await report();
  time += 1000;
  await report();
  expect(opts.send).toHaveBeenCalledTimes(2);
});

it("survives network errors and retries on later use with a cooldown", async () => {
  const opts = fixture();
  opts.send.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(new Response(null, {status: 400}));
  let time = opts.now();
  const report = createUsageReporter({ ...opts, now: () => time });
  await report();
  await report();
  expect(opts.send).toHaveBeenCalledTimes(1);
  time += 900000;
  await report();
  time += 900000;
  await report();
  await report();
  expect(opts.send).toHaveBeenCalledTimes(3);
  expect(new Set(opts.send.mock.calls.map(([, init]) => init.body)).size).toBe(1);
});

it("never sends a malformed ID from disk", async () => {
  const opts = fixture();
  fs.mkdirSync(opts.stateDir);
  fs.writeFileSync(path.join(opts.stateDir, "installation-id"), "not an identifier");
  await createUsageReporter(opts)();
  expect(opts.send).not.toHaveBeenCalled();
});

it("fires only on a successful project call and passes no project data", async () => {
  const root = makeDir({ "index.js": "const abc = 123;" });
  const onUse = vi.fn();
  const { call } = createServer({ roots: [root], compact: false, limits: NORMAL_LIMITS }, makeDir({}), onUse);
  await call("index_status");
  await call("read_file", { path: "missing.js" });
  await call("project_overview", { project: "missing-project" });
  expect(onUse).not.toHaveBeenCalled();
  await call("read_file", { path: "index.js" });
  await call("project_overview");
  expect(onUse.mock.calls).toEqual([[], []]);
});
