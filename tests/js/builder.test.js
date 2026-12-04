// The course builder: presets, options, the plan, estimates, and the runner (queue, parallel parts, failures,
// stop and skip, a course designed again meanwhile, resume), with fake makers and once with the demo AI.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as state from "../../web/js/state.js";
import * as builder from "../../web/js/learn/builder.js";
import * as course from "../../web/js/learn/course.js";
import * as activity from "../../web/js/ai/activity.js";
import * as features from "../../web/js/ai/features.js";
import { parseJson } from "../../web/js/ai/providers.js";

const NAMES = ["Start from zero", "Foundations", "Build things", "Job-ready", "Advanced"];
const data = (level = 0, n = 5) => ({ level, max: n - 1, stages: Array.from({ length: n }, (_, l) => ({ level: l, name: NAMES[l], goal: `goal ${l}`, resources: [] })) });
const job = (id, level = 0) => ({ skill: { id, name: `Skill ${id}`, why: "test" }, data: data(level) });
const pc = [{ q: "Ready?", choices: ["yes", "no"], answer: "yes" }];
const outline = (units = 2, lessons = 2, tag = "") => course.normalize(Array.from({ length: units }, (_, u) => ({ stage: u, title: `Unit ${u + 1}${tag}`, precheck: pc, lessons: Array.from({ length: lessons }, (_, l) => ({ title: `Lesson ${u + 1}.${l + 1}${tag}` })) })), "ai");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const qs = (n) => Array.from({ length: n }, (_, i) => ({ id: `q${i + 1}`, kind: "choice", q: `Question ${i + 1}`, choices: ["a", "b"], answer: "a" }));
// Fake makers: answer after a short random wait, so parts finish out of order.
const fake = (over = {}) => ({
  outline: async () => { await wait(2); return outline(); },
  lesson: async ({ lesson }) => { await wait(Math.random() * 6); return { content: { explain: `How ${lesson.title} works, step by step, with an example.` }, read_ok: 0, read_note: "" }; },
  exercises: async ({ lesson }) => { await wait(Math.random() * 6); return [{ title: "Try it", task: `Use ${lesson.title}`, kind: "short", answer: "x" }]; },
  precheck: async () => course.cleanPrecheck(pc),
  unit_test: async () => { await wait(Math.random() * 6); return qs(4); },
  placement: async () => qs(6),
  final_exam: async () => qs(8),
  project: async () => ({ steps: [{ title: "Plan" }, { title: "Build" }], deliverables: [], stretch: [], hours: 3 }),
  notes: async () => ({ cheatsheet: "## Unit 1\n- the key rule, with a tiny example to remember", glossary: [] }),
  interview: async () => ({ questions: [{ q: "Why?", answer: "Because." }, { q: "How?", answer: "Like this." }] }),
  ...over,
});
const reset = async () => { await state.set("ai", { provider: "demo" }); await state.set("courses", {}); };

test("presets, parts and options are clamped to what the builder offers", () => {
  assert.deepEqual(builder.PRESETS.map((p) => p.id), ["everything", "outline", "modules", "practice", "tests", "custom"]);
  assert.equal(builder.presetOf(builder.PART_IDS), "everything");
  assert.equal(builder.presetOf(["outline"]), "outline");
  assert.equal(builder.presetOf(["lessons", "outline"]), "modules");
  assert.equal(builder.presetOf(["unit_tests", "prechecks", "final_exam", "placement"]), "tests");
  assert.equal(builder.presetOf(["lessons", "interview"]), "custom");
  assert.deepEqual(builder.normalizeParts(["interview", "nonsense", "outline"]), ["outline", "interview"], "known parts only, in the builder's order");
  const o = builder.normalizeOptions({ exercises: 11, pass: "0.95", lang: "rust", workers: 9, review: false, language: "  Hindi\n ", examples: "a".repeat(500), stage: "2", evil: "x" });
  assert.equal(o.exercises, 10); assert.equal(o.pass, 0.9); assert.equal(o.lang, "auto"); assert.equal(o.workers, 3);
  assert.equal(o.review, false); assert.equal(o.language, "Hindi"); assert.equal(o.examples.length, 120); assert.equal(o.stage, 2); assert.equal(o.evil, undefined);
  assert.equal(builder.normalizeOptions({ language: "" }).language, "English");
  assert.deepEqual(builder.normalizeOptions({}), builder.DEFAULTS);
});

test("the stages a course covers follow the options and the learner's level", () => {
  const o = (x) => builder.normalizeOptions(x);
  assert.deepEqual(builder.stageRange(data(2), o({})), { from: 2, to: 3 });
  assert.deepEqual(builder.stageRange(data(2), o({ start: "zero" })), { from: 0, to: 3 });
  assert.deepEqual(builder.stageRange(data(2), o({ finish: "advanced" })), { from: 2, to: 4 });
  assert.deepEqual(builder.stageRange(data(4), o({})), { from: 3, to: 3 }, "past the finish: the last stage only");
  assert.deepEqual(builder.stageRange(data(0, 3), o({ start: "stage", stage: 4, finish: "advanced" })), { from: 2, to: 2 }, "a skill with 3 stages");
});

test("the plan: the outline first, then unit by unit or part by part; written parts are skipped unless written again", () => {
  assert.deepEqual(builder.plan(null, builder.PART_IDS).map((x) => x.kind), ["outline"]);
  const c = outline();
  const unit = ["lesson", "exercises", "lesson", "exercises", "unit_test", "project"];
  assert.deepEqual(builder.plan(c, builder.PART_IDS).map((x) => x.kind), [...unit, ...unit, "placement", "final_exam", "notes", "interview"], "pre-checks came with the outline");
  assert.deepEqual(builder.plan(c, builder.PART_IDS, { order: "part" }).map((x) => x.kind), ["lesson", "lesson", "lesson", "lesson", "exercises", "exercises", "exercises", "exercises", "unit_test", "unit_test", "project", "project", "placement", "final_exam", "notes", "interview"]);
  assert.deepEqual(builder.plan(c, ["lessons"]).map((x) => x.key), c.units.flatMap((u) => u.lessons.map((l) => `lesson:${l.id}`)));
  c.units[0].lessons[0].content = { explain: "Written already." };
  c.units[1].precheck = [];
  const p = builder.plan(c, ["lessons", "prechecks"]);
  assert.equal(p.length, 4, "3 lessons and the empty pre-check");
  assert.equal(p.find((x) => x.kind === "precheck").unit, "u2");
  const again = builder.plan(c, ["lessons"], { redo: true });
  assert.equal(again.length, 4); assert.equal(again[0].had, true); assert.equal(again[1].had, false);
  assert.equal(builder.plan(c, ["lessons"], { redo: true }, new Set([`lesson:${c.units[0].lessons[0].id}`])).length, 3, "what this build wrote is not written again");
  c.units[0].lessons[1].content = { explain: "   " };
  assert.ok(builder.plan(c, ["lessons"]).some((x) => x.lesson === c.units[0].lessons[1].id), "an empty lesson counts as missing");
  assert.deepEqual(builder.plan(c, ["outline", "lessons"], { redoOutline: true }).map((x) => [x.kind, x.had]), [["outline", true]]);
  assert.deepEqual(builder.plan(c, ["outline"]), [], "an existing outline is kept");
});

test("estimates: guessed from the stages before the outline exists, counted after", () => {
  const before = builder.estimate(null, builder.PART_IDS, {}, data(0));
  // stages 0 to 3 = 4 units; 4 to 6 lessons each = 20 lessons
  assert.deepEqual(before.counts, { outline: 1, lesson: 20, exercises: 20, project: 4, unit_test: 4, placement: 1, final_exam: 1, notes: 1, interview: 1 });
  assert.equal(before.calls, 53); assert.equal(before.guess, true);
  assert.ok(before.minutes[0] >= 1 && before.minutes[1] > before.minutes[0]);
  assert.equal(builder.estimate(null, ["outline"], {}, data(0)).calls, 1);
  const c = outline();
  const after = builder.estimate(c, ["lessons", "prechecks"], {}, data(0));
  assert.deepEqual(after.counts, { lesson: 4 }); assert.equal(after.guess, false);
  assert.deepEqual(builder.estimate(c, ["prechecks"], { redo: true }).parts, [{ calls: 2, tier: "light" }]);
});

test("the pass mark, what exists, and a complete course", () => {
  const c = outline(1, 1);
  assert.equal(course.passMark(c), 0.8);
  c.settings = { pass: 0.7 };
  assert.equal(course.passMark(c), 0.7);
  assert.deepEqual(builder.status(c).lessons, { have: 0, of: 1 });
  assert.equal(builder.status(null).outline.have, 0);
  assert.equal(builder.complete(c), false);
});

test("a queue of two courses, three parts at a time: every part is kept, one Activity task per course", async () => {
  await reset();
  const before = activity.list().length;
  const seen = [];
  const r = await builder.run([job("alpha"), job("beta")], { workers: 3 }, { parts: builder.PART_IDS, gen: fake(), onFinish: (b, text) => seen.push(text) });
  assert.deepEqual(r.queue.map((q) => [q.id, q.state, q.done, q.total, q.failed.length]), [["alpha", "built", 17, 17, 0], ["beta", "built", 17, 17, 0]]);
  for (const id of ["alpha", "beta"]) {
    const c = course.get(id);
    assert.equal(builder.complete(c), true, `${id} is complete`);
    assert.equal(c.build.done.length, 17); assert.ok(c.build.finished);
    assert.ok(c.units.every((u) => u.lessons.every((l) => l.exercises[0].id.startsWith("ex"))));
  }
  assert.equal(activity.list().length - before, 2, "one task per course, not one per AI call");
  assert.match(seen[0], /^2 courses built: Skill alpha, Skill beta\.$/);
  assert.equal(builder.running(), false);
  assert.deepEqual(builder.lastChoice().queue, []);
});

test("a failing part is recorded and the others go on; 3 failures in a row stop everything", async () => {
  await reset();
  const bad = fake({ lesson: async ({ lesson }) => { if (lesson.title === "Lesson 1.2") throw new Error("The AI said no."); return { content: { explain: "A good explanation of the lesson, long enough." } }; } });
  const r = await builder.run([job("alpha")], { workers: 2 }, { parts: ["lessons", "exercises"], gen: bad });
  const q = r.queue[0];
  assert.equal(q.state, "partly built");
  assert.deepEqual(q.failed.map((f) => [f.label, f.error]), [["Lesson: Lesson 1.2", "The AI said no."]]);
  assert.equal(q.done, 1 + 7, "the outline and every other part");
  await reset();
  let calls = 0;
  const down = fake({ lesson: async () => { calls++; throw new Error("Server error."); }, exercises: async () => { calls++; throw new Error("Server error."); } });
  const r2 = await builder.run([job("alpha"), job("beta")], { workers: 1 }, { parts: ["lessons", "exercises"], gen: down });
  assert.equal(calls, 3);
  assert.equal(r2.queue[0].state, "stopped"); assert.match(r2.queue[0].note, /3 parts in a row/);
  assert.equal(r2.queue[1].state, "not started");
  await reset();
  const empty = fake({ exercises: async () => [] });
  const r3 = await builder.run([job("alpha")], { workers: 2, onFail: "stop" }, { parts: ["exercises"], gen: empty });
  assert.equal(r3.queue[0].state, "stopped"); assert.match(r3.queue[0].failed[0].error, /No usable exercises/, "an empty answer is a failure");
});

test("stop and skip", async () => {
  await reset();
  const slow = fake({ lesson: async ({ task }) => { await wait(30); if (task.stopped) throw Object.assign(new Error("Stopped."), { kind: "stopped" }); return { content: { explain: "A good explanation of the lesson, long enough." } }; } });
  const p = builder.run([job("alpha"), job("beta")], { workers: 1 }, { parts: ["lessons"], gen: slow });
  await wait(45);
  builder.skip();
  const r = await p;
  assert.equal(r.queue[0].state, "skipped"); assert.ok(r.queue[0].done < r.queue[0].total);
  assert.equal(r.queue[1].state, "built");
  await reset();
  const p2 = builder.run([job("alpha"), job("beta")], { workers: 1 }, { parts: ["lessons"], gen: slow });
  await wait(45);
  builder.stop();
  const r2 = await p2;
  assert.equal(r2.queue[0].state, "stopped"); assert.equal(r2.queue[1].state, "not started");
  assert.deepEqual(builder.lastChoice().queue, ["alpha", "beta"], "a stopped queue is kept, to continue later");
  assert.equal(course.get("alpha").build.finished, null);
});

test("a course designed again while it is built stops its build; a redesign keeps the placement test", async () => {
  await reset();
  const meddle = fake({ lesson: async () => { await course.save("alpha", outline(1, 1, " (new)")); return { content: { explain: "A good explanation of the lesson, long enough." } }; } });
  const r = await builder.run([job("alpha")], { workers: 1 }, { parts: ["lessons"], gen: meddle });
  assert.equal(r.queue[0].state, "stopped"); assert.match(r.queue[0].note, /designed again/);
  assert.equal(course.get("alpha").units[0].title, "Unit 1 (new)");
  assert.equal(course.get("alpha").units[0].lessons[0].content, null, "nothing was written into the new course");
  await reset();
  const c = outline(); c.placement = { questions: qs(5), at: "x" };
  await course.save("alpha", c);
  await builder.run([job("alpha")], {}, { parts: ["outline"], gen: fake() });
  assert.equal(course.get("alpha").built, c.built, "without “design again” the outline stays");
  await builder.run([job("alpha")], { redoOutline: true }, { parts: ["outline"], gen: fake({ outline: async () => outline(3, 1) }) });
  assert.equal(course.get("alpha").units.length, 3);
  assert.equal(course.get("alpha").placement.questions.length, 5);
  await builder.run([job("alpha")], { redoOutline: true }, { parts: ["outline"], gen: fake({ outline: async () => { throw new Error("No answer."); } }) });
  assert.equal(course.get("alpha").units.length, 3, "a failed redesign leaves the course as it was");
});

test("resume: what the build already wrote is not written again, even with “write again”", async () => {
  await reset();
  await course.save("alpha", outline());
  const slow = fake({ lesson: async ({ task }) => { await wait(25); if (task.stopped) throw Object.assign(new Error("Stopped."), { kind: "stopped" }); return { content: { explain: "A good explanation of the lesson, long enough." } }; } });
  const p = builder.run([job("alpha")], { workers: 1, redo: true }, { parts: ["lessons"], gen: slow });
  await wait(60);
  builder.stop();
  const first = (await p).queue[0];
  assert.ok(first.done >= 1 && first.done < 4);
  let written = 0;
  const count = fake({ lesson: async () => { written++; return { content: { explain: "A good explanation of the lesson, long enough." } }; } });
  const r = await builder.run([job("alpha")], { workers: 1, redo: true }, { parts: ["lessons"], resume: true, gen: count });
  assert.equal(written, 4 - first.done);
  assert.equal(r.queue[0].state, "built");
});

test("a part written meanwhile (the learner opened the lesson) is kept, not written twice", async () => {
  await reset();
  await course.save("alpha", outline(1, 2));
  let calls = 0;
  // while the AI writes lesson 1.1, the learner's own lesson page writes it first; lesson 1.2 is written before its turn
  const race = fake({ lesson: async ({ lesson }) => {
    calls++;
    const c = course.get("alpha"), [l1, l2] = c.units[0].lessons;
    if (lesson.id === l1.id) { l1.content = { explain: "Written by the lesson page while the builder waited." }; l2.content = { explain: "Also written by the learner, before the builder got to it." }; }
    return { content: { explain: "Written by the builder: this must not replace the learner's text." } };
  } });
  const r = await builder.run([job("alpha")], { workers: 1 }, { parts: ["lessons"], gen: race });
  const [l1, l2] = course.get("alpha").units[0].lessons;
  assert.equal(l1.content.explain, "Written by the lesson page while the builder waited.");
  assert.equal(l2.content.explain, "Also written by the learner, before the builder got to it.");
  assert.equal(calls, 1, "lesson 1.2 was not asked for at all");
  assert.equal(r.queue[0].state, "built"); assert.equal(r.queue[0].done, 2);
});

test("options for one part come from the course's last build, then the last choices; the language is the course's own", async () => {
  await reset();
  await builder.saveChoice({ opts: { test_n: 15, language: "Hindi", exam_n: 30 } });
  assert.equal(builder.optionsFor(null).test_n, 15);
  assert.equal(builder.optionsFor(null).language, "English", "no course: English, like older courses");
  const c = outline(); c.settings = { pass: 0.9, language: "Spanish" }; c.build = { id: "b1", opts: { test_n: 6 } };
  const o = builder.optionsFor(c);
  assert.equal(o.test_n, 6); assert.equal(o.exam_n, 30); assert.equal(o.language, "Spanish"); assert.equal(o.redo, false); assert.equal(o.redoOutline, false);
  assert.deepEqual(builder.styleOf(o).language, "Spanish");
  await builder.saveChoice({ opts: {} });
});

test("AI tools on this computer write one part at a time unless the learner chose more", async () => {
  await reset();
  await builder.saveChoice({ opts: {} });
  assert.equal(builder.optionsFor(null).workers, 2, "other connections: two at a time");
  await state.set("ai", { active: "local", order: ["local"], conns: { local: { tool: "claude" } } });
  assert.equal(builder.withLocalDefault({}).workers, 1);
  assert.equal(builder.withLocalDefault({ workers: 3 }).workers, 3, "a choice is kept");
  assert.equal(builder.optionsFor(null).workers, 1);
  await builder.saveChoice({ opts: { workers: 3 } });
  assert.equal(builder.optionsFor(null).workers, 3);
  await builder.saveChoice({ opts: {} });
  await reset();
});

test("a failed redesign records this build, not an older one; summaries count parts right", async () => {
  await reset();
  const c = outline(1, 1); c.build = { id: "old", done: ["lesson:x", "exercises:y"], finished: "2026-01-01" };
  await course.save("alpha", c);
  await builder.run([job("alpha")], { redoOutline: true, redo: true }, { parts: ["outline", "lessons"], gen: fake({ outline: async () => { throw new Error("No answer."); } }) });
  const b = course.get("alpha").build;
  assert.notEqual(b.id, "old"); assert.deepEqual(b.done, [], "the old build's parts do not count as done in this one");
  assert.equal(b.finished, null);
  const one = { queue: [{ name: "A", state: "partly built", failed: [{}] }] }, two = { queue: [{ name: "A", state: "built", failed: [{}, {}] }] };
  assert.match(builder.summary(one), /\(1 part could not be written/);
  assert.match(builder.summary(two), /\(2 parts could not be written/);
});

test("end to end with the demo AI: a written-practice course with every part", async () => {
  await reset();
  (await import("../../web/js/ai/demo.js")).setDelay(0);
  const r = await builder.run([job("communication")], { lang: "text", collect: false, workers: 3, pass: 0.9, language: "English" }, { parts: builder.PART_IDS });
  assert.deepEqual(r.queue[0].failed, []);
  const c = course.get("communication");
  assert.equal(builder.complete(c), true);
  assert.equal(course.passMark(c), 0.9);
  assert.ok(c.final_exam.questions.every((q) => q.kind === "choice" && q.choices.includes(q.answer)));
  assert.ok(c.notes.glossary.length >= 3 && c.interview.questions.length >= 2 && c.units[0].prove_it.guide.steps.length >= 2);
});

test("AI answers: questions, pre-checks, choices, language lines and JSON with code inside", () => {
  assert.equal(course.matchChoice(["Yes", "No"], " no "), "No");
  assert.equal(course.matchChoice(["x", "y", "z"], "B"), "y");
  assert.equal(course.matchChoice(["x", "y"], "c"), null);
  assert.equal(course.cleanPrecheck([{ q: "a", choices: ["1", "2"], answer: "3" }, { q: "b", choices: ["1", "2"], answer: "2" }]).length, 1);
  const q = features.cleanQuestions([{ q: "a", choices: ["x", "y"], answer: "Y", unit: 2 }, { q: "b", choices: ["x"], answer: "x" }, { q: "c", kind: "code", tests: ["assert f() == 1"], solution: "def f(): return 1" }], { code: false, prefix: "f" });
  assert.deepEqual(q.map((x) => [x.id, x.answer, x.unit]), [["f1", "y", 2]]);
  assert.match(features.plainFor({ language: "Hindi" }), /simple Hindi/);
  assert.equal(features.plainFor({ language: "English" }), features.plainFor({}));
  assert.match(features.styleLines({ difficulty: "challenging", examples: "banking\nloans" }), /challenging[\s\S]*banking loans/);
  assert.deepEqual(parseJson(JSON.stringify({ example: "```python\nnums = [1, 2, 3]\n```" })), { example: "```python\nnums = [1, 2, 3]\n```" });
  assert.deepEqual(parseJson("Here it is [as asked]: {\"ok\": true}"), { ok: true });
});
