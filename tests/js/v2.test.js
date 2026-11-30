// Tests for the v2 parts: AI memory, the agent's JSON repair, the settings mapping, the course model,
// practice test parsing, and the master CV completeness check. No network: AI answers are faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "../../web/vendor/js-yaml.mjs";
import * as memory from "../../web/js/ai/memory.js";
import * as M from "../../web/js/settings-map.js";
import * as course from "../../web/js/learn/course.js";
import { parseTests, summary } from "../../web/js/learn/practice.js";
import { completeness, counts } from "../../web/js/profile-check.js";
import { setCatalog } from "../../web/js/core/market.js";
import { judge } from "../../web/js/core/filters.js";
import { newJob } from "../../web/js/core/sources.js";
import * as state from "../../web/js/state.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const catalog = JSON.parse(read("web/data/catalog.json"));
setCatalog(catalog);
const PREFS = yaml.load(read("jobkit/examples/job_preferences.example.yaml"));
const MASTER = yaml.load(read("jobkit/examples/master_cv.example.yaml"));

test("memory keeps the newest notes and a short prompt", () => {
  let mem = {};
  for (let i = 0; i < 12; i++) mem = memory.addTo(mem, "learning:python", { did: `run ${i}`, worked: "x".repeat(400), next: "try y" });
  assert.equal(mem["learning:python"].length, memory.KEEP);
  assert.equal(mem["learning:python"][0].did, "run 11");
  assert.ok(mem["learning:python"][0].worked.length <= 160);
  const block = memory.forPrompt("learning:python", mem);
  assert.ok(block.length <= memory.PROMPT_LIMIT + 120, `prompt block is ${block.length} characters`);
  assert.equal(memory.forPrompt("nothing", mem), "");
  assert.deepEqual(memory.addTo({}, "a", {}), {}); // empty notes are not stored
});

test("settings: title flags, roles and weights map to the YAML keys", () => {
  const p = JSON.parse(JSON.stringify(PREFS));
  const senior = M.TITLE_FLAGS.find((f) => f.id === "senior");
  assert.equal(M.flagOn(p, senior), true);
  M.setFlag(p, senior, false);
  assert.equal(M.flagOn(p, senior), false);
  assert.ok(!p.titles.avoid.includes("senior"));
  const job = newJob({ source: "greenhouse", company: "Acme", ext_id: "1", title: "Senior AI Engineer", location: "Bengaluru, India", description: "Python and LLMs. 1-2 years of experience." });
  assert.equal(judge(job, PREFS).keep, false);
  assert.equal(judge(job, p).keep, true); // switching the flag off shows senior titles
  M.setFlag(p, senior, true);
  assert.equal(judge(job, p).keep, false);
  M.setOtherAvoid(p, ["sales"]);
  assert.deepEqual(M.otherAvoid(p), ["sales"]);
  assert.ok(M.flagOn(p, senior)); // free tags do not touch the flags
  const roles = catalog.roles;
  M.toggleRole(p, roles, "robotics-software", true);
  assert.ok(M.chosenRoles(p, roles).includes("robotics-software"));
  assert.ok(p.titles.focus_words.includes("robotics"));
  M.toggleRole(p, roles, "robotics-software", false);
  assert.ok(!M.chosenRoles(p, roles).includes("robotics-software"));
  assert.equal(M.nearestWeight(3), 2); assert.equal(M.nearestWeight(5), 4); assert.equal(M.nearestWeight(9), 6);
});

test("settings preview counts each job once", () => {
  const a = newJob({ source: "greenhouse", company: "Acme", ext_id: "1", title: "AI Engineer", location: "Bengaluru, India", description: "LLM agents in Python. 0-2 years of experience." });
  const p = M.preview(PREFS, [a, { ...a, ext_id: "2" }, newJob({ source: "lever", company: "B", ext_id: "3", title: "Account Executive", location: "Pune" })]);
  assert.equal(p.total, 2);
  assert.equal(p.kept, 1);
  assert.ok(p.reasons.length >= 1);
});

test("course model gives stable ids and progress", () => {
  const c = course.normalize([{ stage: 1, title: "Basics", lessons: [{ title: "Variables" }, { title: "Variables" }, { title: "Loops", minutes: 9999 }], prove_it: { task: "Build a CLI", rubric: ["works"] } }, { stage: 9, title: "Empty", lessons: [] }], "ai");
  assert.equal(c.units.length, 1);
  const ids = c.units[0].lessons.map((l) => l.id);
  assert.equal(new Set(ids).size, 3);
  assert.equal(c.units[0].lessons[2].minutes, 600);
  assert.equal(course.progress(c).total, 3);
  c.units[0].lessons[0].done = true;
  assert.equal(course.progress(c).done, 1);
  assert.equal(course.next(c).lesson.title, "Variables");
  assert.equal(course.find(c, ids[2]).lesson.title, "Loops");
  assert.equal(course.practiceLang("python"), "python");
  assert.equal(course.practiceLang("sql"), "sql");
});

test("practice keeps only assert lines and summarises results", () => {
  assert.deepEqual(parseTests("assert f(1) == 2\nprint('x')\n  assert f(2) == 3"), ["assert f(1) == 2", "assert f(2) == 3"]);
  assert.deepEqual(summary({ tests: [{ ok: true }, { ok: false }] }), { ok: false, text: "1 of 2 checks passed" });
  assert.equal(summary({ tests: [{ ok: true }] }).ok, true);
  assert.equal(summary({ error: "SyntaxError", tests: [] }).ok, false);
});

test("master CV completeness names the exact step and field", () => {
  const items = completeness(MASTER);
  assert.ok(items.every((i) => i.step && i.where && i.text && ["error", "needed", "optional"].includes(i.level)));
  const m = JSON.parse(JSON.stringify(MASTER));
  m.experience[0].bullets.push({ id: "x", text: "", confidence: "needs-input" });
  const extra = completeness(m).find((i) => i.field === `#line-0-${m.experience[0].bullets.length - 1}`);
  assert.equal(extra.level, "needed");
  assert.equal(completeness(null)[0].level, "error");
  assert.ok(counts(items).optional >= 0);
});

test("agent repairs a broken JSON answer once and saves a note", async () => {
  const answers = ["Sure! here it is: {broken", '{"text": "fixed", "notes_for_next_time": {"worked": "short prompt", "didnt": "", "next": "ask for JSON"}}'];
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push(JSON.parse(opts.body)); const text = answers.shift(); return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) }; };
  await state.set("ai", { provider: "gemini", key: "TEST", model: "gemini-test" });
  const agent = await import("../../web/js/ai/agent.js");
  const out = await agent.run({ area: "test-area", title: "Test", prompt: "Say hi as JSON" });
  assert.equal(out.text, "fixed");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].generationConfig.responseMimeType, "application/json");
  assert.ok(/could not be read/.test(calls[1].contents[0].parts[0].text));
  const notes = memory.notes("test-area");
  assert.equal(notes[0].worked, "short prompt");
  // the next prompt in this area carries the note
  answers.push('{"text": "ok"}');
  await agent.run({ area: "test-area", title: "Again", prompt: "Again" });
  assert.ok(calls[2].contents[0].parts[0].text.includes("short prompt"));
});
