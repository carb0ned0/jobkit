// Questions before building a course or searching for resources. The AI writes questions that fit the
// skill (with a few quick knowledge checks); without AI a good default set is used. Answers are saved per
// skill (learning.intake[skill]) and passed to the course, lesson and resource prompts.
import * as state from "../state.js";
import { normalizeUser } from "../core/learn.js";

export const COURSE_DEFAULTS = [
  { id: "goal", text: "What is your main goal with this skill?", kind: "choice", options: ["Get a job that uses it", "Pass interviews", "Build a project of my own", "Use it in my current work", "Just curious"] },
  { id: "known", text: "How much do you know already?", kind: "choice", options: ["Nothing yet", "A little (tried a tutorial)", "Some (used it a few times)", "A lot (use it often)"] },
  { id: "hours", text: "How many hours a week can you give it?", kind: "choice", options: ["1 to 2", "3 to 5", "6 to 10", "More than 10"] },
  { id: "formats", text: "How do you like to learn? (pick any)", kind: "multi", options: ["Reading", "Videos", "Hands-on practice", "Projects", "Short quizzes"] },
  { id: "project", text: "Is there something you would like to build or do with it?", kind: "text", options: [] },
];
export const RESOURCE_DEFAULTS = [
  { id: "formats", text: "Which formats do you want?", kind: "multi", options: ["Official docs", "Video courses", "Books", "Interactive practice", "Articles", "Papers"] },
  { id: "cost", text: "Free only, or paid allowed?", kind: "choice", options: ["Free only", "Paid is fine if it is very good"] },
  { id: "depth", text: "How deep?", kind: "choice", options: ["A quick overview", "Solid working knowledge", "Expert depth"] },
  { id: "next", text: "What do you want to learn next in this skill? (optional)", kind: "text", options: [] },
];

export const saved = (skillId, kind = "course") => normalizeUser(state.get("learning")).intake?.[skillId]?.[kind] || null;
export async function save(skillId, kind, questions, answers) {
  const u = normalizeUser(state.get("learning"));
  const checks = questions.filter((q) => q.kind === "check");
  const right = checks.filter((q) => String(answers[q.id] || "").trim() === String(q.answer || "").trim()).length;
  u.intake = { ...(u.intake || {}), [skillId]: { ...(u.intake?.[skillId] || {}), [kind]: { at: new Date().toISOString(), questions: questions.map(({ id, text, kind: k, options }) => ({ id, text, kind: k, options })), answers, check: checks.length ? { right, of: checks.length } : null } } };
  await state.set("learning", u);
  return u.intake[skillId][kind];
}
// The answers as short lines for a prompt.
export function summary(skillId, kind = "course") {
  const s = saved(skillId, kind);
  if (!s) return "";
  const lines = s.questions.filter((q) => q.kind !== "check").map((q) => { const a = s.answers[q.id]; const v = Array.isArray(a) ? a.join(", ") : a; return v ? `- ${q.text} ${v}` : ""; }).filter(Boolean);
  if (s.check) lines.push(`- Quick knowledge check: ${s.check.right} of ${s.check.of} right`);
  return lines.join("\n");
}
// Read answers from a submitted form (FormData object + the questions).
export function readForm(form, questions, root) {
  const out = {};
  for (const q of questions) {
    if (q.kind === "multi") out[q.id] = [...root.querySelectorAll(`input[name="iq-${q.id}"]:checked`)].map((x) => x.value);
    else out[q.id] = String(form[`iq-${q.id}`] || "").trim();
  }
  return out;
}
