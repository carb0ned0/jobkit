// The course builder: make a whole course, or several, in one go, with options for what to build.
//   PARTS    what can be built: the outline (units, goals, lesson titles, pre-checks, projects), every lesson,
//            practice sets, pre-checks, unit tests, the placement test, the final exam, project guides, a cheat
//            sheet with glossary, and interview questions
//   PRESETS  quick choices: everything, just the outline, modules and lessons, practice sets, test sets
//   plan     the ordered parts still to build for one course
//   run      builds a queue of courses one after another, 1 to 3 parts of a course at the same time
// Each part is saved as soon as it is written, so stopping loses nothing; building again only makes what is
// still missing. No page code here: pages follow a build through subscribe() and current().
import * as course from "./course.js";
import * as make from "./lesson-make.js";
import * as skilltest from "./skilltest.js";
import * as intake from "./intake.js";
import * as extra from "./sources-extra.js";
import * as features from "../ai/features.js";
import * as agent from "../ai/agent.js";
import * as activity from "../ai/activity.js";
import * as ai from "../ai/providers.js";
import * as state from "../state.js";
import { normalizeUser, STAGES } from "../core/learn.js";
import { CATALOG } from "../core/market.js";

// ------------------------------------------------------------ what can be built
export const PARTS = [
  { id: "outline", kind: "outline", label: "Course outline", group: "Structure", about: "Units (modules) from your level to your goal, each with goals, a pre-check, lesson titles and a project." },
  { id: "lessons", kind: "lesson", label: "Lessons", group: "Structure", about: "Every lesson written in full: explanation, worked example, your turn, quiz and summary." },
  { id: "exercises", kind: "exercises", label: "Practice sets", group: "Practice", about: "Exercises for every lesson. Code exercises are kept only when their own solution passes the checks." },
  { id: "projects", kind: "project", label: "Project guides", group: "Practice", about: "A step-by-step guide for each unit's Prove-it project." },
  { id: "prechecks", kind: "precheck", label: "Pre-checks", group: "Tests", about: "3 quick questions per unit: get them all right and skip ahead." },
  { id: "unit_tests", kind: "unit_test", label: "Unit tests", group: "Tests", about: "A test at the end of every unit. Passing it opens the next unit." },
  { id: "placement", kind: "placement", label: "Placement test", group: "Tests", about: "About 10 questions that find your level, saved so you can take it any time." },
  { id: "final_exam", kind: "final_exam", label: "Final exam", group: "Tests", about: "One exam over the whole course that shows which units to review." },
  { id: "notes", kind: "notes", label: "Cheat sheet and glossary", group: "Extras", about: "A one-page summary and the key terms, to look things up later." },
  { id: "interview", kind: "interview", label: "Interview questions", group: "Extras", about: "Questions an interviewer would ask about this skill, with model answers." },
];
export const PART_IDS = PARTS.map((p) => p.id);
const KIND_OF = Object.fromEntries(PARTS.map((p) => [p.id, p.kind]));
export const normalizeParts = (parts) => { const set = new Set(Array.isArray(parts) ? parts : []); return PART_IDS.filter((p) => set.has(p)); };

export const PRESETS = [
  { id: "everything", label: "Everything", about: "The whole course, start to end: outline, lessons, practice, every test, project guides, notes and interview questions.", parts: PART_IDS },
  { id: "outline", label: "Just the outline", about: "Units, goals and lesson titles. Lessons are written when you open them.", parts: ["outline"] },
  { id: "modules", label: "Modules and lessons", about: "The outline and every lesson written in full.", parts: ["outline", "lessons"] },
  { id: "practice", label: "Practice sets", about: "Exercises for every lesson, and a guide for every project.", parts: ["exercises", "projects"] },
  { id: "tests", label: "Test sets", about: "Pre-checks, unit tests, the placement test and the final exam.", parts: ["prechecks", "unit_tests", "placement", "final_exam"] },
  { id: "custom", label: "Choose parts", about: "Pick exactly the parts you want.", parts: null },
];
// Which preset a list of parts matches ("custom" when none does).
export function presetOf(parts) {
  const key = normalizeParts(parts).filter((p) => p !== "outline").join(",");
  return PRESETS.find((p) => p.parts && p.parts.filter((x) => x !== "outline").join(",") === key && (p.id !== "outline" || !key))?.id || "custom";
}

// ------------------------------------------------------------ options (the page draws its form from this table)
export const OPTION_GROUPS = [
  { id: "level", label: "Level and length", items: [
    { key: "start", label: "Start", values: [["level", "At my level"], ["zero", "From zero"], ["stage", "At a stage I choose"]] },
    { key: "stage", label: "Stage to start at", values: STAGES.map((s, i) => [i, s]), when: (o) => o.start === "stage" },
    { key: "finish", label: "Finish at", values: [["job", "Job-ready"], ["advanced", "Advanced"]] },
  ] },
  { id: "lessons", label: "Lessons", items: [
    { key: "lessons", label: "Lessons per unit", values: [["fewer", "Fewer (3 to 4)"], ["standard", "Standard (4 to 6)"], ["more", "More (6 to 8)"]] },
    { key: "minutes", label: "Lesson length", values: [[15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "60 min"]] },
    { key: "depth", label: "Explanations", values: [["short", "Short"], ["standard", "Standard"], ["deep", "Deep"]] },
    { key: "quiz", label: "Recall questions per lesson", values: [[3, "3"], [5, "5"], [8, "8"]] },
    { key: "review", label: "Mix in short reviews of earlier lessons", check: true },
  ] },
  { id: "practice", label: "Practice", items: [
    { key: "exercises", label: "Exercises per lesson", values: [[4, "4"], [6, "6"], [8, "8"], [10, "10"], [12, "12"]] },
    { key: "lang", label: "Kind of practice", values: [["auto", "Best fit"], ["python", "Python code"], ["sql", "SQL"], ["text", "Written answers"]] },
    { key: "difficulty", label: "Difficulty", values: [["gentle", "Gentle"], ["balanced", "Balanced"], ["challenging", "Challenging"]] },
  ] },
  { id: "tests", label: "Tests", items: [
    { key: "test_n", label: "Questions per unit test", values: [[6, "6"], [10, "10"], [15, "15"]] },
    { key: "exam_n", label: "Final exam questions", values: [[15, "15"], [20, "20"], [30, "30"]] },
    { key: "pass", label: "Pass mark", values: [[0.7, "70%"], [0.8, "80%"], [0.9, "90%"]] },
    { key: "interview_n", label: "Interview questions", values: [[6, "6"], [10, "10"], [15, "15"]] },
    { key: "code", label: "Code questions in tests (Python and SQL courses)", check: true },
  ] },
  { id: "sources", label: "Sources", items: [
    { key: "read", label: "Read each lesson's resources first (better lessons, a little slower)", check: true },
    { key: "collect", label: "Collect public resources first when a skill has few", check: true },
    { key: "search", label: "Let the AI search the web (only if your AI can)", check: true },
  ] },
  { id: "style", label: "Language and examples", items: [
    { key: "language", label: "Course language", text: 40, placeholder: "English" },
    { key: "examples", label: "Take examples from", text: 120, placeholder: "Your target jobs" },
  ] },
  { id: "how", label: "How to build", items: [
    { key: "order", label: "Order", values: [["unit", "Unit by unit (start unit 1 while the rest builds)"], ["part", "Part by part"]] },
    { key: "workers", label: "Parts at the same time", values: [[1, "1"], [2, "2"], [3, "3"]], about: "More is faster but reaches your AI's limits sooner. Copy and paste always writes one at a time; AI tools on this computer start at one." },
    { key: "onFail", label: "If a part fails", values: [["skip", "Skip it and go on"], ["stop", "Stop the build"]] },
    { key: "redo", label: "Write the chosen parts again, even the ones already written", check: true },
    { key: "awake", label: "Keep the screen on while building", check: true },
    { key: "notify", label: "Notify me when it is done", check: true },
  ] },
];
export const DEFAULTS = {
  start: "level", stage: 0, finish: "job", lessons: "standard", minutes: 30, depth: "standard", quiz: 5, review: true,
  exercises: 8, lang: "auto", difficulty: "balanced", test_n: 10, exam_n: 20, pass: 0.8, interview_n: 10, code: true,
  read: true, collect: true, search: true, language: "English", examples: "",
  order: "unit", workers: 2, onFail: "skip", redo: false, redoOutline: false, awake: true, notify: false,
};
const ITEMS = OPTION_GROUPS.flatMap((g) => g.items);
const yes = (v) => v === true || v === "on" || v === "true" || v === 1 || v === "1";
// Every option clamped to an allowed value; anything missing or unknown falls back to DEFAULTS.
export function normalizeOptions(o = {}) {
  const out = { ...DEFAULTS };
  for (const it of ITEMS) {
    const v = o?.[it.key];
    if (v === undefined || v === null) continue;
    if (it.check) out[it.key] = yes(v);
    else if (it.text) out[it.key] = String(v).replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, it.text);
    else {
      const allowed = it.values.map(([x]) => x);
      if (typeof allowed[0] === "number") { const n = Number(v); if (v !== "" && Number.isFinite(n)) out[it.key] = allowed.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a)); }
      else if (allowed.includes(String(v))) out[it.key] = String(v);
    }
  }
  out.redoOutline = yes(o?.redoOutline);
  if (!out.language) out.language = DEFAULTS.language;
  return out;
}
// [fewest, most] lessons per unit asked of the AI, and the most kept.
const LESSONS = { fewer: [3, 4, 5], standard: [4, 6, 7], more: [6, 8, 10] };
// The stages the course covers, from the options and the learner's level (data = the skill page data).
export function stageRange(data, o) {
  const levels = (data?.stages || []).map((s) => Number(s.level)).filter(Number.isFinite);
  const first = levels.length ? Math.min(...levels) : 0, last = levels.length ? Math.max(...levels) : 4;
  const to = o.finish === "advanced" ? last : Math.max(first, Math.min(3, last));
  const want = o.start === "zero" ? first : o.start === "stage" ? Number(o.stage) || 0 : Number(data?.level) || 0;
  return { from: Math.max(first, Math.min(want, to)), to };
}
const targetsText = () => (normalizeUser(state.get("learning")).targets || []).map((t) => (CATALOG.roles || []).find((r) => r.id === t)?.name).filter(Boolean).join(", ");
// The style every prompt of a build gets (language, difficulty, examples, depth, quiz size).
export const styleOf = (o) => ({ language: o.language, difficulty: o.difficulty, examples: o.examples || targetsText(), depth: o.depth, quiz: o.quiz });
// The options for writing one part from a course's own page: that course's last build, else your last choices
// in the builder. The language is the course's own (older courses: English).
export const optionsFor = (c) => normalizeOptions(withLocalDefault({ ...(lastChoice().opts || {}), ...(c?.build?.opts || {}), language: c?.settings?.language || c?.build?.opts?.language || "English", redo: false, redoOutline: false }));
// An AI tool on this computer (Claude Code, Gemini CLI, Codex) answers best one part at a time, unless you chose more.
export const withLocalDefault = (o = {}) => (o.workers == null && ai.store?.().active === "local" ? { ...o, workers: 1 } : o);

// ------------------------------------------------------------ what exists, what is missing
const hasLesson = (l) => !!String(l?.content?.explain || "").trim();
const HAVE = {
  lesson: (c, u, l) => hasLesson(l),
  exercises: (c, u, l) => !!l?.exercises?.length,
  precheck: (c, u) => !!u?.precheck?.length,
  unit_test: (c, u) => !!u?.unit_test?.questions?.length,
  project: (c, u) => !!u?.prove_it?.guide?.steps?.length,
  placement: (c) => !!c?.placement?.questions?.length,
  final_exam: (c) => !!c?.final_exam?.questions?.length,
  notes: (c) => !!(c?.notes?.cheatsheet || c?.notes?.glossary?.length),
  interview: (c) => !!c?.interview?.questions?.length,
};
// What exists for each part: {lessons: {have, of}, …}.
export function status(c) {
  const ls = c ? course.lessons(c) : [], units = c?.units || [], one = (k) => ({ have: HAVE[k](c) ? 1 : 0, of: 1 });
  const count = (list, f) => list.filter(f).length;
  return {
    outline: { have: c ? 1 : 0, of: 1 },
    lessons: { have: count(ls, (x) => hasLesson(x.lesson)), of: ls.length },
    exercises: { have: count(ls, (x) => x.lesson.exercises?.length), of: ls.length },
    projects: { have: count(units, (u) => HAVE.project(c, u)), of: units.length },
    prechecks: { have: count(units, (u) => HAVE.precheck(c, u)), of: units.length },
    unit_tests: { have: count(units, (u) => HAVE.unit_test(c, u)), of: units.length },
    placement: one("placement"), final_exam: one("final_exam"), notes: one("notes"), interview: one("interview"),
  };
}
// Every part of a course is written (all of PARTS).
export const complete = (c) => !!c && Object.values(status(c)).every((s) => s.have >= s.of);

const NAMES = { outline: "Course outline", lesson: "Lesson", exercises: "Practice", precheck: "Pre-check", unit_test: "Unit test", project: "Project guide", placement: "Placement test", final_exam: "Final exam", notes: "Cheat sheet and glossary", interview: "Interview questions" };
export const label = (item) => (item.title ? `${NAMES[item.kind]}: ${item.title}` : NAMES[item.kind]);
const RANK = ["outline", "lesson", "exercises", "precheck", "unit_test", "project", "placement", "final_exam", "notes", "interview"];

// The parts still to build for one course, in order: [{kind, key, title, unit, lesson, ui, li, had}].
// Without a course (or when the outline is to be designed again) the plan is the outline alone: the rest is
// planned once the outline exists. done: keys this build already wrote (skipped even with "write again").
export function plan(c, parts, opts = {}, done = new Set()) {
  const o = normalizeOptions(opts), want = new Set(normalizeParts(parts).map((p) => KIND_OF[p]));
  if (!c || (want.has("outline") && o.redoOutline && !done.has("outline"))) return done.has("outline") && c ? [] : [{ kind: "outline", key: "outline", title: "", had: !!c }];
  const out = [];
  const add = (kind, key, title, had, extra = {}) => { if (want.has(kind) && (o.redo || !had) && !done.has(key)) out.push({ kind, key, title, had, ...extra }); };
  c.units.forEach((u, ui) => {
    add("precheck", `precheck:${u.id}`, u.title, HAVE.precheck(c, u), { unit: u.id, ui });
    u.lessons.forEach((l, li) => {
      add("lesson", `lesson:${l.id}`, l.title, HAVE.lesson(c, u, l), { unit: u.id, lesson: l.id, ui, li });
      add("exercises", `exercises:${l.id}`, l.title, HAVE.exercises(c, u, l), { unit: u.id, lesson: l.id, ui, li });
    });
    add("unit_test", `unit_test:${u.id}`, u.title, HAVE.unit_test(c, u), { unit: u.id, ui });
    add("project", `project:${u.id}`, u.title, HAVE.project(c, u), { unit: u.id, ui });
  });
  for (const k of ["placement", "final_exam", "notes", "interview"]) add(k, k, "", HAVE[k](c));
  if (o.order === "part") out.sort((a, b) => RANK.indexOf(a.kind) - RANK.indexOf(b.kind)); // stable: units stay in order
  return out;
}

// What a build will roughly take: AI calls (for the cost check) and minutes. Before the outline exists the
// counts are guessed from the stage range and the lessons per unit.
export function estimate(c, parts, opts = {}, data = null) {
  const o = normalizeOptions(opts), want = new Set(normalizeParts(parts)), items = plan(c, parts, o), counts = {};
  for (const it of items) counts[it.kind] = (counts[it.kind] || 0) + 1;
  let guess = false;
  if (items[0]?.kind === "outline") {
    guess = true;
    const { from, to } = stageRange(data, o), units = to - from + 1, [few, many] = LESSONS[o.lessons], lessons = Math.round((units * (few + many)) / 2);
    const n = { lessons, exercises: lessons, projects: units, unit_tests: units, placement: 1, final_exam: 1, notes: 1, interview: 1 };
    for (const [p, k] of Object.entries(n)) if (want.has(p)) counts[KIND_OF[p]] = k;
    if (c && want.has("placement") && HAVE.placement(c) && !o.redo) delete counts.placement; // a redesign keeps the placement test
  }
  const light = counts.precheck || 0, calls = Object.values(counts).reduce((a, b) => a + b, 0);
  return { counts, calls, guess, parts: [{ calls: calls - light, tier: "heavy" }, { calls: light, tier: "light" }].filter((p) => p.calls), minutes: minutesFor(calls, o) };
}
// Rough minutes [low, high]: a long AI answer takes about 25 to 80 seconds; parts at the same time overlap.
export function minutesFor(calls, o) {
  if (!calls) return [0, 0];
  if (ai.store?.().active === "demo") return [1, Math.max(1, Math.ceil((calls * 0.8) / 60))];
  const together = 1 + (Math.min(3, o.workers) - 1) * 0.8;
  return [Math.max(1, Math.round((calls * 25) / 60 / together)), Math.max(2, Math.round((calls * 80) / 60 / together))];
}

// ------------------------------------------------------------ making each part
// Collect public resources (encyclopedia, Q&A, papers, articles) for a skill with few vetted ones, so the
// outline and the lessons have real sources to read and cite.
export async function collectResources(skill, vetted = []) {
  const known = new Set(vetted.map((r) => r.url)), all = [];
  // a short query (no brackets), plus the key terms in brackets: "Support metrics (CSAT, FCR)" → "Support metrics", "CSAT"
  const base = String(skill.discover || skill.name).replace(/\(.*?\)/g, " ").replace(/\s+/g, " ").trim();
  const terms = ((String(skill.name).match(/\(([^)]*)\)/) || [])[1] || "").split(/,|\/| and /).map((x) => x.trim()).filter((x) => x.length >= 2).slice(0, 2);
  for (const [src, q] of [["wikipedia", base], ...terms.map((t) => ["wikipedia", t]), ["stackoverflow", base], ["crossref", base], ["devto", base]]) {
    try { all.push(...(await extra.EXTRA[src].run(q)).map((x) => ({ ...x, src }))); } catch { /* that source did not answer */ }
  }
  return all.filter((x) => /^https?:\/\//.test(x.url) && !known.has(x.url)).slice(0, 12);
}

// Design a course outline with the AI (data = the skill page data). The caller saves it.
export async function designCourse(skill, data, opts = {}, { task = null } = {}) {
  const o = normalizeOptions(opts);
  const vetted = (data?.stages || []).flatMap((st) => (st.resources || []).filter((r) => r.health?.status !== "dead").slice(0, 6));
  let offer = vetted;
  if (o.collect && vetted.length < 3) {
    task?.step("This skill has few vetted resources: collecting public ones first");
    const found = await collectResources(skill, vetted);
    offer = [...vetted, ...found.map((x, i) => ({ id: `found-${i + 1}`, title: x.title, url: x.url, kind: x.kind || "article", cost: "free", by: x.src, level: 1, found: true }))];
  }
  const { from, to } = stageRange(data, o), [few, many, cap] = LESSONS[o.lessons];
  const units = await features.courseOutline({ ...skill, levels: data?.stages || [] }, data?.stages || [], offer, Number(data?.level) || 0, o.search && ai.canSearch(), intake.summary(skill.id, "course"), targetsText(),
    { from, to, lessons: [few, many], minutes: o.minutes, review: o.review, pass: o.pass, style: styleOf(o), task });
  const c = course.normalize(units, "ai", { maxLessons: cap });
  const known = new Map(offer.map((r) => [r.id, r]));
  for (const u of c.units) for (const l of u.lessons) l.resources = l.resources.map((r) => { const k = known.get(r.id); return k ? { ...r, url: k.url, title: k.title, vetted: !k.found } : r; });
  c.settings = { pass: o.pass, language: o.language };
  return c;
}

// The default makers, one per kind of part. Each gets {skill, data, c, unit, lesson, lang, o, task} and returns
// the new part (it never changes the course itself). Tests pass their own makers to run().
export const GEN = {
  outline: ({ skill, data, o, task }) => designCourse(skill, data, o, { task }),
  lesson: async ({ skill, unit, lesson, o, task }) => {
    const copy = { ...lesson };
    await make.writeContent(skill, unit, copy, { style: styleOf(o), task, read: o.read });
    return { content: copy.content, read_ok: copy.read_ok, read_note: copy.read_note };
  },
  exercises: async ({ skill, lesson, lang, o, task }) => (await make.makeExercises(skill, lesson, o.exercises, lang, { style: styleOf(o), task })).list,
  precheck: ({ skill, unit, o, task }) => features.precheck(skill, unit, { style: styleOf(o), task }),
  unit_test: async ({ skill, unit, lang, o, task }) => make.keepPassing(await features.unitTest(skill, unit, lang, { n: o.test_n, code: o.code, style: styleOf(o), task })),
  placement: async ({ skill, lang, o, task }) => make.keepPassing(await skilltest.make(skill, lang, { code: o.code, style: styleOf(o), task })),
  final_exam: async ({ skill, c, lang, o, task }) => make.keepPassing(await features.finalExam(skill, c, lang, { n: o.exam_n, code: o.code, style: styleOf(o), task })),
  project: ({ skill, unit, o, task }) => features.projectGuide(skill, unit, { style: styleOf(o), task }),
  notes: ({ skill, c, o, task }) => features.courseNotes(skill, c, { style: styleOf(o), task }),
  interview: ({ skill, c, o, task }) => features.interviewSet(skill, c, { n: o.interview_n, style: styleOf(o), task, goalJobs: targetsText() }),
};
// An empty answer is a failure, not a finished part.
const ENOUGH = {
  outline: (r) => !!r?.units?.some((u) => u.lessons?.length),
  lesson: (r) => String(r?.content?.explain || "").trim().length >= 40,
  exercises: (r) => r?.length >= 1,
  precheck: (r) => r?.length >= 1,
  unit_test: (r) => r?.length >= 3,
  placement: (r) => r?.length >= 4,
  final_exam: (r) => r?.length >= 5,
  project: (r) => r?.steps?.length >= 2,
  notes: (r) => String(r?.cheatsheet || "").trim().length >= 40 || r?.glossary?.length >= 3,
  interview: (r) => r?.questions?.length >= 2,
};
const EMPTY = {
  outline: "The outline came back without units.", lesson: "The lesson came back empty.",
  exercises: "No usable exercises came back (a code exercise is kept only when its own solution passes its checks).",
  precheck: "No usable pre-check questions came back.", unit_test: "Too few usable test questions came back.",
  placement: "Too few usable placement questions came back.", final_exam: "Too few usable exam questions came back.",
  project: "The project guide came back without steps.", notes: "The cheat sheet came back empty.", interview: "No interview questions came back.",
};
// Put a finished part into the course (read fresh after the AI answered, so parts written side by side never
// overwrite each other).
function apply(c, it, r) {
  const unit = it.unit ? c.units.find((u) => u.id === it.unit) : null, lesson = it.lesson ? unit?.lessons.find((l) => l.id === it.lesson) : null;
  const at = new Date().toISOString();
  if ((it.unit && !unit) || (it.lesson && !lesson)) return false;
  switch (it.kind) {
    case "lesson":
      Object.assign(lesson, { content: r.content, read_ok: r.read_ok ?? lesson.read_ok, read_note: r.read_note ?? lesson.read_note });
      if (it.had) { lesson.quiz_results = null; lesson.selfcheck = {}; } // answers to the old quiz no longer fit
      break;
    case "exercises": lesson.exercises = r.map((e, i) => ({ ...e, id: `ex${Date.now().toString(36)}${i}` })); lesson.results = {}; break;
    case "precheck": unit.precheck = r; unit.precheck_result = null; break;
    case "unit_test": unit.unit_test = { questions: r, results: {}, at, passed: unit.unit_test?.passed || false }; break;
    case "project": unit.prove_it = { ...(unit.prove_it || {}), guide: r }; break;
    case "placement": c.placement = { questions: r, at }; break;
    case "final_exam": c.final_exam = { questions: r, results: {}, at, passed: c.final_exam?.passed || false, score: null }; break;
    case "notes": c.notes = r; break;
    case "interview": c.interview = r; break;
    default: return false;
  }
  return true;
}

// ------------------------------------------------------------ running a build
let live = null; // the build running now, or the last one
const subs = new Set();
export const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
export const current = () => live;
export const running = () => !!live?.running;
export const isBuilding = (skillId) => !!live?.running && live.queue.some((q) => q.id === skillId && (q.state === "running" || q.state === "waiting"));
const emit = () => { for (const fn of subs) { try { fn(live); } catch { /* a page that is gone */ } } showTitle(); };
const newId = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
// The AI's answer will not come (not connected, data not shared, key refused, quota used up and the dialog
// cancelled): the build stops instead of failing every part one by one.
// "paused": you closed a copy-and-paste step; the build stops there and Continue goes on from that part.
const STOP_KINDS = new Set(["setup", "share", "limited", "invalid", "missing", "local", "paused"]);
const AGAIN_KINDS = new Set(["offline", "busy"]); // tried once more at the end of the course
const errorOf = (message, kind) => Object.assign(new Error(message), { kind });
// A terminal AI tool that ran out of time is like a busy service: try that part again, do not stop everything.
const tryAgain = (e) => AGAIN_KINDS.has(e.kind) || (e.kind === "local" && /took longer than/i.test(e.message || ""));
export const PAUSED_TEXT = "You closed the copy-and-paste step, so the build paused. Parts already pasted are kept; Continue goes on from there.";
// Why a build stopped, kept with the course and in learning.builder.last so the reason survives a reload.
//   {why, kind, provider, at}: plain words, the error's kind, the AI service's own words (if any), when.
const stopRecord = (why, e = null) => ({ why: String(why || "").slice(0, 400), kind: e?.kind || "", provider: String(e?.providerMessage || "").slice(0, 300), at: new Date().toISOString() });

// The last choices in the builder (preset, parts, options) and the courses still waiting, kept in learning.builder.
export const lastChoice = () => normalizeUser(state.get("learning")).builder || {};
export async function saveChoice(patch) { const u = normalizeUser(state.get("learning")); u.builder = { ...(u.builder || {}), ...patch }; await state.set("learning", u); }

// Stop the whole build (the part being written is dropped), or skip to the next course in the queue.
export function stop() { if (!live?.running) return; live.stopping = true; const q = live.queue[live.index]; if (q?.task) activity.stop(q.task); emit(); }
export function skip() { if (!live?.running) return; const q = live.queue[live.index]; if (!q?.task) return; q.skipped = true; activity.stop(q.task); emit(); }

// Build a queue of courses. jobs: [{skill: {id, name, …}, data: skill page data}]. parts: PART_IDS to build.
// resume: continue the last build of each course (parts it already wrote are not written again).
// gen: makers to use instead of GEN (tests). onFinish(live, summary) when everything has stopped.
export async function run(jobs, opts = {}, { parts = PART_IDS, resume = false, gen = {}, onFinish = null } = {}) {
  if (live?.running) throw new Error("A course is already being built. Wait for it to finish, or stop it first.");
  const want = normalizeParts(parts), o = normalizeOptions(opts), g = { ...GEN, ...gen };
  if (!jobs?.length) throw new Error("Choose at least one course to build.");
  if (!want.length) throw new Error("Choose at least one part to build.");
  if (ai.isPaste?.()) o.workers = 1; // copy and paste: one prompt at a time
  live = { id: newId(), running: true, stopping: false, parts: want, opts: o, started: Date.now(), finished: null, index: 0,
    queue: jobs.map((j) => ({ id: j.skill.id, name: j.skill.name, state: "waiting", done: 0, total: 0, failed: [], items: [], now: [], note: "" })) };
  emit();
  awake(o.awake);
  let crash = null;
  try {
    // "live" marks a build in progress: if the page closes before the end, the next visit says so
    await saveChoice({ queue: jobs.map((j) => j.skill.id), live: { id: live.id, started: new Date().toISOString(), names: jobs.map((j) => j.skill.name) } });
    for (const [i, job] of jobs.entries()) {
      if (live.stopping) break;
      live.index = i;
      await buildCourse(job, live.queue[i], want, o, g, resume);
      // a stopped course stays in the queue (to continue later); a built or skipped one leaves it
      await saveChoice({ queue: jobs.slice(live.queue[i].state === "stopped" ? i : i + 1).map((j) => j.skill.id) });
    }
  } catch (e) {
    crash = e;
    throw e;
  } finally {
    for (const q of live.queue) {
      if (q.state === "waiting") q.state = "not started";
      if (q.state === "running") { // something broke inside the build itself: never leave a course "building"
        q.state = "stopped"; q.note = `The build stopped because of an error inside JobKit: ${crash?.message || "unknown"}`; q.stop = stopRecord(q.note, crash);
        try { q.handle?.fail?.(errorOf(q.note, "other")); } catch { /* already ended */ }
      }
    }
    live.running = false; live.finished = Date.now();
    awake(false);
    const text = summary(live);
    if (o.notify) notify(text);
    await saveChoice({ live: null, last: report(live) }).catch(() => {});
    if (!live.stopping) await saveChoice({ queue: [] }).catch(() => {});
    emit();
    try { onFinish?.(live, text); } catch { /* the page is gone */ }
  }
  return live;
}

async function buildCourse(job, q, want, o, g, resume) {
  const { skill, data } = job, id = skill.id;
  const lang = o.lang === "auto" ? course.practiceLang(id) : o.lang;
  const task = agent.begin(`Build the course: ${skill.name}`, `course:${id}`);
  Object.assign(q, { task: task.id, handle: task, state: "running", started: Date.now() });
  let c = course.get(id);
  const prev = resume && c?.build?.id ? c.build : null;
  const done = new Set(prev?.done || []);
  const build = { id: prev?.id || newId(), parts: want, opts: o, started: prev?.started || new Date().toISOString(), finished: null, done: [...done], failed: [], total: 0 };
  const ctx = { skill, data, lang, o, task };
  const setItem = (it, st, error = "") => { const v = q.items.find((x) => x.key === it.key); if (v) Object.assign(v, { state: st, error }); };
  const view = (it) => ({ key: it.key, kind: it.kind, label: label(it), unit: it.unit || null, state: "waiting", error: "" });
  let stopWhy = "";

  // 1. The outline first: every other part hangs on it. A redesign replaces the course only once it worked.
  let items = plan(c, want, o, done);
  if (items[0]?.kind === "outline") {
    const it = items[0], guess = estimate(c, want, o, data);
    q.items = [view(it)]; q.total = guess.calls; setItem(it, "running"); q.now = [label(it)]; emit();
    task.step(c ? "Designing the course again (the old one stays until the new outline is ready)" : "Designing the course outline");
    try {
      const fresh = await g.outline(ctx);
      if (task.stopped) throw errorOf("Stopped.", "stopped");
      if (!ENOUGH.outline(fresh)) throw errorOf(EMPTY.outline, "empty");
      const old = course.get(id);
      if (old?.placement && !fresh.placement) fresh.placement = old.placement; // about the skill, not this outline
      done.add("outline");
      fresh.build = { ...build, done: [...done] };
      await course.save(id, fresh);
      c = fresh; setItem(it, "done"); q.done = 1;
      task.step(`Outline ready: ${c.units.length} units, ${course.lessons(c).length} lessons`);
    } catch (e) {
      setItem(it, task.stopped ? "waiting" : "failed", e.message);
      if (!task.stopped && e.kind !== "paused") q.failed.push({ key: it.key, label: label(it), error: e.message });
      q.now = [];
      const why = task.stopped ? "" : e.kind === "paused" ? PAUSED_TEXT : `Could not design the course: ${e.message}`;
      return endCourse(task, q, c, build, why, STOP_KINDS.has(e.kind), false, e);
    } finally { q.now = []; emit(); }
    items = plan(c, want, o, done);
  }
  const ref = c; // the course object being built: a removed or redesigned course is another object
  q.items = [...q.items.filter((x) => x.state === "done"), ...items.map(view)];
  q.total = q.items.length; build.total = q.total;
  emit();
  if (!items.length) { task.step("Nothing is missing: every chosen part is already written"); return endCourse(task, q, c, build, "", false, true); }

  // 2. The other parts, o.workers at a time. Each result goes into the course as read after the AI answered.
  const todo = [...items];
  let streak = 0, gone = false, stopErr = null;
  const worker = async () => {
    while (todo.length && !task.stopped && !stopWhy && !gone) {
      const it = todo.shift(), name = label(it);
      setItem(it, "running"); q.now.push(name); emit();
      task.step(`Writing ${name} (${q.done + q.failed.length + 1} of ${q.total})`);
      try {
        const c0 = course.get(id);
        if (c0 !== ref) throw errorOf("The course was removed or designed again while it was being built.", "gone");
        const unit = it.unit ? c0.units.find((u) => u.id === it.unit) : null, lesson = it.lesson ? unit?.lessons.find((l) => l.id === it.lesson) : null;
        // written meanwhile (you opened the lesson, or pressed its own button): keep that one, do not write it twice
        const meanwhile = () => !o.redo && HAVE[it.kind]?.(ref, unit, lesson);
        if (!meanwhile()) {
          const r = await g[it.kind]({ ...ctx, c: c0, unit, lesson });
          if (task.stopped) throw errorOf("Stopped.", "stopped");
          if (!ENOUGH[it.kind](r)) throw errorOf(EMPTY[it.kind], "empty");
          if (course.get(id) !== ref) throw errorOf("The course was removed or designed again while it was being built.", "gone");
          if (!meanwhile()) apply(ref, it, r);
        }
        done.add(it.key);
        ref.build = { ...build, done: [...done], failed: [...q.failed] };
        await course.save(id, ref);
        setItem(it, "done"); q.done++; streak = 0;
      } catch (e) {
        if (e.kind === "gone") { gone = true; stopWhy = e.message; stopErr = e; setItem(it, "waiting"); }
        else if (task.stopped || e.kind === "stopped") setItem(it, "waiting");
        else if (e.kind === "paused") { setItem(it, "waiting"); stopWhy = PAUSED_TEXT; stopErr = e; live.stopping = true; task.step(PAUSED_TEXT); }
        else if (tryAgain(e) && !it.again) { it.again = true; todo.push(it); setItem(it, "waiting"); task.step(`${name}: ${e.message} It is tried again at the end.`); }
        else {
          setItem(it, "failed", e.message); q.failed.push({ key: it.key, label: name, error: e.message, kind: e.kind || "", provider: String(e.providerMessage || "").slice(0, 300) }); streak++;
          task.step(`Could not write ${name}: ${e.message}`);
          if (STOP_KINDS.has(e.kind) && !tryAgain(e)) { stopWhy = e.message; stopErr = e; live.stopping = true; }
          else if (o.onFail === "stop") { stopWhy = `Stopped because a part failed: ${e.message}`; stopErr = e; }
          else if (streak >= 3) { stopWhy = `Stopped: 3 parts in a row could not be written. The last reason: ${e.message}`; stopErr = e; live.stopping = true; }
        }
      } finally { const i = q.now.indexOf(name); if (i >= 0) q.now.splice(i, 1); emit(); }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.workers, todo.length)) }, worker));
  if (o.onFail === "stop" && stopWhy && !gone) live.stopping = true;
  return endCourse(task, q, course.get(id) === ref ? ref : null, build, stopWhy, false, !todo.length && !task.stopped && !stopWhy, stopErr);
}

async function endCourse(task, q, c, build, why, fatal, finished = false, err = null) {
  if (fatal) live.stopping = true;
  if (task.stopped && !q.skipped) live.stopping = true; // "Stop" in the Activity panel stops the whole build
  const failed = q.failed.length;
  q.state = task.stopped ? (q.skipped ? "skipped" : "stopped") : why ? "stopped" : failed ? "partly built" : "built";
  q.note = why || (task.stopped ? (q.skipped ? "Skipped by you." : "Stopped by you.") : "");
  q.stop = q.state === "stopped" || q.state === "skipped" ? stopRecord(q.note, task.stopped ? { kind: "you" } : err) : null;
  q.finished = Date.now();
  if (c) { c.build = { ...build, done: [...(c.build?.id === build.id ? c.build.done : build.done)], failed: q.failed.slice(-20), stop: q.stop, finished: finished ? new Date().toISOString() : null }; await course.save(q.id, c).catch(() => {}); }
  if (task.stopped) task.fail(errorOf("Stopped.", "stopped"));
  else if (why) task.fail(errorOf(`${why} (${q.done} of ${q.total} parts built)`, "other"));
  else task.done(failed ? `Built ${q.done} of ${q.total} parts; ${failed} could not be written` : q.total ? `Built all ${q.total} parts` : "Nothing was missing");
  emit();
}

// One line about the whole build, for the toast and the notification: what was built, and for every course
// that stopped, why (in plain words).
export function summary(b = live) {
  if (!b) return "";
  const built = b.queue.filter((q) => q.state === "built" || q.state === "partly built"), failed = b.queue.reduce((n, q) => n + q.failed.length, 0);
  const names = built.map((q) => q.name);
  const stopped = b.queue.filter((q) => q.state === "stopped");
  const why = stopped.map((q) => (q.stop?.kind === "you" ? `${q.name} was stopped by you.` : `${q.name} stopped: ${q.note || "no reason was given."}`)).join(" ");
  if (!built.length) return why || (b.queue.some((q) => q.state === "skipped") ? "The course build was stopped." : "No course was built.");
  const done = `${names.length === 1 ? `Course built: ${names[0]}` : `${names.length} courses built: ${names.join(", ")}`}${failed ? ` (${failed} ${failed === 1 ? "part" : "parts"} could not be written; build again to retry them)` : ""}.`;
  return why ? `${done} ${why}` : done;
}
// What the last build did, saved so a reload, the course page and the build page can say why it stopped.
export function report(b = live) {
  if (!b) return null;
  return { id: b.id, finished: new Date(b.finished || Date.now()).toISOString(), summary: summary(b),
    queue: b.queue.map((q) => ({ id: q.id, name: q.name, state: q.state, note: q.note || "", stop: q.stop || null, done: q.done, total: q.total, failed: q.failed.slice(-20) })) };
}
// The saved report of the last build (or null), and a build the page was closed in the middle of.
export const lastReport = () => lastChoice().last || null;
export const cutOff = () => (!running() && lastChoice().live) || null;
// Why the last build of this course stopped, from the course itself or the last report: {why, kind, provider, at} or null.
export function stopOf(c, skillId = "") {
  if (c?.build?.stop && !c.build.finished) return c.build.stop;
  const q = lastReport()?.queue.find((x) => x.id === skillId);
  return q?.stop && q.state === "stopped" ? q.stop : null;
}
if (typeof addEventListener !== "undefined") addEventListener("beforeunload", (e) => { if (live?.running) { e.preventDefault(); e.returnValue = ""; } });

// ------------------------------------------------------------ while a build runs (browser only, all optional)
let lock = null;
async function awake(on) {
  try {
    if (typeof navigator === "undefined" || !navigator.wakeLock) return;
    if (on && !lock && document.visibilityState === "visible") { lock = await navigator.wakeLock.request("screen"); lock.addEventListener?.("release", () => { lock = null; }); }
    if (!on && lock) { const l = lock; lock = null; await l.release(); }
  } catch { lock = null; /* not allowed (battery saver, or the tab is hidden) */ }
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (live?.running && live.opts.awake && document.visibilityState === "visible") awake(true); });
function showTitle() {
  if (typeof document === "undefined") return;
  const base = document.title.replace(/^\(\d+\/\d+\) /, ""), q = live?.running ? live.queue[live.index] : null;
  const want = q?.total ? `(${q.done}/${q.total}) ${base}` : base;
  if (document.title !== want) document.title = want;
}
// Ask once (from a button press) before a build that should notify.
export async function askToNotify() {
  try { if (typeof Notification === "undefined") return false; if (Notification.permission === "default") await Notification.requestPermission(); return Notification.permission === "granted"; } catch { return false; }
}
async function notify(text) {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg?.showNotification) await reg.showNotification("JobKit course builder", { body: text, tag: "jobkit-builder", icon: "favicon.svg" });
    else new Notification("JobKit course builder", { body: text, icon: "favicon.svg" });
  } catch { /* notifications not allowed here */ }
}
