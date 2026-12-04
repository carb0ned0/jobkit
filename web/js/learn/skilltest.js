// Skill tests: a short placement test per skill. The AI writes 8 to 12 questions across the stages; Python and
// SQL questions are real code that runs in the page. Your level becomes the highest stage you pass (70%+).
import * as state from "../state.js";
import { normalizeUser } from "../core/learn.js";
import * as features from "../ai/features.js";
import * as practice from "./practice.js";
import { matchChoice } from "./course.js";

export const PASS = 0.7;

// o (optional, from the course builder): code (false = no code questions), style, task.
export async function make(skill, lang, o = {}) {
  const qs = await features.placementTest(skill, lang, o);
  return normalize(qs, lang);
}
// Up to 12 questions in the test's shape. A choice question needs 2+ choices and an answer that is one of them
// (it could never be answered otherwise); a code question needs checks.
export function normalize(qs, lang) {
  return (Array.isArray(qs) ? qs : []).filter((q) => q && q.q).map((q) => {
    const kind = q.kind === "code" && lang !== "text" ? "code" : q.kind === "short" ? "short" : "choice";
    const choices = (Array.isArray(q.choices) ? q.choices : []).map(String).slice(0, 6);
    return { level: Math.max(1, Math.min(5, Number(q.level) || 1)), kind, q: String(q.q), choices, answer: kind === "choice" ? matchChoice(choices, q.answer) : String(q.answer ?? ""), starter: String(q.starter || ""), tests: practice.parseTests(q.tests || []), solution: String(q.solution || "") };
  }).filter((q) => (q.kind === "choice" ? q.choices.length >= 2 && q.answer != null : q.kind === "code" ? q.tests.length > 0 : true))
    .slice(0, 12).map((q, i) => ({ id: `q${i + 1}`, ...q }));
}

// Check one answer. Choice: exact match. Code: run the checks. Short: the AI grades it.
export async function check(skill, q, answer) {
  if (q.kind === "choice") return { ok: String(answer).trim().toLowerCase() === q.answer.trim().toLowerCase(), feedback: "" };
  if (q.kind === "code") { const r = await practice.run(String(answer || ""), q.tests); const s = practice.summary(r); return { ok: s.ok, feedback: s.text }; }
  const g = await features.grade(skill, { title: q.q.slice(0, 40), task: q.q, answer: q.answer, kind: "short" }, answer);
  return { ok: !!g.correct, feedback: g.feedback || "" };
}

// Highest stage where you got at least 70% (and every stage below it too).
export function levelFrom(questions, results) {
  let level = 0;
  for (let lv = 1; lv <= 5; lv++) {
    const at = questions.filter((q) => q.level === lv);
    if (!at.length) continue;
    const ok = at.filter((q) => results[q.id]?.ok).length / at.length;
    if (ok >= PASS) level = lv; else break;
  }
  return level;
}

export async function saveResult(skillId, questions, results) {
  const u = normalizeUser(state.get("learning"));
  const level = levelFrom(questions, results);
  const score = Math.round((100 * questions.filter((q) => results[q.id]?.ok).length) / Math.max(1, questions.length));
  u.tests = { ...(u.tests || {}), [skillId]: [{ at: new Date().toISOString(), level, score, n: questions.length }, ...(u.tests?.[skillId] || [])].slice(0, 10) };
  u.levels = { ...(u.levels || {}), [skillId]: level };
  await state.set("learning", u);
  return { level, score };
}
