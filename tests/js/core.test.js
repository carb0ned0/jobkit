// Tests for the browser version's core logic. They mirror tests/test_jobkit.py and never touch the network.
// Run from the project folder:  node --test tests/js/
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "../../web/vendor/js-yaml.mjs";
import * as filters from "../../web/js/core/filters.js";
import * as market from "../../web/js/core/market.js";
import * as resume from "../../web/js/core/resume.js";
import * as tailor from "../../web/js/core/tailor.js";
import * as learn from "../../web/js/core/learn.js";
import * as store from "../../web/js/core/store.js";
import * as sources from "../../web/js/core/sources.js";
import { parseJson } from "../../web/js/ai/providers.js";
import { courseFromCatalog } from "../../web/js/ai/features.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const catalogPath = "web/data/catalog.json";
const catalog = fs.existsSync(path.join(root, catalogPath))
  ? JSON.parse(read(catalogPath))
  : { skills: yaml.load(read("jobkit/catalog/skills.yaml")).skills, roles: yaml.load(read("jobkit/catalog/roles.yaml")).roles, reports: [], boards: [] };
market.setCatalog(catalog);
if (fs.existsSync(path.join(root, "web/data/words.txt"))) resume.setEnglish(read("web/data/words.txt").split("\n"));
const MASTER = yaml.load(read("jobkit/examples/master_cv.example.yaml"));
const PREFS = yaml.load(read("jobkit/examples/job_preferences.example.yaml"));

const POSTING = `About us
We build voice agents for banks.

What you'll do
- Build LLM-powered agents with Python and RAG pipelines

Requirements
- 1-2 years of experience in backend engineering
- Strong in Python and SQL
- Experience with Docker

Nice to have
- Kubernetes experience
- Familiarity with PyTorch

Benefits
- Health insurance
`;
const job = (fields = {}) => sources.newJob({ source: "manual", company: "Acme AI", ext_id: "1", title: "AI Engineer", location: "Bengaluru, India", url: "https://example.com/job", description: POSTING, ...fields });
const ctx = (u = null) => ({ u: learn.normalizeUser(u), master: MASTER, snaps: [], health: {}, github: {}, discover: {} });

test("years", () => {
  assert.equal(filters.requiredYears("We need 3+ years of experience with Python")[0], 3);
  assert.deepEqual(filters.requiredYears("1-2 years of professional experience").slice(0, 2), [1, 2]);
  assert.equal(filters.requiredYears("Our founders have 20 years combined")[0], null);
  assert.equal(filters.requiredYears("Freshers welcome")[0], 0);
});

test("pay", () => {
  const prefs = { pay: { usd_to_inr: 90 } };
  const [low, high] = filters.readPay({ description: "CTC: ₹12-18 LPA" }, prefs);
  assert.deepEqual([low, high], [12, 18]);
  assert.equal(filters.readPay({ pay: { min: 100000, max: 120000, currency: "USD", period: "year" } }, prefs)[0], 90);
});

test("place", () => {
  assert.equal(filters.readPlace({ location: "Bengaluru, Karnataka" })[0], "india");
  assert.equal(filters.readPlace({ location: "Remote", regions: ["USA", "Canada"] })[0], "remote_limited");
  assert.equal(filters.readPlace({ location: "Remote", regions: ["Worldwide"] })[0], "remote");
});

test("classify", () => {
  assert.equal(market.classify("Robotics Software Engineer - I"), "robotics-software");
  assert.equal(market.classify("Platform Engineer - AI Infrastructure"), "mlops-platform");
  assert.equal(market.classify("AI Engineer"), "ai-engineer");
  assert.equal(market.classify("Account Executive"), "sales");
});

test("sections", () => {
  const { kinds } = market.postingSkills(POSTING);
  assert.equal(kinds.python, "req");
  assert.equal(kinds.docker, "req");
  assert.equal(kinds["deep-learning"], "pref");
  assert.ok("rag" in kinds);
});

test("catalog is consistent", () => {
  const ids = new Set(catalog.skills.map((s) => s.id));
  for (const role of catalog.roles) for (const s of [...(role.required || []), ...(role.preferred || [])]) assert.ok(ids.has(s), `${role.id} names unknown skill ${s}`);
  for (const s of catalog.skills) {
    for (const n of s.needs || []) assert.ok(ids.has(n));
    for (const lv of s.levels) for (const r of lv.resources || []) { assert.match(r.url, /^https?:\/\//); assert.ok(["official", "university", "expert", "platform", "community"].includes(r.trust)); }
  }
});

const plan = (text) => ({ job: { keywords: ["Python"] }, summary: "", experience: [{ id: "intern", bullets: [text === undefined ? { id: "intern-api" } : { id: "intern-api", text }] }], projects: ["doc-qa"], skills: [{ group: "Languages", items: ["Python"] }], certifications: [], publications: [] });
const M = new resume.Master(MASTER);

test("clean plan passes", () => assert.ok(resume.checkReport(plan(), M).ok));
test("new number is refused", () => {
  const r = resume.checkReport(plan("Built a reporting API with 95 automated tests."), M);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes("95")));
});
test("new tool is refused", () => assert.ok(resume.checkReport(plan("Built a reporting API in Kubernetes with 60 automated tests."), M).problems.some((p) => p.includes("Kubernetes"))));
test("blocked lines are refused", () => {
  const p = plan();
  p.experience[0].bullets.push("intern-users");
  assert.ok(resume.checkReport(p, M).problems.some((x) => x.includes("waiting for facts")));
});
test("unknown skill is refused", () => {
  const p = plan();
  p.skills[0].items.push("Rust");
  assert.equal(resume.checkReport(p, M).ok, false);
});

test("draft passes the fact check", () => {
  const d = tailor.draft({ ...job(), number: 1 }, MASTER);
  const r = resume.checkReport(d, M);
  assert.ok(r.ok, r.problems.join("; "));
  assert.ok(d.experience[0].bullets.includes("intern-api"));
  assert.ok(!d.experience[0].bullets.includes("intern-users"));
});

test("fit", () => {
  const f = tailor.fit({ ...job(), number: 1 }, learn.myLevels(ctx()));
  assert.equal(f.basis, "requirements section");
  assert.ok(f.required.some((r) => r.id === "python" && r.have));
});

test("plan and levels", () => {
  const c = ctx();
  assert.equal(learn.cvLevels(MASTER).python, 3);
  const p = learn.plan(c);
  assert.ok(p.steps.length);
  assert.ok(["required", "preferred", "foundation"].includes(p.steps[0].need));
  learn.setProof(c, "python", 3, true);
  assert.equal(learn.myLevels(c).python, 4);
});

test("custom resource and bad link", () => {
  const c = ctx();
  learn.addResource(c, { skill: "python", level: 1, url: "https://example.org/learn-python", title: "Example", kind: "course", cost: "free" });
  const page = learn.skillPage("python", c);
  assert.ok(page.stages.some((st) => st.resources.some((r) => r.url === "https://example.org/learn-python")));
  assert.throws(() => learn.addResource(c, { skill: "python", level: 1, url: "javascript:alert(1)" }));
});

test("merge and status", () => {
  const db = store.emptyDb();
  const j = job({ source: "greenhouse" });
  const v = filters.judge(j, PREFS, true);
  assert.equal(store.merge(db, [[j, v]], {}, new Set()).length, 1);
  const r = store.find(db, 1);
  store.setStatus(r, "applied");
  assert.equal(r.applied_on.slice(0, 4), String(new Date().getFullYear()));
  assert.deepEqual(store.merge(db, [[j, v]], {}, new Set()), []);
});

test("keys match the Python version", () => {
  // Python: hashlib.sha1("greenhouse|anthropic|123".encode()).hexdigest()
  assert.equal(store.sha1Hex("greenhouse|anthropic|123"), "59a2d7a19b674cbb49fd6fa3a51125126005f9d2");
  assert.equal(store.keyOf({ source: "greenhouse", company: "Anthropic", ext_id: "123" }), "59a2d7a19b67");
});

test("resume page escapes text and one-page fit works", async () => {
  const data = JSON.parse(JSON.stringify(MASTER));
  data.person.name = "<script>x</script>";
  const html = resume.render(new resume.Master(data), plan());
  assert.ok(!html.includes("<script>x"));
  let calls = 0;
  const fitted = await resume.fit(M, plan(), async (page) => { calls++; return page.includes("font-size: 9.80pt") ? 290 : 250; });
  assert.ok(fitted.scale < 1 && fitted.fill <= 0.99, JSON.stringify(fitted));
  assert.ok(calls >= 2);
});

test("AI answers are read even with extra words", () => {
  assert.deepEqual(parseJson('Sure! ```json\n{"a": [1, 2]}\n``` hope this helps'), { a: [1, 2] });
  assert.deepEqual(parseJson('Here: {"t": "a } inside"} done'), { t: "a } inside" });
  assert.throws(() => parseJson("no json here"));
});

test("course without AI covers the stages from your level", () => {
  const c = ctx();
  const skill = learn.skillIndex().python;
  const stages = skill.levels.map((l) => ({ level: l.level, name: l.name, goal: l.goal, topics: l.topics || [], proof: l.proof, hours: l.hours, resources: learn.stageResources(skill, l.level, c) }));
  const course = courseFromCatalog(skill, stages, 3);
  assert.ok(course.length >= 1);
  assert.ok(course.every((u) => u.stage >= 3 && u.lessons.length && u.prove_it.task));
  assert.ok(course.flatMap((u) => u.lessons).flatMap((l) => l.resources).every((r) => r.url.startsWith("http")));
});
