// The app's API, answered inside the browser. Same addresses and answers as jobkit/api.py,
// so the interface works the same way on GitHub Pages and on your own computer.
import * as state from "./state.js";
import * as tasks from "./tasks.js";
import { DATA } from "./state.js";
import { daysAgo, todayIso, nowIso } from "./core/common.js";
import * as store from "./core/store.js";
import * as sources from "./core/sources.js";
import { judge, titleIsWanted, readPlace, requiredYears, readPay } from "./core/filters.js";
import * as market from "./core/market.js";
import * as resume from "./core/resume.js";
import * as tailor from "./core/tailor.js";
import * as learn from "./core/learn.js";
import * as trust from "./core/trust.js";
import * as grow from "./market-grow.js";

export const TAILORED_HEADER = "# Resume for one job. Only chooses and rewords what is in the master CV.";
export const PROFILE_HEADER = "# MASTER CV: every true fact about your work. Every tailored resume is built only from this.\n# confidence: ready (explain it without notes) · study-first (true, study before claiming) · needs-input (facts missing)\n# Never write an employer's internal system names, client names, internal web addresses or code here.";
export const PREFS_HEADER = "# What the job finder looks for. Edited in the app (Search settings) or here.";

export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
const need = (cond, msg, status = 400) => { if (!cond) throw new ApiError(status, msg); };

// ---------------------------------------------------------------- context
export function ctx() {
  return { u: state.learning(), master: state.profile() || {}, snaps: state.allSnaps(), health: DATA.links, github: DATA.github, discover: state.discoverCache(), taxonomy: DATA.taxonomy };
}
const saveLearning = (c) => state.set("learning", c.u);
const prefs = () => state.prefs() || {};
const masterObj = () => new resume.Master(state.profile() || {});
const levelsNow = () => learn.myLevels(ctx());

// The page registers how to measure a resume's height (it needs a real browser page).
let measurer = null;
export const setMeasurer = (fn) => { measurer = fn; };

// ---------------------------------------------------------------- shapes
const SUMMARY_KEYS = ["number", "score", "title", "company", "location", "place_kind", "place_note", "lane", "years_label", "years_min", "stretch", "pay_label", "pay_min_lpa", "pay_max_lpa", "posted", "status", "url", "source", "resume", "applied_on", "first_seen", "visa", "notes_file"];
export function jobSummary(r) {
  const meta = r.meta || {};
  const follow = r.status === "applied" && (daysAgo(r.applied_on) || 0) >= 7 && !meta.followed_up;
  const out = Object.fromEntries(SUMMARY_KEYS.map((k) => [k, r[k] ?? null]));
  const app = state.apps()[r.number];
  return { ...out, closed: !!r.closed, age: daysAgo(r.posted), credit: sources.CREDIT[r.source] || "", follow_up: follow, meta, has_app: !!app?.tailored, role: market.classify(r.title || ""), withdraw_note: r.status === "withdrawn" ? (r.history || []).filter((h) => h.to === "withdrawn").at(-1)?.note || "" : "" };
}
const jobFull = (r) => ({ ...jobSummary(r), description: r.description || "", why: r.why || [], history: r.history || [], hidden_reason: r.hidden_reason || null });
function record(number) {
  const db = state.jobsDb(), r = store.find(db, number);
  need(r, `There is no job number ${number}.`, 404);
  return [db, r];
}
const saveJobs = (db) => state.set("jobs", db);

export function profileHealth(data) {
  data = data || {};
  const todo = [], counts = {};
  const person = data.person || {};
  if (!person.name || !person.email) todo.push({ where: "Your details", kind: "needs-input", text: "Add your name and email." });
  for (const e of data.experience || []) {
    if (e.check) todo.push({ where: e.company || e.id, kind: "check", text: e.check });
    for (const b of e.bullets || []) {
      const lv = b.confidence || "ready";
      counts[lv] = (counts[lv] || 0) + 1;
      const where = b.label || b.id;
      if (lv === "needs-input") todo.push({ where, kind: "needs-input", text: b.question || "Facts are missing." });
      if (b.check) todo.push({ where, kind: "check", text: b.check });
    }
  }
  for (const p of data.projects || []) if (p.check) todo.push({ where: p.name, kind: "check", text: p.check });
  if (counts["study-first"]) todo.push({ where: "Lines to study", kind: "study-first", text: `${counts["study-first"]} lines are true but marked study-first. Study each, then mark it ready to use it.` });
  const order = { "needs-input": 0, check: 1, "study-first": 2 };
  return { todo: todo.sort((a, b) => (order[a.kind] ?? 3) - (order[b.kind] ?? 3)), counts };
}

// ---------------------------------------------------------------- checks
export function checkPrefs(d) {
  need(d && typeof d === "object" && !Array.isArray(d), "The settings must be a set of named values (a YAML mapping).");
  const pay = d.pay || {}, exp = d.experience || {};
  need(Number(pay.floor_lpa ?? 0) >= 0, "The pay floor cannot be negative.");
  const mx = Number(exp.max_years ?? 2);
  need(mx >= 0 && mx <= 40, "Max years must be between 0 and 40.");
  need(Number(exp.stretch_years ?? 0) >= 0, "Stretch years cannot be negative.");
  const every = Number(d.automation?.search_every_hours ?? 0);
  need(every >= 0 && every <= 168, "Search every: 0 to 168 hours.");
  const scope = d.titles?.scope || "engineering";
  need(["engineering", "chosen", "everything"].includes(scope), "titles > scope must be engineering, chosen or everything.");
  if (scope === "engineering") need(d.titles?.role_words?.length, "titles > role_words cannot be empty, or no job will match.");
  if (scope === "chosen") need(d.titles?.role_words?.length || d.titles?.focus_words?.length, "Choose at least one kind of job (or add title words), or no job will match.");
  for (const b of d.company_boards || []) {
    need(b && b.name && b.slug, "Every company board needs a name and a slug.");
    need(sources.BOARD_FETCHERS[b.ats], `Unknown job board service '${b.ats}' for ${b.name}.`);
    need(/^[\w.%-]+$/.test(String(b.slug)), `The slug for ${b.name} has odd characters.`);
  }
}
export function checkProfile(d) {
  need(d && typeof d === "object" && !Array.isArray(d), "The master CV must be a set of named values (a YAML mapping).");
  need(d.person?.name, "Your name is missing (person > name).");
  const seen = new Set();
  const newId = (v, what) => { need(v && /^[\w-]+$/.test(String(v)), `Every ${what} needs an id made of letters, numbers and dashes.`); need(!seen.has(v), `The id '${v}' is used twice. Ids must be unique.`); seen.add(v); };
  for (const e of d.experience || []) {
    newId(e.id, "experience entry");
    need(e.company && e.title, `Experience '${e.id}' needs a company and a title.`);
    for (const b of e.bullets || []) {
      newId(b.id, "line");
      need(String(b.text || "").trim() || (b.confidence || "ready") === "needs-input", `Line "${b.label || b.id}" has no text. Fill in its facts and press “Write it for me”, or mark it “Facts missing”.`);
      need(["ready", "study-first", "needs-input"].includes(b.confidence || "ready"), `Line '${b.id}': confidence must be ready, study-first or needs-input.`);
    }
  }
  for (const p of d.projects || []) { newId(p.id, "project"); need(p.name && p.text, `Project '${p.id}' needs a name and text.`); }
  for (const kind of ["education", "publications", "certifications"]) for (const it of d[kind] || []) newId(it.id, kind === "education" ? "education entry" : kind.slice(0, -1));
  for (const s of d.skills || []) { need(s.name, "Every skill needs a name."); need(["used", "ai-built", "course"].includes(s.level || "used"), `Skill '${s.name}': level must be used, ai-built or course.`); }
}
const checkTailored = (t) => { need(t && typeof t === "object", "The resume plan must be a set of named values."); for (const k of ["experience", "projects", "skills", "certifications", "publications"]) need(Array.isArray(t[k] ?? []), `'${k}' must be a list.`); };

// ---------------------------------------------------------------- search
const GROUPS = [["title has", "title has a word you avoid"], ["asks for", "asks for more years than your limit"], ["pay tops out", "pay below your floor"], ["pay starts at", "pay so high that it is a senior job"], ["remote, but", "remote, but closed to your country"], ["abroad", "abroad without visa help"], ["posted", "too old"], ["level is", "senior level"], ["posting says", "posting has a phrase on your never list"], ["place is on", "place on your skip list"]];
export const reasonGroup = (r) => (GROUPS.find(([s]) => r.startsWith(s)) || [null, r])[1];

export async function runSearch({ deep = false, only = null, log = () => {} } = {}) {
  const p = prefs();
  need(p.titles, "Set up your search settings first.");
  const extra = deep ? [...market.CATALOG.boards, ...grow.discovered()] : [];
  log(deep ? `Search everything: reading ${extra.length + (p.company_boards || []).length} company boards (every department) and every job feed, with no filters. This takes 2 to 5 minutes…` : "Looking for jobs. This takes about a minute…");
  // Which postings need their full text: all of them for "Search everything" or an any-job search; otherwise titles that fit or look technical.
  const scope = p.titles?.scope || "engineering";
  // (Only SmartRecruiters needs one extra request per posting for its text; the other boards send all text at once.)
  const wanted = deep ? (t) => titleIsWanted(t, p) : scope === "everything" ? null : (t) => titleIsWanted(t, p) || (scope === "engineering" && market.classify(t) !== "non-tech");
  const { jobs, boardsOk, errors, runs } = await sources.collect(p, { only, wanted, log, extraBoards: extra, everything: deep, keys: state.get("source_keys") || {} });
  // each source's last result, for the Sources table (how many postings, or why it failed)
  const lastRuns = { ...(state.get("source_runs") || {}) }, at = nowIso();
  for (const r of runs || []) lastRuns[r.key] = { n: r.n, error: r.error || "", at };
  await state.set("source_runs", lastRuns);
  log(`Read ${jobs.length} postings. Checking them against your settings…`);
  // A compact copy of recent postings, so the settings page can preview "how many jobs would show".
  const compact = jobs.slice(0, 3000).map((j) => ({ source: j.source, company: j.company, ext_id: j.ext_id, title: j.title, location: j.location, remote: j.remote, country: j.country, regions: j.regions, visa: j.visa, posted: j.posted, level: j.level, kind: j.kind, pay: j.pay, pay_text: j.pay_text, url: j.url, description: String(j.description || "").slice(0, 2000) }));
  await state.set("lastfetch", { when: nowIso(), total: jobs.length, jobs: compact });
  const kept = [], hidden = {}, rows = [], near = {};
  const postings = [];
  for (const job of jobs) {
    const v = judge(job, p);
    postings.push(compactPosting(job, v, p));
    if (v.keep) { kept.push([job, v]); continue; }
    hidden[store.keyOf(job)] = v.reason;
    const right = titleIsWanted(job.title, p);
    if (right) { const g = reasonGroup(v.reason); near[g] = (near[g] || 0) + 1; }
    rows.push({ right_title: right ? "yes" : "", why_hidden: v.reason, title: job.title, company: job.company, location: job.location, source: job.source, url: job.url });
  }
  await savePostings(postings);
  const bySource = {};
  for (const j of jobs) bySource[j.source] = (bySource[j.source] || 0) + 1;
  const researchLog = state.get("research_log") || [];
  const families = {}, countries = new Set();
  for (const x of postings) { families[x.role] = (families[x.role] || 0) + 1; if (x.country) countries.add(x.country); }
  const entry = { at: nowIso(), deep, fetched: jobs.length, kept: kept.length, boards: boardsOk.size, companies: new Set(jobs.map((j) => j.company)).size, families: Object.keys(families).length, byFamily: families, countries: countries.size, bySource, errors, stored: (state.get("postings")?.items || []).length };
  entry.change = grow.compare(entry, researchLog.find((r) => r.deep === deep));
  // Grow coverage: look for the job boards of companies seen in the feeds (only on full searches).
  if (!only && jobs.length) { try { const g = await grow.grow(jobs, { log }); entry.discovered = g.found.length; entry.tried = g.tried; } catch (e) { log(`Looking for new job boards failed: ${e.message}`); } }
  await state.set("research_log", [entry, ...researchLog].slice(0, 40));
  const db = state.jobsDb();
  const added = store.merge(db, kept, hidden, boardsOk);
  db.last_run = { when: new Date().toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }), at: nowIso(), fetched: jobs.length, kept: kept.length, new: added.length, errors, boards: boardsOk.size, deep };
  await saveJobs(db);
  rows.sort((a, b) => (a.right_title !== "yes") - (b.right_title !== "yes") || a.why_hidden.localeCompare(b.why_hidden) || a.company.localeCompare(b.company));
  await state.set("hidden", rows.slice(0, 3000));
  if (!only && jobs.length) {
    try {
      const snap = market.record(jobs, p, deep ? "deep" : "search");
      const list = state.snaps().filter((s) => s.date !== snap.date || s.postings * 0.8 > snap.postings);
      if (!list.some((s) => s.date === snap.date)) list.push(snap);
      await state.set("snaps", list.sort((a, b) => a.date.localeCompare(b.date)).slice(-90));
      log(`Market numbers saved: ${snap.postings} postings.`);
    } catch (e) { log(`Market numbers were not saved: ${e.message}`); }
  }
  added.sort((a, b) => (b.score || 0) - (a.score || 0));
  log(`${kept.length} jobs match your settings. ${added.length} are new since the last search.`);
  if (errors.length) log(`${errors.length} sources did not answer: ${errors.join("; ")}`);
  return { fetched: jobs.length, kept: kept.length, new: added.map((r) => r.number), near_misses: near, errors, boards: boardsOk.size, deep };
}

// A small record of every posting read (no full text), for the Job market page. Kept 30 days, 20,000 at most.
function compactPosting(job, v, p) {
  const text = `${job.title || ""}\n${String(job.description || "").slice(0, 3000)}`;
  const years = v.years_min !== undefined ? v.years_min : requiredYears(text)[0];
  const pay = v.pay_min_lpa !== undefined ? [v.pay_min_lpa, v.pay_max_lpa] : readPay(job, p).slice(0, 2);
  return { k: `${String(job.company).toLowerCase()}|${String(job.title).toLowerCase()}`, title: String(job.title || "").slice(0, 140), company: String(job.company || "").slice(0, 80), location: String(job.location || "").slice(0, 80),
    place: v.place_kind || readPlace(job)[0], role: market.classify(job.title || ""), years, pay_min: pay[0] ?? null, pay_max: pay[1] ?? null, posted: job.posted || "", source: job.source, url: job.url, visa: !!job.visa, country: String(job.country || "").slice(0, 3).toUpperCase(), seen: todayIso() };
}
async function savePostings(fresh) {
  const old = state.get("postings")?.items || [];
  const map = new Map(old.filter((x) => (daysAgo(x.seen) ?? 0) <= 30).map((x) => [x.k, x]));
  for (const x of fresh) map.set(x.k, { ...(map.get(x.k) || {}), ...x });
  const items = [...map.values()].sort((a, b) => String(b.seen).localeCompare(String(a.seen)) || String(b.posted).localeCompare(String(a.posted))).slice(0, 20000);
  await state.set("postings", { updated: nowIso(), items, sorted: market.CATALOG.roles.map((r) => r.id).join(",") });
}

// ---------------------------------------------------------------- resume build
export async function buildResume(number, tailored, { trim = true, log = () => {} } = {}) {
  need(measurer, "The resume can only be built with the app page open.");
  const master = masterObj();
  let T = JSON.parse(JSON.stringify(tailored));
  let report = resume.checkReport(T, master);
  if (!report.ok) { log(`NOT BUILT. ${report.problems.length} problem(s).`); return { ...report, tailored: T }; }
  let fitted = await resume.fit(master, T, measurer);
  let tries = 0;
  while (trim && fitted.fill > 1.0 && fitted.scale <= resume.MIN_SCALE + 0.001 && tries < 4) {
    const entry = (T.experience || []).reduce((a, b) => ((b.bullets || []).length > (a?.bullets || []).length ? b : a), null);
    if (!entry || entry.bullets.length <= 3) break;
    const removed = entry.bullets.pop();
    log(`Too long: removed the weakest line (${typeof removed === "string" ? removed : removed.id}) and building again.`);
    fitted = await resume.fit(master, T, measurer);
    tries++;
  }
  report = resume.checkReport(T, master);
  const html = resume.render(master, T, fitted.scale);
  const pages = fitted.fill == null ? 1 : Math.max(1, Math.ceil(fitted.fill - 0.005));
  Object.assign(report, { pages, fill: fitted.fill, scale: fitted.scale, size_pt: Math.round(resume.BASE_PT * fitted.scale * 10) / 10, tailored: T });
  if (pages > 1) {
    const over = fitted.fill > 1 ? ` It is about ${Math.round((fitted.fill - 1) * 100)}% too long.` : "";
    return { ...report, ok: false, too_long: true, problems: [`The resume needs ${pages} pages even at the smallest text size.${over} Remove some lines and build again.`] };
  }
  const apps = state.apps();
  apps[number] = { ...(apps[number] || {}), tailored: T, html, text: resume.plainText(html), built: nowIso() };
  await state.set("apps", apps);
  const [db, r] = record(number);
  r.resume = "built";
  if (["new", "shortlisted", "hidden"].includes(r.status)) store.setStatus(r, "tailored", "resume built");
  await saveJobs(db);
  log(`BUILT: 1 page, ${fitted.fill ? Math.round(fitted.fill * 100) + "% of the page used" : "page fill not measured"}, text size ${report.size_pt} pt`);
  return report;
}

export function draftFor(number) {
  const [, r] = record(number);
  return tailor.draft(r, state.profile() || {});
}
export async function saveTailored(number, T) {
  const apps = state.apps();
  apps[number] = { ...(apps[number] || {}), tailored: T, saved: nowIso() };
  await state.set("apps", apps);
}

// ---------------------------------------------------------------- routes
const routes = [];
const R = (method, pattern, fn) => routes.push([method, new RegExp(`^${pattern}$`), fn]);
const taskOut = (t) => ({ task: tasks.pub(t) });

R("GET", "/setup", () => ({ data_dir: "this browser", has_profile: !!state.profile(), has_prefs: !!state.prefs() }));
R("POST", "/setup", async () => {
  if (!state.prefs()) await state.saveDoc("prefs", state.parseYaml(DATA.examples.prefs), DATA.examples.prefs);
  if (!state.profile()) await state.saveDoc("profile", state.parseYaml(DATA.examples.master_cv), DATA.examples.master_cv);
  return { data_dir: "this browser", has_profile: true, has_prefs: true };
});

R("GET", "/overview", () => {
  const db = state.jobsDb(), sums = Object.values(db.jobs).map(jobSummary), counts = {};
  for (const s of sums) if (!(s.status === "new" && s.closed)) counts[s.status] = (counts[s.status] || 0) + 1;
  const d = new Date(), monday = new Date(d); monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const weekStart = monday.toISOString().slice(0, 10);
  const p = prefs(), auto = p.automation || {};
  let top = [];
  try {
    const c = ctx(), merged = {};
    for (const role of c.u.targets) for (const [s, e] of Object.entries(learn.roleNeeds(role, c))) if (e.any_pct) merged[s] = Math.max(merged[s] || 0, e.any_pct);
    const names = Object.fromEntries(market.catalogSkills().map((s) => [s.id, s.name])), lv = learn.myLevels(c);
    top = Object.entries(merged).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([s, pct]) => ({ id: s, name: names[s] || s, pct, level: lv[s] || 0 }));
  } catch { /* no data yet */ }
  return {
    data_dir: "this browser", has_profile: !!state.profile(), has_prefs: !!state.prefs(), counts,
    applied_this_week: sums.filter((s) => s.applied_on && s.applied_on >= weekStart).length, weekly_goal: Number(auto.weekly_goal || 6),
    top_new: sums.filter((s) => s.status === "new" && !s.closed).sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 6),
    follow_ups: sums.filter((s) => s.follow_up).slice(0, 10), ready_to_send: sums.filter((s) => s.status === "tailored").slice(0, 10),
    last_run: db.last_run || null, schedule: { every_hours: Number(auto.search_every_hours || 0), next: state.get("meta")?.next_search || null },
    profile_todo: state.profile() ? profileHealth(state.profile()).todo.slice(0, 8) : [], learning: learn.summary(ctx()), top_skills: top,
    market_date: state.allSnaps().at(-1)?.date || null,
  };
});

R("GET", "/jobs", () => { const db = state.jobsDb(); return { jobs: Object.values(db.jobs).map(jobSummary), last_run: db.last_run || null, statuses: store.STATUSES, roles: market.roles().map((r) => ({ id: r.id, name: r.name })) }; });
R("GET", "/jobs/(\\d+)", (m) => { const [, r] = record(m[1]); const app = state.apps()[r.number] || {}; return { job: jobFull(r), fit: tailor.fit(r, levelsNow()), app: { exists: !!app.tailored, pdf: app.html ? "built" : null, notes: !!app.notes } }; });
R("POST", "/jobs/(\\d+)/status", async (m, b) => {
  need(store.STATUSES.includes(b.status), "Unknown status.");
  const [db, r] = record(m[1]);
  store.setStatus(r, b.status, String(b.note || "").slice(0, 300));
  if (b.status === "applied") (r.meta ||= {}).applied = true;
  await saveJobs(db);
  return { job: jobSummary(r) };
});
R("POST", "/jobs/(\\d+)/meta", async (m, b) => {
  const [db, r] = record(m[1]);
  const meta = (r.meta ||= {});
  for (const k of ["referral_asked", "followed_up", "applied", "resume_checked"]) if (k in b) meta[k] = !!b[k];
  for (const k of ["note", "contact"]) if (k in b) meta[k] = String(b[k] || "").slice(0, 2000);
  await saveJobs(db);
  return { job: jobSummary(r) };
});
R("POST", "/jobs", async (m, b) => {
  const url = String(b.url || "").trim(), company = String(b.company || "").trim(), title = String(b.title || "").trim();
  const text = String(b.text || "").trim(), location = String(b.location || "").trim();
  need(!url || /^https?:\/\//.test(url), "The link must start with https://");
  let found = null;
  if (url && !text) { try { found = await sources.fromBoardUrl(url, company || null); } catch { found = null; } }
  if (!found) {
    need(company && title && text, "This link cannot be read directly. Paste the posting text and fill in the company and title (or press “Read it with AI”).");
    found = sources.newJob({ source: "manual", company, ext_id: url || `${company}|${title}`, title, location, url, description: text });
  }
  if (location && !found.location) found.location = location;
  const db = state.jobsDb();
  const [r, created] = store.addManual(db, found, judge(found, prefs(), true));
  await saveJobs(db);
  return { job: jobSummary(r), created };
});
// Add a posting from the Job market page (it keeps no full text; open the posting for details).
R("POST", "/jobs/quick", async (m, b) => {
  need(b.title && b.company, "This posting has no title or company.");
  const found = sources.newJob({ source: "manual", company: b.company, ext_id: b.url || `${b.company}|${b.title}`, title: b.title, location: b.location || "", url: b.url || "", posted: b.posted || "", description: "" });
  const db = state.jobsDb();
  const [r, created] = store.addManual(db, found, judge(found, prefs(), true));
  await saveJobs(db);
  return { job: jobSummary(r), created };
});
R("GET", "/hidden", (m, b, q) => {
  const rows = state.get("hidden") || [];
  let picked = rows.filter((r) => q.get("near") !== "1" || r.right_title === "yes");
  const query = (q.get("q") || "").toLowerCase();
  if (query) picked = picked.filter((r) => `${r.title} ${r.company} ${r.why_hidden}`.toLowerCase().includes(query));
  const reasons = {};
  for (const r of rows) if (r.right_title === "yes") { const g = reasonGroup(r.why_hidden || ""); reasons[g] = (reasons[g] || 0) + 1; }
  return { rows: picked.slice(0, 500), total: picked.length, all: rows.length, reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 12) };
});
R("POST", "/search", (m, b) => taskOut(tasks.start("search", b.deep ? "Deep job search" : "Job search", (log) => runSearch({ deep: !!b.deep, log }))));
R("GET", "/tasks/(\\w+)", (m) => { const t = tasks.get(m[1]); need(t, "That task is no longer known (the page was reloaded).", 404); return taskOut(t); });
R("GET", "/tasks", () => ({ tasks: tasks.recent().map(tasks.pub) }));

for (const [key, base, header, check] of [["prefs", "/settings", PREFS_HEADER, checkPrefs], ["profile", "/profile", PROFILE_HEADER, checkProfile]]) {
  const get = () => {
    const doc = state.get(key) || { data: {}, raw: "" };
    return { data: doc.data || {}, raw: doc.raw || "", versions: state.versions(key).slice(0, 20).map(({ id, when, size }) => ({ id, when, size })), ...(key === "profile" ? { health: profileHealth(doc.data) } : {}) };
  };
  R("GET", base, get);
  R("PUT", base, async (m, b) => {
    let data, raw;
    if ("raw" in b) { raw = String(b.raw); data = state.parseYaml(raw, key === "profile" ? "The master CV" : "The settings"); }
    else { data = b.data; raw = state.dumpYaml(data, header); }
    check(data);
    await state.saveDoc(key, data, raw);
    return get();
  });
  R("POST", `${base}/restore`, async (m, b) => {
    const v = state.versions(key).find((x) => x.id === b.version);
    need(v, "That version no longer exists.");
    const data = state.parseYaml(v.raw);
    check(data);
    await state.saveDoc(key, data, v.raw);
    return get();
  });
}
R("POST", "/profile/review", () => { const master = masterObj(); return { html: resume.render(master, resume.masterReviewTailored(master), 1, true) }; });
R("POST", "/boards/probe", async (m, b) => {
  const name = String(b.name || "").trim();
  need(name.length >= 2 && name.length <= 80, "Type a company name.");
  const found = await sources.findBoards(name);
  const hits = [];
  for (const h of found.slice(0, 4)) {
    let jobs = [];
    try { jobs = await sources.BOARD_FETCHERS[h.ats](name, h.slug); } catch { /* skip */ }
    if (!jobs.length && h.ats === "workable") continue;
    const india = jobs.filter((j) => /india|bengaluru|bangalore|hyderabad|pune|chennai|mumbai|delhi|gurgaon|gurugram|noida/i.test(`${j.location} ${j.country}`)).length;
    hits.push({ name, ats: h.ats, slug: h.slug, jobs: jobs.length, in_india: india, sample: jobs.slice(0, 3).map((j) => `${j.title} [${j.location || "?"}]`) });
  }
  return { hits };
});

R("GET", "/applications/(\\d+)", (m) => {
  const [, r] = record(m[1]);
  const app = state.apps()[r.number] || {}, master = masterObj(), data = state.profile() || {};
  return { job: jobFull(r), tailored: app.tailored || null, notes: app.notes ?? null, pdf: app.html ? "built" : null, html: app.html || null, built: app.built || null, extras: app.extras || {},
    master: resume.masterView(master), fit: tailor.fit(r, levelsNow()), answers: data.answers || [], check: app.tailored ? resume.checkReport(app.tailored, master) : null, folder: null };
});
R("POST", "/applications/(\\d+)/draft", async (m) => { const T = draftFor(m[1]); await saveTailored(Number(m[1]), T); return { tailored: T, check: resume.checkReport(T, masterObj()) }; });
R("PUT", "/applications/(\\d+)", async (m, b) => { checkTailored(b.tailored); await saveTailored(Number(m[1]), b.tailored); return { check: resume.checkReport(b.tailored, masterObj()) }; });
R("POST", "/applications/(\\d+)/check", (m, b) => { checkTailored(b.tailored); return { check: resume.checkReport(b.tailored, masterObj()) }; });
R("POST", "/applications/(\\d+)/build", async (m, b) => {
  const n = Number(m[1]);
  record(n);
  const T = b.tailored || state.apps()[n]?.tailored;
  checkTailored(T);
  await saveTailored(n, T);
  return taskOut(tasks.start(`build-${n}`, `Resume for job ${n}`, (log) => buildResume(n, T, { trim: !!b.trim, log })));
});
R("PUT", "/applications/(\\d+)/notes", async (m, b) => { const n = Number(m[1]); record(n); const apps = state.apps(); apps[n] = { ...(apps[n] || {}), notes: String(b.text || "") }; await state.set("apps", apps); return { ok: true }; });
R("POST", "/applications/(\\d+)/notes/draft", (m) => { const [, r] = record(m[1]); const T = state.apps()[r.number]?.tailored || draftFor(r.number); return { notes: tailor.notes(r, T, state.profile() || {}, levelsNow()) }; });
R("PUT", "/applications/(\\d+)/extras", async (m, b) => { const n = Number(m[1]); const apps = state.apps(); apps[n] = { ...(apps[n] || {}), extras: { ...(apps[n]?.extras || {}), [b.kind]: String(b.text || "") } }; await state.set("apps", apps); return { ok: true }; });

R("GET", "/learn/market", () => learn.marketPage(ctx()));
R("GET", "/learn/roles/([\\w-]+)", (m) => learn.rolePage(m[1], ctx()));
R("GET", "/learn/skills", () => learn.skillsOverview(ctx()));
R("GET", "/learn/skills/([\\w-]+)", (m) => learn.skillPage(m[1], ctx()));
R("GET", "/learn/plan", () => { const c = ctx(); const out = learn.plan(c); out.all_roles = market.roles().map((r) => ({ id: r.id, name: r.name, readiness: learn.readiness(r.id, c) })); return out; });
R("GET", "/learn/library", () => learn.library(ctx()));
const changeLearning = (fn) => async (m, b) => { const c = ctx(); const out = fn(c, b, m); await saveLearning(c); return out ?? { ok: true }; };
R("PUT", "/learn/settings", changeLearning((c, b) => { learn.setSettings(c, b); }));
R("PUT", "/learn/level", changeLearning((c, b) => { if (b.clear) learn.clearLevel(c, String(b.skill)); else learn.setLevel(c, String(b.skill), b.level); }));
R("PUT", "/learn/progress", changeLearning((c, b) => ({ progress: learn.setProgress(c, String(b.resource), b) })));
R("PUT", "/learn/proof", changeLearning((c, b) => { learn.setProof(c, String(b.skill), Number(b.stage ?? -1), !!b.done, String(b.link || "")); }));
R("POST", "/learn/resources", changeLearning((c, b) => ({ resource: learn.addResource(c, { ...b, skill: String(b.skill), level: Number(b.level || 0) }) })));
R("PUT", "/learn/resources/(\\w+)", changeLearning((c, b, m) => ({ resource: learn.updateResource(c, m[1], b) })));
R("DELETE", "/learn/resources/(\\w+)", changeLearning((c, b, m) => { learn.removeResource(c, m[1]); }));
R("POST", "/learn/hidden/restore", changeLearning((c) => ({ restored: learn.restoreHidden(c) })));
R("POST", "/learn/log", changeLearning((c, b) => { learn.logHours(c, b.hours, b.what); }));
R("PUT", "/learn/courses/([\\w-]+)", changeLearning((c, b, m) => { if (b.course) c.u.courses[m[1]] = b.course; else delete c.u.courses[m[1]]; }));
R("POST", "/learn/skills/([\\w-]+)/discover", (m) => {
  const skill = learn.skillIndex()[m[1]];
  need(skill, "Unknown skill.", 404);
  return taskOut(tasks.start(`discover-${m[1]}`, "Finding resources", async (log) => {
    const result = await trust.discover(skill, learn.knownUrls(ctx(), skill), log);
    await state.set("discover", { ...state.discoverCache(), [m[1]]: result });
    return result;
  }));
});
R("POST", "/learn/skills/([\\w-]+)/candidates", changeLearning((c, b, m) => { if (b.action === "dismiss") { learn.dismissCandidate(c, String(b.url)); return { ok: true }; } return { resource: learn.acceptCandidate(c, m[1], String(b.url), Number(b.level ?? 1)) }; }));
R("POST", "/learn/refresh", (m, b) => {
  const parts = (b.parts || []).filter((p) => ["market", "taxonomy", "links"].includes(p));
  need(parts.length, "Choose what to refresh.");
  if (parts.includes("market")) return taskOut(tasks.start("search", "Deep search (market data)", (log) => runSearch({ deep: true, log })));
  throw new ApiError(400, `Link checks and official data are refreshed once a week on the website itself (last update: ${DATA.built ? new Date(DATA.built).toLocaleDateString() : "unknown"}). When you run the app on your own computer, use: python3 -m jobkit learn refresh`);
});

// ---------------------------------------------------------------- entry point
export async function handle(path, { method = "GET", body } = {}) {
  const [p, qs = ""] = path.split("?");
  const q = new URLSearchParams(qs);
  for (const [m, re, fn] of routes) {
    if (m !== method) continue;
    const match = p.match(re);
    if (match) return await fn(match, body || {}, q);
  }
  throw new ApiError(404, `Unknown address: ${method} ${p}`);
}
export const todayDate = todayIso;
