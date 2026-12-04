// Learning plan: the skills your target jobs need (from "Skills you need"), in order, fitted to your week.
// The page reads top to bottom: where you are in the path, when you will be job-ready, what to do THIS week
// (each item with one clear button), then the whole timeline, or the same plan grouped by skill.
import * as state from "../state.js";
import { $, S, html, raw, api, put, setMain, on, toast, withBusy, shortDate, plural, icon, listen } from "../ui/dom.js";
import { NEED_TONE, NEED_TEXT, badge, empty, ring, card, pageHead, notice, segmented, iconTitle, md, bar } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as planner from "../learn/planner.js";
import * as course from "../learn/course.js";
import * as builder from "../learn/builder.js";
import * as features from "../ai/features.js";
import { normalizeUser } from "../core/learn.js";

const KIND = {
  lesson: { icon: "book", area: "learn", act: "Open lesson", what: "Lesson" },
  project: { icon: "target", area: "apps", act: "Prove it", what: "Project" },
  test: { icon: "test", area: "market", act: "Take the test", what: "Skill test" },
  study: { icon: "learn", area: "learn", act: "Open the course", what: "Study" },
  build: { icon: "plus", area: "ai", act: "Build the course", what: "Course to build" },
  review: { icon: "refresh", area: "home", act: "Review", what: "Spaced review" },
};

// The path from skills to lessons, with the current page highlighted. Used on Skills you need, Plan, courses and lessons.
export function flowStrip(on, extra = null) {
  const steps = [["needed", "#/learn/needed", "target", "Skills you need"], ["plan", "#/learn/plan", "calendar", "Learning plan"], ["courses", "#/learn/skills", "book", "Courses"]];
  return html`<nav class="flowstrip" aria-label="Your learning path">${steps.map(([k, href, ic, label], i) => html`${i ? html`<span class="sep" aria-hidden="true">→</span>` : ""}<a href="${href}" class="${k === on ? "on" : ""}" ${k === on ? raw('aria-current="page"') : ""}>${icon(ic)} ${label}</a>`)}${extra ? html`<span class="sep" aria-hidden="true">→</span><span class="on">${extra}</span>` : ""}</nav>`;
}

export async function viewPlan() {
  const d = await api("/learn/plan");
  const u = state.learning();
  const done = state.get("plan2")?.done || {};
  const mode = u.plan_mode || "balanced";
  const p = planner.build(d.steps, { hoursPerWeek: d.hours_per_week, mode, done, targets: d.targets });
  const targets = new Set(d.targets.map((t) => t.id));
  const explain = state.get("plan2")?.explain;
  const view = S.planView || "timeline";
  const thisWeek = p.weeks[0];
  const hoursLeft = Math.round(p.minutesLeft / 60);
  const item = (it, big = false) => {
    const k = KIND[it.kind] || KIND.study;
    return html`<div class="pi ${it.done ? "done" : ""}"><input type="checkbox" data-act="tick" data-id="${it.id}" data-kind="${it.kind}" data-skill="${it.skill || ""}" ${it.done ? raw("checked") : ""} aria-label="Done: ${it.title}" ${it.kind === "review" ? raw('style="visibility:hidden"') : ""}>
      <span class="ic" data-area="${k.area}">${icon(k.icon)}</span>
      <div><div class="pi-t">${it.title}</div><div class="faint small">${k.what}${it.sub ? ` · ${it.sub}` : ""} · ${it.minutes} min</div>
        ${!it.done ? html`<div class="pi-a"><a class="btn small ${big ? "primary" : ""}" href="${it.href}">${k.act} →</a>${it.skill && it.kind !== "review" ? html` <a class="small faint" href="#/learn/needed" title="Why this skill: see Skills you need">why?</a>` : ""}</div>` : ""}</div></div>`;
  };
  // the same plan grouped by skill: level, target, course progress, the next step
  const bySkill = () => {
    const skills = [...new Map(d.steps.map((s) => [s.skill, s])).values()];
    const toBuild = skills.map((x) => x.skill).filter((id) => !builder.complete(course.get(id))).slice(0, 6);
    return card(iconTitle("layers", "By skill", "learn"), skills.length ? html`<ul class="list">${skills.map((s) => {
      const lv = u.levels?.[s.skill] || 0, target = Math.max(...d.steps.filter((x) => x.skill === s.skill).map((x) => x.stage + 1)), c = course.get(s.skill), pr = c ? course.progress(c) : null, nx = c ? course.next(c) : null;
      return html`<li><div class="spread"><div><strong>${s.name}</strong> ${badge(NEED_TEXT[s.need] || s.need, NEED_TONE[s.need] || "")}<div class="faint small">level ${lv} → ${target}${s.roles?.length ? ` · for ${s.roles.join(", ")}` : ""}</div>
          ${pr ? html`<div class="mt-xs">${bar(pr.pct, "good")}<span class="faint small">${pr.done} of ${pr.total} lessons</span></div>` : ""}</div>
        <div class="row">${nx ? html`<a class="btn small primary" href="#/learn/course/${s.skill}/${nx.lesson.id}">Next lesson</a>` : c ? html`<a class="btn small" href="#/learn/course/${s.skill}?tab=tests">Tests</a>` : html`<a class="btn small primary" href="#/learn/build/${s.skill}">Build the course</a>`}<a class="btn small ghost" href="#/learn/course/${s.skill}?tab=overview">Skill page</a></div></div></li>`;
    })}</ul>` : empty("No skills to learn", "Your targets are met. Pick a harder target."), toBuild.length > 1 ? html`<a class="btn small" href="#/learn/build?skills=${toBuild.join(",")}">${icon("layers")} Build several courses</a>` : "");
  };
  const timeline = () => (p.weeks.length && p.items.length ? html`<div class="weeks">${p.weeks.slice(0, S.planWeeks || 12).map((w, i) => html`<section class="wk ${i === 0 ? "now" : ""}" data-area="learn">
      <div class="wk-h"><strong>${i === 0 ? "This week" : `Week ${w.n}`}</strong><span class="faint small">${shortDate(w.start)} · ${Math.round((w.items.reduce((a, x) => a + x.minutes, 0) / 60) * 10) / 10} h</span></div>
      ${w.items.map((it) => item(it))}</section>`)}</div>
    ${p.weeks.length > (S.planWeeks || 12) ? html`<div class="row mt"><button data-act="more">Show ${Math.min(12, p.weeks.length - (S.planWeeks || 12))} more weeks</button><span class="faint small">${p.weeks.length} weeks in all</span></div>` : ""}`
    : empty("Nothing to learn for these targets", "You already meet what they need. Pick a harder target."));

  setMain(html`${flowStrip("plan")}
    ${pageHead("Learning plan", "The skills your target jobs need, in order, fitted to your week: lessons and practice, a project per stage, tests, and spaced review so it sticks.", html`<button data-act="explain">${icon("spark")} Explain my plan</button><a class="btn primary" href="${thisWeek?.items.find((x) => !x.done && x.kind !== "review")?.href || "#/learn"}">${icon("play")} Start today</a>`)}
    <div class="kpis stagger">
      ${p.etas.map((t) => html`<div class="kpi" data-area="learn"><div class="ring-item">${ring(t.readiness, null, "good", 56)}<div><span class="l">${t.name}</span><span class="s">${t.weeks ? `job-ready in about ${plural(t.weeks, "week")} · ${shortDate(t.date)}` : "ready now"}</span></div></div></div>`)}
      <div class="kpi"><span class="v">${hoursLeft} h</span><span class="l">left to learn</span><span class="s">${d.hours_per_week} h a week · ${planner.MODES[mode].split(":")[0]}</span></div>
      <div class="kpi"><span class="v">${p.doneCount}</span><span class="l">items done</span><span class="s">tick items as you finish them</span></div>
    </div>
    ${explain ? card(iconTitle("spark", "Why this plan", "ai"), md(explain)) : ""}
    ${thisWeek ? card(iconTitle("calendar", "This week", "learn"), html`<p class="faint small">About ${Math.round(thisWeek.items.reduce((a, x) => a + x.minutes, 0) / 60)} hours. Do them in order: each builds on the one before.</p>${(() => { const first = thisWeek.items.find((x) => !x.done && x.kind !== "review"); return thisWeek.items.map((it) => item(it, it === first)); })()}`) : ""}
    <div class="tabs" role="tablist"><button class="${view === "timeline" ? "on" : ""}" data-act="view" data-v="timeline" role="tab" aria-selected="${String(!!(view === "timeline"))}">${icon("calendar")} Timeline</button><button class="${view === "skills" ? "on" : ""}" data-act="view" data-v="skills" role="tab" aria-selected="${String(!!(view === "skills"))}">${icon("layers")} By skill</button></div>
    ${view === "skills" ? bySkill() : timeline()}
    <details class="card mt"><summary><strong>${icon("sliders")} Change targets, hours and pace</strong> <span class="faint small">· ${d.targets.map((t) => t.name).join(", ") || "no target"}</span></summary>
      <p class="faint small mt">Choose 1 to 3 target jobs. The percentage is how ready you are now.</p>
      <div class="chips">${d.all_roles.map((r) => html`<button type="button" class="chip ${targets.has(r.id) ? "on" : ""}" data-act="target" data-id="${r.id}" aria-pressed="${String(!!(targets.has(r.id)))}">${r.name} <span class="faint">${r.readiness}%</span></button>`)}</div>
      <div class="form-grid mt"><div><label for="hours">Hours a week: <strong id="hours-v">${d.hours_per_week}</strong></label><input id="hours" type="range" min="2" max="40" step="1" value="${d.hours_per_week}"></div>
        <div><label>Pace</label>${segmented("mode", Object.entries(planner.MODES).map(([k, v]) => [k, v.split(":")[0]]), mode, "Pace")}<p class="help">${planner.MODES[mode]}</p></div></div>
      <p class="faint small">The dates count only the skills each job requires. More hours, the Fast track pace or one target job bring them closer.</p></details>
    ${card(iconTitle("learn", "How this plan helps you learn", "learn"), html`<ul class="bullets small"><li><strong>Learn, then do:</strong> each lesson has a worked example and practice you run yourself.</li><li><strong>Remember:</strong> passed practice comes back after 1, 3, 7, 14 and 30 days (Tests and review).</li><li><strong>Prove it:</strong> each stage ends with a small project you can show employers.</li><li><strong>Check:</strong> unit and skill tests confirm your level.</li></ul>`)}`);
  const saveU = async (patch) => { const nu = { ...normalizeUser(state.get("learning")), ...patch }; await state.set("learning", nu); };
  on({
    view: (el) => { S.planView = el.dataset.v; viewPlan(); },
    more: () => { S.planWeeks = (S.planWeeks || 12) + 12; viewPlan(); },
    target: async (el) => { const set = new Set(u.targets); if (set.has(el.dataset.id)) set.delete(el.dataset.id); else set.add(el.dataset.id); if (!set.size) return toast("Keep at least one target job.", "bad"); await put("/learn/settings", { targets: [...set].slice(0, 3) }); viewPlan(); },
    tick: async (el) => {
      const pl = state.get("plan2") || {}, dn = { ...(pl.done || {}) };
      if (el.checked) dn[el.dataset.id] = new Date().toISOString().slice(0, 10); else delete dn[el.dataset.id];
      await state.set("plan2", { ...pl, done: dn });
      if (el.dataset.kind === "lesson") { const c = course.get(el.dataset.skill); const f = c && course.find(c, el.dataset.id); if (f) { f.lesson.done = el.checked; await course.save(el.dataset.skill, c); } }
      viewPlan();
    },
    explain: async (el) => {
      if (!needAI()) return;
      const summary = `Targets: ${d.targets.map((t) => `${t.name} (${t.readiness}% ready)`).join(", ")}\nHours a week: ${d.hours_per_week}, pace: ${mode}\nWeeks: ${p.weeks.length}\nFirst weeks: ${p.weeks.slice(0, 4).map((w) => `W${w.n}: ${w.items.filter((x) => x.kind !== "review").map((x) => x.title).slice(0, 5).join("; ")}`).join("\n")}\nSkills in order: ${[...new Set(d.steps.map((s) => `${s.name} (${s.need})`))].join(", ")}`;
      const out = await withBusy(el, () => features.explainPlan(summary), "Thinking…");
      await state.set("plan2", { ...(state.get("plan2") || {}), explain: out.text || "" });
      viewPlan();
    },
  });
  listen("input", (e) => { if (e.target.id === "hours") $("#hours-v").textContent = e.target.value; });
  listen("change", async (e) => { if (e.target.id === "hours") { await put("/learn/settings", { hours_per_week: Number(e.target.value) }); viewPlan(); } });
  listen("click", async (e) => { const b = e.target.closest("[data-seg=mode]"); if (b) { await saveU({ plan_mode: b.dataset.v }); viewPlan(); } });
}
export { NEED_TONE, NEED_TEXT, badge, notice };
