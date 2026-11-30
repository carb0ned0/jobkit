// The learning plan, week by week. It takes the ordered steps from the learning core (skills your target
// jobs need, prerequisites first), uses your courses' lessons where they exist, adds a project after each
// stage, a test when a skill is done, and time for spaced review, then fits it all into your hours a week.
import * as course from "./course.js";

export const MODES = { fast: "Fast track: required skills only", balanced: "Balanced: required first, then nice-to-have", deep: "Deep: everything, to a higher level" };
const SESSION = 90; // longest single study block, in minutes
// A local calendar date as YYYY-MM-DD (toISOString would shift it to UTC and lose a day in India).
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plusDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

function itemsForStep(st, courses) {
  const c = courses[st.skill], items = [];
  const unit = c?.units?.find((u) => u.stage === st.stage);
  if (unit) {
    for (const l of unit.lessons) items.push({ id: l.id, kind: "lesson", skill: st.skill, title: l.title, sub: `${st.name} · ${st.stage_name}`, minutes: l.minutes, href: `#/learn/course/${st.skill}/${l.id}`, done: !!l.done });
    items.push({ id: `${st.skill}:${st.stage}:proof`, kind: "project", skill: st.skill, title: `Prove it: ${unit.prove_it.task}`, sub: `${st.name} · ${st.stage_name}`, minutes: 120, href: `#/learn/course/${st.skill}`, done: !!unit.proof?.passed });
  } else {
    const total = Math.round((st.hours || 10) * 60), parts = Math.max(1, Math.ceil(total / SESSION));
    if (!c) items.push({ id: `${st.skill}:build`, kind: "build", skill: st.skill, title: `Build your course for ${st.name}`, sub: "One click, with or without AI", minutes: 10, href: `#/learn/course/${st.skill}` });
    for (let i = 0; i < parts; i++) items.push({ id: `${st.skill}:${st.stage}:study:${i}`, kind: "study", skill: st.skill, title: `${st.stage_name}: ${st.goal}`, sub: `${st.name} · session ${i + 1} of ${parts}`, minutes: Math.round(total / parts), href: `#/learn/skill/${st.skill}` });
    if (st.proof) items.push({ id: `${st.skill}:${st.stage}:proof`, kind: "project", skill: st.skill, title: `Prove it: ${st.proof}`, sub: `${st.name} · ${st.stage_name}`, minutes: 120, href: `#/learn/skill/${st.skill}` });
  }
  return items;
}

// steps: from learn.plan(ctx).steps; returns {weeks, etas, minutesTotal, items}
export function build(steps, { hoursPerWeek = 10, mode = "balanced", courses = course.all(), done = {}, targets = [], start = new Date() } = {}) {
  const keep = mode === "fast" ? steps.filter((s) => s.need === "required" || s.need === "foundation") : mode === "balanced" ? [...steps.filter((s) => s.need !== "preferred"), ...steps.filter((s) => s.need === "preferred")] : steps;
  const list = [];
  let lastSkill = null;
  for (const st of keep) {
    if (lastSkill && lastSkill !== st.skill) list.push({ id: `${lastSkill}:test`, kind: "test", skill: lastSkill, title: "Take the skill test again to confirm your level", sub: "", minutes: 20, href: `#/learn/test/${lastSkill}` });
    list.push(...itemsForStep(st, courses).map((it) => ({ ...it, roles: st.roles, need: st.need })));
    lastSkill = st.skill;
  }
  if (lastSkill) list.push({ id: `${lastSkill}:test`, kind: "test", skill: lastSkill, title: "Take the skill test again to confirm your level", sub: "", minutes: 20, href: `#/learn/test/${lastSkill}` });
  for (const it of list) if (done[it.id]) it.done = true;
  const budget = Math.max(60, Math.round(hoursPerWeek * 60 * 0.9)), review = Math.round(hoursPerWeek * 60 * 0.1);
  const monday = new Date(start); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const weeks = [];
  let wk = null;
  const open = () => { wk = { n: weeks.length + 1, start: ymd(plusDays(monday, weeks.length * 7)), items: [{ id: `review:${weeks.length + 1}`, kind: "review", title: "Spaced review of what you learned", sub: "Practice that is due comes back here", minutes: review, href: "#/learn/review" }], used: 0 }; weeks.push(wk); };
  open();
  for (const it of list.filter((x) => !x.done)) {
    let left = it.minutes;
    while (left > 0) {
      if (wk.used >= budget) open();
      const take = Math.min(left, budget - wk.used);
      wk.items.push(take === it.minutes ? it : { ...it, minutes: take, sub: `${it.sub}${it.sub ? " · " : ""}part` });
      wk.used += take; left -= take;
    }
  }
  const etas = targets.map((t) => {
    // "Job-ready" means the skills the job requires (and what they build on), not every nice-to-have
    const idx = weeks.reduce((m, w, i) => (w.items.some((x) => x.need !== "preferred" && (x.roles || []).includes(t.name)) ? i : m), -1);
    return { ...t, weeks: idx + 1, date: idx >= 0 ? ymd(plusDays(plusDays(monday, idx * 7), 6)) : null };
  });
  return { weeks, etas, items: list, minutesLeft: list.filter((x) => !x.done).reduce((a, x) => a + x.minutes, 0), doneCount: list.filter((x) => x.done).length };
}
