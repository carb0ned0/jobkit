// Onboarding, led by the AI: about you (optionally from your old resume) → connect an AI → what you want
// (the AI proposes target jobs and a search) → a market scan → skill analysis → your plan. Every step can be
// skipped and comes back where you left off.
import * as state from "../state.js";
import { $, html, raw, api, post, put, setMain, on, toast, withBusy, num, icon } from "../ui/dom.js";
import { badge, card, empty, notice, segmented, startTask, iconTitle, input, bindForm, extLink } from "../ui/components.js";
import { needAI, refreshChip } from "../ui/ai-ui.js";
import { mountConnect } from "../ui/connect.js";
import * as customRoles from "../custom-roles.js";
import * as ai from "../ai/providers.js";
import * as features from "../ai/features.js";
import * as analysis from "../learn/analysis.js";
import { CATALOG } from "../core/market.js";
import { freeTitles, toggleRole } from "../settings-map.js";
import { normalizeUser } from "../core/learn.js";
import { importFiles } from "./home.js";
import { presetMatch } from "./market.js";

const STEPS = [["start", "Start", "compass"], ["you", "About you", "user"], ["ai", "Connect an AI", "spark"], ["goals", "What you want", "target"], ["market", "Market scan", "chart"], ["skills", "Skills", "learn"], ["plan", "Your plan", "calendar"]];
const LEVELS = [["student", "Student"], ["fresher", "Fresher"], ["junior", "0–2 years"], ["mid", "2–5 years"]];
const ob = () => { const o = { step: 0, data: {}, ...(state.get("meta")?.onboarding || {}) }; o.step = Math.max(0, Math.min(6, Number(o.step) || 0)); o.data ||= {}; return o; };
async function saveOb(patch) { const meta = state.get("meta") || {}; await state.set("meta", { ...meta, onboarding: { ...ob(), ...patch } }); }

export async function viewWelcome() {
  let o = ob();
  if (!state.profile() && o.step > 0 && !o.data?.started) o = { step: 0, data: {} };
  const go = async (step) => { await saveOb({ step }); viewWelcome(); };
  const stepper = html`<div class="steps-bar" role="list">${STEPS.map(([id, label, ic], i) => html`<span role="listitem" class="sb ${i === o.step ? "on" : i < o.step ? "done" : ""}"><span class="ic">${i < o.step ? icon("check") : icon(ic)}</span><span class="hide-sm">${label}</span></span>`)}</div>`;
  const nav = (next = true, back = true, nextLabel = "Next") => html`<div class="row mt">${back && o.step > 0 ? html`<button class="ghost" data-act="back">← Back</button>` : ""}${next ? html`<button class="primary" data-act="next">${nextLabel} →</button>` : ""}<button class="ghost small" data-act="skip-all">Skip setup for now</button></div>`;
  const body = [startStep, youStep, aiStep, goalsStep, marketStep, skillsStep, planStep][o.step](o, nav);
  setMain(html`<div class="welcome">${o.step ? stepper : ""}${body}</div>`);
  if (o.step === 2) mountConnect($("#ob-connect"), { onSaved: () => { refreshChip(); go(3); } });
  on({
    back: () => go(Math.max(0, o.step - 1)),
    next: async () => { if (o.step === 1) await saveYou(); go(Math.min(STEPS.length - 1, o.step + 1)); },
    "skip-all": async () => { await saveOb({ done: true }); location.hash = "#/"; },
    fresh: async () => { if (!state.prefs()) await post("/setup"); await saveOb({ step: 1, data: { started: true } }); viewWelcome(); },
    demo: () => state.enterDemo(),
    level: (el) => saveOb({ data: { ...ob().data, level: el.dataset.v } }).then(viewWelcome),
    resume: (el) => draftFromResume(el),
    role: (el) => toggleTarget(el.dataset.id).then(viewWelcome),
    ownrole: async () => {
      const name = $("#ob-own").value.trim();
      if (!name) return toast("Type the job first.", "bad");
      const pr = JSON.parse(JSON.stringify(state.prefs() || {}));
      const [id] = customRoles.addTo(pr, [customRoles.make({ name, match: [name] })]);
      await put("/settings", { data: pr }); customRoles.applyCustomRoles(pr);
      await toggleTarget(id); toast(`Added “${name}”. The skill analysis will research what it needs.`); viewWelcome();
    },
    propose: (el) => propose(el),
    search: () => startTask(post("/search", { deep: false }), viewWelcome),
    analyse: (el) => analyseAll(el),
    finish: async () => { const hours = Number($("#ob-hours")?.value || 8); await put("/learn/settings", { hours_per_week: hours }); await saveOb({ done: true, step: STEPS.length - 1 }); toast("All set. Here is your home page."); location.hash = "#/"; },
  });
  document.getElementById("main").onkeydown = (e) => { if (e.key === "Enter" && e.target.matches?.("[data-ob-enter]")) { e.preventDefault(); document.querySelector('[data-act="ownrole"]')?.click(); } };
  document.getElementById("main").onchange = async (e) => {
    try {
      if (e.target.id === "setup-files") { toast(await importFiles([...e.target.files])); await saveOb({ step: 2, data: { started: true } }); viewWelcome(); }
      if (e.target.id === "setup-backup") { await state.restore(JSON.parse(await e.target.files[0].text())); toast("Backup loaded"); location.hash = "#/"; }
    } catch (error) { toast(error.message, "bad"); }
  };
}

function startStep() {
  return html`<div class="hero"><span class="ic lg" data-area="home">${icon("compass")}</span><h1>Welcome to JobKit</h1><p class="muted">Find jobs in any field, make an honest one-page resume for each from your own facts, and learn exactly what employers ask for. Setup takes about 10 minutes; the AI does most of the work.</p></div>
    ${notice(state.storageMode() === "folder" ? html`<strong>Your data is saved as files in the data folder on this computer</strong> (and in this browser, for offline use). Nothing is uploaded except what you send to the AI you choose. Change it on <a href="#/data">Your data</a>.` : html`<strong>Your data stays in this browser.</strong> Nothing is uploaded except what you send to the AI you choose.`)}
    <div class="grid-2 stagger">
      <section class="card accent"><h2>${icon("play")} Set me up</h2><p class="muted mt">Answer a few questions. The AI drafts your facts, suggests target jobs, scans the market and builds your plan.</p><button class="primary" data-act="fresh">Start</button></section>
      <section class="card" data-area="ai"><h2><span class="ic">${icon("bolt")}</span> Try the demo</h2><p class="muted mt">A sample person with jobs, applications and a course, and sample AI answers. Separate from your data.</p><button data-act="demo">Try the demo</button></section>
      <section class="card"><h2>${icon("file")} I have JobKit files</h2><p class="muted mt">master_cv.yaml, job_preferences.yaml, learning.yaml, jobs.json from the desktop version.</p><label class="btn">Choose files<input type="file" id="setup-files" multiple accept=".yaml,.yml,.json"></label></section>
      <section class="card"><h2>${icon("db")} I have a backup</h2><p class="muted mt">A file made with “Download backup”.</p><label class="btn">Choose backup<input type="file" id="setup-backup" accept=".json"></label></section>
    </div>`;
}

function youStep(o, nav) {
  const p = state.profile()?.person || {}, ex = /example/i.test(p.name || "");
  return card(iconTitle("user", "About you", "you"), html`<p class="muted">Only hard facts. The AI writes the sentences later, and only from what you give.</p>
    <div class="form-grid"><div>${input("Full name", "person.name", ex ? "" : p.name)}</div><div>${input("Email", "person.email", ex ? "" : p.email, { type: "email" })}</div><div>${input("City", "person.city", ex ? "" : p.city)}</div>
    <div><label>Experience</label><div class="seg" role="radiogroup" aria-label="Experience">${LEVELS.map(([v, t]) => html`<button type="button" role="radio" aria-checked="${String(!!((o.data?.level || "fresher") === v))}" class="${(o.data?.level || "fresher") === v ? "on" : ""}" data-act="level" data-v="${v}">${t}</button>`)}</div></div></div>
    <h3>${icon("file")} Have an old resume or LinkedIn summary?</h3><p class="faint small">Paste it and the AI copies the facts into your master CV. Every line is marked “Facts missing” until you check it.</p>
    <textarea id="ob-resume" rows="6" placeholder="Paste your resume text here (optional)"></textarea>
    <div class="row mt"><button data-act="resume">${icon("spark")} Draft my facts from it</button><span class="faint small" id="ob-resume-out"></span></div>
    ${nav()}`);
}
async function saveYou() {
  const prof = JSON.parse(JSON.stringify(state.profile() || {}));
  const val = (path) => document.querySelector(`[data-path="${path}"]`)?.value?.trim();
  prof.person = { ...(prof.person || {}), name: val("person.name") || prof.person?.name, email: val("person.email") || prof.person?.email, city: val("person.city") ?? prof.person?.city };
  if (prof.person.name) { try { await put("/profile", { data: prof }); } catch (e) { toast(e.message, "bad"); } }
}
async function draftFromResume(el) {
  const text = $("#ob-resume").value.trim();
  if (!text) return toast("Paste your resume text first.", "bad");
  if (!needAI()) return;
  const r = await withBusy(el, () => features.factsFromResume(text), "Reading…");
  const prof = JSON.parse(JSON.stringify(state.profile() || {}));
  const id = (s, i) => `${String(s || "x").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 20)}-${i}`;
  prof.person = { ...(prof.person || {}), ...Object.fromEntries(Object.entries(r.person || {}).filter(([, v]) => v && (!Array.isArray(v) || v.length))) };
  if (/example/i.test(prof.person.email || "")) prof.person.email = r.person?.email || "";
  prof.experience = (r.experience || []).map((e, i) => ({ id: id(e.company, i), company: e.company || "Company", title: e.title || "Title", location: e.location || "", dates: e.dates || "", bullets: (e.lines || []).map((l, j) => ({ id: id(e.company, `${i}-${j}`), label: "", text: "", confidence: "needs-input", facts: { did: l.did || "", tools: l.tools || "", result: l.result || "", how: "hand" }, question: "Check these facts, then press “Write it for me”." })) }));
  prof.projects = (r.projects || []).map((p, i) => ({ id: id(p.name, i), name: p.name || "Project", tagline: "", text: p.text || "", tech: p.tech || "", links: p.url ? [{ label: "Link", url: p.url }] : [], confidence: "study-first" }));
  prof.skills = (r.skills || []).map((n) => ({ name: String(n), group: "Skills", level: "used" }));
  prof.education = (r.education || []).map((e, i) => ({ id: id(e.school, i), school: e.school || "", degree: e.degree || "", dates: e.dates || "", location: "" }));
  delete prof.summaries;
  if (!prof.person.name) prof.person.name = "Your name";
  try { await put("/profile", { data: prof }); $("#ob-resume-out").textContent = `Drafted ${prof.experience.length} roles, ${prof.projects.length} projects, ${prof.skills.length} skills. Check them on the Master CV page later.`; toast("Facts drafted. You will check each line later."); }
  catch (e) { toast(e.message, "bad"); }
}

function aiStep(o, nav) {
  const st = ai.status();
  return card(iconTitle("spark", "Connect an AI", "ai"), html`${st.mode === "ok" ? notice(html`<strong>${st.text}.</strong> You are ready. You can add more connections later on the AI page.`, "good", "check") : html`<p>The AI researches the market, analyses skills and builds your courses. Pick how it should run; the steps take about two minutes. You can change it any time on the AI page.</p>`}
    <div id="ob-connect" class="mt"></div>${nav(true, true, st.mode === "ok" ? "Next" : "Skip for now")}`);
}

async function toggleTarget(id) {
  const u = normalizeUser(state.get("learning")), set = new Set(u.targets);
  if (set.has(id)) set.delete(id); else set.add(id);
  u.targets = [...set].slice(0, 3);
  await state.set("learning", u);
  const p = JSON.parse(JSON.stringify(state.prefs() || {}));
  if (p.titles) {
    toggleRole(p, CATALOG.roles, id, set.has(id));
    if (set.has(id) && CATALOG.roles.find((x) => x.id === id)?.kind && (p.titles.scope || "engineering") === "engineering") p.titles.scope = "chosen"; // jobs outside engineering
    await put("/settings", { data: p });
  }
}
function goalsStep(o, nav) {
  const u = state.learning(), groups = [...new Set(CATALOG.roles.map((r) => r.group))], d = o.data || {};
  return card(iconTitle("target", "What do you want to do?", "market"), html`<p class="muted">Say it in your own words, or pick kinds of job below.</p>
    <textarea id="ob-wish" rows="3" placeholder="For example: customer support in Bengaluru, a nursing job abroad, or building AI products at a startup">${d.wish || ""}</textarea>
    <div class="row mt"><button class="primary" data-act="propose">${icon("spark")} Suggest my target jobs</button>${d.why ? html`<span class="faint small">${d.why}</span>` : ""}</div>
    <div class="row mt"><input id="ob-own" class="search" placeholder="Not in the list? Type any job, for example: dental nurse" data-ob-enter><button data-act="ownrole">${icon("plus")} Add this kind of job</button></div>
    ${(state.prefs()?.ui?.custom_roles || []).length ? html`<p class="faint small mt">Your own kinds of job</p><div class="chips">${state.prefs().ui.custom_roles.map((r) => html`<button type="button" class="chip ${u.targets.includes(r.id) ? "on" : ""}" data-act="role" data-id="${r.id}" aria-pressed="${String(!!(u.targets.includes(r.id)))}">${r.name}</button>`)}</div>` : ""}
    ${groups.filter((g) => g !== "Your own kinds of job").map((g) => html`<p class="faint small mt">${g}</p><div class="chips">${CATALOG.roles.filter((r) => r.group === g).map((r) => html`<button type="button" class="chip ${u.targets.includes(r.id) ? "on" : ""}" data-act="role" data-id="${r.id}" aria-pressed="${String(!!(u.targets.includes(r.id)))}">${r.name}</button>`)}</div>`)}
    <p class="faint small mt">Choose up to 3. They set your job search and your learning plan.</p>${nav(u.targets.length > 0)}`);
}
async function propose(el) {
  const wish = $("#ob-wish").value.trim();
  if (!wish) return toast("Write a sentence about what you want first.", "bad");
  if (!needAI()) return;
  const level = (LEVELS.find((l) => l[0] === (ob().data?.level || "fresher")) || [0, "fresher"])[1];
  const r = await withBusy(el, () => features.proposeTargets(wish, level, CATALOG.roles), "Thinking…");
  let ids = (r.roles || []).filter((id) => CATALOG.roles.some((x) => x.id === id)).slice(0, 3);
  const fresh = (r.new_roles || []).filter((x) => x?.name).slice(0, Math.max(0, 3 - ids.length)).map((x) => customRoles.make(x));
  if (fresh.length) { const pr = JSON.parse(JSON.stringify(state.prefs() || {})); ids = [...ids, ...customRoles.addTo(pr, fresh)]; await put("/settings", { data: pr }); customRoles.applyCustomRoles(pr); }
  const u = normalizeUser(state.get("learning")); u.targets = ids.length ? ids : u.targets; await state.set("learning", u);
  const p = JSON.parse(JSON.stringify(state.prefs() || {}));
  if (p.titles) {
    p.ui = { ...(p.ui || {}), roles: [] };
    const nonEng = ids.length && ids.every((id) => CATALOG.roles.find((x) => x.id === id)?.kind);
    if (nonEng) p.titles.focus_words = []; // start clean: the example's engineering words (ai, ml, llm…) would pull in other jobs
    for (const id of ids) toggleRole(p, CATALOG.roles, id, true);
    if (ids.some((id) => CATALOG.roles.find((x) => x.id === id)?.kind)) p.titles.scope = "chosen"; // any field, not only engineering
    // only jobs outside engineering: engineering title words (engineer, developer) should not pull in other jobs
    if (nonEng) {
      p.titles.role_words = [];
      // the job feeds are searched with these words: use the words for these jobs, not the engineering examples
      const words = [...new Set([...(r.focus_words || []), ...ids.flatMap((id) => (CATALOG.roles.find((x) => x.id === id)?.match || []).slice(0, 2))])].filter((w) => w.length >= 3 && w.length <= 30).slice(0, 8);
      if (words.length) p.search_words = words;
    }
    for (const w of r.focus_words || []) if (!(p.titles.focus_words || []).includes(w)) (p.titles.focus_words ||= []).push(w);
    const freed = freeTitles(p, r.focus_words || []);
    if (freed.length) toast(`So these jobs can show, these words are no longer hidden: ${freed.join(", ")}.`);
    if (Number.isFinite(Number(r.max_years))) { p.experience = { ...(p.experience || {}), max_years: Number(r.max_years), stretch_years: Number(r.max_years) + 1 }; }
    if (r.places) p.places = { ...(p.places || {}), india: r.places.india !== false, remote: r.places.remote !== false, abroad: r.places.abroad || "sponsorship" };
    if (Number.isFinite(Number(r.pay_floor_lpa))) p.pay = { ...(p.pay || {}), floor_lpa: Number(r.pay_floor_lpa) };
    p.ui.setup_done = true;
    await put("/settings", { data: p });
  }
  await saveOb({ data: { ...ob().data, wish, why: r.why || "" } });
  viewWelcome();
}

function marketStep(o, nav) {
  const items = state.get("postings")?.items || [], prefs = state.prefs() || {};
  const mine = items.filter((x) => presetMatch(x, prefs));
  const comp = {}; for (const x of mine) comp[x.company] = (comp[x.company] || 0) + 1;
  return card(iconTitle("chart", "What the market looks like for you", "market"), html`${items.length ? html`<div class="kpis"><div class="kpi"><div class="v">${num(mine.length)}</div><div class="l">jobs match your targets</div><div class="s">of ${num(items.length)} postings read</div></div><div class="kpi"><div class="v">${Object.keys(comp).length}</div><div class="l">companies hiring</div><div class="s">${Object.entries(comp).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k).join(", ")}</div></div></div>
      <p class="faint small">See trends and AI insights later on the Job market page.</p>` : html`<p>Run a first search: JobKit reads company job boards and public feeds (about a minute).</p>`}
    <div class="row mt"><button class="${items.length ? "" : "primary"}" data-act="search">${icon("search")} ${items.length ? "Search again" : "Run my first search"}</button></div>${nav(true)}`);
}

function skillsStep(o, nav) {
  const u = state.learning(), names = Object.fromEntries(CATALOG.roles.map((r) => [r.id, r.name]));
  return card(iconTitle("learn", "The skills you need", "learn"), html`<p class="muted">The AI researches each target job: which skills, what level, and why. You can change the list later on “Skills you need”.</p>
    <ul class="list">${u.targets.map((t) => html`<li class="spread"><span>${names[t] || t}</span>${u.analysis?.[t] ? badge(`${u.analysis[t].skills.filter((x) => x.use !== false).length} skills`, "good") : badge("not analysed")}</li>`)}</ul>
    <div class="row mt"><button class="primary" data-act="analyse">${icon("spark")} Analyse my target jobs</button></div>${nav(true)}`);
}
async function analyseAll(el) {
  if (!needAI()) return;
  await withBusy(el, async () => { for (const t of state.learning().targets) { const r = await analysis.analyse(t); await analysis.confirm(r); } }, "Researching…");
  toast("Done. Your plan uses these skills.");
  viewWelcome();
}

function planStep(o) {
  const u = state.learning();
  return card(iconTitle("calendar", "Your plan", "learn"), html`<p class="muted">How many hours a week can you learn? JobKit builds a week-by-week plan: lessons, practice, small projects and review.</p>
    <label for="ob-hours">Hours a week</label><input id="ob-hours" type="number" min="2" max="40" value="${u.hours_per_week || 8}">
    <div class="row mt"><button class="ghost" data-act="back">← Back</button><button class="primary" data-act="finish">Finish and go to Home</button></div>`);
}
export { empty };
