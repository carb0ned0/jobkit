import test from "node:test";
import assert from "node:assert/strict";
import { describe, waitForServer } from "../../web/js/updates.js";

test("describe() words for each update state", () => {
  assert.equal(describe(null).state, "unknown");
  assert.equal(describe({ git: false, how: "clone it" }).state, "manual");
  assert.equal(describe({ git: true, error: "offline" }).state, "error");
  assert.equal(describe({ git: true, available: true, latest: "5.3.0", behind: 2, blocked: "You changed 1 file" }).state, "blocked");
  const r = describe({ git: true, available: true, latest: "5.3.0", behind: 1 });
  assert.equal(r.state, "ready");
  assert.match(r.text, /5\.3\.0/);
  assert.equal(describe({ git: true, available: false, current: "5.2.0" }).state, "current");
});

test("waitForServer waits until the new version answers", async () => {
  let calls = 0;
  const fetcher = async () => { calls++; if (calls < 3) throw new Error("restarting"); return { ok: true, json: async () => ({ version: calls < 4 ? "5.2.0" : "5.3.0" }) }; };
  const ok = await waitForServer("5.3.0", { fetcher, every: 1, timeout: 2000, sleep: () => Promise.resolve() });
  assert.equal(ok, true);
  assert.equal(calls, 4);
  const never = await waitForServer("9.9.9", { fetcher: async () => ({ ok: true, json: async () => ({ version: "5.2.0" }) }), every: 1, timeout: 30, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
  assert.equal(never, false);
});

test("waitForServer ignores the old server that already reports the new version", async () => {
  let calls = 0;
  const fetcher = async () => { calls++; return { ok: true, json: async () => ({ version: "5.3.0", started: calls < 3 ? "old" : "new" }) }; };
  assert.equal(await waitForServer("5.3.0", { fetcher, notStarted: "old", every: 1, timeout: 2000, sleep: () => Promise.resolve() }), true);
  assert.equal(calls, 3);
});
