// v5.5: every build stop says why (saved with the course and in the last report), copy and paste pauses instead
// of failing part after part, timeouts, the check before a build, and the automatic update at start.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as state from "../../web/js/state.js";
import * as builder from "../../web/js/learn/builder.js";
import * as course from "../../web/js/learn/course.js";
import * as why from "../../web/js/learn/build-status.js";
import { AIError, retryable, timedOut, withTimeout, parseGemini } from "../../web/js/ai/errors.js";
import { autoUpdateOk } from "../../web/js/updates.js";

const NAMES = ["Start from zero", "Foundations", "Build things", "Job-ready", "Advanced"];
const data = (level = 0, n = 5) => ({ level, max: n - 1, stages: Array.from({ length: n }, (_, l) => ({ level: l, name: NAMES[l], goal: `goal ${l}`, resources: [] })) });
const job = (id) => ({ skill: { id, name: `Skill ${id}`, why: "test" }, data: data(0) });
const pc = [{ q: "Ready?", choices: ["yes", "no"], answer: "yes" }];
const outline = () => course.normalize(Array.from({ length: 2 }, (_, u) => ({ stage: u, title: `Unit ${u + 1}`, precheck: pc, lessons: Array.from({ length: 2 }, (_, l) => ({ title: `Lesson ${u + 1}.${l + 1}` })) })), "ai");
const good = { content: { explain: "A good explanation of the lesson, long enough to keep." } };
const reset = async () => { await state.set("ai", { provider: "demo" }); await state.set("courses", {}); await state.set("learning", {}); };
const paused = () => Object.assign(new Error("You closed the copy-and-paste step."), { kind: "paused" });

test("closing a copy-and-paste step pauses the build after one step; Continue goes on from there", async () => {
  await reset();
  let asked = 0;
  const gen = { outline: async () => outline(), lesson: async ({ lesson }) => { asked++; if (lesson.title === "Lesson 1.2") throw paused(); return good; } };
  const r = await builder.run([job("alpha"), job("beta")], { workers: 1 }, { parts: ["lessons"], gen });
  const q = r.queue[0];
  assert.equal(q.state, "stopped");
  assert.equal(asked, 2, "no further step is opened after the one you closed");
  assert.equal(q.failed.length, 0, "a paused part is not a failed part");
  assert.equal(q.stop.kind, "paused"); assert.equal(q.note, builder.PAUSED_TEXT);
  assert.equal(r.queue[1].state, "not started");
  assert.equal(course.get("alpha").build.stop.kind, "paused", "the reason is saved with the course");
  assert.match(builder.summary(r), /Skill alpha stopped: You closed the copy-and-paste step/);
  // Continue: only the parts still missing are asked for
  const seen = [];
  const r2 = await builder.run([job("alpha")], { workers: 1 }, { parts: ["lessons"], resume: true, gen: { ...gen, lesson: async ({ lesson }) => { seen.push(lesson.title); return good; } } });
  assert.equal(r2.queue[0].state, "built");
  assert.deepEqual(seen, ["Lesson 1.2", "Lesson 2.1", "Lesson 2.2"]);
});

test("a daily limit stops the build, saves why (plain and the AI's words), and the report survives a reload", async () => {
  await reset();
  const limit = new AIError("The daily free limit for this model is used up. It resets tomorrow; another model may still work.", { kind: "limited", daily: true, providerMessage: "Quota exceeded for metric: generate_content_free_tier_requests, limit: 250, per day." });
  const gen = { outline: async () => outline(), lesson: async () => { throw limit; } };
  const r = await builder.run([job("alpha")], { workers: 1 }, { parts: ["lessons"], gen });
  const q = r.queue[0];
  assert.equal(q.state, "stopped");
  assert.equal(q.stop.kind, "limited"); assert.match(q.stop.provider, /per day/);
  const saved = course.get("alpha").build;
  assert.equal(saved.stop.kind, "limited"); assert.ok(saved.failed.length >= 1 && saved.failed.length <= 20);
  assert.equal(saved.failed[0].kind, "limited");
  assert.match(builder.summary(r), /Skill alpha stopped: The daily free limit/);
  // what a fresh page sees: the saved report and the course's own record
  const last = builder.lastReport();
  assert.equal(last.queue[0].stop.kind, "limited");
  assert.equal(builder.stopOf(course.get("alpha"), "alpha").kind, "limited");
  assert.equal(builder.cutOff(), null, "a build that ended is not a build that was cut off");
  assert.equal(why.stopTitle(q.stop), "The AI's free limit is used up");
  const card = why.whyCard(q.stop, { ids: ["alpha"], failed: q.failed, others: ["OpenRouter"] });
  assert.match(card, /The AI said:/); assert.match(card, /per day/); assert.match(card, /data-act="continue" data-ids="alpha"/);
  assert.match(card, /Use OpenRouter/); assert.match(card, /Show what could not be written/);
});

test("stopped by you says so; an error inside the builder never leaves a course 'running'", async () => {
  await reset();
  const slow = { outline: async () => outline(), lesson: async ({ task }) => { await new Promise((r) => setTimeout(r, 30)); if (task.stopped) throw Object.assign(new Error("Stopped."), { kind: "stopped" }); return good; } };
  const p = builder.run([job("alpha")], { workers: 1 }, { parts: ["lessons"], gen: slow });
  await new Promise((r) => setTimeout(r, 45));
  builder.stop();
  const r = await p;
  assert.equal(r.queue[0].stop.kind, "you");
  assert.match(builder.summary(r), /Skill alpha was stopped by you\./);
  assert.equal(why.stopTitle(r.queue[0].stop), "Stopped by you");
  await reset();
  const boom = { outline: async () => { throw new TypeError("x is undefined"); } };
  const r2 = await builder.run([job("alpha")], { workers: 1 }, { parts: ["lessons"], gen: boom }).catch((e) => e);
  const b = builder.current();
  assert.ok(!(r2 instanceof Error), `the run ends normally (${r2?.message || ""})`);
  assert.ok(b.queue.every((q) => q.state !== "running"), "no course left running");
  assert.equal(b.queue[0].state, "stopped"); assert.match(b.queue[0].note, /x is undefined/);
  assert.equal(builder.running(), false);
});

test("a request that gets no answer times out as 'busy', is not retried at once, and the builder tries it again at the end", async () => {
  const e = timedOut("gemini");
  assert.equal(e.kind, "busy"); assert.equal(e.timeout, true); assert.match(e.message, /No answer after 5 minutes/);
  assert.equal(retryable(e, 0), false, "a part that took 5 minutes is not tried again straight away");
  assert.equal(retryable(new AIError("", { kind: "busy" }), 0), true);
  const t = withTimeout(undefined, 0.01);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(t.signal.aborted, true); assert.equal(t.timedOut(), true);
  const outer = new AbortController(), t2 = withTimeout(outer.signal, 60);
  outer.abort();
  assert.equal(t2.signal.aborted, true); assert.equal(t2.timedOut(), false, "stopped by you is not a timeout");
  // in a build: tried once more at the end of the course, then recorded
  await reset();
  let n = 0;
  const gen = { outline: async () => outline(), lesson: async ({ lesson }) => { if (lesson.title === "Lesson 1.1" && n++ === 0) throw timedOut("gemini"); return good; } };
  const r = await builder.run([job("alpha")], { workers: 1 }, { parts: ["lessons"], gen });
  assert.equal(r.queue[0].state, "built", "the retry at the end wrote it");
  // a terminal AI tool that ran out of time is retried too, not a stop for everything
  await reset();
  let m = 0;
  const slowTool = { outline: async () => outline(), lesson: async ({ lesson }) => { if (lesson.title === "Lesson 2.1" && m++ === 0) throw new AIError("Claude Code took longer than 300 s.", { kind: "local" }); return good; } };
  const r2 = await builder.run([job("alpha")], { workers: 1 }, { parts: ["lessons"], gen: slowTool });
  assert.equal(r2.queue[0].state, "built");
});

test("Gemini's daily limit is recognised from the message when the details are missing", () => {
  const e = parseGemini(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for metric: generate_content_free_tier_requests, limit: 250, per day." } });
  assert.equal(e.kind, "limited"); assert.equal(e.daily, true);
  const m = parseGemini(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Resource has been exhausted (e.g. check quota)." } });
  assert.equal(m.daily, false);
});

test("the check before a build", () => {
  assert.equal(why.preflightCheck({ mode: "connected", calls: 40 }), null);
  assert.equal(why.preflightCheck({ mode: "paste", calls: 2 }), null, "a prompt or two to copy is fine");
  const p = why.preflightCheck({ mode: "paste", calls: 31 });
  assert.equal(p.kind, "paste"); assert.match(p.text, /about 31 prompts/);
  assert.equal(why.preflightCheck({ mode: "off", calls: 1 }).kind, "off");
  const b = why.preflightCheck({ mode: "connected", calls: 5, blocked: "The API key was refused. Fix it on the AI page." });
  assert.equal(b.kind, "blocked"); assert.match(b.text, /refused/);
  assert.equal(why.preflightCheck({ mode: "demo", calls: 5 }).kind, "demo");
});

test("why-card titles, hints and escaping", () => {
  assert.equal(why.stopTitle({ kind: "limited", why: "Too many requests for now (rate limit)." }), "Too many requests for now");
  assert.equal(why.stopTitle({ kind: "paused" }), "Paused: copy and paste");
  assert.equal(why.stopTitle({ kind: "cut" }), "The page was closed while building");
  assert.equal(why.stopTitle(null, 3), "3 parts could not be written");
  assert.equal(why.shortWhy({ kind: "limited", why: "daily" }), "the AI's free limit is used up");
  for (const k of ["you", "paused", "limited", "invalid", "missing", "offline", "busy", "local", "setup", "share", "gone", "cut", "crash", ""]) assert.ok(why.stopHint(k).length > 10, k);
  const card = why.whyCard({ kind: "invalid", why: "<img src=x onerror=alert(1)>", provider: "API key not valid" }, { failed: [{ label: "<b>x</b>", error: "e" }] });
  assert.ok(!card.includes("<img") && !card.includes("<b>x"), "text is escaped");
  assert.equal(why.whyCard(null), "");
});

test("the automatic update at start: only when nothing would be lost, once per version", () => {
  const base = { latest: "5.5.0", mine: "5.4.0", dirty: false, building: false, tried: null };
  assert.equal(autoUpdateOk(base), true);
  assert.equal(autoUpdateOk({ ...base, latest: "5.4.0" }), false);
  assert.equal(autoUpdateOk({ ...base, dirty: true }), false);
  assert.equal(autoUpdateOk({ ...base, building: true }), false);
  assert.equal(autoUpdateOk({ ...base, tried: "5.5.0" }), false, "no reload loop");
  assert.equal(autoUpdateOk({ ...base, latest: null }), false);
});
