// Home as a coach: what to do today, your progress funnel, pace against goals, when you'll be job-ready,
// and a short AI weekly review. Widgets can be hidden and reordered.
import * as state from "../state.js";
import * as journey from "../journey.js";
import { html, raw, api, post, setMain, on, toast, plural, num, shortDate, when, icon, withBusy, listen } from "../ui/dom.js";
import { card, kpi, badge, ring, bar, scoreBox, empty, pageHead, startTask, extLink, notice, iconTitle, md, openModal } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as charts from "../ui/charts.js";
import * as theme from "../ui/theme.js";
import { sortable } from "../ui/reorder.js";
import * as review from "../learn/review.js";
import * as planner from "../learn/planner.js";
import * as features from "../ai/features.js";
import * as selftest from "../selftest.js";
import * as course from "../learn/course.js";
import * as wf from "../workflow.js";

// The journey as a compact row of 5 small steps (2 columns on phones), each with its state and one line.
export function stepper(js) {
  return html`<ol class="jsteps" aria-label="Your journey: research, choose, plan, learn, library">${js.map((x) => html`<li class="js-step ${x.done ? "done" : x.next ? "next" : ""}">
    <a href="${x.href}" ${x.next ? raw('aria-current="step"') : ""}><span class="js-bar" aria-hidden="true"></span>
      <span class="js-top"><span class="js-ic" aria-hidden="true">${x.done ? icon("check") : icon(x.icon)}</span><span class="js-k">${x.done ? "Done" : x.next ? "Next" : `Step ${x.n}`}</span></span>
      <strong>${x.label}</strong><span class="js-d">${x.detail}</span></a></li>`)}</ol>`;
}

export function setupList() {
  const items = selftest.checklist(), done = items.filter((i) => i.done).length;
  return html`<ul class="checklist">${items.map((i) => html`<li class="${i.done ? "done" : ""}"><a href="${i.href}"><span class="tick">✓</span><span>${i.text}</span></a></li>`)}</ul>
    <p class="faint small mt">${done} of ${items.length} done</p>`;
}

// Widgets on Home, in the order chosen in Settings and tests > Appearance (or with Customise here).
export const WIDGETS = { journey: "Your journey map", setup: "Finish setting up", today: "Today", funnel: "Your progress", learning: "Keep learning", jobs: "Best new jobs", week: "This week", coach: "AI weekly review" };

export async function viewHome() {
  const d = await api("/overview");
  const u = state.learning(), ui = theme.ui();
  const order = [...new Set([...(!(ui.widgets || []).includes("journey") ? ["journey"] : []), ...(ui.widgets || []), ...Object.keys(WIDGETS).filter((k) => !(ui.widgets || []).includes(k) && !(ui.hidden_widgets || []).includes(k))])].filter((k) => WIDGETS[k] && !(ui.hidden_widgets || []).includes(k));
  const items = selftest.checklist(), left = items.filter((i) => !i.done);
  const jobs = (await api("/jobs")).jobs, c = d.counts;
  const due = review.due();
  const courses = Object.entries(course.all()).map(([id, c2]) => ({ id, c: c2, p: course.progress(c2), n: course.next(c2) })).filter((x) => x.n);
  const cont = courses[0];
  const planD = await api("/learn/plan");
  const plan = planner.build(planD.steps, { hoursPerWeek: planD.hours_per_week, mode: u.plan_mode || "balanced", done: state.get("plan2")?.done || {}, targets: planD.targets });
  const thisWeek = plan.weeks[0]?.items.filter((x) => x.kind !== "review" && !x.done) || [];
  const untested = u.targets.flatMap((t) => Object.keys(u.analysis?.[t]?.skills ? Object.fromEntries(u.analysis[t].skills.map((s) => [s.skill, 1])) : {})).filter((s) => s && !u.tests?.[s]).slice(0, 1);
  const weekly = Number(d.weekly_goal || 6), toSend = Math.max(0, weekly - d.applied_this_week);
  const dailyMin = Math.round(((u.hours_per_week || 8) * 60) / Math.max(1, u.days_per_week || 5));
  const iso = (dt) => dt.toISOString().slice(0, 10);
  const weekStart = (n) => { const dt = new Date(); dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7) - 7 * n); return iso(dt); };
  const appliedWeeks = [3, 2, 1, 0].map((n) => ({ label: n ? `${n} wk ago` : "This week", value: jobs.filter((j) => j.applied_on && j.applied_on >= weekStart(n) && (n === 0 || j.applied_on < weekStart(n - 1))).length }));
  const studyWeeks = [3, 2, 1, 0].map((n) => ({ label: n ? `${n} wk ago` : "This week", value: Math.round((u.log || []).filter((l) => l.date >= weekStart(n) && (n === 0 || l.date < weekStart(n - 1))).reduce((a, l) => a + Number(l.hours || 0), 0) * 10) / 10 }));
  const reached = (s) => jobs.filter((j) => s.includes(j.status)).length;
  const funnelStages = [{ label: "Found", value: jobs.length }, { label: "Shortlisted", value: reached(["shortlisted", "tailored", "applied", "interview", "offer", "rejected", "withdrawn"]) }, { label: "Applied", value: reached(["applied", "interview", "offer", "rejected"]) }, { label: "Interview", value: reached(["interview", "offer"]) }, { label: "Offer", value: reached(["offer"]) }];
  const coach = state.get("meta")?.coach;
  const todo = [];
  if (toSend) todo.push(html`<li class="spread"><span><span class="ic" data-area="apps">${icon("board")}</span> Send <strong>${toSend}</strong> more application${toSend === 1 ? "" : "s"} this week</span><a class="btn small" href="#/pipeline">Applications</a></li>`);
  d.ready_to_send.slice(0, 3).forEach((j) => todo.push(html`<li class="spread"><span><span class="ic" data-area="ai">${icon("file")}</span> Resume ready: <a href="#/studio/${j.number}">${j.title}</a> · ${j.company}</span><a class="btn small" href="${j.url}" target="_blank" rel="noopener noreferrer">Apply ↗</a></li>`));
  d.follow_ups.slice(0, 3).forEach((j) => todo.push(html`<li class="spread"><span><span class="ic" data-area="jobs">${icon("clock")}</span> Follow up: <a href="#/jobs/${j.number}">${j.title}</a> · ${j.company}</span><span class="faint small">applied ${shortDate(j.applied_on)}</span></li>`));
  if (due.length) todo.push(html`<li class="spread"><span><span class="ic" data-area="home">${icon("refresh")}</span> <strong>${due.length}</strong> practice item${due.length === 1 ? "" : "s"} to review</span><a class="btn small" href="#/learn/review">Review</a></li>`);
  if (thisWeek[0]) todo.push(html`<li class="spread"><span><span class="ic" data-area="learn">${icon("book")}</span> Learn ${dailyMin} min: <a href="${thisWeek[0].href}">${thisWeek[0].title}</a></span><a class="btn small" href="#/learn/plan">Plan</a></li>`);
  if (untested[0]) todo.push(html`<li class="spread"><span><span class="ic" data-area="market">${icon("test")}</span> Take the skill test for <strong>${untested[0]}</strong> to set your level</span><a class="btn small" href="#/learn/test/${untested[0]}">Test</a></li>`);
  const first = state.profile()?.person?.name?.split(" ")[0];
  const W = {
    setup: () => (left.length ? html`<section class="card accent"><div class="card-h"><div><h2>Finish setting up</h2><p>${left.length} steps left.</p></div>${ring((100 * (items.length - left.length)) / items.length, `${items.length - left.length}/${items.length}`, "good", 64)}</div>${setupList()}<a class="btn primary mt" href="#/welcome">Continue guided setup</a></section>` : ""),
    journey: () => { const js = journey.steps(), nx = js.find((x) => x.next), done = js.filter((x) => x.done).length; return card(iconTitle("compass", "Your journey", "home"), html`${stepper(js)}
      ${nx ? html`<div class="row mt-sm"><a class="btn primary small" href="${nx.href}">${icon("arrow")} Next: ${nx.label}</a><span class="faint small">${nx.detail}</span></div>` : html`<p class="ok-line mt-sm">Every step has started. Keep the loop going: research again, learn, apply.</p>`}`, html`<span class="faint small">${done} of ${js.length} done</span>`); },
    today: () => card(iconTitle("bolt", "Today", "home"), todo.length ? html`<ul class="list">${todo}</ul>` : empty("You're all caught up", "Run the workflow to find new jobs, or keep learning.", html`<a class="btn primary" href="#/workflow">Run the workflow</a>`), "", `About ${dailyMin} minutes of learning today keeps your plan on track.`),
    funnel: () => html`<div class="grid-2">${card(iconTitle("trend", "Your progress", "apps"), html`${charts.funnel(funnelStages)}<p class="faint small mt">${funnelStages[2].value ? `${Math.round((100 * funnelStages[3].value) / funnelStages[2].value)}% of applications reached an interview.` : "Apply to your first jobs to see your conversion."} Aim for ${weekly} careful applications a week.</p>`)}
      ${card(iconTitle("calendar", "When you'll be job-ready", "learn"), plan.etas.length ? html`<div class="rings">${plan.etas.map((t) => html`<a class="ring-item" href="#/learn/role/${t.id}">${ring(t.readiness)}<div><strong>${t.name}</strong><p class="faint small">${t.weeks ? `about ${plural(t.weeks, "week")} of learning` : "ready: apply now"}</p></div></a>`)}</div>` : empty("Choose target jobs", "", html`<a class="btn" href="#/learn/plan">Plan</a>`))}</div>`,
    learning: () => card(iconTitle("learn", "Keep learning", "learn"), cont ? html`<div class="continue"><div><p class="faint small">${cont.c.units.find((un) => un.lessons.includes(cont.n.lesson))?.title || ""} · ${cont.p.done} of ${cont.p.total} lessons</p><h3 class="mt-0">${cont.n.lesson.title}</h3><p class="muted">${cont.n.lesson.goal}</p></div>${ring(cont.p.pct, null, "good", 64)}</div><a class="btn primary" href="#/learn/course/${cont.id}/${cont.n.lesson.id}">Continue</a>`
      : empty("No course yet", "Start with the first skill your target jobs need.", html`<a class="btn" href="#/learn">Open Learning</a>`)),
    jobs: () => card(iconTitle("jobs", "Best new jobs", "jobs"), d.top_new.length ? html`<ul class="list">${d.top_new.map((j) => html`<li class="spread"><span>${scoreBox(j.score)} <a href="#/jobs/${j.number}">${j.title}</a><br><span class="faint small">${j.company} · ${j.location || j.place_note || "?"} · ${j.years_label}</span></span><a class="btn small" href="#/studio/${j.number}">Resume</a></li>`)}</ul>` : empty("No new jobs", "Run a search to see matching jobs."), html`<a href="#/jobs">All jobs</a>`),
    week: () => html`<div class="grid-2">${card(iconTitle("board", "Applications per week", "apps"), charts.bars(appliedWeeks, { color: "var(--c-apps)", max: Math.max(weekly, ...appliedWeeks.map((x) => x.value)) }), "", `Goal: ${weekly} a week`)}${card(iconTitle("clock", "Study hours per week", "learn"), charts.bars(studyWeeks, { color: "var(--c-learn)", max: Math.max(u.hours_per_week || 8, ...studyWeeks.map((x) => x.value)) }), html`<button class="small ghost" data-act="log">Log time</button>`, `Goal: ${u.hours_per_week || 8} h a week`)}</div>`,
    coach: () => card(iconTitle("spark", "AI weekly review", "ai"), coach ? html`${md(coach.text)}<p class="faint small">${when(coach.at)}</p>` : html`<p class="muted">A short, honest review of your week: applications, learning and what to change. It remembers last week's advice.</p>`, html`<button class="small" data-act="coach">${coach ? "Write a new one" : "Write my review"}</button>`),
  };
  setMain(html`${pageHead(first && !/example/i.test(first) ? `Hello, ${first}` : "Home", "What to do today, and how close you are to your next job.", html`<button class="ghost" data-act="editlayout" aria-pressed="false">${icon("layers")} Edit layout</button><button class="ghost" data-act="customise">${icon("sliders")} Customise</button><button data-act="search">${icon("search")} Find new jobs</button><a class="btn primary" href="#/workflow">${icon("play")} Run the workflow</a>`)}
    <div class="kpis stagger">
      ${kpi("New jobs", num(c.new || 0), "match your search", "#/jobs")}
      ${kpi("Resumes ready", num(c.tailored || 0), "waiting for you to apply", "#/pipeline")}
      ${kpi("Applied this week", `${d.applied_this_week}/${weekly}`, toSend ? `${toSend} to go` : "goal reached", "#/pipeline")}
      ${kpi("Interviews", num((c.interview || 0) + (c.offer || 0)), "interviews and offers", "#/pipeline")}
    </div>
    <div class="widgets" id="widgets">${order.map((k) => { const body = W[k](); return body && String(body).trim() ? html`<div class="w" data-id="${k}">${body}</div>` : ""; })}</div>`);
  on({
    search: () => startTask(post("/search", { deep: false }), () => viewHome()),
    log: () => openModal("Log study time", html`<label for="lh">Hours</label><input id="lh" name="hours" type="number" step="0.25" min="0.25" max="24" required value="1"><label for="lw">What you did</label><input id="lw" name="what">`, async (f) => { await post("/learn/log", { hours: Number(f.hours), what: f.what }); toast("Logged"); viewHome(); }, "Save"),
    coach: async (el) => {
      if (!needAI()) return;
      const summary = `This week: applied ${d.applied_this_week} of ${weekly}; resumes ready ${c.tailored || 0}; interviews ${c.interview || 0}; offers ${c.offer || 0}.\nApplications per week (oldest first): ${appliedWeeks.map((x) => x.value).join(", ")}\nStudy hours per week: ${studyWeeks.map((x) => x.value).join(", ")} (goal ${u.hours_per_week})\nFunnel: ${funnelStages.map((s) => `${s.label} ${s.value}`).join(" → ")}\nTargets: ${plan.etas.map((t) => `${t.name} ${t.readiness}% ready, ~${t.weeks} weeks`).join("; ")}\nReviews due: ${due.length}`;
      const out = await withBusy(el, () => features.weeklyReview(summary), "Thinking…");
      await state.set("meta", { ...(state.get("meta") || {}), coach: { text: out.text || "", at: new Date().toISOString() } });
      viewHome();
    },
    // Drag widgets on Home itself; the order is saved when you finish.
    editlayout: (el) => {
      const box = document.getElementById("widgets"), on = !box.classList.contains("editing");
      box.classList.toggle("editing", on); el.setAttribute("aria-pressed", String(on));
      el.innerHTML = on ? `${icon("check")} Done` : `${icon("layers")} Edit layout`;
      if (on && !box.dataset.sortable) {
        box.dataset.sortable = "1";
        sortable(box, { item: ".w", onChange: async (ids) => { if (box.classList.contains("editing")) { await theme.save({ widgets: [...ids, ...Object.keys(WIDGETS).filter((k) => !ids.includes(k))] }); toast("Layout saved"); } } });
      }
      if (on) toast("Drag the cards to reorder them. Press Done when you are finished.");
    },
    customise: () => {
      const all = [...order, ...Object.keys(WIDGETS).filter((k) => !order.includes(k))], hidden = new Set(ui.hidden_widgets || []);
      openModal("Customise Home", html`<p class="faint">Drag to change the order (or focus a row and press Alt+↑ / Alt+↓). Untick what you do not want to see.</p>
        <ul class="wlist" id="wlist">${all.map((k) => html`<li data-id="${k}" class="${hidden.has(k) ? "off" : ""}" tabindex="0"><span class="grip" aria-hidden="true">⠿</span><label class="check"><input type="checkbox" name="w_${k}" ${hidden.has(k) ? "" : raw("checked")}> ${WIDGETS[k]}</label><button type="button" class="ghost small icon" data-move="-1" aria-label="Move ${WIDGETS[k]} up">↑</button><button type="button" class="ghost small icon" data-move="1" aria-label="Move ${WIDGETS[k]} down">↓</button></li>`)}</ul>`,
        async (f) => { const ids = order0(); await theme.save({ hidden_widgets: ids.filter((k) => !f[`w_${k}`]), widgets: ids }); toast("Home saved"); viewHome(); }, "Save");
      const ul = document.getElementById("wlist");
      const order0 = () => [...ul.children].map((li) => li.dataset.id);
      sortable(ul, { item: "li", onChange: () => {} });
      ul.addEventListener("change", (e) => { const li = e.target.closest("li"); if (li) li.classList.toggle("off", !e.target.checked); });
    },
  });
}

// ------------------------------------------------------------ first start
export function viewSetup() {
  setMain(html`<div class="page-h"><div><h1>Welcome to JobKit</h1><p>Find engineering jobs, make an honest one-page resume for each from your own facts, and learn what employers ask for.</p></div></div>
    ${notice(html`<strong>Your data stays in this browser.</strong> Nothing is uploaded. Download a backup now and then from “Your data”.`)}
    <div class="grid-2 stagger">
      <div class="card"><h2>New here</h2><p class="muted mt">Start with an example person. You then replace it with your own facts, step by step.</p><button class="primary" data-act="setup">Start</button></div>
      <div class="card"><h2>I have JobKit files</h2><p class="muted mt">Load master_cv.yaml, job_preferences.yaml, learning.yaml and jobs.json from the desktop version.</p><label class="btn">Choose files<input type="file" id="setup-files" multiple accept=".yaml,.yml,.json"></label></div>
      <div class="card" data-area="ai"><h2><span class="ic">${icon("play")}</span> Try the demo</h2><p class="muted mt">A sample person with jobs, applications, a course and sample AI answers, in a separate space. Try every button; your real data is never touched.</p><button data-act="demo">Try the demo</button></div>
      <div class="card"><h2>I have a backup</h2><p class="muted mt">Load a backup file made with “Download backup”.</p><label class="btn">Choose backup<input type="file" id="setup-backup" accept=".json"></label></div>
    </div>`);
  on({ demo: () => state.enterDemo(), setup: async () => { await post("/setup"); toast("Ready. Now add your own details."); location.hash = "#/profile/you"; } });
  document.getElementById("main").onchange = async (e) => {
    try {
      if (e.target.id === "setup-files") { toast(await importFiles([...e.target.files])); location.hash = "#/"; }
      if (e.target.id === "setup-backup") { await state.restore(JSON.parse(await e.target.files[0].text())); toast("Backup loaded"); location.hash = "#/"; }
    } catch (error) { toast(error.message, "bad"); }
  };
}

// Load files from the desktop version. Each file is recognised by its name or its content.
export async function importFiles(files) {
  const done = [];
  for (const f of files) {
    const text = await f.text(), name = f.name.toLowerCase();
    if (name.endsWith(".json")) {
      const data = JSON.parse(text);
      if (data.app === "jobkit") { await state.restore(data); done.push("backup"); continue; }
      if (data.jobs && typeof data.jobs === "object") { await state.set("jobs", data); done.push(`job list (${Object.keys(data.jobs).length} jobs)`); continue; }
      if (data.date && data.roles) { await state.set("snaps", [...state.snaps().filter((s) => s.date !== data.date), data].sort((a, b) => a.date.localeCompare(b.date))); done.push(`market snapshot ${data.date}`); continue; }
      throw new Error(`${f.name}: not a file JobKit knows.`);
    }
    const data = state.parseYaml(text, f.name);
    if (data.person || data.experience) { await state.saveDoc("profile", data, text); done.push("master CV"); }
    else if (data.titles || data.company_boards) { await state.saveDoc("prefs", data, text); done.push("search settings"); }
    else if (data.targets || data.levels || data.progress) { await state.set("learning", data); done.push("learning data"); }
    else if (data.job && (data.experience || data.sections)) {
      const n = Number(data.job.number);
      if (!n) throw new Error(`${f.name}: no job number inside.`);
      const apps = state.apps(); apps[n] = { ...(apps[n] || {}), tailored: data }; await state.set("apps", apps); done.push(`resume plan for job ${n}`);
    } else throw new Error(`${f.name}: not a file JobKit knows.`);
  }
  return done.length ? `Loaded: ${done.join(", ")}.` : "Nothing was loaded.";
}
export { extLink, bar };
