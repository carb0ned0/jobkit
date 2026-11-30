// Learning dashboard: one clear next step, readiness for your target jobs, study time, your courses,
// the skills to close first, and what the AI noticed.
import * as state from "../state.js";
import { html, raw, api, post, setMain, on, toast, plural, pct, shortDate, icon } from "../ui/dom.js";
import { NEED_TONE, NEED_TEXT, badge, bar, empty, ring, pips, card, pageHead, kpi, openModal, extLink } from "../ui/components.js";
import * as course from "../learn/course.js";
import * as memory from "../ai/memory.js";
import { addResourceFlow } from "../learn/add-resource.js";
import * as review from "../learn/review.js";

export async function viewLearn() {
  const [plan, skills] = await Promise.all([api("/learn/plan"), api("/learn/skills")]);
  const u = state.learning(), log = u.log || [];
  const iso = (dt) => dt.toISOString().slice(0, 10), today = new Date();
  const days = new Map();
  for (const l of log) days.set(l.date, (days.get(l.date) || 0) + Number(l.hours || 0));
  for (const p of Object.values(u.progress || {})) if (p.done_on) days.set(p.done_on, (days.get(p.done_on) || 0) + 0.01);
  const monday = new Date(today); monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const week = log.filter((l) => l.date >= iso(monday)).reduce((a, l) => a + Number(l.hours || 0), 0);
  let streak = 0;
  for (let k = 0; k < 400; k++) { const dt = new Date(today); dt.setDate(today.getDate() - k); if (days.get(iso(dt))) streak++; else if (k > 0) break; }
  const last28 = [...Array(28).keys()].reverse().map((k) => { const dt = new Date(today); dt.setDate(today.getDate() - k); return iso(dt); });
  const names = Object.fromEntries(skills.skills.map((s) => [s.id, s.name]));
  const courses = Object.entries(course.all()).map(([id, c]) => ({ id, name: names[id] || id, c, p: course.progress(c), n: course.next(c) }));
  const cont = courses.find((x) => x.n);
  const step = plan.steps[0];
  const gaps = skills.skills.filter((s) => s.need && s.level < (s.need === "required" ? 4 : 3)).sort((a, b) => (a.need !== "required") - (b.need !== "required") || (b.demand || 0) - (a.demand || 0)).slice(0, 5);
  const mem = memory.all();
  const noticed = Object.entries(mem).filter(([a]) => /^(learning|course):/.test(a)).flatMap(([a, list]) => list.map((n) => ({ a, ...n }))).filter((n) => n.next || n.worked).sort((x, y) => y.date.localeCompare(x.date)).slice(0, 3);
  const goalPct = Math.min(100, (100 * week) / Math.max(1, plan.hours_per_week));

  const dueN = review.due().length;
  setMain(html`${pageHead("Learning", "One step at a time, aimed at the jobs you want: skills you need, courses, tests, review and your plan.", html`<a class="btn" href="#/learn/needed">${icon("target")} Skills you need</a><button data-act="addres">Add a resource</button><button data-act="log">Log study time</button>`)}
    ${dueN ? html`<div class="notice good"><svg aria-hidden="true"><use href="#i-refresh"/></svg><div><strong>${dueN} practice item${dueN === 1 ? "" : "s"} to review today.</strong> A few minutes of review makes what you learned last. <a href="#/learn/review">Review now</a></div></div>` : ""}
    <section class="card accent"><div class="continue"><div>
      ${cont ? html`<p class="faint small">Continue · ${cont.name} · lesson ${cont.p.done + 1} of ${cont.p.total}</p><h2>${cont.n.lesson.title}</h2><p class="muted mt">${cont.n.lesson.goal}</p><a class="btn primary mt" href="#/learn/course/${cont.id}/${cont.n.lesson.id}">Continue the lesson</a>`
        : step ? html`<p class="faint small">Your next step</p><h2>${step.name}: ${step.stage_name}</h2><p class="muted mt">${step.goal}</p><a class="btn primary mt" href="#/learn/course/${step.skill}">Start this course</a>`
        : html`<h2>You meet every skill your targets need</h2><p class="muted mt">Pick a harder target on the plan page.</p><a class="btn mt" href="#/learn/plan">Open the plan</a>`}
      </div>${cont ? ring(cont.p.pct, null, "good", 84) : ""}</div></section>
    <div class="grid-2">
      ${card("Ready for your target jobs", html`<div class="rings stagger">${plan.targets.map((t) => html`<a class="ring-item" href="#/learn/role/${t.id}">${ring(t.readiness)}<div><strong>${t.name}</strong><p class="faint small">${t.readiness >= 70 ? "Apply now and keep learning" : "Keep going"}</p></div></a>`)}</div>`, html`<a href="#/learn/plan">Change</a>`)}
      ${card("This week", html`<div class="ring-item">${ring(goalPct, `${Math.round(week * 10) / 10}h`)}<div><strong>${Math.round(week * 10) / 10} of ${plan.hours_per_week} hours</strong><p class="faint small">${streak ? `${plural(streak, "day")} in a row` : "Log some study time to start a streak"}</p></div></div>
        <div class="heat mt" role="img" aria-label="Study days in the last four weeks">${last28.map((dd) => { const h = days.get(dd) || 0; return raw(`<i class="${h >= 2 ? "l3" : h >= 1 ? "l2" : h > 0 ? "l1" : ""}" title="${dd}: ${Math.round(h * 10) / 10} h"></i>`); })}</div>`)}
    </div>
    ${card("My courses", courses.length ? html`<div class="course-grid stagger">${courses.map((x) => html`<a class="course-card" href="#/learn/course/${x.id}"><strong>${x.name}</strong>${bar(x.p.pct, "good")}<span class="faint small">${x.p.done} of ${x.p.total} lessons · ${x.p.proofs}/${x.p.units} projects</span></a>`)}</div>`
      : empty("No course yet", "Start with the first skill your target jobs need.", step ? html`<a class="btn primary" href="#/learn/course/${step.skill}">Start ${step.name}</a>` : ""), html`<a href="#/learn/skills">All courses</a>`)}
    <div class="grid-2">
      ${card("Skills to close first", gaps.length ? html`<ul class="list">${gaps.map((s) => html`<li class="spread"><span><a href="#/learn/skill/${s.id}">${s.name}</a> ${badge(NEED_TEXT[s.need], NEED_TONE[s.need])}<br><span class="faint small">${s.demand ? `named in ${pct(s.demand)} of your target postings` : s.area}</span></span><span class="row nowrap">${pips(s.level, s.max)}<a class="btn small ghost" href="#/learn/test/${s.id}">Test</a></span></li>`)}</ul>` : empty("No gaps", "Your levels meet what your targets need."))}
      ${card("What the AI noticed", noticed.length ? html`<ul class="list">${noticed.map((n) => html`<li><span class="faint small">${memory.areaName(n.a)} · ${shortDate(n.date)}</span><br>${n.next ? html`Next: ${n.next}` : html`Worked: ${n.worked}`}</li>`)}</ul>` : empty("Nothing yet", "The AI writes short notes as you learn, and uses them next time."))}
    </div>`);
  on({
    log: () => openModal("Log study time", html`<label for="lh">Hours</label><input id="lh" name="hours" type="number" step="0.25" min="0.25" max="24" required value="1"><label for="lw">What you did <span class="faint">(optional)</span></label><input id="lw" name="what">`,
      async (f) => { await post("/learn/log", { hours: Number(f.hours), what: f.what }); toast("Logged. Keep going!"); viewLearn(); }, "Save"),
    addres: () => addResourceFlow(step?.skill, () => viewLearn()),
  });
}
export { extLink, kpi };
