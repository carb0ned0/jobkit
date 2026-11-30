// Spaced review: practice you passed comes back after 1, 3, 7, 14 and 30 days. Remembering it again moves
// it to the next gap; forgetting brings it back tomorrow. This is how memory lasts (spacing and retrieval).
import * as state from "../state.js";

export const GAPS = [1, 3, 7, 14, 30];
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n, from = new Date()) => new Date(from.getTime() + n * 86400000).toISOString().slice(0, 10);
export const all = () => state.get("reviews") || {};

// Called when an exercise is passed the first time, or a quiz or choice question is missed (it comes back
// tomorrow). kind: "code" (found again in its lesson), or "quiz" / "choice" (the question is kept here, because
// a lesson's quiz can be replaced by a new one). q: {q, choices, answer, why}.
export async function schedule({ skill, lessonId, exId, title, kind = "code", q = null }) {
  const id = `${skill}|${lessonId}|${exId}`, items = all();
  if (items[id]) return false;
  items[id] = { id, skill, lessonId, exId, title, kind, ...(q ? { q: { q: q.q, choices: q.choices || [], answer: q.answer, why: q.why || "" } } : {}), step: 0, due: addDays(GAPS[0]), added: today() };
  await state.set("reviews", items);
  return true;
}
// A short stable id for a question's text.
export function qid(text) { let h = 0; for (const c of String(text)) h = (h * 31 + c.charCodeAt(0)) | 0; return `q${(h >>> 0).toString(36)}`; }
// Was the picked choice right? (case and spaces do not matter; a number means the choice at that place)
export function isRight(q, picked) {
  const val = typeof picked === "number" ? q.choices[picked] : picked;
  const ans = typeof q.answer === "number" ? q.choices[q.answer] : q.answer;
  return String(val ?? "").trim().toLowerCase() === String(ans ?? "").trim().toLowerCase();
}
export function next(item, remembered, from = new Date()) {
  const step = remembered ? Math.min(GAPS.length - 1, item.step + 1) : 0;
  return { ...item, step, due: addDays(remembered ? GAPS[step] : 1, from), last: from.toISOString().slice(0, 10), streak: remembered ? (item.streak || 0) + 1 : 0 };
}
export async function answer(id, remembered) { const items = all(); if (!items[id]) return; items[id] = next(items[id], remembered); await state.set("reviews", items); }
export const due = (items = all(), on = today()) => Object.values(items).filter((x) => x.due <= on).sort((a, b) => a.due.localeCompare(b.due));
