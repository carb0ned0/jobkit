// JobKit web app. Plain JavaScript with no build step. It talks only to this app's own /api.
// Pages: overview, jobs, applications, resume studio, master CV, search settings, and the
// learning pages (job market, kinds of job, skills, plan, resource library), plus help.

const TOKEN = document.querySelector('meta[name="jobkit-token"]')?.content || "";
const $main = document.getElementById("main");
const S = { params: new URLSearchParams(), dirty: false, hash: location.hash, tasks: new Map(), jobFilter: null, libFilter: null, reword: {}, indeedCountry: null };

// ------------------------------------------------------------ helpers

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Raw(String(s ?? ""));
const fmt = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(fmt).join("") : v === false || v == null ? "" : esc(v));
const html = (strings, ...values) => raw(strings.reduce((out, s, i) => out + s + (i < values.length ? fmt(values[i]) : ""), ""));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const plural = (n, word, many = word + "s") => `${n} ${n === 1 ? word : many}`;
const ago = (days) => (days == null ? "?" : days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`);
const pct = (n) => (n == null ? "–" : `${Math.round(n)}%`);
const num = (n) => (n == null ? "–" : Number(n).toLocaleString());
const clone = (o) => JSON.parse(JSON.stringify(o ?? null));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

function shortDate(iso) {
  if (!iso) return "–";
  const d = new Date(String(iso).length <= 10 ? `${iso}T00:00:00` : iso);
  return isNaN(d) ? String(iso) : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
function when(iso) {
  if (!iso) return "never";
  const d = new Date(iso);
  return isNaN(d) ? String(iso) : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

async function api(path, { method = "GET", body } = {}) {
  const options = { method, headers: { "X-JobKit-Token": TOKEN } };
  if (body !== undefined) { options.headers["Content-Type"] = "application/json"; options.body = JSON.stringify(body); }
  let response;
  try { response = await fetch("/api" + path, options); } catch { throw new Error("The app is not answering. Is it still running in the terminal?"); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) { location.href = "/login"; throw new Error("Please sign in."); }
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}
const post = (path, body = {}) => api(path, { method: "POST", body });
const put = (path, body = {}) => api(path, { method: "PUT", body });
const del = (path) => api(path, { method: "DELETE", body: {} });

let toastTimer;
function toast(message, tone = "ok") {
  const el = $("#toast");
  el.textContent = message;
  el.className = `toast show ${tone === "bad" ? "bad" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = "toast"), tone === "bad" ? 6500 : 2600);
}
function fail(error) { console.error(error); toast(error?.message || String(error), "bad"); }
function applyWidths(root = document) { $$("[data-w]", root).forEach((el) => { el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.w) || 0))}%`; }); }
function setMain(content) { $main.innerHTML = String(content); applyWidths($main); }
function setHTML(el, content) { if (el) { el.innerHTML = String(content); applyWidths(el); } }
function on(handlers, root = $main) {
  root.onclick = (event) => {
    const el = event.target.closest("[data-act]");
    if (!el || !root.contains(el) || !handlers[el.dataset.act]) return;
    if (el.tagName === "A" || el.tagName === "BUTTON") event.preventDefault();
    Promise.resolve(handlers[el.dataset.act](el, event)).catch(fail);
  };
}
function markDirty() { S.dirty = true; const b = $("#dirty"); if (b) b.hidden = false; }
function markClean() { S.dirty = false; const b = $("#dirty"); if (b) b.hidden = true; }

// ------------------------------------------------------------ small components

const STATUS_TEXT = { new: "New", shortlisted: "Shortlisted", tailored: "Resume ready", applied: "Applied", interview: "Interview", offer: "Offer", rejected: "Rejected", skipped: "Skipped", hidden: "Hidden" };
const STATUS_TONE = { new: "info", shortlisted: "accent", tailored: "accent", applied: "good", interview: "good", offer: "good" };
const TRUST = { official: "Made by the tool's own makers", university: "From a university course or professor", expert: "By a well-known practitioner or author", platform: "From a reputable learning platform", community: "A well-known community project", unknown: "Added by you, not reviewed" };
const HEALTH = { ok: ["Link works", "good"], moved: ["Moves to another site", "warn"], dead: ["Broken link", "bad"], blocked: ["Site blocks checks (usually fine)", ""], error: ["Could not reach it", "warn"], unchecked: ["Not checked yet", ""] };
const COST = { free: "Free", "free-audit": "Free to watch", freemium: "Partly free", paid: "Paid" };
const NEED_TONE = { required: "bad", preferred: "warn", foundation: "info", mentioned: "" };
const STAGE_NAMES = ["Not started", "Start from zero", "Foundations", "Build things", "Job-ready", "Advanced"];

const badge = (text, tone = "", title = "") => html`<span class="badge ${tone}" title="${title}">${text}</span>`;
const statusBadge = (s) => badge(STATUS_TEXT[s] || s, STATUS_TONE[s] || "");
const bar = (value, tone = "") => html`<span class="bar"><span class="bar-fill ${tone}" data-w="${value ?? 0}"></span></span>`;
const scoreBox = (n) => html`<span class="score ${n >= 70 ? "hi" : n >= 50 ? "mid" : ""}" title="Match score">${n ?? "–"}</span>`;
const empty = (text) => html`<div class="empty">${text}</div>`;
const extLink = (url, text) => html`<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`;
function pips(level, max, goal = 0) {
  let out = "";
  for (let i = 1; i <= max; i++) out += `<i class="${i <= level ? "on" : ""} ${i === goal ? "goal" : ""}"></i>`;
  return raw(`<span class="pips" title="${level} of ${max} stages finished${goal ? `, goal ${goal}` : ""}">${out}</span>`);
}
function card(title, body, extra = "") {
  return html`<section class="card">${title ? html`<header class="card-h"><h2>${title}</h2><div class="row">${extra}</div></header>` : ""}${body}</section>`;
}
const kpi = (label, value, sub, href) => html`<a class="kpi" href="${href}"><div class="v">${value}</div><div class="l">${label}</div><div class="s">${sub}</div></a>`;
function select(id, options, value, label) {
  return html`<select id="${id}" aria-label="${label || options[0][1]}">${options.map(([v, t]) => html`<option value="${v}" ${String(v) === String(value ?? "") ? raw("selected") : ""}>${t}</option>`)}</select>`;
}
function payText(j) {
  if (!j.pay_label) return "not printed";
  if (j.pay_min_lpa == null || /lpa|lakh/i.test(j.pay_label)) return j.pay_label;
  const range = j.pay_min_lpa === j.pay_max_lpa ? j.pay_min_lpa : `${j.pay_min_lpa}–${j.pay_max_lpa}`;
  return `${j.pay_label} (≈ ${range} LPA)`;
}

// ------------------------------------------------------------ forms bound to data

function getPath(obj, path) { return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj); }
function setPath(obj, path, value) {
  const keys = path.split(".");
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    if (o[keys[i]] == null) o[keys[i]] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    o = o[keys[i]];
  }
  o[keys[keys.length - 1]] = value;
}
function parseValue(el) {
  const type = el.dataset.type;
  if (el.type === "checkbox") return el.checked;
  if (type === "number") return el.value === "" ? null : Number(el.value);
  if (type === "list") return el.value.split(",").map((s) => s.trim()).filter(Boolean);
  if (type === "lines") return el.value.split("\n").map((s) => s.trim()).filter(Boolean);
  if (type === "map") {
    const out = {};
    el.value.split("\n").forEach((line) => { const m = line.match(/^\s*(.+?)\s*[:=]\s*(-?\d+(?:\.\d+)?)\s*$/); if (m) out[m[1]] = Number(m[2]); });
    return out;
  }
  return el.value;
}
function showValue(value, type) {
  if (type === "list") return (value || []).join(", ");
  if (type === "lines") return (value || []).join("\n");
  if (type === "map") return Object.entries(value || {}).map(([k, n]) => `${k}: ${n}`).join("\n");
  return value ?? "";
}
function input(label, path, value, { type = "text", dataType = "", help = "", placeholder = "", options = null, rows = 0 } = {}) {
  const id = "f-" + path.replace(/[^\w]/g, "-");
  const helpText = help ? html`<div class="help">${help}</div>` : "";
  if (type === "checkbox") return html`<label class="check"><input type="checkbox" id="${id}" data-path="${path}" ${value ? raw("checked") : ""}> ${label}</label>${helpText}`;
  let control;
  if (options) control = html`<select id="${id}" data-path="${path}">${options.map(([v, t]) => html`<option value="${v}" ${String(v) === String(value ?? "") ? raw("selected") : ""}>${t}</option>`)}</select>`;
  else if (rows) control = html`<textarea id="${id}" rows="${rows}" data-path="${path}" data-type="${dataType}" placeholder="${placeholder}">${showValue(value, dataType)}</textarea>`;
  else control = html`<input id="${id}" type="${type}" data-path="${path}" data-type="${dataType || (type === "number" ? "number" : "")}" value="${showValue(value, dataType)}" placeholder="${placeholder}" ${type === "number" ? raw('step="any"') : ""}>`;
  return html`<label for="${id}">${label}</label>${control}${helpText}`;
}
function bindForm(state) {
  const handler = (e) => { const el = e.target.closest("[data-path]"); if (!el) return; setPath(state, el.dataset.path, parseValue(el)); markDirty(); };
  $main.oninput = handler;
  $main.onchange = handler;
}
function listAction(state, act, path) {
  const keys = path.split(".");
  const index = Number(keys.pop());
  const list = getPath(state, keys.join("."));
  if (!Array.isArray(list)) return;
  if (act === "del") list.splice(index, 1);
  if (act === "up" && index > 0) [list[index - 1], list[index]] = [list[index], list[index - 1]];
  if (act === "down" && index < list.length - 1) [list[index + 1], list[index]] = [list[index], list[index + 1]];
  markDirty();
}
const newId = (prefix) => `${prefix}-${Date.now().toString(36).slice(-5)}`;
const moveButtons = (path, removeText = "Remove") => html`<span class="row nowrap"><button class="ghost small" data-act="up" data-path="${path}" title="Move up" aria-label="Move up">↑</button><button class="ghost small" data-act="down" data-path="${path}" title="Move down" aria-label="Move down">↓</button><button class="ghost small danger" data-act="del" data-path="${path}">${removeText}</button></span>`;
const TEMPLATES = {
  bullet: () => ({ id: newId("line"), label: "", text: "", confidence: "needs-input", tags: [] }),
  experience: () => ({ id: newId("job"), company: "", title: "", location: "", dates: "", bullets: [] }),
  project: () => ({ id: newId("project"), name: "", tagline: "", text: "", tech: "", links: [], confidence: "ready", tags: [] }),
  skill: () => ({ name: "", group: "Languages", level: "used" }),
  link: () => ({ label: "", url: "", show: "" }),
  education: () => ({ id: newId("school"), school: "", degree: "", location: "", dates: "", courses: "" }),
  publication: () => ({ id: newId("paper"), title: "", venue: "", date: "", link: { label: "", url: "" } }),
  certification: () => ({ id: newId("cert"), name: "", by: "", url: "" }),
  answer: () => ({ question: "", answer: "" }),
  board: () => ({ name: "", ats: "greenhouse", slug: "" }),
  manual: () => ({ name: "", url: "" }),
};
function listHandlers(state, redraw) {
  return {
    add: (el) => { const list = getPath(state, el.dataset.path) || []; list.push(TEMPLATES[el.dataset.template]()); setPath(state, el.dataset.path, list); markDirty(); redraw(); },
    del: (el) => { listAction(state, "del", el.dataset.path); redraw(); },
    up: (el) => { listAction(state, "up", el.dataset.path); redraw(); },
    down: (el) => { listAction(state, "down", el.dataset.path); redraw(); },
  };
}
function versionsCard(versions) {
  return card("Earlier versions", versions.length
    ? html`<p class="faint">A copy is kept each time you save (the newest 30). Restoring keeps the current file as a version too.</p><ul class="list">${versions.map((v) => html`<li class="spread"><span>${v.when} <span class="faint">${num(v.size)} bytes</span></span><button class="small" data-act="restore" data-v="${v.id}">Restore</button></li>`)}</ul>`
    : empty("No earlier versions yet. One is kept every time you save."));
}

// ------------------------------------------------------------ drawer and modal

function openDrawer(content) {
  const d = $("#drawer");
  d.hidden = false;
  setHTML(d, html`<button class="ghost close" data-dact="close">✕ Close</button>${content}`);
  d.scrollTop = 0;
}
function closeDrawer() { const d = $("#drawer"); d.hidden = true; d.innerHTML = ""; d.onclick = null; d.onchange = null; }
function openModal(title, body, onSubmit, submitText = "Save") {
  const m = $("#modal");
  m.hidden = false;
  setHTML(m, html`<div class="modal-box" role="dialog" aria-modal="true" aria-label="${title}"><form id="modal-form"><div class="spread"><h2>${title}</h2><button type="button" class="ghost" data-mact="close" aria-label="Close">✕</button></div>${body}<div class="row mt"><button class="primary" type="submit">${submitText}</button><button type="button" data-mact="close">Cancel</button></div></form></div>`);
  m.onclick = (e) => { if (e.target === m || e.target.closest("[data-mact=close]")) closeModal(); };
  $("#modal-form").onsubmit = async (e) => {
    e.preventDefault();
    const button = $("button[type=submit]", m);
    button.disabled = true;
    try { if ((await onSubmit(Object.fromEntries(new FormData(e.target)))) !== true) closeModal(); } catch (error) { fail(error); } finally { if (button.isConnected) button.disabled = false; }
  };
  $("input, textarea, select", m)?.focus();
}
function closeModal() { const m = $("#modal"); m.hidden = true; m.innerHTML = ""; }

// ------------------------------------------------------------ background tasks

async function startTask(request, onDone) {
  const { task } = await request;
  S.tasks.set(task.id, { ...task, onDone, open: false });
  drawTasks();
  pollTasks();
  return task;
}
let polling = false;
async function pollTasks() {
  if (polling) return;
  polling = true;
  try {
    while ([...S.tasks.values()].some((t) => t.status === "running")) {
      await sleep(1200);
      for (const t of [...S.tasks.values()]) {
        if (t.status !== "running") continue;
        try {
          const { task } = await api(`/tasks/${t.id}`);
          Object.assign(t, task);
          if (task.status !== "running") {
            toast(task.status === "done" ? `${task.label}: finished` : `${task.label} failed: ${task.error}`, task.status === "done" ? "ok" : "bad");
            try { await t.onDone?.(task); } catch (error) { fail(error); }
            setTimeout(() => { if (S.tasks.has(t.id) && !S.tasks.get(t.id).open) { S.tasks.delete(t.id); drawTasks(); } }, task.status === "done" ? 9000 : 40000);
          }
        } catch (error) { t.status = "failed"; t.error = error.message; }
      }
      drawTasks();
    }
  } finally { polling = false; }
}
function drawTasks() {
  $("#tasks").innerHTML = [...S.tasks.values()].map((t) => String(html`<div class="task ${t.status}" data-id="${t.id}">
    <div class="spread"><strong>${t.status === "running" ? raw('<span class="spin"></span> ') : t.status === "done" ? "✓ " : "✗ "}${t.label}</strong>
    <span class="row nowrap"><button class="ghost small" data-task="toggle">${t.open ? "Hide" : "Details"}</button><button class="ghost small" data-task="close" aria-label="Close">✕</button></span></div>
    <div class="faint">${t.error || (t.log || []).slice(-1)[0] || "Starting…"}</div>${t.open ? html`<pre>${(t.log || []).join("\n")}</pre>` : ""}</div>`)).join("");
}
$("#tasks").addEventListener("click", async (e) => {
  const button = e.target.closest("[data-task]");
  if (!button) return;
  const id = button.closest(".task").dataset.id;
  const t = S.tasks.get(id);
  if (!t) return;
  if (button.dataset.task === "close") S.tasks.delete(id);
  else { t.open = !t.open; if (t.open) { try { Object.assign(t, (await api(`/tasks/${id}`)).task); } catch { /* the task may be gone */ } } }
  drawTasks();
});
async function resumeTasks() {
  try {
    const { tasks } = await api("/tasks");
    tasks.filter((t) => t.status === "running").forEach((t) => S.tasks.set(t.id, { ...t, onDone: () => { if (!S.dirty) render(); } }));
    drawTasks();
    pollTasks();
  } catch { /* nothing running */ }
}
const startSearch = (deep = false) => startTask(post("/search", { deep }), () => { if (!S.dirty) render(); });

// ------------------------------------------------------------ router

const ROUTES = [
  [/^\/?$/, viewOverview, "overview"],
  [/^\/jobs(?:\/(\d+))?$/, viewJobs, "jobs"],
  [/^\/pipeline$/, viewPipeline, "pipeline"],
  [/^\/studio\/(\d+)$/, viewStudio, "pipeline"],
  [/^\/profile(?:\/([\w-]+))?$/, viewProfile, "profile"],
  [/^\/settings(?:\/([\w-]+))?$/, viewSettings, "settings"],
  [/^\/learn$/, viewMarket, "market"],
  [/^\/learn\/role\/([\w-]+)$/, viewRole, "market"],
  [/^\/learn\/skills$/, viewSkills, "skills"],
  [/^\/learn\/skill\/([\w-]+)$/, viewSkill, "skills"],
  [/^\/learn\/plan$/, viewPlan, "plan"],
  [/^\/learn\/library$/, viewLibrary, "library"],
  [/^\/help$/, viewHelp, "help"],
];
async function render() {
  const [path, query = ""] = (location.hash.replace(/^#/, "") || "/").split("?");
  S.params = new URLSearchParams(query);
  S.hash = location.hash;
  closeDrawer();
  closeModal();
  for (const [pattern, view, nav] of ROUTES) {
    const match = path.match(pattern);
    if (!match) continue;
    $$("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.nav === nav));
    $main.onclick = $main.oninput = $main.onchange = $main.onsubmit = null;
    S.dirty = false;
    try { await view(...match.slice(1)); } catch (error) {
      console.error(error);
      setMain(html`<div class="card bad"><h2>Something went wrong</h2><p>${error.message}</p><button data-act="retry">Try again</button></div>`);
      on({ retry: render });
    }
    return;
  }
  setMain(empty("Page not found."));
}
window.addEventListener("hashchange", () => {
  if (S.dirty && !confirm("You have unsaved changes on this page. Leave without saving?")) { history.replaceState(null, "", S.hash); return; }
  render();
  window.scrollTo(0, 0);
});
window.addEventListener("beforeunload", (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeDrawer(); closeModal(); } });

// ------------------------------------------------------------ overview

async function viewOverview() {
  const d = await api("/overview");
  if (!d.has_profile || !d.has_prefs) return viewSetup(d);
  const c = d.counts;
  const run = d.last_run;
  const actions = [];
  if (!run) actions.push(html`<li><strong>Run your first search</strong> to fill your job list. It takes about a minute.</li>`);
  d.follow_ups.forEach((j) => actions.push(html`<li>${badge("Follow up", "warn")} <a href="#/jobs/${j.number}">${j.title}</a> at ${j.company}. You applied on ${shortDate(j.applied_on)}.</li>`));
  d.ready_to_send.forEach((j) => actions.push(html`<li>${badge("Ready to send", "accent")} <a href="#/studio/${j.number}">${j.title}</a> at ${j.company}. Read the resume, apply, then mark it applied.</li>`));
  d.profile_todo.slice(0, 5).forEach((t) => actions.push(html`<li>${badge(t.kind === "needs-input" ? "Facts needed" : t.kind === "check" ? "Please check" : "Study", t.kind === "needs-input" ? "bad" : "warn")} <strong>${t.where}:</strong> ${t.text} <a href="#/profile">Fix it</a></li>`));
  const goal = Math.min(100, (100 * d.applied_this_week) / Math.max(1, d.weekly_goal));
  const L = d.learning;
  setMain(html`
    <div class="page-h"><div><h1>Overview</h1><p>Your search at a glance. Your files are in <span class="mono">${d.data_dir}</span></p></div>
      <div class="actions"><button data-act="deep" title="Reads about 140 company boards; 2 to 4 minutes">Deep search</button><button class="primary" data-act="search">Find new jobs</button></div></div>
    <div class="kpis">
      ${kpi("New jobs", c.new || 0, "match your settings", "#/jobs")}
      ${kpi("Shortlisted", c.shortlisted || 0, "waiting for a resume", "#/jobs?status=shortlisted")}
      ${kpi("Resumes ready", c.tailored || 0, "ready to send", "#/pipeline")}
      ${kpi("Applied this week", `${d.applied_this_week} of ${d.weekly_goal}`, "your weekly goal", "#/pipeline")}
      ${kpi("Interviews and offers", (c.interview || 0) + (c.offer || 0), "so far", "#/pipeline")}
    </div>
    <div class="grid-2">
      ${card("Next actions", actions.length ? html`<ul class="list">${actions}</ul>` : empty("Nothing is waiting. Pick a new job and make its resume."))}
      ${card("This week", html`
        <p>${d.applied_this_week} of ${d.weekly_goal} applications sent this week</p>${bar(goal, goal >= 100 ? "good" : "")}
        <h3>Last search</h3>
        ${run ? html`<p>${run.when}: read ${num(run.fetched)} postings, ${num(run.kept)} match your settings, ${num(run.new)} were new.${run.deep ? " (deep search)" : ""}</p>
          ${run.errors?.length ? html`<p class="faint">${plural(run.errors.length, "source")} did not answer: ${run.errors.join("; ")}</p>` : ""}` : html`<p class="muted">No search yet.</p>`}
        <p class="faint">${d.schedule.every_hours ? `Searches run every ${d.schedule.every_hours} hours while the app is open. Next one: ${when(d.schedule.next)}.` : raw('Automatic searches are off. Turn them on in <a href="#/settings/automation">Search settings</a>.')}</p>`)}
    </div>
    <div class="grid-2">
      ${card("Best new jobs", jobMini(d.top_new), html`<a href="#/jobs">All jobs</a>`)}
      ${card("Your learning", L ? html`
        ${L.targets.map((t) => html`<div class="spread"><a href="#/learn/role/${t.id}">${t.name}</a><strong>${t.readiness}% ready</strong></div>${bar(t.readiness, "good")}`)}
        ${L.next ? html`<h3>Next step</h3><p><a href="#/learn/skill/${L.next.skill}">${L.next.name}</a>: ${L.next.stage_name}. ${L.next.goal}</p>
          ${L.next.resources[0] ? html`<p>Start with ${extLink(L.next.resources[0].url, L.next.resources[0].title)}</p>` : ""}
          <p class="faint">${plural(L.steps, "step")} left, about ${L.weeks} weeks. <a href="#/learn/plan">See the whole plan</a></p>` : html`<p>You meet every skill your targets need. Pick a harder target on the plan page.</p>`}`
        : empty("Open the learning plan to choose your target jobs."), html`<a href="#/learn/plan">Plan</a>`)}
    </div>
    ${card("What your target jobs ask for", d.top_skills.length ? html`<div class="table-wrap"><table><thead><tr><th>Skill</th><th>Postings that name it</th><th>Your level</th></tr></thead><tbody>
      ${d.top_skills.map((s) => html`<tr><td><a href="#/learn/skill/${s.id}">${s.name}</a></td><td><div class="row nowrap">${bar(s.pct)} ${pct(s.pct)}</div></td><td>${pips(s.level, 5)}</td></tr>`)}</tbody></table></div>
      <p class="faint mt">Measured from the job postings read on ${shortDate(d.market_date)}.</p>` : empty("Run a search to measure what employers ask for."), html`<a href="#/learn">Job market</a>`)}`);
  on({ search: () => startSearch(false), deep: () => startSearch(true) });
}
function jobMini(list) {
  if (!list.length) return empty("No new jobs. Run a search.");
  return html`<ul class="list">${list.map((j) => html`<li class="spread"><span>${scoreBox(j.score)} <a href="#/jobs/${j.number}">${j.title}</a><br><span class="faint">${j.company} · ${j.location || j.place_note || "?"} · ${j.years_label}</span></span><a class="btn small" href="#/studio/${j.number}">Resume</a></li>`)}</ul>`;
}
function viewSetup(d) {
  setMain(html`<div class="card"><h1>Welcome to JobKit</h1>
    <p class="mt">JobKit finds jobs, keeps one list of your applications, makes a one-page resume for each job from your own facts, and plans what to learn next.</p>
    <p>Your files will live in this folder: <span class="mono">${d.data_dir}</span></p>
    <p>Start with example files, then replace the example person with your own details on the Master CV page.</p>
    <button class="primary" data-act="setup">Create my starter files</button></div>`);
  on({ setup: async () => { await post("/setup"); toast("Starter files created"); render(); } });
}

// ------------------------------------------------------------ jobs

const JOB_TABS = [["new", "New"], ["shortlisted", "Shortlisted"], ["tailored", "Resume ready"], ["applied", "Applied"], ["talks", "Interview / offer"], ["closed", "Closed / skipped"], ["all", "All"]];
function inTab(j, tab) {
  if (tab === "new") return j.status === "new" && !j.closed;
  if (tab === "talks") return j.status === "interview" || j.status === "offer";
  if (tab === "closed") return ["rejected", "skipped", "hidden"].includes(j.status) || (j.closed && j.status === "new");
  return tab === "all" || j.status === tab;
}
async function viewJobs(openNumber) {
  const d = await api("/jobs");
  const f = (S.jobFilter ||= { tab: "new", q: "", role: "", place: "", sort: "score" });
  if (S.params.get("status")) f.tab = S.params.get("status");
  const roleName = Object.fromEntries(d.roles.map((r) => [r.id, r.name]));
  setMain(html`
    <div class="page-h"><div><h1>Jobs</h1><p>${d.last_run ? `Last search: ${d.last_run.when}. ` : ""}Click a job to see why it was picked and how well you fit.</p></div>
      <div class="actions"><button data-act="hidden">What was hidden</button><button data-act="add">Add a job</button><button class="primary" data-act="search">Find new jobs</button></div></div>
    <div class="tabs" id="job-tabs"></div>
    <div class="row mb"><input class="search" type="search" id="job-q" placeholder="Search title, company or place" value="${f.q}" aria-label="Search jobs">
      ${select("job-role", [["", "All kinds of job"], ...d.roles.map((r) => [r.id, r.name]), ["other-eng", "Other engineering"]], f.role)}
      ${select("job-place", [["", "Any place"], ["india", "India"], ["remote", "Remote"], ["abroad", "Abroad"]], f.place)}
      ${select("job-sort", [["score", "Best match first"], ["new", "Newest first"], ["pay", "Highest pay first"]], f.sort, "Sort")}</div>
    <div id="job-rows"></div>`);
  const draw = () => {
    const q = f.q.toLowerCase();
    setHTML($("#job-tabs"), JOB_TABS.map(([id, label]) => String(html`<button class="${f.tab === id ? "on" : ""}" data-act="tab" data-tab="${id}">${label} (${d.jobs.filter((j) => inTab(j, id)).length})</button>`)).join(""));
    const rows = d.jobs.filter((j) => inTab(j, f.tab) && (!f.role || j.role === f.role) && (!f.place || j.place_kind === f.place) && (!q || `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(q)));
    const sorts = { score: (a, b) => (b.score || 0) - (a.score || 0), new: (a, b) => b.number - a.number, pay: (a, b) => (b.pay_max_lpa || 0) - (a.pay_max_lpa || 0) };
    rows.sort(sorts[f.sort]);
    setHTML($("#job-rows"), rows.length ? html`<div class="table-wrap"><table><thead><tr><th>#</th><th>Match</th><th>Job</th><th>Place</th><th>Experience</th><th>Pay</th><th>Posted</th><th>Status</th><th></th></tr></thead><tbody>
      ${rows.slice(0, 400).map((j) => html`<tr class="click" data-act="open" data-n="${j.number}">
        <td class="num">#${j.number}</td><td>${scoreBox(j.score)}</td>
        <td><span class="title">${j.title}</span> ${j.stretch ? badge("stretch", "warn", "Asks for one year more than your limit") : ""} ${j.closed ? badge("closed") : ""} ${j.follow_up ? badge("follow up", "warn") : ""} ${j.visa ? badge("visa help", "info") : ""}
          <br><span class="faint">${j.company}${j.credit ? ` · via ${j.credit}` : ""} · ${roleName[j.role] || "Other"}</span></td>
        <td>${j.location || j.place_note || "?"}</td><td class="nowrap">${j.years_label || "?"}</td><td>${payText(j)}</td><td class="nowrap">${ago(j.age)}</td>
        <td>${statusBadge(j.status)}</td><td class="nowrap"><a href="${j.url}" target="_blank" rel="noopener noreferrer">Open ↗</a></td></tr>`)}
      </tbody></table></div>${rows.length > 400 ? html`<p class="faint mt">Showing the first 400 of ${num(rows.length)}. Use the search box to narrow down.</p>` : ""}`
      : empty("No jobs here. Change the filters or run a search."));
  };
  draw();
  $main.oninput = (e) => { if (e.target.id === "job-q") { f.q = e.target.value; draw(); } };
  $main.onchange = (e) => { const key = { "job-role": "role", "job-place": "place", "job-sort": "sort" }[e.target.id]; if (key) { f[key] = e.target.value; draw(); } };
  on({
    tab: (el) => { f.tab = el.dataset.tab; draw(); },
    open: (el, e) => { if (!e.target.closest("a")) openJob(Number(el.dataset.n), () => viewJobs()); },
    search: () => startSearch(false),
    add: () => addJobModal(),
    hidden: () => hiddenJobs(),
  });
  if (openNumber) await openJob(Number(openNumber), () => viewJobs());
}
function fitLists(fit) {
  const list = (rows) => (rows.length ? html`<ul class="bullets">${rows.map((r) => html`<li class="${r.have ? "ok-line" : "no-line"}"><a href="#/learn/skill/${r.id}">${r.name}</a></li>`)}</ul>` : html`<p class="faint">None found.</p>`);
  return html`<div class="grid-2"><div><strong>Asked for</strong>${list(fit.required.length ? fit.required : fit.mentioned)}</div><div><strong>Nice to have</strong>${list(fit.preferred)}</div></div>`;
}
async function openJob(n, refresh) {
  const d = await api(`/jobs/${n}`);
  const j = d.job;
  const m = j.meta || {};
  openDrawer(html`
    <h2>${j.title}</h2><p class="muted">${j.company} · ${j.location || j.place_note || "?"} · job #${j.number}</p>
    <div class="row mb">${statusBadge(j.status)} ${scoreBox(j.score)} <span class="faint">${j.years_label} · ${payText(j)} · posted ${ago(j.age)}</span></div>
    <div class="row mb">
      <a class="btn primary" href="#/studio/${j.number}">${d.app.exists ? "Open resume studio" : "Make a resume"}</a>
      <a class="btn" href="${j.url}" target="_blank" rel="noopener noreferrer">Open the posting ↗</a>
      ${j.status !== "shortlisted" ? html`<button data-dact="status" data-s="shortlisted">Shortlist</button>` : ""}
      ${j.status !== "applied" ? html`<button data-dact="status" data-s="applied">I applied</button>` : ""}
      <button data-dact="skip">Skip</button>
      <select data-dselect="status" aria-label="Change status">${Object.entries(STATUS_TEXT).map(([v, t]) => html`<option value="${v}" ${v === j.status ? raw("selected") : ""}>${t}</option>`)}</select>
    </div>
    <h3>How well you fit: ${d.fit.score ?? "–"}%</h3>
    <p class="faint">Read from the posting's ${d.fit.basis}. ✓ means you have at least the foundations of that skill.</p>
    ${fitLists(d.fit)}
    <h3>Why it is in your list</h3><ul class="bullets">${(j.why || []).map((w) => html`<li>${w}</li>`)}</ul>
    <h3>Your checklist</h3>
    <label class="check"><input type="checkbox" data-meta="resume_checked" ${m.resume_checked ? raw("checked") : ""}> I read the resume before sending it</label>
    <label class="check"><input type="checkbox" data-meta="referral_asked" ${m.referral_asked ? raw("checked") : ""}> I asked someone at the company for a referral</label>
    <label class="check"><input type="checkbox" data-meta="followed_up" ${m.followed_up ? raw("checked") : ""}> I followed up</label>
    <label for="meta-contact">Contact person</label><input id="meta-contact" data-metatext="contact" value="${m.contact || ""}" placeholder="Name and how you reached them">
    <label for="meta-note">Notes</label><textarea id="meta-note" data-metatext="note" rows="3">${m.note || ""}</textarea>
    <button class="small mt" data-dact="meta">Save notes</button>
    ${j.history?.length ? html`<h3>History</h3><ul class="bullets">${j.history.map((h) => html`<li>${h.date}: ${STATUS_TEXT[h.from] || h.from || "?"} → ${STATUS_TEXT[h.to] || h.to}${h.note ? ` (${h.note})` : ""}</li>`)}</ul>` : ""}
    <h3>The posting</h3><div class="posting">${j.description || "No text was saved for this posting."}</div>`);
  const drawer = $("#drawer");
  const setStatus = async (status, note = "") => { await post(`/jobs/${n}/status`, { status, note }); toast(`Marked as ${STATUS_TEXT[status]}`); await refresh?.(); await openJob(n, refresh); };
  drawer.onclick = async (e) => {
    const el = e.target.closest("[data-dact]");
    if (!el) return;
    try {
      if (el.dataset.dact === "close") closeDrawer();
      if (el.dataset.dact === "status") await setStatus(el.dataset.s);
      if (el.dataset.dact === "skip") { const why = prompt("Why skip it? (optional; it helps you tune your settings later)"); if (why !== null) await setStatus("skipped", why); }
      if (el.dataset.dact === "meta") { const body = {}; $$("[data-metatext]", drawer).forEach((x) => (body[x.dataset.metatext] = x.value)); await post(`/jobs/${n}/meta`, body); toast("Notes saved"); }
    } catch (error) { fail(error); }
  };
  drawer.onchange = async (e) => {
    try {
      if (e.target.dataset.meta) { await post(`/jobs/${n}/meta`, { [e.target.dataset.meta]: e.target.checked }); toast("Saved"); await refresh?.(); }
      if (e.target.dataset.dselect === "status") await setStatus(e.target.value);
    } catch (error) { fail(error); }
  };
}
function addJobModal(prefill = {}) {
  openModal("Add a job", html`
    <p class="muted">Paste the link. Jobs on Greenhouse, Lever, Ashby, Workable and SmartRecruiters are read directly. For any other site, also fill in the company, the title and the posting text.</p>
    <label for="m-url">Link</label><input id="m-url" name="url" placeholder="https://…" value="${prefill.url || ""}">
    <div class="form-grid"><div><label for="m-co">Company</label><input id="m-co" name="company" value="${prefill.company || ""}"></div><div><label for="m-ti">Job title</label><input id="m-ti" name="title" value="${prefill.title || ""}"></div></div>
    <label for="m-loc">Place</label><input id="m-loc" name="location" value="${prefill.location || ""}">
    <label for="m-text">Posting text</label><textarea id="m-text" name="text" rows="8" placeholder="Copy the whole posting here"></textarea>`,
  async (data) => { const r = await post("/jobs", data); toast(r.created ? `Added as job #${r.job.number}` : `Already in your list as job #${r.job.number}`); location.hash = `#/jobs/${r.job.number}`; }, "Add job");
}
async function hiddenJobs() {
  const d = await api("/hidden?near=1");
  openDrawer(html`<h2>Jobs hidden in the last search</h2>
    <p class="muted">These had a title you want, but another rule hid them. If a rule hides jobs you would apply to, change it in <a href="#/settings">Search settings</a>.</p>
    <div class="chips mb">${d.reasons.map(([reason, n]) => html`<span class="chip">${reason}: ${n}</span>`)}</div>
    ${d.rows.length ? html`<ul class="list">${d.rows.slice(0, 200).map((r) => html`<li><strong>${r.title}</strong> · ${r.company} · ${r.location || "?"}<br><span class="faint">${r.why_hidden}</span> · ${extLink(r.url, "Open ↗")}
      <button class="small" data-dact="keep" data-url="${r.url}" data-co="${r.company}" data-ti="${r.title}" data-loc="${r.location}">Add anyway</button></li>`)}</ul>` : empty("Nothing was hidden with a good title.")}
    ${d.total > 200 ? html`<p class="faint">Showing 200 of ${num(d.total)}. The full list is in jobs/hidden_last_run.csv in your data folder.</p>` : ""}`);
  $("#drawer").onclick = async (e) => {
    const el = e.target.closest("[data-dact]");
    if (!el) return;
    if (el.dataset.dact === "close") return closeDrawer();
    if (el.dataset.dact === "keep") {
      try { const r = await post("/jobs", { url: el.dataset.url, company: el.dataset.co }); toast(`Added as job #${r.job.number}`); el.disabled = true; el.textContent = "Added"; } catch (error) {
        closeDrawer();
        addJobModal({ url: el.dataset.url, company: el.dataset.co, title: el.dataset.ti, location: el.dataset.loc });
        toast(error.message, "bad");
      }
    }
  };
}

// ------------------------------------------------------------ applications (pipeline)

const PIPE = [["shortlisted", "Shortlisted"], ["tailored", "Resume ready"], ["applied", "Applied"], ["interview", "Interview"], ["offer", "Offer"], ["closed", "Closed"]];
const NEXT = { shortlisted: "tailored", tailored: "applied", applied: "interview", interview: "offer" };
async function viewPipeline() {
  const [d, o] = await Promise.all([api("/jobs"), api("/overview")]);
  const column = (id) => d.jobs.filter((j) => (id === "closed" ? j.status === "rejected" || (j.status === "skipped" && j.has_app) : j.status === id));
  const goal = Math.min(100, (100 * o.applied_this_week) / Math.max(1, o.weekly_goal));
  setMain(html`<div class="page-h"><div><h1>Applications</h1><p>Move each job along as things happen. You send every application yourself.</p></div></div>
    <div class="card"><div class="spread"><strong>This week: ${o.applied_this_week} of ${o.weekly_goal} applications</strong><a class="faint" href="#/settings/automation">Change the goal</a></div>${bar(goal, goal >= 100 ? "good" : "")}</div>
    <div class="board">${PIPE.map(([id, label]) => {
      const jobs = column(id);
      return html`<div class="col"><h2><span>${label}</span><span class="faint">${jobs.length}</span></h2>
        ${jobs.map((j) => html`<div class="pcard"><div class="t"><a href="#/jobs/${j.number}">${j.title}</a></div><div class="faint">${j.company} · #${j.number}</div>
          <div class="row small">${j.follow_up ? badge("follow up", "warn") : ""}${j.applied_on ? html`<span class="faint">applied ${shortDate(j.applied_on)}</span>` : ""}${j.meta?.referral_asked ? badge("referral asked", "info") : ""}</div>
          <div class="row mt">${NEXT[j.status] ? html`<button class="small" data-act="move" data-n="${j.number}" data-s="${NEXT[j.status]}">→ ${STATUS_TEXT[NEXT[j.status]]}</button>` : ""}
            <a class="btn small" href="#/studio/${j.number}">Resume</a>
            ${["rejected", "skipped", "offer"].includes(j.status) ? "" : html`<button class="small ghost" data-act="move" data-n="${j.number}" data-s="rejected">Rejected</button>`}</div></div>`)}
        ${jobs.length ? "" : html`<p class="faint pad">Empty</p>`}</div>`;
    })}</div>
    <p class="faint mt">Shortlist jobs on the Jobs page. A job moves to "Resume ready" when you build its resume.</p>`);
  on({ move: async (el) => { await post(`/jobs/${el.dataset.n}/status`, { status: el.dataset.s }); toast(`Moved to ${STATUS_TEXT[el.dataset.s]}`); viewPipeline(); } });
}

// ------------------------------------------------------------ resume studio

async function viewStudio(n) {
  let d = await api(`/applications/${n}`);
  const M = d.master;
  const job = d.job;
  let T = d.tailored ? clone(d.tailored) : null;
  let check = d.check;
  let build = null;
  let notes = d.notes ?? "";
  let notesDirty = false;
  const bulletInfo = {};
  M.experience.forEach((e) => e.bullets.forEach((b) => (bulletInfo[b.id] = b)));
  const pid = (p) => (typeof p === "string" ? p : p?.id);
  const autoCheck = debounce(async () => { try { check = (await post(`/applications/${n}/check`, { tailored: T })).check; drawCheck(); } catch (error) { fail(error); } }, 700);
  const changed = () => { markDirty(); autoCheck(); };

  const fitCard = () => card(`Fit with this posting: ${d.fit.score ?? "–"}%`, html`<p class="faint">Read from the posting's ${d.fit.basis}. ✗ marks a gap: be honest about it if asked, and see your learning plan.</p>${fitLists(d.fit)}`);

  function frame() {
    setMain(html`<div class="page-h"><div><h1>Resume studio</h1><p><a href="#/jobs/${job.number}">#${job.number}</a> ${job.title} at <strong>${job.company}</strong> ${statusBadge(job.status)} <span id="dirty" class="badge warn" hidden>Unsaved</span></p></div>
      <div class="actions"><a class="btn" href="${job.url}" target="_blank" rel="noopener noreferrer">Open the posting ↗</a>
        ${T ? html`<button data-act="redraft">Start again from a draft</button><button data-act="save">Save</button><button class="primary" data-act="build">Build PDF</button>` : ""}
        ${job.status !== "applied" && d.pdf ? html`<button data-act="applied">I applied</button>` : ""}</div></div>
      ${T ? html`<div class="split"><div id="editor"></div><div><div id="check"></div><div id="pdf"></div><div id="side"></div></div></div>`
        : html`<div class="card"><h2>No resume for this job yet</h2><p>JobKit can make a first draft. It picks the lines from your master CV that fit this posting best, puts them in order and chooses skills and projects. It never adds anything that is not in your master CV.</p><button class="primary" data-act="draft">Make a first draft</button></div>${fitCard()}`}`);
    if (T) { drawEditor(); drawCheck(); drawPdf(); drawSide(); }
  }

  function drawEditor() {
    T.experience ||= []; T.projects ||= []; T.skills ||= []; T.certifications ||= []; T.publications ||= []; T.education ||= {}; T.job ||= {};
    T.sections ||= [...M.sections];
    const used = new Map(T.experience.map((e) => [e.id, e]));
    const experience = M.experience.map((e) => {
      const picks = used.get(e.id)?.bullets || [];
      const ids = picks.map(pid);
      const order = [...ids, ...e.bullets.map((b) => b.id).filter((id) => !ids.includes(id))];
      return html`<div class="card"><div class="card-h"><h2>${e.company}: ${e.title}</h2><span class="faint">${e.dates}</span></div>
        ${order.map((id) => {
          const b = bulletInfo[id];
          if (!b) return "";
          const index = ids.indexOf(id);
          const chosen = index >= 0;
          const pick = chosen ? picks[index] : null;
          const blocked = b.confidence && b.confidence !== "ready";
          const shown = typeof pick === "object" && pick?.text ? pick.text : b.text;
          return html`<div class="studio-line ${chosen ? "" : "off"}">
            <input type="checkbox" aria-label="Use this line" data-act="bullet" data-entry="${e.id}" data-id="${id}" ${chosen ? raw("checked") : ""} ${blocked ? raw("disabled") : ""}>
            <div><div class="txt"><strong>${b.label || id}:</strong> ${shown}</div>
              ${blocked ? html`<div class="faint">${badge(b.confidence, b.confidence === "needs-input" ? "bad" : "warn")} ${b.question || "Study it, then mark it ready in your master CV."}</div>` : ""}
              ${chosen && S.reword[id] ? html`<textarea data-reword="${id}" data-entry="${e.id}" placeholder="${b.text}">${typeof pick === "object" ? pick.text || "" : ""}</textarea>
                <div class="help">Say the same fact in the posting's words. New tools, numbers or duties are refused by the fact check. Leave empty to use the original line.</div>` : ""}</div>
            <div class="row nowrap">${chosen ? html`<button class="ghost small" data-act="bmove" data-dir="-1" data-entry="${e.id}" data-id="${id}" aria-label="Move up">↑</button><button class="ghost small" data-act="bmove" data-dir="1" data-entry="${e.id}" data-id="${id}" aria-label="Move down">↓</button><button class="ghost small" data-act="reword" data-id="${id}">${S.reword[id] ? "Done" : "Reword"}</button>` : ""}</div></div>`;
        })}</div>`;
    });
    const projectIds = T.projects.map(pid);
    const projectOrder = [...projectIds, ...M.projects.map((p) => p.id).filter((id) => !projectIds.includes(id))];
    const skillGroups = new Map(T.skills.map((g) => [g.group, g]));
    const groupOrder = [...T.skills.map((g) => g.group), ...M.skills.map((g) => g.group).filter((g) => !skillGroups.has(g))];
    const sectionOrder = [...T.sections, ...M.sections.filter((s) => !T.sections.includes(s))];
    setHTML($("#editor"), html`
      ${card("Summary", html`<textarea id="summary" rows="4" aria-label="Summary">${T.summary || ""}</textarea>
        ${Object.keys(M.summaries || {}).length ? html`<div class="row mt"><span class="faint">Use a ready summary:</span>${Object.keys(M.summaries).map((k) => html`<button class="small" data-act="preset" data-k="${k}">${k}</button>`)}</div>` : ""}
        <label for="keywords">Job keywords <span class="faint">(comma between each; used only to check coverage)</span></label><input id="keywords" value="${(T.job.keywords || []).join(", ")}">`)}
      ${experience}
      ${card("Projects", html`${projectOrder.map((id) => {
        const p = M.projects.find((x) => x.id === id);
        if (!p) return "";
        const chosen = projectIds.includes(id);
        const blocked = p.confidence && p.confidence !== "ready";
        return html`<div class="studio-line ${chosen ? "" : "off"}"><input type="checkbox" aria-label="Use this project" data-act="project" data-id="${id}" ${chosen ? raw("checked") : ""} ${blocked ? raw("disabled") : ""}>
          <div class="txt"><strong>${p.name}</strong>, ${p.tagline || ""}<div class="faint">${p.text}</div></div>
          <div class="row nowrap">${chosen ? html`<button class="ghost small" data-act="pmove" data-dir="-1" data-id="${id}" aria-label="Move up">↑</button><button class="ghost small" data-act="pmove" data-dir="1" data-id="${id}" aria-label="Move down">↓</button>` : ""}</div></div>`;
      })}`)}
      ${card("Skills", html`<p class="faint">Click a skill to add or remove it. "(ai-built)" and "(course)" mark skills you have not yet used by hand; list them only when the job asks.</p>
        ${groupOrder.map((name) => {
          const group = M.skills.find((g) => g.group === name);
          if (!group) return "";
          const chosen = skillGroups.get(name)?.items || [];
          return html`<div class="mb"><div class="spread"><strong>${name}</strong>${skillGroups.has(name) ? html`<span class="row nowrap"><button class="ghost small" data-act="gmove" data-dir="-1" data-g="${name}" aria-label="Move group up">↑</button><button class="ghost small" data-act="gmove" data-dir="1" data-g="${name}" aria-label="Move group down">↓</button></span>` : ""}</div>
            <div class="chips">${group.items.map((it) => html`<button class="chip ${chosen.includes(it.name) ? "on" : ""}" data-act="skill" data-g="${name}" data-s="${it.name}">${it.name}${it.level !== "used" ? html` <span class="faint">(${it.level})</span>` : ""}</button>`)}</div></div>`;
        })}`)}
      ${card("Sections and extras", html`
        <p class="faint">Tick the sections to show, in order.</p>
        ${sectionOrder.map((s) => html`<div class="spread"><label class="check"><input type="checkbox" data-act="section" data-s="${s}" ${T.sections.includes(s) ? raw("checked") : ""}> ${s}</label>${T.sections.includes(s) ? html`<span class="row nowrap"><button class="ghost small" data-act="smove" data-dir="-1" data-s="${s}" aria-label="Move up">↑</button><button class="ghost small" data-act="smove" data-dir="1" data-s="${s}" aria-label="Move down">↓</button></span>` : ""}</div>`)}
        <label class="check"><input type="checkbox" data-act="courses" ${T.education.show_courses ? raw("checked") : ""}> Show university courses</label>
        <h3>Certificates</h3>${M.certifications.map((c) => html`<label class="check"><input type="checkbox" data-act="cert" data-id="${c.id}" ${T.certifications.includes(c.id) ? raw("checked") : ""}> ${c.name} <span class="faint">(${c.by})</span></label>`)}
        ${M.publications.length ? html`<h3>Publications</h3>${M.publications.map((p) => html`<label class="check"><input type="checkbox" data-act="pub" data-id="${p.id}" ${T.publications.includes(p.id) ? raw("checked") : ""}> ${p.title}</label>`)}` : ""}`)}`);
  }

  function drawCheck() {
    const c = check || {};
    const total = (c.present || []).length + (c.missing || []).length;
    setHTML($("#check"), html`
      ${card("Fact check", c.ok === undefined ? html`<p class="faint">Not checked yet.</p>` : c.ok ? html`<p class="ok-line">Every line comes from your master CV.</p>`
        : html`<ul class="bullets problems">${c.problems.map((p) => html`<li>${p}</li>`)}</ul><p class="faint">Fix these before building: remove the line, or reword it without new claims.</p>`)}
      ${c.ok && total ? card("Job keywords", html`<p>${(c.present || []).length} of ${total} keywords appear in the resume.</p>${c.missing?.length ? html`<p class="faint">Not in it: ${c.missing.join(", ")}. Add one only if it is true and in your master CV.</p>` : ""}`) : ""}
      ${Object.keys(c.new_words || {}).length ? card("New words to check", html`<p class="faint">These words are not in your master CV. They are fine if they only reword a fact; remove them if they add a claim.</p><ul class="bullets">${Object.entries(c.new_words).map(([where, words]) => html`<li><strong>${where}:</strong> ${words.join(", ")}</li>`)}</ul>`) : ""}
      ${c.reminders?.length ? card("Reminders", html`<ul class="bullets">${c.reminders.map((r) => html`<li>${r}</li>`)}</ul>`) : ""}
      ${build ? card("Last build", build.ok ? html`<p class="ok-line">Built: ${build.pages} page, ${build.fill ? `${Math.round(build.fill * 100)}% of the page used, ` : ""}text size ${build.size_pt} pt.</p>${build.fill && build.fill < 0.88 ? html`<p class="faint">There is space left at the bottom. Add a line that fits this job.</p>` : ""}`
        : html`<ul class="bullets problems">${(build.problems || []).map((p) => html`<li>${p}</li>`)}</ul>`) : ""}`);
  }

  function drawPdf() {
    setHTML($("#pdf"), d.pdf ? card("Resume PDF", html`<iframe class="pdf" title="Resume preview" src="/files/${d.pdf}?v=${Date.now()}"></iframe><div class="row mt"><a class="btn" href="/files/${d.pdf}" target="_blank" rel="noopener">Open the PDF</a><span class="faint">${d.pdf}</span></div>`) : "");
  }

  function drawSide() {
    setHTML($("#side"), html`${fitCard()}
      ${card("Notes for this application", html`<textarea id="notes" rows="12" aria-label="Notes">${notes}</textarea><div class="row mt"><button data-act="notes-draft">Draft notes</button><button data-act="notes-save">Save notes</button></div><p class="faint">Fit, gaps, likely interview questions and form answers, drafted from facts only.</p>`)}
      ${d.answers.length ? card("Your standard form answers", html`<ul class="list">${d.answers.map((a, i) => html`<li><strong>${a.question}</strong><br>${a.answer} <button class="ghost small" data-act="copy" data-i="${i}">Copy</button></li>`)}</ul>`) : card("Your standard form answers", html`<p class="faint">Save answers you type again and again (notice period, links, relocation) on the <a href="#/profile/answers">Master CV page</a>.</p>`)}`);
  }

  const entryOf = (id) => {
    let entry = T.experience.find((x) => x.id === id);
    if (!entry) {
      entry = { id, bullets: [] };
      T.experience.push(entry);
      const order = M.experience.map((x) => x.id);
      T.experience.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }
    return entry;
  };
  const move = (list, index, dir) => { const j = index + dir; if (index < 0 || j < 0 || j >= list.length) return; [list[index], list[j]] = [list[j], list[index]]; };
  const toggle = (list, value, match = (x) => x === value) => { const i = list.findIndex(match); if (i >= 0) list.splice(i, 1); else list.push(value); };
  async function save(quiet = false) {
    const r = await put(`/applications/${n}`, { tailored: T });
    check = r.check;
    if (notesDirty) { await put(`/applications/${n}/notes`, { text: notes }); notesDirty = false; }
    markClean();
    drawCheck();
    if (!quiet) toast("Saved");
  }

  frame();
  $main.oninput = (e) => {
    const t = e.target;
    if (t.dataset.reword) {
      const entry = entryOf(t.dataset.entry);
      const i = entry.bullets.map(pid).indexOf(t.dataset.reword);
      if (i >= 0) entry.bullets[i] = t.value.trim() ? { id: t.dataset.reword, text: t.value } : t.dataset.reword;
      changed();
    } else if (t.id === "summary") { T.summary = t.value; changed(); } else if (t.id === "keywords") { T.job.keywords = t.value.split(",").map((s) => s.trim()).filter(Boolean); changed(); } else if (t.id === "notes") { notes = t.value; notesDirty = true; markDirty(); }
  };
  on({
    draft: async () => { const r = await post(`/applications/${n}/draft`); T = r.tailored; check = r.check; d = await api(`/applications/${n}`); markClean(); frame(); toast("First draft made. Read it, change what you like, then build the PDF."); },
    redraft: async () => { if (!confirm("Replace this resume plan with a fresh draft? Your current plan is kept as an earlier version.")) return; const r = await post(`/applications/${n}/draft`); T = r.tailored; check = r.check; markClean(); frame(); },
    save: () => save(),
    build: async () => {
      await save(true);
      await startTask(post(`/applications/${n}/build`, { tailored: T, trim: true }), async (task) => {
        build = task.result || { ok: false, problems: [task.error] };
        d = await api(`/applications/${n}`);
        T = clone(d.tailored);
        check = d.check;
        markClean();
        frame();
      });
    },
    applied: async () => { await post(`/jobs/${n}/status`, { status: "applied" }); toast("Marked as applied. Good luck!"); d = await api(`/applications/${n}`); job.status = "applied"; frame(); },
    bullet: (el) => { const entry = entryOf(el.dataset.entry); toggle(entry.bullets, el.dataset.id, (x) => pid(x) === el.dataset.id); T.experience = T.experience.filter((x) => x.bullets.length); changed(); drawEditor(); },
    bmove: (el) => { const entry = entryOf(el.dataset.entry); move(entry.bullets, entry.bullets.map(pid).indexOf(el.dataset.id), Number(el.dataset.dir)); changed(); drawEditor(); },
    reword: (el) => { S.reword[el.dataset.id] = !S.reword[el.dataset.id]; drawEditor(); },
    project: (el) => { toggle(T.projects, el.dataset.id, (x) => pid(x) === el.dataset.id); changed(); drawEditor(); },
    pmove: (el) => { move(T.projects, T.projects.map(pid).indexOf(el.dataset.id), Number(el.dataset.dir)); changed(); drawEditor(); },
    skill: (el) => {
      let group = T.skills.find((g) => g.group === el.dataset.g);
      if (!group) { group = { group: el.dataset.g, items: [] }; T.skills.push(group); }
      toggle(group.items, el.dataset.s);
      T.skills = T.skills.filter((g) => g.items.length);
      changed(); drawEditor();
    },
    gmove: (el) => { move(T.skills, T.skills.findIndex((g) => g.group === el.dataset.g), Number(el.dataset.dir)); changed(); drawEditor(); },
    section: (el) => { toggle(T.sections, el.dataset.s); changed(); drawEditor(); },
    smove: (el) => { move(T.sections, T.sections.indexOf(el.dataset.s), Number(el.dataset.dir)); changed(); drawEditor(); },
    courses: (el) => { T.education.show_courses = el.checked; changed(); },
    cert: (el) => { toggle(T.certifications, el.dataset.id); changed(); },
    pub: (el) => { toggle(T.publications, el.dataset.id); changed(); },
    preset: (el) => { T.summary = M.summaries[el.dataset.k]; changed(); drawEditor(); },
    "notes-draft": async () => { if (notes.trim() && !confirm("Replace the notes in the box with a fresh draft?")) return; notes = (await post(`/applications/${n}/notes/draft`)).notes; notesDirty = true; markDirty(); $("#notes").value = notes; },
    "notes-save": async () => { await put(`/applications/${n}/notes`, { text: $("#notes").value }); notes = $("#notes").value; notesDirty = false; toast("Notes saved"); if (!S.dirty) markClean(); },
    copy: async (el) => { await navigator.clipboard.writeText(d.answers[Number(el.dataset.i)].answer); toast("Copied"); },
  });
}

// ------------------------------------------------------------ master CV

const PROFILE_TABS = [["health", "To do"], ["details", "Your details"], ["summaries", "Summaries"], ["experience", "Experience"], ["projects", "Projects"], ["skills", "Skills"], ["more", "Education and more"], ["answers", "Form answers"], ["raw", "Raw file"], ["versions", "Earlier versions"]];
const CONFIDENCE = [["ready", "ready: I can explain it without notes"], ["study-first", "study-first: true, but I must study it"], ["needs-input", "needs-input: facts are missing"]];
async function viewProfile(tab = "health") {
  const d = await api("/profile");
  const D = clone(d.data) || {};
  const redraw = () => {
    setMain(html`<div class="page-h"><div><h1>Master CV</h1><p>Every true fact about your work. Each tailored resume is built only from this. <span id="dirty" class="badge warn" ${S.dirty ? "" : raw("hidden")}>Unsaved</span></p></div>
      <div class="actions"><button data-act="review">Make a review PDF</button>${["raw", "versions", "health"].includes(tab) ? "" : html`<button class="primary" data-act="save">Save</button>`}</div></div>
      <div class="tabs">${PROFILE_TABS.map(([id, label]) => html`<a class="${tab === id ? "on" : ""}" href="#/profile/${id}">${label}</a>`)}</div>
      ${profileTab(tab, D, d)}`);
  };
  redraw();
  bindForm(D);
  on({
    ...listHandlers(D, redraw),
    save: async () => { const r = await put("/profile", { data: D }); markClean(); toast("Master CV saved"); Object.assign(d, r); redraw(); },
    rawsave: async () => { await put("/profile", { raw: $("#raw").value }); S.dirty = false; toast("Saved"); viewProfile("raw"); },
    restore: async (el) => { if (!confirm("Replace your master CV with this earlier version? The current one is kept as a version too.")) return; await post("/profile/restore", { version: el.dataset.v }); toast("Restored"); viewProfile("health"); },
    review: () => startTask(post("/profile/review"), (task) => { if (task.result?.pdf) window.open(`/files/${task.result.pdf}?v=${Date.now()}`, "_blank", "noopener"); }),
    addsummary: () => { const key = prompt("A short name for this summary, for example: ai, voice, robotics"); if (key && /^[\w-]+$/.test(key)) { (D.summaries ||= {})[key] = ""; markDirty(); redraw(); } },
    delsummary: (el) => { delete D.summaries[el.dataset.k]; markDirty(); redraw(); },
  });
  if (tab === "raw") $main.oninput = () => markDirty();
}
function profileTab(tab, D, d) {
  if (tab === "health") {
    const h = d.health || { todo: [], counts: {} };
    return html`${card("What to fix first", h.todo.length ? html`<ul class="list">${h.todo.map((t) => html`<li>${badge(t.kind === "needs-input" ? "Facts needed" : t.kind === "check" ? "Please check" : "Study", t.kind === "needs-input" ? "bad" : "warn")} <strong>${t.where}:</strong> ${t.text}</li>`)}</ul>` : empty("Nothing to fix. Well done."))}
      ${card("How lines are used", html`<p>${num(h.counts.ready || 0)} lines are <strong>ready</strong>, ${num(h.counts["study-first"] || 0)} are <strong>study-first</strong> and ${num(h.counts["needs-input"] || 0)} <strong>need facts</strong>.</p>
        <ul class="bullets"><li><strong>ready</strong>: you can talk about it for two minutes without notes. Resumes use it.</li><li><strong>study-first</strong>: true, but an interviewer could ask things you cannot explain yet. Resumes skip it until you change it to ready.</li><li><strong>needs-input</strong>: a fact is missing. Fill it in, then mark it ready.</li></ul>
        <p class="faint">Never write an employer's internal system names, client names, internal web addresses or code here. Describe what a thing does in general words.</p>`)}`;
  }
  if (tab === "details") {
    const p = D.person || {};
    return card("Your details", html`<div class="form-grid"><div>${input("Name", "person.name", p.name)}</div><div>${input("Email", "person.email", p.email, { type: "email" })}</div><div>${input("Phone", "person.phone", p.phone)}</div><div>${input("City", "person.city", p.city, { help: "For example: Bengaluru, India. Leave empty to hide." })}</div></div>
      <h3>Links</h3>${(p.links || []).map((l, i) => html`<div class="form-grid"><div>${input("Label", `person.links.${i}.label`, l.label)}</div><div>${input("Address", `person.links.${i}.url`, l.url)}</div><div>${input("Shown as", `person.links.${i}.show`, l.show)}</div><div><label>&nbsp;</label>${moveButtons(`person.links.${i}`)}</div></div>`)}
      <button class="small mt" data-act="add" data-path="person.links" data-template="link">Add a link</button>`);
  }
  if (tab === "summaries") {
    return card("Ready-made summaries", html`<p class="faint">Two or three lines each. A resume can use one of these or its own text built from your facts.</p>
      ${Object.entries(D.summaries || {}).map(([k, v]) => html`<div class="spread"><label for="f-summaries-${k}">${k}</label><button class="ghost small danger" data-act="delsummary" data-k="${k}">Remove</button></div><textarea id="f-summaries-${k}" rows="4" data-path="summaries.${k}">${v}</textarea>`)}
      <button class="small mt" data-act="addsummary">Add a summary</button>`);
  }
  if (tab === "experience") {
    return html`${(D.experience || []).map((e, i) => card(`${e.company || "New entry"}: ${e.title || ""}`, html`
      <div class="form-grid"><div>${input("Company", `experience.${i}.company`, e.company)}</div><div>${input("Title", `experience.${i}.title`, e.title)}</div><div>${input("Place", `experience.${i}.location`, e.location)}</div><div>${input("Dates", `experience.${i}.dates`, e.dates)}</div></div>
      ${input("Something to check (optional)", `experience.${i}.check`, e.check)}
      <h3>Lines</h3>
      ${(e.bullets || []).map((b, j) => html`<div class="res"><div class="spread"><strong>${b.label || b.id}</strong>${moveButtons(`experience.${i}.bullets.${j}`)}</div>
        <div class="form-grid"><div>${input("Short label", `experience.${i}.bullets.${j}.label`, b.label)}</div><div>${input("Id", `experience.${i}.bullets.${j}.id`, b.id, { help: "Changing it breaks resumes that use this line." })}</div><div>${input("Confidence", `experience.${i}.bullets.${j}.confidence`, b.confidence || "ready", { options: CONFIDENCE })}</div></div>
        ${input("The line", `experience.${i}.bullets.${j}.text`, b.text, { rows: 3 })}
        <div class="form-grid"><div>${input("Tags", `experience.${i}.bullets.${j}.tags`, b.tags, { dataType: "list", help: "Comma between each, e.g. built, audio, testing" })}</div><div>${input("Be ready for (interview questions)", `experience.${i}.bullets.${j}.prepare`, b.prepare)}</div></div>
        ${b.confidence === "needs-input" || b.question ? input("Facts missing", `experience.${i}.bullets.${j}.question`, b.question) : ""}</div>`)}
      <div class="row mt"><button class="small" data-act="add" data-path="experience.${i}.bullets" data-template="bullet">Add a line</button><span class="faint">New lines start as needs-input until you mark them ready.</span></div>`,
      moveButtons(`experience.${i}`, "Remove entry")))}
      <button data-act="add" data-path="experience" data-template="experience">Add a job or role</button>`;
  }
  if (tab === "projects") {
    return html`${(D.projects || []).map((p, i) => card(p.name || "New project", html`
      <div class="form-grid"><div>${input("Name", `projects.${i}.name`, p.name)}</div><div>${input("In a few words", `projects.${i}.tagline`, p.tagline)}</div><div>${input("Confidence", `projects.${i}.confidence`, p.confidence || "ready", { options: CONFIDENCE })}</div><div>${input("Id", `projects.${i}.id`, p.id)}</div></div>
      ${input("What you did", `projects.${i}.text`, p.text, { rows: 3 })}${input("Tech", `projects.${i}.tech`, p.tech)}${input("Tags", `projects.${i}.tags`, p.tags, { dataType: "list" })}
      <h3>Links</h3>${(p.links || []).map((l, j) => html`<div class="form-grid"><div>${input("Label", `projects.${i}.links.${j}.label`, l.label)}</div><div>${input("Address", `projects.${i}.links.${j}.url`, l.url)}</div><div><label>&nbsp;</label>${moveButtons(`projects.${i}.links.${j}`)}</div></div>`)}
      <button class="small" data-act="add" data-path="projects.${i}.links" data-template="link">Add a link</button>`, moveButtons(`projects.${i}`, "Remove project")))}
      <button data-act="add" data-path="projects" data-template="project">Add a project</button>`;
  }
  if (tab === "skills") {
    return card("Skills", html`<p class="faint"><strong>used</strong>: written by hand in a project. <strong>ai-built</strong>: in a tool you built with AI coding agents. <strong>course</strong>: from a course, no project yet. Other names lets job postings match the same skill.</p>
      <div class="table-wrap"><table><thead><tr><th>Skill</th><th>Group</th><th>Level</th><th>Other names</th><th></th></tr></thead><tbody>
      ${(D.skills || []).map((s, i) => html`<tr><td><input data-path="skills.${i}.name" value="${s.name}" aria-label="Skill"></td><td><input data-path="skills.${i}.group" value="${s.group || ""}" aria-label="Group"></td>
        <td><select data-path="skills.${i}.level" aria-label="Level">${["used", "ai-built", "course"].map((l) => html`<option ${l === (s.level || "used") ? raw("selected") : ""}>${l}</option>`)}</select></td>
        <td><input data-path="skills.${i}.aliases" data-type="list" value="${(s.aliases || []).join(", ")}" aria-label="Other names"></td><td>${moveButtons(`skills.${i}`)}</td></tr>`)}</tbody></table></div>
      <button class="small mt" data-act="add" data-path="skills" data-template="skill">Add a skill</button>`);
  }
  if (tab === "more") {
    return html`${card("Education", html`${(D.education || []).map((e, i) => html`<div class="res"><div class="form-grid"><div>${input("School", `education.${i}.school`, e.school)}</div><div>${input("Degree", `education.${i}.degree`, e.degree)}</div><div>${input("Place", `education.${i}.location`, e.location)}</div><div>${input("Dates", `education.${i}.dates`, e.dates)}</div></div>${input("Courses", `education.${i}.courses`, e.courses, { rows: 2 })}${moveButtons(`education.${i}`)}</div>`)}<button class="small" data-act="add" data-path="education" data-template="education">Add education</button>`)}
      ${card("Publications", html`${(D.publications || []).map((p, i) => html`<div class="res"><div class="form-grid"><div>${input("Title", `publications.${i}.title`, p.title)}</div><div>${input("Where", `publications.${i}.venue`, p.venue)}</div><div>${input("Date", `publications.${i}.date`, p.date)}</div><div>${input("Link text", `publications.${i}.link.label`, p.link?.label)}</div><div>${input("Link address", `publications.${i}.link.url`, p.link?.url)}</div></div>${moveButtons(`publications.${i}`)}</div>`)}<button class="small" data-act="add" data-path="publications" data-template="publication">Add a publication</button>`)}
      ${card("Certificates", html`${(D.certifications || []).map((c, i) => html`<div class="form-grid"><div>${input("Name", `certifications.${i}.name`, c.name)}</div><div>${input("From", `certifications.${i}.by`, c.by)}</div><div>${input("Proof link", `certifications.${i}.url`, c.url)}</div><div><label>&nbsp;</label>${moveButtons(`certifications.${i}`)}</div></div>`)}<button class="small mt" data-act="add" data-path="certifications" data-template="certification">Add a certificate</button>`)}`;
  }
  if (tab === "answers") {
    return card("Standard form answers", html`<p class="faint">Answers you give on many application forms: notice period, current and expected pay, relocation, links, why you are looking. They appear in the resume studio with a Copy button, and in each application's notes.</p>
      ${(D.answers || []).map((a, i) => html`<div class="res"><div class="spread"><strong>${a.question || "New answer"}</strong>${moveButtons(`answers.${i}`)}</div>${input("Question", `answers.${i}.question`, a.question)}${input("Your answer", `answers.${i}.answer`, a.answer, { rows: 3 })}</div>`)}
      <button class="small" data-act="add" data-path="answers" data-template="answer">Add an answer</button>`);
  }
  if (tab === "raw") return card("The master CV file", html`<p class="faint">The whole file as text (YAML). Saving checks it first. Comments you write here are kept.</p><textarea id="raw" class="code" spellcheck="false" aria-label="Master CV file">${d.raw}</textarea><button class="primary mt" data-act="rawsave">Save the file</button>`);
  return versionsCard(d.versions);
}

// ------------------------------------------------------------ search settings

const SETTINGS_TABS = [["basics", "Basics"], ["titles", "Job titles"], ["places", "Places"], ["boards", "Company boards"], ["sources", "Sources and links"], ["automation", "Automation"], ["raw", "Raw file"], ["versions", "Earlier versions"]];
async function viewSettings(tab = "basics") {
  const d = await api("/settings");
  const D = clone(d.data) || {};
  let hits = [];
  const redraw = () => {
    setMain(html`<div class="page-h"><div><h1>Search settings</h1><p>What the job finder looks for. Changes apply to the next search. <span id="dirty" class="badge warn" ${S.dirty ? "" : raw("hidden")}>Unsaved</span></p></div>
      <div class="actions">${["raw", "versions"].includes(tab) ? "" : html`<button class="primary" data-act="save">Save</button>`}</div></div>
      <div class="tabs">${SETTINGS_TABS.map(([id, label]) => html`<a class="${tab === id ? "on" : ""}" href="#/settings/${id}">${label}</a>`)}</div>
      ${settingsTab(tab, D, d, hits)}`);
  };
  redraw();
  bindForm(D);
  on({
    ...listHandlers(D, redraw),
    save: async () => { const r = await put("/settings", { data: D }); markClean(); toast("Settings saved"); Object.assign(d, r); redraw(); },
    rawsave: async () => { await put("/settings", { raw: $("#raw").value }); S.dirty = false; toast("Saved"); viewSettings("raw"); },
    restore: async (el) => { if (!confirm("Replace your settings with this earlier version? The current one is kept as a version too.")) return; await post("/settings/restore", { version: el.dataset.v }); toast("Restored"); viewSettings("basics"); },
    probe: async () => { const name = $("#probe-name").value.trim(); if (!name) return; toast("Looking…"); hits = (await post("/boards/probe", { name })).hits; if (!hits.length) toast("No open job board found for that name. The company may use another service.", "bad"); redraw(); },
    addboard: (el) => { const h = hits[Number(el.dataset.i)]; (D.company_boards ||= []).push({ name: h.name, ats: h.ats, slug: h.slug }); hits = []; markDirty(); redraw(); toast("Added. Press Save to keep it."); },
  });
  if (tab === "raw") $main.oninput = () => markDirty();
}
function settingsTab(tab, D, d, hits) {
  const pay = D.pay || {}, exp = D.experience || {}, titles = D.titles || {}, places = D.places || {}, sources = D.sources || {}, auto = D.automation || {};
  if (tab === "basics") return html`
    ${card("Pay and experience", html`<div class="form-grid">
      <div>${input("Lowest pay you accept (LPA)", "pay.floor_lpa", pay.floor_lpa, { type: "number", help: "A job is hidden when its highest printed pay is below this. Jobs with no pay printed are kept." })}</div>
      <div>${input("Hide jobs whose lowest pay is above (LPA)", "pay.senior_above_lpa", pay.senior_above_lpa, { type: "number", help: "Very high pay usually means a senior job." })}</div>
      <div>${input("Rupees per US dollar", "pay.usd_to_inr", pay.usd_to_inr, { type: "number", help: "Only used to compare dollar pay." })}</div>
      <div>${input("Most years of experience a job may ask", "experience.max_years", exp.max_years, { type: "number" })}</div>
      <div>${input("Still show, marked stretch, up to (years)", "experience.stretch_years", exp.stretch_years, { type: "number" })}</div>
      <div>${input("Hide job-feed postings older than (days)", "freshness.max_age_days", D.freshness?.max_age_days, { type: "number", help: "Company boards only list open jobs, so they are never hidden for age." })}</div></div>`)}
    <div class="grid-2">${card("Never show jobs whose posting says", input("One phrase per line", "never", D.never, { rows: 6, dataType: "lines" }))}
      ${card("Companies to skip", input("One company per line", "skip_companies", D.skip_companies, { rows: 6, dataType: "lines" }))}</div>`;
  if (tab === "titles") return html`
    ${card("Which titles count", html`<div class="grid-2"><div>${input("Role words: a title must contain one", "titles.role_words", titles.role_words, { rows: 6, dataType: "lines" })}</div>
      <div>${input("Focus words: role word plus one of these is a strong match", "titles.focus_words", titles.focus_words, { rows: 6, dataType: "lines" })}</div></div>
      <div class="grid-2"><div>${input("Avoid: any of these in the title hides the job", "titles.avoid", titles.avoid, { rows: 8, dataType: "lines" })}</div>
      <div>${input("A general title (no focus word) is shown only when the posting mentions", "titles.general_must_mention", titles.general_must_mention, { rows: 8, dataType: "lines" })}${input("… at least this many of them", "titles.general_needs", titles.general_needs, { type: "number" })}</div></div>`)}
    ${card("Words that raise the score", input("One per line as  word: weight  (a bigger number matters more)", "topics", D.topics, { rows: 10, dataType: "map" }))}
    ${card("Words used to search the remote job feeds", input("One per line", "search_words", D.search_words, { rows: 5, dataType: "lines" }))}`;
  if (tab === "places") return card("Places", html`
    ${input("Show jobs in India", "places.india", places.india, { type: "checkbox" })}
    ${input("Show remote jobs open to people in India or anywhere", "places.remote", places.remote, { type: "checkbox" })}
    ${input("Jobs abroad", "places.abroad", places.abroad || "sponsorship", { options: [["sponsorship", "Only when the posting talks about visa or relocation help"], ["yes", "Show all"], ["no", "Never"]] })}
    <div class="grid-2"><div>${input("Countries to skip (one per line)", "places.skip_countries", places.skip_countries, { rows: 8, dataType: "lines", help: "Your safety rule. Edit it as the world changes." })}</div>
    <div>${input("Indian cities to rank first (one per line)", "places.india_cities_first", places.india_cities_first, { rows: 8, dataType: "lines" })}</div></div>`);
  if (tab === "boards") return html`
    ${card("Add a company", html`<p class="faint">Type a company name. JobKit checks Greenhouse, Lever, Ashby, Workable and SmartRecruiters for an open job board and shows sample jobs so you can confirm it is the right company.</p>
      <div class="row"><input id="probe-name" class="search" placeholder="Company name, e.g. Sarvam AI"><button data-act="probe">Find its board</button></div>
      ${hits.length ? html`<ul class="list mt">${hits.map((h, i) => html`<li><div class="spread"><strong>${h.name}</strong><button class="small primary" data-act="addboard" data-i="${i}">Add</button></div><div class="faint">${h.ats} "${h.slug}": ${h.jobs} jobs, ${h.in_india} in India. For example: ${h.sample.join("; ")}</div></li>`)}</ul>` : ""}`)}
    ${card(`Company boards read on every search (${(D.company_boards || []).length})`, html`<div class="table-wrap"><table><thead><tr><th>Company</th><th>Service</th><th>Board name (slug)</th><th></th></tr></thead><tbody>
      ${(D.company_boards || []).map((b, i) => html`<tr><td><input data-path="company_boards.${i}.name" value="${b.name}" aria-label="Company"></td>
        <td><select data-path="company_boards.${i}.ats" aria-label="Service">${["greenhouse", "lever", "ashby", "workable", "smartrecruiters"].map((a) => html`<option ${a === b.ats ? raw("selected") : ""}>${a}</option>`)}</select></td>
        <td><input data-path="company_boards.${i}.slug" value="${b.slug}" aria-label="Slug"></td><td>${moveButtons(`company_boards.${i}`)}</td></tr>`)}</tbody></table></div>`)}`;
  if (tab === "sources") return html`
    ${card("Job feeds", html`${input("Remote job feeds (Remotive, Remote OK, Jobicy, Himalayas, Working Nomads)", "sources.remote_feeds", sources.remote_feeds !== false, { type: "checkbox" })}
      ${input("Arbeitnow: jobs whose employers sponsor visas, mostly in Europe", "sources.germany_visa_feed", sources.germany_visa_feed !== false, { type: "checkbox" })}
      ${input("Hacker News “Who is hiring”: companies post their own jobs each month", "sources.hn_whos_hiring", sources.hn_whos_hiring !== false, { type: "checkbox" })}
      <p class="faint mt">LinkedIn, Naukri, Wellfound and similar sites do not allow scripts. Check them yourself with the links below, and add any job you like with “Add a job”.</p>`)}
    ${card("Links to check by hand", html`${(D.manual_searches || []).map((m, i) => html`<div class="form-grid"><div>${input("Name", `manual_searches.${i}.name`, m.name)}</div><div>${input("Address", `manual_searches.${i}.url`, m.url)}</div><div><label>&nbsp;</label>${moveButtons(`manual_searches.${i}`)}</div></div>`)}
      <button class="small mt" data-act="add" data-path="manual_searches" data-template="manual">Add a link</button>
      ${(D.manual_searches || []).length ? html`<h3>Open them</h3><div class="chips">${D.manual_searches.map((m) => html`<a class="chip" href="${m.url}" target="_blank" rel="noopener noreferrer">${m.name} ↗</a>`)}</div>` : ""}`)}`;
  if (tab === "automation") return card("Automation", html`
    ${input("Search every (hours)", "automation.search_every_hours", auto.search_every_hours ?? 0, { type: "number", help: "0 turns it off. Searches run only while the app is open. The job feeds ask not to be read more than a few times a day, so 6 or 12 is a good choice." })}
    ${input("Applications per week (your goal)", "automation.weekly_goal", auto.weekly_goal ?? 6, { type: "number", help: "Five to eight careful applications a week beat many careless ones." })}
    <p class="faint mt">JobKit never sends applications for you. Forms ask things only you can answer, many have robot checks, and you should read every resume before it goes out.</p>`);
  if (tab === "raw") return card("The settings file", html`<p class="faint">The whole file as text (YAML). Saving checks it first. Comments you write here are kept.</p><textarea id="raw" class="code" spellcheck="false" aria-label="Settings file">${d.raw}</textarea><button class="primary mt" data-act="rawsave">Save the file</button>`);
  return versionsCard(d.versions);
}

// ------------------------------------------------------------ learn: market

async function viewMarket() {
  const d = await api("/learn/market");
  const m = d.demand;
  const targets = new Set(d.targets);
  setMain(html`<div class="page-h"><div><h1>Job market</h1><p>Which jobs are in demand and what they ask for, measured from real postings and checked against trusted sources.</p></div>
    <div class="actions"><button data-act="refresh" data-parts="taxonomy" title="ESCO, O*NET and Indeed Hiring Lab">Refresh official data</button><button class="primary" data-act="refresh" data-parts="market" title="Reads about 140 company boards; 2 to 4 minutes">Refresh market data</button></div></div>
    ${m.available ? html`
      <div class="card note"><strong>How this is measured.</strong> From ${num(m.postings)} postings by ${num(m.companies)} companies, read on ${shortDate(m.date)} (${m.label === "deep" ? "deep search" : "normal search"}). ${num(m.tech_postings)} fall into the ${d.roles.length} kinds of job tracked here.
        The sample leans toward tech companies that publish open job boards, plus remote job feeds and Hacker News. ${m.previous ? `Trends compare with ${shortDate(m.previous)}.` : "Trends appear once there are two snapshots at least a week apart."}</div>
      <div class="table-wrap mb"><table><thead><tr><th>Kind of job</th><th>Postings</th><th>Trend</th><th>India</th><th>Remote</th><th>Entry-level</th><th>Years asked</th><th>Pay in India</th><th>Most asked skills</th></tr></thead><tbody>
        ${m.roles.map((r) => html`<tr><td><a href="#/learn/role/${r.id}"><strong>${r.name}</strong></a> ${targets.has(r.id) ? badge("your target", "accent") : ""}<br><span class="faint">${r.group}</span></td>
          <td><div class="nowrap">${num(r.count)} <span class="faint">(${pct(r.share)})</span></div>${bar(Math.min(100, r.share * 4))}</td>
          <td class="nowrap">${r.trend == null ? "–" : r.trend > 0 ? badge(`+${r.trend} pts`, "good") : r.trend < 0 ? badge(`${r.trend} pts`, "bad") : "flat"}</td>
          <td>${num(r.india)}</td><td>${num(r.remote)}</td><td>${pct(r.entry_pct)}</td><td class="nowrap">${r.years_median == null ? "–" : `${r.years_median} yrs`}</td>
          <td class="nowrap">${r.pay_india.median_lpa != null ? html`${r.pay_india.median_lpa} LPA <span class="faint">(${r.pay_india.n})</span>` : r.pay_india.n ? html`<span class="faint">${r.pay_india.n} printed</span>` : "–"}</td>
          <td><div class="chips">${r.top_skills.slice(0, 4).map((s) => html`<a class="chip" href="#/learn/skill/${s.id}">${s.name} ${pct(s.pct)}</a>`)}</div></td></tr>`)}
      </tbody></table></div>
      <p class="faint mb">Also read: ${num(m.buckets["other-eng"])} other engineering postings and ${num(m.buckets["non-tech"])} non-engineering ones. Pay is the median of printed ranges, shown only when at least five postings print one. Entry-level means the posting asks for one year or less, or says junior or graduate.</p>
      ${card("Words seen at many companies that the catalog does not cover yet", m.emerging.length ? html`<div class="chips">${m.emerging.map((e) => html`<span class="chip" title="${e.postings} postings">${e.term} <span class="faint">${e.companies}+ companies</span></span>`)}</div>
        <p class="faint mt">Names of tools and methods that several companies mention. Some are noise. If one keeps appearing for your target job, find out what it is.</p>` : empty("Not enough data yet."))}`
    : html`<div class="card"><h2>No market data yet</h2><p>Every job search also measures the market. A deep search reads about 140 company boards for a wider sample.</p><button class="primary" data-act="refresh" data-parts="market">Run a deep search now</button></div>`}
    <div class="grid-2">
      ${card("Trusted reports", html`<ul class="list">${d.reports.map((r) => html`<li><div class="spread"><strong>${extLink(r.url, r.title)}</strong>${badge(r.kind, ["government", "international body"].includes(r.kind) ? "good" : "info")}</div>
        <div class="faint">${r.source} · ${r.region} · ${r.date}${r.via ? ` · figures as reported by ${r.via}` : ""}${r.age_months > 12 ? " · older than a year" : ""}</div>
        <ul class="bullets">${(r.findings || []).map((f) => html`<li>${f}</li>`)}</ul></li>`)}</ul>`)}
      ${indeedCard(d)}
    </div>
    ${sourcesCard(d)}`);
  on({
    refresh: (el) => startTask(post("/learn/refresh", { parts: [el.dataset.parts] }), () => { if (!S.dirty) render(); }),
    country: (el) => { S.indeedCountry = el.dataset.c; viewMarket(); },
    countries: async () => { const list = $$("[data-country]").filter((x) => x.checked).map((x) => x.dataset.country); await put("/learn/settings", { countries: list }); toast("Saved. Press “Refresh official data” to download them."); },
  });
}
function indeedCard(d) {
  const data = d.indeed?.countries || {};
  const codes = Object.keys(data);
  const pick = S.indeedCountry && data[S.indeedCountry] ? S.indeedCountry : codes[0];
  const c = data[pick];
  const all = { AU: "Australia", CA: "Canada", DE: "Germany", FR: "France", GB: "United Kingdom", US: "United States" };
  const rows = c ? [...c.sectors.filter((s) => s.tech), ...c.sectors.filter((s) => !s.tech).slice(0, 5)] : [];
  return card("Demand abroad by kind of work", html`
    ${c ? html`<div class="tabs">${codes.map((k) => html`<button class="${k === pick ? "on" : ""}" data-act="country" data-c="${k}">${data[k].country}</button>`)}</div>
      <p class="faint">Job postings index up to ${shortDate(c.date)}. 100 = the level of February 2020; higher means more postings than then.</p>
      <table><thead><tr><th>Kind of work</th><th>Index</th><th>Last 90 days</th></tr></thead><tbody>${rows.map((s) => html`<tr><td>${s.sector} ${s.tech ? badge("tech", "info") : ""}</td><td>${s.index}</td><td>${s.change_90d == null ? "–" : `${s.change_90d > 0 ? "+" : ""}${s.change_90d}%`}</td></tr>`)}</tbody></table>`
      : html`<p class="muted">Not downloaded yet. Choose countries below, then press “Refresh official data”.</p>`}
    <details class="mt"><summary>Countries to download</summary><div class="chips mt">${Object.entries(all).map(([k, v]) => html`<label class="check chip"><input type="checkbox" data-country="${k}" ${d.countries.includes(k) ? raw("checked") : ""}> ${v}</label>`)}</div><button class="small mt" data-act="countries">Save countries</button></details>
    <p class="faint mt">Source: Indeed Hiring Lab job postings tracker, used under CC BY 4.0.</p>`);
}
function sourcesCard(d) {
  const t = d.taxonomy || {};
  const rows = [
    ["Company job boards", "Jobs that employers publish on Greenhouse, Lever, Ashby, Workable and SmartRecruiters, read through the open data those services provide.", "every search"],
    ["Job feeds", "Remotive, Remote OK, Jobicy, Himalayas, Working Nomads and Arbeitnow. Each job links back to its source, as their terms ask.", "every search"],
    ["Hacker News: Who is hiring", "A monthly thread where companies post their own jobs.", "every search"],
    ["O*NET (US Department of Labor)", "The software and technologies each occupation uses, with “hot” and “in demand” flags taken from job postings. CC BY 4.0.", t.onet ? when(t.onet) : "not yet"],
    ["ESCO (European Commission)", "Essential and optional skills for each occupation.", t.esco ? when(t.esco) : "not yet"],
    ["Indeed Hiring Lab", "Job postings index by kind of work for six countries. CC BY 4.0.", t.indeed ? when(t.indeed) : "not yet"],
    ["Trusted reports", "Government, international and industry reports, each with its date and link.", "updated by hand"],
  ];
  return card("Where the numbers come from", html`<div class="table-wrap"><table><thead><tr><th>Source</th><th>What it adds</th><th>Last refreshed</th></tr></thead><tbody>${rows.map(([a, b, c]) => html`<tr><td><strong>${a}</strong></td><td>${b}</td><td class="nowrap">${c}</td></tr>`)}</tbody></table></div>`);
}

async function viewRole(id) {
  const d = await api(`/learn/roles/${id}`);
  const r = d.role;
  const chips = (list) => html`<div class="chips">${list.map((s) => html`<span class="chip">${s}</span>`)}</div>`;
  setMain(html`<div class="page-h"><div><p><a href="#/learn">← Job market</a></p><h1>${r.name}</h1><p>${r.about}</p></div>
    <div class="actions"><button class="${d.is_target ? "" : "primary"}" data-act="target">${d.is_target ? "Remove from my targets" : "Make this a target"}</button></div></div>
    <div class="kpis">
      ${kpi("Postings", num(d.count), `${pct(d.share)} of tracked tech postings`, "#/learn")}
      ${kpi("In India / remote", `${num(d.places.india || 0)} / ${num(d.places.remote || 0)}`, "postings", "#/learn")}
      ${kpi("Entry-level", pct(d.entry_pct), `typical ask: ${d.years_median ?? "–"} years`, "#/learn")}
      ${kpi("Pay in India", d.pay_india.median_lpa != null ? `${d.pay_india.median_lpa} LPA` : "–", d.pay_india.median_lpa != null ? `median of ${d.pay_india.n} printed ranges` : (d.pay_india.n ? `only ${d.pay_india.n} postings print pay` : "no postings here print pay"), "#/learn")}
      ${kpi("You are", `${d.readiness}% ready`, "required skills count double", "#/learn/plan")}
    </div>
    ${card("What this job asks for", d.needs.length ? html`<div class="table-wrap"><table><thead><tr><th>Skill</th><th>Need</th><th>In requirements</th><th>In nice-to-have</th><th>Named anywhere</th><th>Your level</th></tr></thead><tbody>
      ${d.needs.map((s) => html`<tr><td><a href="#/learn/skill/${s.id}">${s.name}</a><br><span class="faint">${s.area}</span></td>
        <td>${badge(s.need, NEED_TONE[s.need])}${s.curated && s.live && s.curated !== s.live ? html`<br><span class="faint">list says ${s.curated}; postings say ${s.live}</span>` : ""}</td>
        <td>${pct(s.req_pct)}</td><td>${pct(s.pref_pct)}</td><td>${pct(s.any_pct)}</td>
        <td class="nowrap">${pips(s.level, 5, s.target)} ${s.gap ? html`<span class="faint">${s.gap} to go</span>` : badge("ready", "good")}</td></tr>`)}</tbody></table></div>
      <p class="faint mt">A skill is “required” when the hand-made list says so, or when at least a quarter of postings name it under requirements. Percentages count only with 15 or more postings. The orange square marks the level to reach.</p>` : empty("No data yet."))}
    <div class="grid-2">
      ${card("Official skill lists", html`
        ${d.esco ? html`<h3>ESCO: ${d.esco.occupation}</h3><p class="faint">Essential skills, like “required”</p>${chips(d.esco.essential.slice(0, 30))}<p class="faint mt">Optional skills, like “preferred”</p>${chips(d.esco.optional.slice(0, 30))}` : html`<p class="faint">${r.esco ? "The ESCO list is not downloaded yet." : "ESCO has no matching occupation for this job."}</p>`}
        ${d.onet ? html`<h3>O*NET ${d.onet_version}: ${d.onet.occupation}</h3><p class="faint">Hot technologies: often named in job postings</p>${chips(d.onet.hot.slice(0, 40))}${d.onet.in_demand.length ? html`<p class="faint mt">In demand</p>${chips(d.onet.in_demand.slice(0, 30))}` : ""}
          <p class="faint mt">Information from O*NET OnLine by the U.S. Department of Labor, Employment and Training Administration, used under CC BY 4.0.</p>` : html`<p class="faint">The O*NET list is not downloaded yet.</p>`}
        ${!d.esco || !d.onet ? html`<button class="small mt" data-act="tax">Download the official lists</button>` : ""}`)}
      ${card("Technologies named most", d.tech.length ? html`<div class="chips">${d.tech.map((t) => html`<span class="chip">${t.term} <span class="faint">${pct(t.pct)}</span></span>`)}</div>` : empty("No data yet."))}
    </div>
    <div class="grid-2">
      ${card("How to prove you can do this job", html`<p>${r.proof}</p>`)}
      ${card("Recent postings", d.examples.length ? html`<ul class="list">${d.examples.map((e) => html`<li>${extLink(e.url, e.title)}<br><span class="faint">${e.company} · ${e.place || "?"} · ${e.years == null ? "years not stated" : `${e.years}+ years`} · ${shortDate(e.posted)}</span></li>`)}</ul>` : empty("None in the latest snapshot."))}
    </div>`);
  on({
    target: async () => {
      const plan = await api("/learn/plan");
      const set = new Set(plan.targets.map((t) => t.id));
      if (d.is_target) set.delete(id); else set.add(id);
      if (!set.size) return toast("Keep at least one target job.", "bad");
      await put("/learn/settings", { targets: [...set] });
      toast(d.is_target ? "Removed from your targets" : "Added to your targets");
      viewRole(id);
    },
    tax: () => startTask(post("/learn/refresh", { parts: ["taxonomy"] }), () => viewRole(id)),
  });
}

// ------------------------------------------------------------ learn: skills

async function viewSkills() {
  const d = await api("/learn/skills");
  const areas = [...new Set(d.skills.map((s) => s.area))];
  setMain(html`<div class="page-h"><div><h1>Skills</h1><p>Every skill in the catalog as a ladder from zero to advanced. Your level comes from your master CV until you set it yourself.</p></div></div>
    ${areas.map((a) => card(a, html`<div class="grid-3">${d.skills.filter((s) => s.area === a).map((s) => html`<a class="kpi" href="#/learn/skill/${s.id}">
      <div class="spread"><span class="l">${s.name}</span>${s.need ? badge(s.need, NEED_TONE[s.need]) : ""}</div>
      <div class="row mt">${pips(s.level, s.max)} <span class="faint">${s.level} of ${s.max} stages</span></div>
      <div class="s">${s.demand ? `In ${pct(s.demand)} of your target postings · ` : ""}${s.done} of ${s.total} resources done</div></a>`)}</div>`))}`);
}

function resourceCard(r) {
  const [healthText, healthTone] = HEALTH[r.health?.status || "unchecked"] || HEALTH.unchecked;
  return html`<div class="res ${r.progress === "done" ? "done" : ""}" data-rid="${r.id}">
    <div class="spread"><span class="t">${extLink(r.url, r.title)}</span>
      <span class="seg" role="group" aria-label="Progress">${[["todo", "To do"], ["doing", "Doing"], ["done", "Done"]].map(([v, t]) => html`<button class="${r.progress === v ? "on" : ""}" data-act="prog" data-v="${v}">${t}</button>`)}</span></div>
    <div class="meta"><span class="faint">${r.by}</span> ${badge(r.kind)} ${badge(COST[r.cost] || r.cost, r.cost === "free" ? "good" : r.cost === "paid" ? "warn" : "")}
      ${badge(r.trust === "unknown" ? "added by you" : r.trust, ["official", "university"].includes(r.trust) ? "good" : "info", TRUST[r.trust] || "")}
      ${r.hours ? html`<span class="faint">≈ ${r.hours} h</span>` : ""} ${badge(healthText, healthTone, r.health?.checked ? `Checked ${when(r.health.checked)}` : "")}
      ${r.github ? html`<span class="faint">★ ${num(r.github.stars)} · updated ${shortDate(r.github.pushed)}${r.github.archived ? " · archived" : ""}</span>` : ""}</div>
    ${r.note ? html`<div class="faint">${r.note}</div>` : ""}
    <div class="spread"><span class="stars" role="group" aria-label="Your rating">${[1, 2, 3, 4, 5].map((i) => html`<button class="${(r.rating || 0) >= i ? "on" : ""}" data-act="rate" data-v="${i}" aria-label="Rate ${i} of 5">★</button>`)}</span>
      <button class="ghost small" data-act="hide">${r.source === "yours" ? "Remove" : "Hide"}</button></div></div>`;
}
function stageBlock(st, d, open) {
  const done = d.level > st.level;
  return html`<details class="stage ${done ? "done" : ""}" data-stage="${st.level}" ${open ? raw("open") : ""}>
    <summary><span class="stage-sum"><span>Stage ${st.level}: ${st.name} ${done ? badge("done", "good") : ""}</span><span class="faint">${st.hours ? `about ${st.hours} hours` : ""}</span></span></summary>
    <p class="mt"><strong>Goal:</strong> ${st.goal}</p>
    ${st.topics.length ? html`<div class="chips mb">${st.topics.map((t) => html`<span class="chip">${t}</span>`)}</div>` : ""}
    ${st.resources.length ? st.resources.map(resourceCard) : html`<p class="faint">No resources here yet. Add one below, or use “Find more resources”.</p>`}
    <div class="proof"><strong>Prove it:</strong> ${st.proof || "Build something small that uses it."}
      <div class="row mt"><label class="check"><input type="checkbox" data-act="proof" data-stage="${st.level}" ${st.proof_state?.done ? raw("checked") : ""}> I did this</label>
        <input class="search" data-prooflink="${st.level}" placeholder="Link to your proof (GitHub, demo, post)" value="${st.proof_state?.link || ""}" aria-label="Proof link"><button class="small" data-act="proofsave" data-stage="${st.level}">Save link</button></div></div>
  </details>`;
}
async function viewSkill(id, keepOpen) {
  const d = await api(`/learn/skills/${id}`);
  const s = d.skill;
  const resources = new Map(d.stages.flatMap((st) => st.resources.map((r) => [r.id, r])));
  const firstOpen = d.stages.find((st) => st.level >= d.level)?.level ?? d.stages.at(-1)?.level;
  const openSet = keepOpen || new Set([firstOpen]);
  const lastStage = d.stages.at(-1);
  const defaultStage = d.stages.find((st) => st.level >= Math.min(d.level, 3))?.level ?? d.stages[0].level;
  setMain(html`<div class="page-h"><div><p><a href="#/learn/skills">← Skills</a></p><h1>${s.name}</h1><p>${s.why}</p></div>
    <div class="actions"><button class="primary" data-act="discover">Find more resources</button></div></div>
    <div class="grid-2">
      ${card("Your level", html`<div class="seg" role="group" aria-label="Your level">${Array.from({ length: d.max + 1 }, (_, i) => html`<button class="${i === d.level ? "on" : ""}" data-act="level" data-l="${i}" title="${i ? `Finished: ${STAGE_NAMES[i]}` : "Not started"}">${i}</button>`)}</div>
        <p class="mt">${d.level ? `Finished: ${STAGE_NAMES[d.level]}.` : "Not started."} ${d.level < d.max ? `Next: ${STAGE_NAMES[d.level + 1]}.` : "Every stage is done."}</p>
        <p class="faint">From your master CV: ${d.cv_level}. ${d.level !== d.cv_level ? html`<button class="ghost small" data-act="clear">Use the master CV level</button>` : ""}</p>
        ${d.needs.length ? html`<p><strong>Learn first:</strong> ${d.needs.map((x, i) => html`${i ? ", " : ""}<a href="#/learn/skill/${x.id}">${x.name}</a> (level ${x.level})`)}</p>` : ""}
        ${d.unlocks.length ? html`<p class="faint">Helps with: ${d.unlocks.map((x, i) => html`${i ? ", " : ""}<a href="#/learn/skill/${x.id}">${x.name}</a>`)}</p>` : ""}`)}
      ${card("Who asks for it", d.demand.length ? html`<table><tbody>${d.demand.slice(0, 8).map((r) => html`<tr><td><a href="#/learn/role/${r.role}">${r.name}</a></td><td class="nowrap">${pct(r.any_pct)} of ${num(r.count)}</td><td>${bar(r.any_pct)}</td></tr>`)}</tbody></table>
        <p class="faint mt">Share of postings for each kind of job that name this skill.</p>` : empty("No market data yet. Run a search."))}
    </div>
    ${d.stages.map((st) => stageBlock(st, d, openSet.has(st.level)))}
    ${card("Frontier: the most-cited recent surveys", d.frontier.length ? html`<ul class="list">${d.frontier.map((f) => html`<li>${extLink(f.url, f.title)}<br><span class="faint">${f.signal} · via OpenAlex</span> <button class="small" data-act="accept" data-url="${f.url}" data-level="${lastStage.level}">Add to ${lastStage.name}</button></li>`)}</ul>`
      : html`<p class="faint">${d.discovered ? "No survey papers were found for this skill." : "Press “Find more resources” to look for the newest research as well."}</p>`)}
    ${card("Suggestions found for you", d.candidates.length ? html`<p class="faint">Found on Hacker News (stories many engineers voted for) and GitHub (popular and still maintained), ${when(d.discovered)}. Nothing joins your list until you add it.</p>
      <ul class="list">${d.candidates.map((c, i) => html`<li><div class="spread"><span>${extLink(c.url, c.title)} ${badge(c.source, "info")}</span>
        <span class="row nowrap">${select(`cand-${i}`, d.stages.map((st) => [st.level, st.name]), defaultStage, "Stage")}<button class="small" data-act="accept" data-url="${c.url}">Add</button><button class="small ghost" data-act="dismiss" data-url="${c.url}">Not useful</button></span></div>
        <div class="faint">${c.signal}${c.note ? ` · ${c.note}` : ""} · ${c.site} · ${extLink(c.evidence, "evidence")}</div></li>`)}</ul>`
      : html`<p class="faint">${d.discovered ? "No new suggestions: the good ones are already in your list." : "None yet. Press “Find more resources”."} ${d.discover_errors.length ? `(${d.discover_errors.join(", ")} did not answer)` : ""}</p>`)}
    ${card("Add your own resource", html`<form id="add-res"><div class="form-grid"><div><label for="ar-url">Link</label><input id="ar-url" name="url" required placeholder="https://…"></div><div><label for="ar-title">Title <span class="faint">(optional; read from the page)</span></label><input id="ar-title" name="title"></div></div>
      <div class="form-grid"><div><label for="ar-level">Stage</label>${raw(String(select("ar-level", d.stages.map((st) => [st.level, st.name]), defaultStage, "Stage")).replace("<select ", '<select name="level" '))}</div>
        <div><label for="ar-kind">Kind</label><select id="ar-kind" name="kind">${d.kinds.map((k) => html`<option>${k}</option>`)}</select></div>
        <div><label for="ar-cost">Cost</label><select id="ar-cost" name="cost">${d.costs.map((k) => html`<option value="${k}">${COST[k]}</option>`)}</select></div></div>
      <label for="ar-by">Made by <span class="faint">(optional)</span></label><input id="ar-by" name="by"><button class="primary mt" type="submit">Add resource</button></form>`)}`);
  const openStages = () => new Set($$("details.stage", $main).filter((x) => x.open).map((x) => Number(x.dataset.stage)));
  const reload = () => viewSkill(id, openStages());
  const swapCard = (rid) => { const el = $(`[data-rid="${rid}"]`, $main); if (el) { el.outerHTML = String(resourceCard(resources.get(rid))); } };
  $main.onsubmit = async (e) => {
    if (e.target.id !== "add-res") return;
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.target));
    try { await post("/learn/resources", { ...form, skill: id, level: Number(form.level) }); toast("Resource added"); reload(); } catch (error) { fail(error); }
  };
  on({
    prog: async (el) => { const rid = el.closest("[data-rid]").dataset.rid; const r = resources.get(rid); const value = r.progress === el.dataset.v ? "" : el.dataset.v; await put("/learn/progress", { resource: rid, status: value }); r.progress = value || null; swapCard(rid); },
    rate: async (el) => { const rid = el.closest("[data-rid]").dataset.rid; const r = resources.get(rid); const value = r.rating === Number(el.dataset.v) ? 0 : Number(el.dataset.v); await put("/learn/progress", { resource: rid, rating: value }); r.rating = value || null; swapCard(rid); toast(value ? "Thanks. Ratings move good resources up." : "Rating cleared"); },
    hide: async (el) => { const box = el.closest("[data-rid]"); const r = resources.get(box.dataset.rid); if (!confirm(r.source === "yours" ? "Remove this resource?" : "Hide this resource? You can show hidden ones again from the Resource library.")) return; await del(`/learn/resources/${box.dataset.rid}`); box.remove(); toast(r.source === "yours" ? "Removed" : "Hidden"); },
    level: async (el) => { await put("/learn/level", { skill: id, level: Number(el.dataset.l) }); toast("Level saved"); reload(); },
    clear: async () => { await put("/learn/level", { skill: id, clear: true }); reload(); },
    proof: async (el) => { const link = $(`[data-prooflink="${el.dataset.stage}"]`, $main)?.value || ""; await put("/learn/proof", { skill: id, stage: Number(el.dataset.stage), done: el.checked, link }); toast(el.checked ? "Stage done. Your level was raised." : "Unmarked"); reload(); },
    proofsave: async (el) => { const box = $(`[data-act="proof"][data-stage="${el.dataset.stage}"]`, $main); const link = $(`[data-prooflink="${el.dataset.stage}"]`, $main).value; await put("/learn/proof", { skill: id, stage: Number(el.dataset.stage), done: true, link }); if (box) box.checked = true; toast("Proof saved"); reload(); },
    discover: () => startTask(post(`/learn/skills/${id}/discover`), () => reload()),
    accept: async (el) => {
      const sel = el.closest("li")?.querySelector("select");
      const level = el.dataset.level != null ? Number(el.dataset.level) : Number(sel?.value ?? defaultStage);
      await post(`/learn/skills/${id}/candidates`, { url: el.dataset.url, level });
      toast("Added to your list");
      reload();
    },
    dismiss: async (el) => { await post(`/learn/skills/${id}/candidates`, { action: "dismiss", url: el.dataset.url }); el.closest("li").remove(); toast("It will not be suggested again"); },
  });
}

// ------------------------------------------------------------ learn: plan and library

async function viewPlan() {
  const d = await api("/learn/plan");
  const targets = new Set(d.targets.map((t) => t.id));
  setMain(html`<div class="page-h"><div><h1>My learning plan</h1><p>What to learn, in what order, for the jobs you want. Built from what employers ask for and your current levels.</p></div></div>
    <div class="grid-2">
      ${card("Target jobs", html`<p class="faint">Pick one to three. The plan covers the skills they need, and the skills those build on.</p>
        <div class="chips">${d.all_roles.map((r) => html`<label class="check chip"><input type="checkbox" data-target="${r.id}" ${targets.has(r.id) ? raw("checked") : ""}> ${r.name} <span class="faint">${r.readiness}%</span></label>`)}</div>
        <label for="hours">Hours a week for learning</label><input id="hours" class="search" type="number" min="1" max="80" value="${d.hours_per_week}">
        <button class="primary mt" data-act="save">Update the plan</button>`)}
      ${card("Where you stand", html`${d.targets.map((t) => html`<div class="spread"><a href="#/learn/role/${t.id}">${t.name}</a><strong>${t.readiness}% ready</strong></div>${bar(t.readiness, "good")}`)}
        <p class="mt">${d.steps.length ? `${plural(d.steps.length, "step")}, about ${num(d.total_hours)} hours. At ${d.hours_per_week} hours a week that is ${d.weeks} weeks, finishing around ${shortDate(d.finish)}.` : "You already meet every skill these jobs need. Apply, and pick a harder target."}</p>
        <p class="faint">Keep applying while you learn. Most postings ask for more than any one person has.</p>
        ${d.ready.length ? html`<p class="faint">Already at the level needed: ${d.ready.map((r) => r.name).join(", ")}.</p>` : ""}`)}
    </div>
    ${card("The plan, step by step", d.steps.length ? html`<ol class="list">${d.steps.map((st, i) => html`<li>
      <div class="spread"><span><strong>${i + 1}. <a href="#/learn/skill/${st.skill}">${st.name}</a>: ${st.stage_name}</strong> ${badge(st.need, NEED_TONE[st.need])}</span><span class="faint nowrap">${shortDate(st.start)} → ${shortDate(st.end)} · ${st.hours} h</span></div>
      <p>${st.goal}</p>
      ${st.for.length ? html`<p class="faint">Needed first for: ${st.for.join(", ")}</p>` : st.roles.length ? html`<p class="faint">For: ${st.roles.join(", ")}</p>` : ""}
      ${st.resources.length ? html`<p>Start with ${st.resources.map((r, j) => html`${j ? " or " : ""}${extLink(r.url, r.title)} <span class="faint">(${COST[r.cost] || r.cost})</span>`)}</p>` : ""}
      <p class="faint"><strong>Prove it:</strong> ${st.proof}</p>
      <button class="small" data-act="done" data-skill="${st.skill}" data-stage="${st.stage}">Mark this stage done</button></li>`)}</ol>` : empty("Nothing to learn for these targets."))}`);
  on({
    save: async () => {
      const chosen = $$("[data-target]").filter((x) => x.checked).map((x) => x.dataset.target);
      if (!chosen.length) return toast("Pick at least one target job.", "bad");
      await put("/learn/settings", { targets: chosen, hours_per_week: Number($("#hours").value) });
      toast("Plan updated");
      viewPlan();
    },
    done: async (el) => { await put("/learn/proof", { skill: el.dataset.skill, stage: Number(el.dataset.stage), done: true }); toast("Stage marked done"); viewPlan(); },
  });
}

async function viewLibrary() {
  const d = await api("/learn/library");
  const f = (S.libFilter ||= { q: "", skill: "", kind: "", cost: "", status: "", health: "" });
  const skills = [...new Map(d.resources.map((r) => [r.skill, r.skill_name])).entries()];
  setMain(html`<div class="page-h"><div><h1>Resource library</h1><p>${num(d.resources.length)} resources. Links are checked on a schedule, and broken ones drop to the bottom of each stage.</p></div>
    <div class="actions"><button data-act="restore">Show hidden resources again</button><button class="primary" data-act="links">Check links now</button></div></div>
    <div class="chips mb">${Object.entries(d.health).map(([k, n]) => html`<span class="chip">${(HEALTH[k] || [k])[0]}: ${n}</span>`)} ${d.checked ? html`<span class="faint">Last check: ${when(d.checked)}</span>` : ""}</div>
    <div class="row mb"><input id="lib-q" class="search" type="search" placeholder="Search titles and makers" value="${f.q}" aria-label="Search resources">
      ${select("lib-skill", [["", "All skills"], ...skills], f.skill)} ${select("lib-kind", [["", "Any kind"], ...["course", "book", "docs", "video", "practice", "article", "project", "paper", "tool"].map((k) => [k, k])], f.kind)}
      ${select("lib-cost", [["", "Any cost"], ...Object.entries(COST)], f.cost)} ${select("lib-status", [["", "Any progress"], ["todo", "To do"], ["doing", "Doing"], ["done", "Done"], ["none", "Not started"]], f.status)}
      ${select("lib-health", [["", "Any link state"], ...Object.entries(HEALTH).map(([k, v]) => [k, v[0]])], f.health)}</div>
    <div id="lib-rows"></div>`);
  const draw = () => {
    const q = f.q.toLowerCase();
    const rows = d.resources.filter((r) => (!q || `${r.title} ${r.by}`.toLowerCase().includes(q)) && (!f.skill || r.skill === f.skill) && (!f.kind || r.kind === f.kind) && (!f.cost || r.cost === f.cost)
      && (!f.status || (f.status === "none" ? !r.progress : r.progress === f.status)) && (!f.health || (r.health?.status || "unchecked") === f.health));
    setHTML($("#lib-rows"), rows.length ? html`<div class="table-wrap"><table><thead><tr><th>Resource</th><th>Skill and stage</th><th>Kind</th><th>Cost</th><th>Trust</th><th>Link</th><th>Progress</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr><td>${extLink(r.url, r.title)}<br><span class="faint">${r.by}</span></td><td><a href="#/learn/skill/${r.skill}">${r.skill_name}</a><br><span class="faint">${r.stage_name}</span></td>
        <td>${r.kind}</td><td>${COST[r.cost] || r.cost}</td><td>${r.trust === "unknown" ? "yours" : r.trust}</td><td>${badge(...(HEALTH[r.health?.status || "unchecked"] || HEALTH.unchecked))}</td><td>${r.progress || "–"}</td></tr>`)}</tbody></table></div>` : empty("Nothing matches these filters."));
  };
  draw();
  $main.oninput = (e) => { if (e.target.id === "lib-q") { f.q = e.target.value; draw(); } };
  $main.onchange = (e) => { const key = { "lib-skill": "skill", "lib-kind": "kind", "lib-cost": "cost", "lib-status": "status", "lib-health": "health" }[e.target.id]; if (key) { f[key] = e.target.value; draw(); } };
  on({
    links: () => startTask(post("/learn/refresh", { parts: ["links"] }), () => viewLibrary()),
    restore: async () => { const r = await post("/learn/hidden/restore"); toast(`${plural(r.restored, "resource")} shown again`); viewLibrary(); },
  });
}

// ------------------------------------------------------------ help

function viewHelp() {
  setMain(html`<div class="page-h"><div><h1>Help</h1><p>How JobKit works, and how to keep it safe.</p></div></div>
    <div class="grid-2">
      ${card("Your routine", html`<ol class="bullets">
        <li>Press <strong>Find new jobs</strong> (or turn on automatic searches in Search settings).</li>
        <li>On <strong>Jobs</strong>, open a job to see why it was picked and how well you fit. Shortlist the good ones.</li>
        <li>Press <strong>Make a resume</strong>. JobKit drafts it from your master CV; change it, then <strong>Build PDF</strong>.</li>
        <li>Read the PDF and the notes. Apply on the company's site yourself, then press <strong>I applied</strong>.</li>
        <li>Follow up after a week. Spend your learning hours on the next step in <strong>My learning plan</strong>.</li></ol>`)}
      ${card("What JobKit will and will not do", html`<ul class="bullets">
        <li>It finds jobs on company boards and public job feeds, and keeps your list.</li>
        <li>It never sends applications. Forms ask things only you can answer, many have robot checks, and you should read every resume first.</li>
        <li>It does not read LinkedIn, Naukri or Wellfound, because they forbid scripts. Use their email alerts and add jobs you like with “Add a job”.</li>
        <li>Every resume line comes from your master CV. The fact check refuses new tools, numbers or skills.</li></ul>`)}
    </div>
    <div class="grid-2">
      ${card("Learning: how resources are chosen", html`<ul class="bullets">
        <li>A hand-picked catalog: official documentation, university courses and known experts first, free before paid.</li>
        <li>Every link is checked on a schedule; broken links fall to the bottom and are marked.</li>
        <li>For resources on GitHub, the app reads stars, the last update and whether the project is archived.</li>
        <li>“Find more resources” searches Hacker News (stories engineers voted for), GitHub (popular, maintained learning repositories) and OpenAlex (the most-cited research surveys). Each suggestion shows its evidence, and nothing is added until you accept it.</li>
        <li>Your ratings move resources up or down for you.</li></ul>`)}
      ${card("Safety and privacy", html`<ul class="bullets">
        <li>The app runs on your computer and listens only to your computer, unless you start it with a password for other devices.</li>
        <li>Each request needs a secret token that only this page knows, so other websites cannot use the app.</li>
        <li>Your files stay in your data folder. Every save keeps an earlier version you can restore.</li>
        <li>Searches send only search words to job sites, never your name or details.</li></ul>`)}
    </div>
    ${card("Sharing JobKit with others", html`<p>Run <code>python3 -m jobkit export-public ~/jobkit-public</code>. It copies only the program (no personal files) and checks the copy for your name, email and phone before you share it. Others run <code>python3 -m jobkit serve</code> in an empty folder and the app helps them create their own files.</p>`)}
    ${card("Sources and licences", html`<p class="faint">Job data comes from the employers' own boards and from public feeds, each credited with a link back. Skill data includes information from O*NET OnLine by the U.S. Department of Labor, Employment and Training Administration (CC BY 4.0), ESCO by the European Commission, and the Indeed Hiring Lab job postings tracker (CC BY 4.0). Research data comes from OpenAlex.</p>`)}`);
}

// ------------------------------------------------------------ start

resumeTasks();
render();
