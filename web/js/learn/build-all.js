// "Build the whole course now" (lessons, practice and unit tests for every unit, so the course works offline)
// is now one preset of the course builder (learn/builder.js). This file keeps the old names for older callers.
import * as builder from "./builder.js";

const PARTS = ["lessons", "exercises", "unit_tests"];
// What is still missing: [{kind: "lesson"|"exercises"|"unit_test", ui, li, title}], unit by unit.
export const missing = (c) => builder.plan(c, PARTS, { order: "unit" }).map(({ kind, ui, li, title }) => ({ kind, ui, li, title }));
// Is everything there for offline study? Per unit: true when every lesson has text and practice, and the unit test exists.
export const unitReady = (u) => u.lessons.every((l) => l.content && l.exercises?.length) && !!u.unit_test?.questions?.length;
export const parts = (todo) => [{ calls: todo.filter((t) => t.kind === "lesson").length, tier: "heavy" }, { calls: todo.filter((t) => t.kind !== "lesson").length, tier: "heavy" }];
export const isRunning = (skillId) => builder.isBuilding(skillId);

// Build the missing lessons, practice sets and unit tests of one course. onProgress(done, total) after each part.
export async function buildAll(skill, lang, { onProgress = () => {}, data = null } = {}) {
  const off = builder.subscribe((b) => { const q = b?.queue.find((x) => x.id === skill.id); if (q?.total) onProgress(q.done, q.total); });
  try {
    const b = await builder.run([{ skill, data }], { ...builder.lastChoice().opts, lang, redo: false, redoOutline: false }, { parts: PARTS });
    const q = b.queue[0];
    return { done: q.done, total: q.total };
  } finally { off(); }
}
