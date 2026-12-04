// The course model, the same for every skill so every learner gets the same quality:
//   Course → Units (one per stage, from zero to advanced) → Lessons (4 to 8 per unit) + a unit test + a Prove-it project.
//   Each unit: objectives ("You can …") and 3 pre-check questions (all right = you may skip ahead).
//   Each lesson: explanation, key ideas, worked example, partly worked example, practice, recall quiz, summary,
//   sources it was built from, what comes next. A unit unlocks when the one before is mastered: its unit test
//   passed (80%, or the pass mark chosen in the course builder), its pre-check passed, or you unlock it yourself.
// Optional parts the course builder adds (always read with ?. so older courses work unchanged):
//   c.settings {pass, language}  c.placement {questions, at}  c.final_exam {questions, results, at, passed, score}
//   c.notes {cheatsheet, glossary, at}  c.interview {questions, at}  c.build (the last build)  u.prove_it.guide
// Courses are saved in the browser under the key "courses", one per skill.
import * as state from "../state.js";

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "x";
export const all = () => state.get("courses") || {};
export const get = (skillId) => migrate(all()[skillId] || null);
export async function save(skillId, course) { await state.set("courses", { ...all(), [skillId]: course }); return course; }
export async function remove(skillId) { const c = { ...all() }; delete c[skillId]; await state.set("courses", c); }

// Give every unit and lesson a stable id, clamp numbers, drop empty parts.
// shape (optional, from the course builder): {maxLessons} = the most lessons a unit may have.
export function normalize(units, by = "catalog", shape = {}) {
  const seen = new Set();
  const maxLessons = Math.max(1, Math.min(10, Number(shape.maxLessons) || 10));
  const out = (units || []).filter((u) => u && Array.isArray(u.lessons) && u.lessons.length).map((u, ui) => {
    const stage = Math.max(0, Math.min(4, Number(u.stage) || 0));
    const unitId = `u${ui + 1}`;
    return {
      id: unitId, stage, title: String(u.title || `Unit ${ui + 1}`).trim(), goal: String(u.goal || "").trim(),
      lessons: u.lessons.filter((l) => l && l.title).slice(0, maxLessons).map((l, li) => {
        let id = `${unitId}-${slug(l.title)}`;
        while (seen.has(id)) id += `-${li}`;
        seen.add(id);
        return { id, title: String(l.title).trim(), goal: String(l.goal || "").trim(), minutes: Math.max(5, Math.min(600, Number(l.minutes) || 30)), practice: l.practice === "quiz" ? "quiz" : "code", resources: (l.resources || []).filter((r) => r && (r.title || r.url)).slice(0, 5).map((r) => ({ id: r.id || "", title: String(r.title || r.url), url: /^https?:\/\//.test(r.url || "") ? r.url : "", why: String(r.why || "") })), review_of: (Array.isArray(l.review_of) ? l.review_of : []).map(String).slice(0, 3), done: false, content: null, exercises: null, results: {} };
      }),
      prove_it: { task: String(u.prove_it?.task || "Build something small that uses what you learned.").trim(), rubric: (u.prove_it?.rubric || []).map(String).slice(0, 6) },
      proof: null,
      objectives: (u.objectives || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 6),
      precheck: cleanPrecheck(u.precheck),
      unit_test: null, unlocked: false, precheck_result: null,
    };
  });
  return { version: 3, by, built: new Date().toISOString(), units: out };
}
// The choice an answer means: the same text, else the same ignoring case and spaces, else a letter (A to F) or a
// number (1 to 6) for its place in the list. null when it matches none (such a question could never be answered).
export function matchChoice(choices, answer) {
  const list = (Array.isArray(choices) ? choices : []).map(String), a = String(answer ?? "").trim();
  if (!a || !list.length) return null;
  const same = list.find((c) => c === a) ?? list.find((c) => c.trim().toLowerCase() === a.toLowerCase());
  if (same != null) return same;
  const m = /^(?:\(?([a-f])\)?|([1-6]))[.):]?$/i.exec(a);
  const i = m ? (m[1] ? m[1].toLowerCase().charCodeAt(0) - 97 : Number(m[2]) - 1) : -1;
  return i >= 0 && i < list.length ? list[i] : null;
}
// Pre-check questions: keep up to 4 that have a question, 2+ choices and an answer that is one of the choices.
export function cleanPrecheck(list) {
  return (Array.isArray(list) ? list : []).filter((q) => q?.q && Array.isArray(q.choices) && q.choices.length >= 2 && matchChoice(q.choices, q.answer) != null)
    .slice(0, 4).map((q, i) => ({ id: `p${i + 1}`, q: String(q.q), choices: q.choices.map(String), answer: matchChoice(q.choices, q.answer) }));
}

// Older saved courses: add the new fields so every page can rely on them.
export function migrate(c) {
  if (!c || c.version >= 3) return c;
  for (const u of c.units || []) Object.assign(u, { objectives: u.objectives || [], precheck: u.precheck || [], unit_test: u.unit_test || null, unlocked: u.unlocked ?? true, precheck_result: u.precheck_result || null });
  c.version = 3;
  return c;
}
export const MASTERY = 0.8;
// The pass mark for this course's unit tests and final exam (chosen in the course builder; 80% if not set).
export const passMark = (c) => { const p = Number(c?.settings?.pass); return p >= 0.5 && p <= 1 ? p : MASTERY; };
export const mastered = (u) => !!(u.unit_test?.passed || u.precheck_result?.passed || u.proof?.passed);
// Is unit `ui` open? The first unit always is; the others open when the one before is mastered, or by hand.
export function unitState(c, ui) {
  const u = c.units[ui];
  const open = ui === 0 || u.unlocked || mastered(c.units[ui - 1]) || u.lessons.some((l) => l.done);
  return { open, mastered: mastered(u), lessonsDone: u.lessons.filter((l) => l.done).length };
}
// Score a set of choice/code answers against a pass mark.
export function score(questions, results, pass = MASTERY) {
  const right = questions.filter((q) => results[q.id]?.ok).length;
  return { right, of: questions.length, pct: questions.length ? Math.round((100 * right) / questions.length) : 0, passed: questions.length > 0 && right / questions.length >= pass };
}

export function lessons(course) { return (course?.units || []).flatMap((u) => u.lessons.map((l) => ({ unit: u, lesson: l }))); }
export function find(course, lessonId) { return lessons(course).find((x) => x.lesson.id === lessonId) || null; }
export function progress(course) {
  const ls = lessons(course), done = ls.filter((x) => x.lesson.done).length;
  const proofs = (course?.units || []).filter((u) => u.proof?.passed).length;
  return { done, total: ls.length, pct: ls.length ? Math.round((100 * done) / ls.length) : 0, proofs, units: (course?.units || []).length };
}
export function next(course) { return lessons(course).find((x) => !x.lesson.done) || null; }
// Exercises passed in one lesson, for the "X of N" counter.
export function practiceScore(lesson) {
  const ex = lesson.exercises || [];
  return { passed: ex.filter((e) => lesson.results?.[e.id]?.ok).length, total: ex.length };
}
// How far one lesson is (0 to 100): done = 100; otherwise its quiz (35), practice (45) and check-yourself list (20).
export function lessonProgress(l) {
  if (l.done) return 100;
  const share = (got, of) => (of ? got / of : 0);
  const quiz = share((l.content?.quiz || []).filter((_, i) => l.quiz_results?.[i]?.ok).length, (l.content?.quiz || []).length);
  const ps = practiceScore(l), checks = share(Object.values(l.selfcheck || {}).filter(Boolean).length, (l.content?.check_yourself || []).length);
  return Math.min(95, Math.round(100 * (0.35 * quiz + 0.45 * share(ps.passed, ps.total) + 0.2 * checks)));
}
// Which language the practice should use for a skill.
export function practiceLang(skillId) {
  // Your own skills (from the skill analysis, ids start with "my-") get written practice unless they are about code.
  if (String(skillId).startsWith("my-")) { const w = String(skillId).split("-"); return w.some((x) => ["sql", "mysql", "postgresql"].includes(x)) ? "sql" : w.some((x) => ["python", "pandas", "numpy", "django", "flask"].includes(x)) ? "python" : "text"; }
  if (/sql|database/.test(skillId)) return "sql";
  if (/python|dsa|algorithm|data-structures|ml|machine|deep|llm|rag|agents|eval|signal|speech|statistics|math|vision|testing/.test(skillId)) return "python";
  return "text";
}
