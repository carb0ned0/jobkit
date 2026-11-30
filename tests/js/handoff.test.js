import { test } from "node:test";
import assert from "node:assert/strict";
import * as h from "../../web/js/handoff.js";
import { findJobKit } from "../../web/js/ai/providers.js";

test("only local JobKit or https addresses are trusted", () => {
  assert.ok(h.validOrigin("http://127.0.0.1:8765"));
  assert.ok(h.validOrigin("https://someone.github.io"));
  assert.ok(!h.validOrigin("http://evil.example"));
  assert.ok(!h.validOrigin("javascript:alert(1)"));
  assert.ok(!h.validOrigin("https://someone.github.io/path"), "an origin has no path");
});

test("the new page accepts data only from the address in its link", () => {
  const backup = { app: "jobkit", data: { jobs: { a: 1, b: 2 }, profile: {} }, saved: "2026-11-30" };
  const msg = { type: h.DATA, backup };
  assert.equal(h.acceptData({ origin: "https://a.github.io", data: msg }, "https://a.github.io"), backup);
  assert.equal(h.acceptData({ origin: "https://other.io", data: msg }, "https://a.github.io"), null);
  assert.equal(h.acceptData({ origin: "https://a.github.io", data: { type: h.DATA, backup: { app: "x", data: {} } } }, "https://a.github.io"), null);
  assert.deepEqual(h.summary(backup).parts, ["your master CV", "2 saved jobs"]);
});

test("findJobKit picks the port where JobKit answers", async () => {
  const fetcher = async (url) => {
    if (url.includes(":8767/")) return { json: async () => ({ app: "jobkit", version: "5.1.0", web: "/web/" }) };
    if (url.includes(":8766/")) return { json: async () => ({ app: "something-else" }) };
    throw new Error("refused");
  };
  const r = await findJobKit({ fetcher, timeout: 200 });
  assert.equal(r.port, 8767);
  assert.equal(r.url, "http://127.0.0.1:8767/web/");
  assert.equal(await findJobKit({ fetcher: async () => { throw new Error("no"); }, timeout: 100 }), null);
});
