// Skills you need: for each target job, the AI researches the skills and levels needed, with evidence.
// You choose what to keep; the confirmed list drives your learning plan. Without AI, the catalog and
// live postings numbers are shown.
import * as state from "../state.js";
import { $, html, raw, api, put, setMain, on, toast, withBusy, pct, when, icon } from "../ui/dom.js";
import { NEED_TONE, NEED_TEXT, STAGE_NAMES, badge, empty, pips, card, pageHead, notice, extLink, iconTitle, segmented } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as analysis from "../learn/analysis.js";
import { ctx } from "../api.js";
import { roleNeeds, myLevels, skillIndex, maxDone } from "../core/learn.js";
import { CATALOG } from "../core/market.js";
import { flowStrip } from "./plan.js";
import * as grow from "../learn/library-grow.js";
import * as agent from "../ai/agent.js";
import { confirmCost } from "../ui/ai-ui.js";

const pending = {}; // roleId -> result not yet confirmed

export async function viewNeeded() {
  const c = ctx(), u = c.u, levels = myLevels(c), index = skillIndex();
  const roles = Object.fromEntries(CATALOG.roles.map((r) => [r.id, r]));
  const targets = u.targets.filter((t) => roles[t]);
  // The skills your targets need, with the stages still to learn (your level + 1 up to the goal).
  const wanted = () => {
    const m = new Map();
    for (const t of targets) for (const [s, e] of Object.entries(roleNeeds(t, c))) {
      if (!index[s] || e.need === "mentioned") continue;
      const goal = Math.min(e.level_needed || (e.need === "required" ? 4 : 3), maxDone(index[s])), from = Math.min((levels[s] || 0) + 1, goal);
      const cur = m.get(s); m.set(s, { id: s, from: Math.min(cur?.from ?? from, from), to: Math.max(cur?.to ?? goal, goal) });
    }
    return [...m.values()];
  };
  let lib = null;
  const resCard = () => {
    if (!targets.length) return "";
    if (!lib) { api("/learn/library").then((d) => { lib = d; draw(); }).catch(() => {}); return ""; }
    const skills = wanted(), places = grow.skillPlaces(lib.resources, skills, index, {}), gaps = places.filter((p) => p.n < grow.ENOUGH), finds = grow.finds();
    return card(iconTitle("shelf", "Resources for these skills", "learn"), html`<p class="faint small">${skills.length} skills · ${places.length} stages to learn · <strong>${gaps.length}</strong> with fewer than ${grow.ENOUGH} resources. Each run fills the biggest gaps first, then looks for formats the library lacks (practice, video, a book, a project), and searches further than the last time.</p>
      <div class="row mt-sm"><button class="primary small" data-act="findres">${icon("search")} Find resources for these skills</button>${finds.length ? html`<a class="btn small" href="#/learn/library">Review ${finds.length} new find${finds.length === 1 ? "" : "s"}</a>` : ""}</div>`);
  };
  const draw = () => {
    setMain(html`${flowStrip("needed")}${pageHead("Skills you need", "For each job you want: which skills, at what level, and why. The AI researches it from your job data and trusted sources; you decide what to keep.", html`<a class="btn" href="#/learn/plan">${icon("calendar")} My plan</a>`)}
      <div class="row mb"><span class="faint small">Target jobs:</span>${targets.map((t) => badge(roles[t].name, "accent"))}<a class="small" href="#/learn/plan">Change</a></div>
      ${resCard()}
      ${targets.length ? targets.map((t) => roleCard(roles[t], c, levels, index)) : empty("No target jobs yet", "Choose 1 to 3 on the Plan page.", html`<a class="btn primary" href="#/learn/plan">Choose target jobs</a>`)}`);
  };
  draw();
  on({
    analyse: async (el) => { if (!needAI()) return; const r = await withBusy(el, () => analysis.analyse(el.dataset.role), "Researching…"); pending[el.dataset.role] = r; draw(); toast("Check the list, untick anything you disagree with, then confirm."); },
    keep: (el) => { const r = pending[el.dataset.role]; const x = r.skills[Number(el.dataset.i)]; x.use = el.checked; },
    confirm: async (el) => { await analysis.confirm(pending[el.dataset.role]); delete pending[el.dataset.role]; toast("Saved. Your plan now follows this list."); viewNeeded(); },
    discard: (el) => { delete pending[el.dataset.role]; draw(); },
    findres: async (el) => {
      if (!(await confirmCost("Find resources for these skills", [{ calls: 4, tier: "heavy" }, { calls: 1, tier: "light" }], "Up to 4 skill stages are searched in public sources (free), and with the AI's web search when it is on. One short AI pass then describes the finds."))) return;
      const t = agent.begin("Find resources for the skills you need", "library");
      try {
        const r = await withBusy(el, () => grow.growSkills({ resources: lib.resources, skills: wanted(), catalog: index, log: (m) => t.step(m), task: t }), "Searching…");
        t.done(`${r.found.length} new finds`);
        toast(r.found.length ? `${r.found.length} new finds for ${[...new Set(r.searched.map((g) => g.name))].join(", ")}. Review them in the Library.` : "No new finds this time. The next run looks in other places.");
      } catch (e) { t.fail(e); throw e; }
      draw();
    },
  });
}

function roleCard(role, c, levels, index) {
  const pend = pending[role.id], saved = c.u.analysis?.[role.id];
  if (pend) {
    return card(iconTitle("spark", `New analysis: ${role.name}`, "market"), html`<p>${pend.summary}</p>
      <div class="table-wrap"><table><thead><tr><th>Keep</th><th>Skill</th><th>Need</th><th>Level needed</th><th>You</th><th>Why and evidence</th></tr></thead><tbody>
      ${pend.skills.map((x, i) => html`<tr><td><input type="checkbox" data-act="keep" data-role="${role.id}" data-i="${i}" ${x.use ? raw("checked") : ""} aria-label="Keep ${x.name}"></td>
        <td><strong>${x.skill && index[x.skill] ? index[x.skill].name : x.name}</strong>${x.skill ? "" : html`<br>${badge("new: becomes your own skill", "info")}`}</td>
        <td>${badge(NEED_TEXT[x.need], NEED_TONE[x.need])}</td><td class="nowrap">${pips(x.level, 5)} <span class="faint small">${STAGE_NAMES[x.level]}</span></td><td>${x.skill ? pips(levels[x.skill] || 0, 5) : "–"}</td>
        <td class="small">${x.why}${x.evidence ? html`<br><span class="faint">${x.evidence}</span>` : ""}${x.sources.length ? html`<br>${x.sources.map((s) => html`${extLink(s.url, s.title || "source")} `)}` : ""}</td></tr>`)}</tbody></table></div>
      <div class="row mt"><button class="primary" data-act="confirm" data-role="${role.id}">Confirm and use in my plan</button><button class="ghost" data-act="discard" data-role="${role.id}">Discard</button></div>`, "", `Based on ${pend.postings} postings and the AI's research`);
  }
  const needs = Object.entries(roleNeeds(role.id, c)).filter(([s]) => index[s]).sort((a, b) => (a[1].need !== "required") - (b[1].need !== "required") || (b[1].any_pct || 0) - (a[1].any_pct || 0));
  return card(iconTitle("target", role.name, "market"), html`
    ${saved ? notice(html`<strong>Your confirmed list</strong> from ${when(saved.at)}. ${saved.summary}`, "good", "check") : notice("This list comes from the hand-made catalog and live postings numbers. Press “Research with AI” for a deeper, sourced analysis.", "", "info")}
    <div class="table-wrap"><table><thead><tr><th>Skill</th><th>Need</th><th>In postings</th><th>You</th><th>Goal</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>
    ${needs.map(([s, e]) => { const goal = e.level_needed || (e.need === "required" ? 4 : 3), have = levels[s] || 0; return html`<tr><td><a href="#/learn/skill/${s}">${index[s].name}</a>${e.ai ? html` ${badge("AI", "accent", "From your confirmed analysis")}` : ""}</td><td>${badge(NEED_TEXT[e.need], NEED_TONE[e.need])}</td><td>${e.any_pct != null ? pct(e.any_pct) : "–"}</td><td>${pips(have, maxDone(index[s]), Math.min(goal, maxDone(index[s])))}</td><td class="small">${have >= goal ? badge("ready", "good") : STAGE_NAMES[goal]}</td><td class="nowrap"><a class="btn small ghost" href="#/learn/test/${s}">Test</a><a class="btn small" href="#/learn/course/${s}">Course</a></td></tr>`; })}
    </tbody></table></div>
    <div class="row mt"><button class="${saved ? "" : "primary"}" data-act="analyse" data-role="${role.id}">${icon("spark")} ${saved ? "Research again" : "Research with AI"}</button></div>`);
}
export { segmented, put };
