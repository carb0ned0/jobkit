// Making the parts of a lesson, the same way from the lesson page and from "Build the whole course":
//   writeContent   read the lesson's resources (where they can be read), then write the lesson from them
//   makeExercises  ask for exercises, then keep only code exercises whose own solution passes their checks
import * as features from "../ai/features.js";
import * as readSource from "./read-source.js";
import * as intake from "./intake.js";
import * as practice from "./practice.js";
import { localAvailable } from "../ai/providers.js";

// o (optional, from the course builder): style (language, depth, quiz size…), task (Activity task to log into),
// read: false = write without reading the resources first (faster).
export async function writeContent(skill, unit, lesson, o = {}) {
  const readings = o.read === false ? [] : await readSource.readAll(lesson.resources || [], 3);
  const ok = readings.filter((r) => r.text);
  lesson.read_ok = ok.length;
  lesson.read_note = o.read === false ? "Written without reading the resources first (chosen in the course builder)."
    : readings.length
    ? `${ok.length} of ${readings.length} resource texts were read${ok.length ? ` (${[...new Set(ok.map((r) => r.how))].join(", ")})` : ""}.${readings.length > ok.length ? (localAvailable() ? " The others could not be read (a paywall, a sign-in or the site blocks programs)." : " The others do not let a web page read them; run JobKit on your computer to read more.") : ""}`
    : "This lesson has no resource links to read.";
  lesson.content = await features.lessonContent(skill, unit, lesson, lesson.resources || [], readings, intake.summary(skill.id, "course"), { ...(o.style || {}), task: o.task || null });
  return lesson.content;
}

// Returns {list, dropped}. avoid: earlier exercise tasks; missed: tasks answered wrong; focus: replace one exercise;
// style and task: from the course builder.
export async function makeExercises(skill, lesson, n, lang, opts = {}) {
  const all = await features.exercises(skill, lesson, n, lang, opts);
  const list = await keepPassing(all);
  return { list, dropped: all.length - list.length };
}

// Keep only code items (exercises, test questions) whose own solution passes their checks; other kinds stay.
// The same rule everywhere: a code question nobody could pass is worse than none.
export async function keepPassing(items) {
  const keep = [];
  for (const e of items || []) {
    if (e.kind !== "code") { keep.push(e); continue; }
    if (!e.tests?.length || !e.solution) continue;
    const r = await practice.run(e.solution, e.tests).catch(() => null);
    if (r && practice.summary(r).ok) keep.push(e);
  }
  return keep;
}
