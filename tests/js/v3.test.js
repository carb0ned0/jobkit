// Tests for v3: honest AI errors for each provider, the health state, and the theme colours.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGemini, parseAnthropic, parseOpenAI, network, retryable, switchable, explain } from "../../web/js/ai/errors.js";
import { palette } from "../../web/js/ui/theme.js";

const geminiQuota = (quotaId, retryDelay) => ({ error: { code: 429, message: "You exceeded your current quota, please check your plan and billing details.", status: "RESOURCE_EXHAUSTED", details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId }] }, ...(retryDelay ? [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }] : [])] } });

test("Gemini: daily quota, per-minute quota with retry time, overloaded, bad key, retired model", () => {
  const daily = parseGemini(429, geminiQuota("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "41s"), null, "gemini-x");
  assert.equal(daily.kind, "limited"); assert.equal(daily.daily, true); assert.equal(daily.retryAfter, 41);
  assert.match(daily.providerMessage, /exceeded your current quota/); assert.match(daily.message, /daily free limit/);
  assert.equal(retryable(daily, 0), false); assert.equal(switchable(daily), true);
  const minute = parseGemini(429, geminiQuota("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "12.5s"));
  assert.equal(minute.daily, false); assert.equal(minute.retryAfter, 13); assert.equal(retryable(minute, 0), true); assert.equal(retryable(minute, 1), false);
  const busy = parseGemini(503, { error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } });
  assert.equal(busy.kind, "busy"); assert.equal(retryable(busy, 0), true); assert.equal(retryable(busy, 2), false);
  const key = parseGemini(400, { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } });
  assert.equal(key.kind, "invalid"); assert.equal(switchable(key), false);
  const gone = parseGemini(404, { error: { code: 404, message: "This model models/gemini-2.5-flash is no longer available to new users.", status: "NOT_FOUND" } }, null, "gemini-2.5-flash");
  assert.equal(gone.kind, "missing"); assert.match(gone.message, /gemini-2.5-flash/);
});

test("Anthropic and OpenAI errors keep the provider's words", () => {
  const over = parseAnthropic(529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, { "retry-after": "20" });
  assert.equal(over.kind, "busy"); assert.equal(over.retryAfter, 20); assert.equal(over.providerMessage, "Overloaded");
  assert.equal(parseAnthropic(429, { error: { type: "rate_limit_error", message: "rate" } }).kind, "limited");
  assert.equal(parseAnthropic(401, { error: { type: "authentication_error", message: "invalid x-api-key" } }).kind, "invalid");
  const q = parseOpenAI(429, { error: { message: "You exceeded your current quota", type: "insufficient_quota", code: "insufficient_quota" } });
  assert.equal(q.kind, "limited"); assert.equal(q.daily, true);
  assert.equal(parseOpenAI(429, { error: { code: "rate_limit_exceeded", message: "slow down" } }).daily, false);
  assert.equal(parseOpenAI(401, { error: { code: "invalid_api_key", message: "bad" } }).kind, "invalid");
});

test("network problems and stopping are named honestly", () => {
  assert.equal(network({ name: "AbortError" }).kind, "stopped");
  const off = network(new TypeError("Failed to fetch"));
  assert.equal(off.kind, "offline"); assert.match(off.providerMessage, /Failed to fetch/);
  assert.match(explain({ kind: "cutoff" }), /cut off/);
});

test("theme palettes give readable light and dark roles from any seed colour", () => {
  for (const seed of ["#4f46e5", "#00796b", "#e65100", "#000000", "bad"]) {
    const l = palette(seed, false), d = palette(seed, true);
    assert.match(l["--accent"], /^hsl\(/); assert.match(d["--bg"], /^hsl\(/);
    const light = (v) => Number(String(v).match(/(\d+(?:\.\d+)?)%\)$/)?.[1] ?? 100);
    assert.ok(light(l["--accent"]) < 50, "light-mode accent is dark enough for white text");
    assert.ok(light(d["--accent"]) > 65, "dark-mode accent is light enough on dark surfaces");
  }
});

import fs from "node:fs";
import yaml from "../../web/vendor/js-yaml.mjs";
import * as presets from "../../web/js/presets.js";
import { rolePhrases } from "../../web/js/settings-map.js";
import * as planner from "../../web/js/learn/planner.js";
import * as review from "../../web/js/learn/review.js";
import { levelFrom } from "../../web/js/learn/skilltest.js";
import { setCatalog } from "../../web/js/core/market.js";
import { judge } from "../../web/js/core/filters.js";
import { newJob } from "../../web/js/core/sources.js";

const catalog = JSON.parse(fs.readFileSync(new URL("../../web/data/catalog.json", import.meta.url)));
setCatalog(catalog);
const PREFS = yaml.load(fs.readFileSync(new URL("../../jobkit/examples/job_preferences.example.yaml", import.meta.url), "utf8"));

test("presets: switching keeps each preset's settings and the YAML keys Python reads", () => {
  const p = JSON.parse(JSON.stringify(PREFS));
  presets.capture(p);
  const firstId = presets.activeId(p);
  p.pay.floor_lpa = 3;
  const second = presets.saveAsNew(p, "Robotics");
  p.pay.floor_lpa = 20;
  p.titles.focus_words = ["robotics"];
  presets.switchTo(p, firstId, catalog.roles);
  assert.equal(p.pay.floor_lpa, 3);
  assert.ok(!p.titles.focus_words.includes("robotics") || PREFS.titles.focus_words.includes("robotics"));
  presets.switchTo(p, second, catalog.roles);
  assert.equal(p.pay.floor_lpa, 20);
  assert.deepEqual(p.titles.focus_words, ["robotics"]);
  const job = newJob({ source: "greenhouse", company: "A", ext_id: "1", title: "Robotics Engineer", location: "Pune, India", description: "ROS and C++. 1-2 years of experience." });
  assert.equal(typeof judge(job, p).keep, "boolean"); // the main keys are a normal settings object
  presets.remove(p, second, catalog.roles);
  assert.equal(presets.list(p).length, 1);
});

test("planner fits items into weeks and estimates dates", () => {
  const steps = [
    { skill: "python", name: "Python", stage: 1, stage_name: "Foundations", goal: "Basics", proof: "A CLI", hours: 6, need: "required", roles: ["AI engineer"] },
    { skill: "llm-apps", name: "Building with LLMs", stage: 1, stage_name: "Foundations", goal: "APIs", proof: "A bot", hours: 10, need: "preferred", roles: ["AI engineer"] },
  ];
  const p = planner.build(steps, { hoursPerWeek: 5, mode: "balanced", courses: {}, targets: [{ id: "ai-engineer", name: "AI engineer", readiness: 20 }], start: new Date("2026-12-02") });
  assert.ok(p.weeks.length >= 4);
  assert.ok(p.weeks.every((w) => w.items.reduce((a, x) => a + (x.kind === "review" ? 0 : x.minutes), 0) <= 270));
  assert.equal(p.weeks[0].start, "2026-11-30");
  assert.equal(p.etas[0].weeks, 2); assert.ok(p.etas[0].date);
  assert.ok(p.etas[0].weeks < p.weeks.length, "job-ready date ignores nice-to-have skills");
  const fast = planner.build(steps, { hoursPerWeek: 5, mode: "fast", courses: {} });
  assert.ok(!fast.items.some((x) => x.skill === "llm-apps"));
});

test("spaced review gaps grow when remembered and reset when forgotten", () => {
  const item = { id: "a", step: 0, due: "2026-12-01" };
  const from = new Date("2026-12-01T10:00:00Z");
  const r1 = review.next(item, true, from);
  assert.equal(r1.step, 1); assert.equal(r1.due, "2026-12-04");
  const r2 = review.next({ ...r1, step: 4 }, true, from);
  assert.equal(r2.step, 4); assert.equal(r2.due, "2026-12-31");
  assert.equal(review.next(r1, false, from).due, "2026-12-02");
  assert.equal(review.due({ a: { due: "2026-12-01" }, b: { due: "2026-12-09" } }, "2026-12-05").length, 1);
});

test("placement test level is the highest stage passed in order", () => {
  const qs = [1, 1, 2, 2, 3, 3].map((level, i) => ({ id: `q${i}`, level }));
  assert.equal(levelFrom(qs, { q0: { ok: true }, q1: { ok: true }, q2: { ok: true }, q3: { ok: true }, q4: { ok: false }, q5: { ok: true } }), 2);
  assert.equal(levelFrom(qs, { q0: { ok: false }, q1: { ok: false }, q2: { ok: true }, q3: { ok: true } }), 0);
});

test("presets: switching to a preset that only names kinds of job replaces the old job titles", () => {
  const p = JSON.parse(JSON.stringify(PREFS));
  p.titles.focus_words = [];
  p.ui = { roles: [], presets: [{ id: "a", name: "AI", roles: ["ai-engineer"] }, { id: "b", name: "Robots", roles: ["robotics-software"] }], active_preset: "a" };
  presets.switchTo(p, "a", catalog.roles); presets.capture(p);
  delete p.ui.presets.find((x) => x.id === "a").data; // like the demo: presets with roles only
  presets.switchTo(p, "b", catalog.roles);
  assert.deepEqual(p.ui.roles, ["robotics-software"]);
  const words = p.titles.focus_words.map((w) => w.toLowerCase()).join(" | ");
  assert.match(words, /robot/);
  const aiOnly = rolePhrases(catalog.roles.find((r) => r.id === "ai-engineer")).map((w) => w.toLowerCase()).filter((w) => !/robot/.test(w));
  assert.ok(!aiOnly.some((w) => words.split(" | ").includes(w)), words);
});
