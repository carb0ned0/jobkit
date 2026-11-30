// Tests for v4: several saved AI connections, fallback order, honest per-connection state, and hiding
// contact details from the AI.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as state from "../../web/js/state.js";
import * as ai from "../../web/js/ai/providers.js";
import * as health from "../../web/js/ai/health.js";
import { contactMap, redact, restore, blocked } from "../../web/js/ai/privacy.js";

test("an old single-provider save is read as one saved connection", async () => {
  await state.set("ai", { provider: "gemini", key: "k-123", model: "gemini-flash-latest", search: false, max_tokens: 4000 });
  const st = ai.store();
  assert.equal(st.active, "gemini");
  assert.deepEqual(st.order, ["gemini"]);
  assert.equal(st.conns.gemini.key, "k-123");
  assert.equal(st.share.contact, false, "contact details are not shared by default");
  const s = ai.settings();
  assert.equal(s.provider, "gemini"); assert.equal(s.key, "k-123"); assert.equal(s.search, false); assert.equal(s.max_tokens, 4000);
});

test("saving another connection keeps the first one's key, and switching changes what is in use", async () => {
  await state.set("ai", { provider: "gemini", key: "k-123", model: "gemini-flash-latest" });
  await ai.saveConn("anthropic", { key: "sk-ant", model: "claude-sonnet-5-5" });
  assert.equal(ai.store().active, "gemini", "saving alone does not switch");
  await ai.setActive("anthropic");
  assert.equal(ai.settings().provider, "anthropic");
  assert.equal(ai.settings().key, "sk-ant");
  assert.equal(ai.settings("gemini").key, "k-123", "the Gemini key is still saved");
  // the old call (one flat object with a provider) still saves and switches
  await ai.saveSettings({ provider: "gemini", model: "gemini-pro-latest" });
  assert.equal(ai.store().active, "gemini"); assert.equal(ai.settings().model, "gemini-pro-latest"); assert.equal(ai.settings().key, "k-123");
  await ai.removeConn("anthropic");
  assert.ok(!ai.store().conns.anthropic); assert.deepEqual(ai.store().order, ["gemini"]);
});

test("fallback skips connections whose key was refused or whose daily limit has not reset", async () => {
  await state.set("ai", { active: "gemini", order: ["gemini", "openai", "anthropic", "compatible"], conns: { gemini: { key: "a" }, openai: { key: "b" }, anthropic: { key: "c" }, compatible: { base_url: "", model: "" } } });
  health.reset("connected");
  assert.deepEqual(ai.fallbackOrder(), ["openai", "anthropic"], "a connection that is not set up is skipped");
  health.fail({ kind: "invalid", message: "bad key" }, { provider: "openai" });
  health.fail({ kind: "limited", daily: true, message: "daily" }, { provider: "anthropic" });
  assert.deepEqual(ai.fallbackOrder(), []);
  assert.equal(health.connState("anthropic").state, "limited");
  assert.ok(health.connState("anthropic").until > Date.now());
  health.ok({ provider: "anthropic", model: "x" });
  assert.deepEqual(ai.fallbackOrder(), ["anthropic"], "a later success makes it usable again");
});

test("a Gemini daily limit resets at 08:00 UTC (midnight Pacific)", () => {
  assert.equal(new Date(health.nextResetUtc8(new Date("2026-11-29T05:00:00Z"))).toISOString(), "2026-11-29T08:00:00.000Z");
  assert.equal(new Date(health.nextResetUtc8(new Date("2026-11-29T09:00:00Z"))).toISOString(), "2026-11-30T08:00:00.000Z");
});

test("contact details are replaced before sending and put back in the answer", () => {
  const pairs = contactMap({ name: "Asha Rao", email: "asha@example.org", phone: "+91 98765 43210", links: ["https://github.com/asharao"] });
  const prompt = "Write a cover note for Asha Rao (asha@example.org, +91 98765 43210, https://github.com/asharao). Asha likes Python.";
  const sent = redact(prompt, pairs);
  for (const secret of ["Asha", "asha@example.org", "98765", "github.com/asharao"]) assert.ok(!sent.includes(secret), `${secret} must not be sent: ${sent}`);
  assert.match(sent, /\[NAME\]/); assert.match(sent, /\[FIRST_NAME\] likes Python/);
  const back = restore({ text: "Dear team, I am [NAME]. Reach me at [EMAIL].", list: ["[PHONE]"] }, pairs);
  assert.equal(back.text, "Dear team, I am Asha Rao. Reach me at asha@example.org.");
  assert.equal(back.list[0], "+91 98765 43210");
  assert.equal(redact("Ashara is a different word", pairs), "Ashara is a different word", "only whole words are replaced");
});

test("an AI step that needs data you switched off is blocked", () => {
  assert.deepEqual(blocked(["cv", "jobs"], { cv: false, jobs: true }), ["cv"]);
  assert.deepEqual(blocked(["learning"], { cv: false }), []);
});

import fs from "node:fs";
import yaml from "../../web/vendor/js-yaml.mjs";
import * as market from "../../web/js/core/market.js";
import { judge, titleIsWanted } from "../../web/js/core/filters.js";
import { newJob } from "../../web/js/core/sources.js";
import { candidates } from "../../web/js/market-grow.js";
import * as customRoles from "../../web/js/custom-roles.js";

const catalog = JSON.parse(fs.readFileSync(new URL("../../web/data/catalog.json", import.meta.url)));
market.setCatalog(catalog);
const PREFS = yaml.load(fs.readFileSync(new URL("../../jobkit/examples/job_preferences.example.yaml", import.meta.url), "utf8"));

test("every kind of job gets a family, and engineering titles keep their roles", () => {
  const cases = { "Account Executive": "sales", "Customer Success Manager": "customer-support", "Staff Nurse": "healthcare", "Graphic Designer": "design", "Senior Accountant": "finance", "HR Business Partner": "hr", "Primary School Teacher": "education", "Delivery Driver": "skilled-trades", "Office Manager": "admin", "Data Analyst": "data-analyst", "Software Engineer": "software-engineer", "Product Manager": "product" };
  for (const [title, id] of Object.entries(cases)) assert.equal(market.classify(title), id, title);
});

test("search scope: engineering hides a nurse job, chosen kinds and everything keep it", () => {
  const job = newJob({ source: "greenhouse", company: "City Hospital", ext_id: "9", title: "Staff Nurse", location: "Pune, India", description: "Care for patients on the ward. 1 year of experience." });
  const p = JSON.parse(JSON.stringify(PREFS));
  p.titles.avoid = []; p.never = [];
  assert.equal(judge(job, p).keep, false);
  assert.match(judge(job, p).reason, /not an engineering title/);
  p.titles.scope = "chosen"; p.titles.focus_words = ["nurse"];
  assert.equal(titleIsWanted("Staff Nurse", p), true);
  assert.equal(judge(job, p).keep, true, judge(job, p).reason);
  p.titles.scope = "everything"; p.titles.focus_words = [];
  assert.equal(judge(job, p).keep, true, judge(job, p).reason);
  assert.equal(titleIsWanted("Barista", p), true);
});

test("coverage growth picks new feed companies first, skips known boards and recent tries", () => {
  const jobs = [{ source: "remotive", company: "Acme Foods Ltd" }, { source: "remotive", company: "Acme Foods" }, { source: "jobicy", company: "Beta Health" }, { source: "greenhouse", company: "Gamma" }, { source: "remotive", company: "Confidential" }];
  const out = candidates(jobs, { boards: [{ name: "Beta Health" }], triedMap: {}, seeds: ["Zed Bank", "acme foods"], limit: 5 });
  assert.deepEqual(out, ["Acme Foods Ltd", "Zed Bank"]);
  const later = candidates(jobs, { boards: [], triedMap: { "acme foods": new Date().toISOString().slice(0, 10) }, seeds: [], limit: 5 });
  assert.deepEqual(later, ["Beta Health"]);
});

test("a custom kind of job is sorted before the built-in families", () => {
  const p = { ui: {} };
  const [id] = customRoles.addTo(p, [customRoles.make({ name: "Bakery manager", match: ["bakery supervisor", "pastry chef"] })]);
  assert.equal(id, "my-bakery-manager");
  customRoles.applyCustomRoles(p);
  assert.equal(market.classify("Bakery Supervisor"), "my-bakery-manager");
  assert.equal(market.classify("Account Executive"), "sales");
});

import * as course from "../../web/js/learn/course.js";
import * as intake from "../../web/js/learn/intake.js";

test("course units: objectives and pre-check are kept, old courses are upgraded, units unlock by mastery", () => {
  const c = course.normalize([
    { stage: 0, title: "Basics", objectives: ["You can write a function"], precheck: [{ q: "2+2?", choices: ["4", "5"], answer: "4" }, { q: "bad" }], lessons: [{ title: "Functions", goal: "g", review_of: ["Variables"] }], prove_it: { task: "t", rubric: ["r"] } },
    { stage: 1, title: "Next", lessons: [{ title: "Loops" }] },
  ], "ai");
  assert.equal(c.version, 3);
  assert.deepEqual(c.units[0].objectives, ["You can write a function"]);
  assert.equal(c.units[0].precheck.length, 1, "a question without choices is dropped");
  assert.deepEqual(c.units[0].lessons[0].review_of, ["Variables"]);
  assert.equal(course.unitState(c, 0).open, true);
  assert.equal(course.unitState(c, 1).open, false, "the second unit waits for the first to be mastered");
  c.units[0].unit_test = { passed: true };
  assert.equal(course.unitState(c, 1).open, true);
  const old = course.migrate({ version: 2, units: [{ lessons: [] }] });
  assert.equal(old.version, 3); assert.equal(old.units[0].unlocked, true, "old courses stay fully open");
  assert.deepEqual(course.score([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }], { a: { ok: true }, b: { ok: true }, c: { ok: true }, d: { ok: true } }), { right: 4, of: 5, pct: 80, passed: true });
  assert.equal(course.score([{ id: "a" }, { id: "b" }], { a: { ok: true } }).passed, false);
});

test("intake answers are saved per skill and summarised for prompts, with the knowledge check scored", async () => {
  await state.set("learning", {});
  const qs = [{ id: "goal", text: "Goal?", kind: "choice", options: ["Job"] }, { id: "f", text: "Formats?", kind: "multi", options: ["Video", "Docs"] }, { id: "c1", text: "2+2?", kind: "check", options: ["3", "4"], answer: "4" }, { id: "c2", text: "1+1?", kind: "check", options: ["2", "3"], answer: "2" }];
  const r = await intake.save("python", "course", qs, { goal: "Job", f: ["Video", "Docs"], c1: "4", c2: "3" });
  assert.deepEqual(r.check, { right: 1, of: 2 });
  const sum = intake.summary("python");
  assert.match(sum, /Goal\? Job/); assert.match(sum, /Video, Docs/); assert.match(sum, /1 of 2 right/);
  assert.equal(intake.summary("sql"), "");
});

import { toggleRole, freeTitles } from "../../web/js/settings-map.js";

test("choosing a non-tech kind of job removes the avoided words that would hide it", () => {
  const p = JSON.parse(JSON.stringify(PREFS));
  assert.ok(p.titles.avoid.includes("support"), "the engineering starter settings avoid 'support'");
  p.titles.scope = "chosen";
  toggleRole(p, catalog.roles, "customer-support", true);
  assert.ok(!p.titles.avoid.includes("support") && !p.titles.avoid.includes("customer success"));
  assert.equal(titleIsWanted("Customer Support Specialist", p), true);
  const freed = freeTitles(p, ["customer support team lead", "senior customer support executive"]);
  assert.deepEqual(freed.sort(), ["lead", "senior"]);
  assert.equal(titleIsWanted("Senior Customer Support Team Lead", p), true);
  assert.ok(p.titles.avoid.includes("intern"), "unrelated avoided words stay");
});

test("practice language: custom skills get written practice unless they are about code", () => {
  assert.equal(course.practiceLang("my-coaching-and-giving-feedback-to-agents"), "text");
  assert.equal(course.practiceLang("my-python-for-data-reports"), "python");
  assert.equal(course.practiceLang("my-sql-reporting"), "sql");
  assert.equal(course.practiceLang("agents"), "python");
  assert.equal(course.practiceLang("sql"), "sql");
});

import * as usage from "../../web/js/ai/usage.js";
import { move } from "../../web/js/ui/reorder.js";

test("v5: usage is counted per connection per day, and big jobs are estimated against the budget", async () => {
  await state.set("meta", {});
  await usage.record({ conn: "local", model: "sonnet", input: 1000, output: 200, cost: 0.01 });
  await usage.record({ conn: "local", model: "haiku", input: 500, output: 100 });
  await usage.record({ conn: "demo", input: 9 }); // the demo is never counted
  const t = usage.today("local");
  assert.equal(t.calls, 2); assert.equal(t.input, 1500); assert.equal(t.output, 300); assert.equal(Math.round(t.cost * 100), 1);
  assert.equal(usage.today("demo").calls, 0);
  const est = usage.estimate([{ calls: 10, tier: "heavy" }, { calls: 4, tier: "light" }]);
  assert.equal(est.calls, 14);
  assert.equal(est.tokens, 10 * (3500 + 4500) + 4 * (1500 + 700));
  assert.deepEqual(usage.check("local", est, 10), { usedCalls: 2, afterCalls: 16, budget: 10, over: true, left: 8 });
  await usage.learnLimit("gemini", "gemini-flash-latest", 250, "day");
  assert.equal(usage.limits()["gemini:gemini-flash-latest:day"].limit, 250);
});

test("v5: light work uses the light model when one is set; backups never carry keys", async () => {
  await state.set("ai", { active: "anthropic", order: ["anthropic"], conns: { anthropic: { key: "sk-secret", model: "claude-sonnet-5-5", light_model: "claude-haiku-5-5", thinking: "low" } } });
  assert.equal(ai.modelFor("anthropic", "heavy"), "claude-sonnet-5-5");
  assert.equal(ai.modelFor("anthropic", "light"), "claude-haiku-5-5");
  const b = state.backup();
  assert.ok(!JSON.stringify(b).includes("sk-secret"), "no key in the backup");
  assert.equal(b.data.ai.conns.anthropic.model, "claude-sonnet-5-5");
  // restoring a backup keeps the key this browser already has
  await state.restore({ app: "jobkit", data: { ai: { active: "anthropic", order: ["anthropic"], conns: { anthropic: { key: "", model: "claude-opus-5-5" } } } } });
  assert.equal(ai.settings("anthropic").key, "sk-secret");
  assert.equal(ai.settings("anthropic").model, "claude-opus-5-5");
});

test("v5: moving a Home widget up or down", () => {
  assert.deepEqual(move(["a", "b", "c"], "c", -1), ["a", "c", "b"]);
  assert.deepEqual(move(["a", "b", "c"], "a", -1), ["a", "b", "c"]);
  assert.deepEqual(move(["a", "b", "c"], "a", 1), ["b", "a", "c"]);
});

test("v5: the daily research is due after 20 hours, or when it never ran", async () => {
  const { hoursSinceResearch, marketDue } = await import("../../web/js/daily.js");
  const now = Date.parse("2026-11-29T12:00:00Z");
  assert.equal(marketDue([], now), true);
  assert.equal(marketDue([{ deep: false, at: "2026-11-29T11:00:00Z" }], now), true, "a normal search is not the full research");
  assert.equal(marketDue([{ deep: true, at: "2026-11-29T02:00:00Z" }], now), false);
  assert.equal(Math.round(hoursSinceResearch([{ deep: true, at: "2026-11-28T10:00:00Z" }], now)), 26);
  assert.equal(marketDue([{ deep: true, at: "2026-11-28T10:00:00Z" }], now), true);
});

test("v5: build-all finds what is missing, and a unit is offline-ready only when everything is written", async () => {
  const ba = await import("../../web/js/learn/build-all.js");
  const c = course.normalize([{ stage: 0, title: "Basics", lessons: [{ title: "A" }, { title: "B" }] }], "ai");
  assert.deepEqual(ba.missing(c).map((x) => x.kind), ["lesson", "exercises", "lesson", "exercises", "unit_test"]);
  assert.equal(ba.unitReady(c.units[0]), false);
  for (const l of c.units[0].lessons) { l.content = { explain: "x" }; l.exercises = [{ id: "e1" }]; }
  assert.deepEqual(ba.missing(c).map((x) => x.kind), ["unit_test"]);
  c.units[0].unit_test = { questions: [{ id: "t1" }] };
  assert.equal(ba.unitReady(c.units[0]), true);
  assert.deepEqual(ba.parts(ba.missing(c)), [{ calls: 0, tier: "heavy" }, { calls: 0, tier: "heavy" }]);
});

test("v5: 'I withdrew' is its own status, with the reason kept in the history", async () => {
  const store = await import("../../web/js/core/store.js");
  assert.ok(store.STATUSES.includes("withdrawn"));
  const r = { status: "applied", history: [] };
  store.setStatus(r, "withdrawn", "The pay is too low");
  assert.equal(r.status, "withdrawn");
  assert.deepEqual([r.history[0].from, r.history[0].to, r.history[0].note], ["applied", "withdrawn", "The pay is too low"]);
});
