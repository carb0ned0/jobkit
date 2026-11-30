// "Build the whole course now": write every lesson, its exercises and every unit test, one after another, so
// the whole course works offline (on a train, or without internet). It saves after each part, so stopping
// halfway loses nothing: pressing the button again continues where it stopped.
import * as course from "./course.js";
import * as make from "./lesson-make.js";
import * as features from "../ai/features.js";
import * as practice from "./practice.js";
import * as agent from "../ai/agent.js";

// What is still missing: [{kind: "lesson"|"exercises"|"unit_test", ui, li}]
export function missing(c) {
  const out = [];
  c.units.forEach((u, ui) => {
    u.lessons.forEach((l, li) => {
      if (!l.content) out.push({ kind: "lesson", ui, li, title: l.title });
      if (!l.exercises?.length) out.push({ kind: "exercises", ui, li, title: l.title });
    });
    if (!u.unit_test?.questions?.length) out.push({ kind: "unit_test", ui, title: u.title });
  });
  return out;
}
// Is everything there for offline study? Per unit: true when every lesson has text and practice, and the unit test exists.
export const unitReady = (u) => u.lessons.every((l) => l.content && l.exercises?.length) && !!u.unit_test?.questions?.length;
export const parts = (todo) => [{ calls: todo.filter((t) => t.kind === "lesson").length, tier: "heavy" }, { calls: todo.filter((t) => t.kind !== "lesson").length, tier: "heavy" }];

let running = null;
export const isRunning = (skillId) => running === skillId;

// Run the job. skill: {id, name, ...}; lang: practice language; onProgress(done, total) after each part.
export async function buildAll(skill, lang, { onProgress = () => {} } = {}) {
  if (running) throw new Error("A course is already being built. Wait for it to finish, or stop it in Activity.");
  let c = course.get(skill.id);
  const todo = missing(c), total = todo.length;
  if (!total) return { done: 0, total: 0 };
  running = skill.id;
  const t = agent.begin(`Build the whole course: ${skill.name}`, `course:${skill.id}`);
  let done = 0;
  try {
    for (const item of todo) {
      if (t.stopped) break;
      c = course.get(skill.id);
      const u = c.units[item.ui], l = item.li != null ? u.lessons[item.li] : null;
      t.step(`${done + 1} of ${total}: ${item.kind === "lesson" ? "writing the lesson" : item.kind === "exercises" ? "making exercises for" : "writing the unit test for"} “${item.title}”`);
      if (item.kind === "lesson" && !l.content) await make.writeContent(skill, u, l);
      if (item.kind === "exercises" && !l.exercises?.length) {
        const { list } = await make.makeExercises(skill, l, 8, lang);
        if (list.length) { l.exercises = list.map((e, i) => ({ ...e, id: `ex${Date.now().toString(36)}${i}` })); l.results = {}; }
      }
      if (item.kind === "unit_test" && !u.unit_test?.questions?.length) {
        const qs = await features.unitTest(skill, u, lang);
        const keep = [];
        for (const q of qs) { if (q.kind !== "code") { keep.push(q); continue; } const r = q.solution && q.tests.length ? await practice.run(q.solution, q.tests).catch(() => null) : null; if (r && practice.summary(r).ok) keep.push(q); }
        if (keep.length) u.unit_test = { questions: keep, results: {}, at: new Date().toISOString(), passed: false };
      }
      await course.save(skill.id, c);
      done++;
      onProgress(done, total);
    }
    t.done(t.stopped ? `Stopped after ${done} of ${total}` : `All ${total} parts written: the course works offline`);
    return { done, total };
  } catch (e) { t.fail(e); throw e; }
  finally { running = null; }
}
