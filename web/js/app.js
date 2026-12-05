// JobKit web app: the shell (menu, top bar, router, start-up). Each page lives in js/pages/.
// Everything runs in this browser; your data is saved in the browser's storage (IndexedDB).
import * as state from "./state.js";
import { $, $$, $main, S, html, setMain, toast, fail, clearListeners, icon } from "./ui/dom.js";
import * as updates from "./updates.js";
import { closeDrawer, closeModal, openModal, card } from "./ui/components.js";
import { refreshChip } from "./ui/ai-ui.js";
import * as theme from "./ui/theme.js";
import * as health from "./ai/health.js";
import * as ai from "./ai/providers.js";
import * as activity from "./ai/activity.js";
import * as wf from "./workflow.js";
import { applyCustomSkills } from "./learn/analysis.js";
import { setExampleName } from "./profile-check.js";
import { setProxy } from "./core/sources.js";
import { applyCustomRoles } from "./custom-roles.js";
import { markMenu } from "./journey.js";
import { setupNav, markMore, openMore } from "./ui/nav.js";
import * as sheet from "./ui/sheet.js";
import * as palette from "./ui/palette.js";
import * as install from "./install.js";
import * as share from "./share.js";
import * as shell from "./ui/shell.js";
import * as daily from "./daily.js";

// [pattern, module, function, menu item, title]
const ROUTES = [
  [/^\/?$/, "home", "viewHome", "home", "Home"],
  [/^\/setup$/, "welcome", "viewWelcome", "home", "Welcome"],
  [/^\/welcome$/, "welcome", "viewWelcome", "home", "Welcome"],
  [/^\/workflow$/, "workflow", "viewWorkflow", "workflow", "Workflow"],
  [/^\/jobs(?:\/(\d+))?$/, "jobs", "viewJobs", "jobs", "Jobs"],
  [/^\/pipeline$/, "pipeline", "viewPipeline", "pipeline", "Applications"],
  [/^\/studio\/(\d+)$/, "studio", "viewStudio", "pipeline", "Resume studio"],
  [/^\/learn$/, "learn", "viewLearn", "learn", "Learning"],
  [/^\/learn\/skills$/, "skills", "viewSkills", "skills", "Courses"],
  [/^\/learn\/needed$/, "needed", "viewNeeded", "needed", "Skills you need"],
  [/^\/learn\/test\/([\w-]+)$/, "test", "viewTest", "review", "Skill test"],
  [/^\/learn\/review$/, "test", "viewReview", "review", "Tests and review"],
  [/^\/learn\/skill\/([\w-]+)$/, "skills", "viewSkill", "skills", "Skill"],
  [/^\/learn\/build(?:\/([\w-]+))?$/, "build", "viewBuild", "skills", "Course builder"],
  [/^\/learn\/course\/([\w-]+)$/, "course", "viewCourse", "skills", "Course"],
  [/^\/learn\/course\/([\w-]+)\/([\w-]+)$/, "lesson", "viewLesson", "skills", "Lesson"],
  [/^\/learn\/market$/, "market", "viewMarket", "market", "Job market"],
  [/^\/learn\/role\/([\w-]+)$/, "market", "viewRole", "market", "Kind of job"],
  [/^\/learn\/plan$/, "plan", "viewPlan", "plan", "Learning plan"],
  [/^\/learn\/library$/, "library", "viewLibrary", "library", "Library"],
  [/^\/profile(?:\/([\w-]+))?$/, "profile", "viewProfile", "profile", "Master CV"],
  [/^\/settings(?:\/([\w-]+))?$/, "settings", "viewSettings", "settings", "Job search"],
  [/^\/ai$/, "ai", "viewAI", "ai", "AI"],
  [/^\/data$/, "data", "viewData", "data", "Your data"],
  [/^\/app$/, "app", "viewApp", "app", "Settings and tests"],
  [/^\/help$/, "help", "viewHelp", "help", "Help"],
  [/^\/receive$/, "receive", "viewReceive", "data", "Bring your data here"],
];
const OPEN_WITHOUT_DATA = new Set(["setup", "welcome", "ai", "data", "help", "app", "receive"]);

let renderId = 0;
export async function render() {
  const id = ++renderId;
  const [path, query = ""] = (location.hash.replace(/^#/, "") || "/").split("?");
  S.params = new URLSearchParams(query);
  S.hash = location.hash;
  closeDrawer(); closeModal();
  $(".side").classList.remove("open");
  for (const [pattern, mod, fn, nav, title] of ROUTES) {
    const match = path.match(pattern);
    if (!match) continue;
    if (!state.profile() && !state.prefs() && !OPEN_WITHOUT_DATA.has(path.split("/")[1] || "")) { location.replace("#/setup"); return; }
    $$("#nav a, #bottombar a").forEach((a) => { const on = a.dataset.nav === nav; a.classList.toggle("on", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    $("#crumb").textContent = title;
    markMenu(); markMore();
    if (!S.dailyChecked) { S.dailyChecked = true; setTimeout(() => daily.check().catch(() => {}), 1500); }
    const navLink = document.querySelector(`#nav a[data-nav="${nav}"]`);
    S.pageArea = navLink?.dataset.area || "home";
    S.pageIcon = navLink?.querySelector("use")?.getAttribute("href")?.replace("#i-", "") || "home";
    document.body.dataset.area = S.pageArea;
    // the bottom bar (phones): the tab this page belongs to; pages outside the four tabs light up More
    const tab = nav === "workflow" ? "workflow" : { home: "home", jobs: "jobs", apps: "jobs", learn: "learn" }[S.pageArea] || "more";
    $$("#bottombar a").forEach((a) => { const on = a.dataset.nav === tab; a.classList.toggle("on", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    $("#more").classList.toggle("on", tab === "more");
    document.title = `${title} · JobKit`;
    $main.onclick = $main.oninput = $main.onchange = $main.onsubmit = $main.onkeydown = null;
    clearListeners();
    S.dirty = false;
    try {
      const page = await import(`./pages/${mod}.js`);
      if (id !== renderId) return;
      await page[fn](...match.slice(1));
    } catch (error) {
      console.error(error);
      if (id !== renderId) return;
      setMain(html`<div class="card bad"><h2>Something went wrong on this page</h2><p>${error.message}</p><div class="row"><button data-act="retry">Try again</button><a class="btn" href="#/app">Run the app tests</a></div></div>`);
      $main.onclick = (e) => { if (e.target.closest("[data-act=retry]")) render(); };
    }
    markAIButtons();
    shell.refresh({ announce: true, title });
    if (nav === "home") install.maybeHomeCard($main);
    $main.focus({ preventScroll: true });
    return;
  }
  setMain(card("Page not found", html`<p>That page does not exist. <a href="#/">Go home</a>.</p>`));
}
window.addEventListener("hashchange", () => {
  if (S.dirty && !confirm("You have unsaved changes on this page. Leave without saving?")) { history.replaceState(null, "", S.hash); return; }
  render();
  window.scrollTo(0, 0);
});
window.addEventListener("beforeunload", (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });
document.addEventListener("keydown", (e) => { if (e.key !== "Escape") return; if (!$("#modal").hidden) return closeModal(); if (document.querySelector("body > .modal:not(#modal)")) return; closeDrawer(); $(".side").classList.remove("open"); });
window.addEventListener("scroll", () => $("#topbar").classList.toggle("scrolled", window.scrollY > 4), { passive: true });
const toggleMenu = () => { const open = $(".side").classList.toggle("open"); $("#menu").setAttribute("aria-expanded", String(open)); };
$("#menu").addEventListener("click", toggleMenu);
$("#more").addEventListener("click", (e) => { e.stopPropagation(); openMore(); });
sheet.setup();
palette.setup();
install.setup();
share.setup();
$("#rail").addEventListener("click", () => theme.save({ rail: !theme.ui().rail }));
setupNav();
shell.setup();
document.addEventListener("click", (e) => { if ($(".side").classList.contains("open") && !e.target.closest(".side,#menu,#more")) $(".side").classList.remove("open"); });

// Buttons that need the AI show why they cannot run right now (key refused, rate limit, offline).
const AI_ACTS = new Set(["start", "analyse", "companies", "write", "summaries", "suggest", "ai", "gen", "explain", "grade", "tutor", "quiz", "ai-reword", "ai-extra", "insight", "makeplan", "test-skill", "buildall", "maketest", "startbuild", "continue", "writeguide", "writenotes", "writeinterview", "writeexam", "newset"]);
export function markAIButtons() {
  const why = ai.ready() ? health.blockedReason() : "Connect an AI first (AI page).";
  document.querySelectorAll("#main [data-act]").forEach((b) => {
    if (!AI_ACTS.has(b.dataset.act)) return;
    if (why) { b.dataset.aiBlocked = "1"; b.title = why; } else { delete b.dataset.aiBlocked; if (b.title && /AI|limit|key|offline/.test(b.title)) b.removeAttribute("title"); }
  });
}
document.addEventListener("ai-status", markAIButtons);
// On a phone a row of tabs scrolls sideways: keep the chosen tab in view.
function showActiveTab() {
  for (const tabs of $main.querySelectorAll(".tabs")) {
    const on = tabs.querySelector(".on");
    if (!on || tabs.scrollWidth <= tabs.clientWidth) continue;
    const a = tabs.getBoundingClientRect(), b = on.getBoundingClientRect();
    if (b.left < a.left || b.right > a.right) tabs.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
  }
}
let shellFrame = 0;
new MutationObserver(() => { markAIButtons(); showActiveTab(); cancelAnimationFrame(shellFrame); shellFrame = requestAnimationFrame(() => shell.refresh()); }).observe($main, { childList: true });

// ------------------------------------------------------------ updates
async function announceUpdate() {
  const v = state.DATA.version;
  if (!v) return;
  const meta = state.get("meta") || {};
  if (meta.seen_version && meta.seen_version !== v.version) showWhatsNew(v, true);
  if (meta.seen_version !== v.version) await state.set("meta", { ...meta, seen_version: v.version });
}
export function showWhatsNew(v, justUpdated = false) {
  openModal(justUpdated ? `Updated to version ${v.version}` : `What's new in version ${v.version}`, html`<p class="faint">${v.date}</p><ul class="bullets">${(v.notes || []).map((n) => html`<li>${n}</li>`)}</ul><p class="faint">Your data was kept.</p>`, () => {}, "OK", { cancel: "" });
}
let updateShown = false;
let updateBar = null;
// At start (auto), a newer version on the website is applied at once when nothing would be lost: no unsaved
// changes and no course being built. A flag in this tab's session keeps it to one try per version (no reload loop);
// after the reload the "Updated to version …" box says what is new.
export async function checkForUpdate(force = false, { auto = false } = {}) {
  if (!force && (updateShown || (state.get("meta") || {}).update_check === false)) return null;
  const mine = state.DATA.version?.version;
  // JobKit on your computer, cloned from GitHub: the server checks GitHub and can install the update.
  if (updates.canSelfUpdate()) {
    const info = await updates.serverCheck(force);
    if (info?.git) {
      if (info.available) showUpdateCard({ version: info.latest, notes: info.notes, blocked: info.blocked, server: true });
      return { version: info.available ? info.latest : mine, server: true, info };
    }
  }
  const latest = await state.latestVersion();
  if (!latest?.version || !mine || latest.version === mine) return latest;
  if (auto) {
    let tried = null; try { tried = sessionStorage.getItem("jobkit-auto-update"); } catch { /* storage off */ }
    const building = (await import("./learn/builder.js")).running();
    if (updates.autoUpdateOk({ latest: latest.version, mine, dirty: S.dirty, building, tried })) {
      try { sessionStorage.setItem("jobkit-auto-update", latest.version); } catch { /* storage off */ }
      toast(`Updating to version ${latest.version}…`);
      await refreshAndReload(null);
      return latest;
    }
  }
  showUpdateCard({ version: latest.version, notes: latest.notes, server: false });
  return latest;
}
// The pop-up: version, the first notes, Update now / Later. Shown once per page.
function showUpdateCard({ version, notes = [], blocked = "", server }) {
  if (updateShown && updateBar?.isConnected) return;
  updateShown = true;
  const bar = (updateBar = document.createElement("div"));
  bar.className = "task update-card";
  bar.setAttribute("role", "status");
  bar.innerHTML = String(html`<div class="spread"><strong>${icon("refresh")} Version ${version} is ready</strong><span class="row nowrap">${blocked ? html`<a class="btn small" href="#/app" data-u="later">How to update</a>` : html`<button class="small primary" data-u="go">Update now</button>`}<button class="ghost small" data-u="later">Later</button></span></div>
    <div class="faint small mt">${blocked || `${(notes || []).slice(0, 2).join(" ")} ${server ? "JobKit downloads the new files and restarts. " : ""}Your data is kept.`}</div>`);
  bar.addEventListener("click", (e) => {
    const u = e.target.closest("[data-u]")?.dataset.u;
    if (u === "later") bar.remove();
    if (u === "go" && (!S.dirty || confirm("You have unsaved changes. Update anyway?"))) (server ? installUpdate(bar) : refreshAndReload(bar));
  });
  $("#tasks").prepend(bar);
}
// One click: the server installs the new files and restarts; then the page loads the new version.
export async function installUpdate(bar = null) {
  const line = bar?.querySelector(".faint");
  bar?.querySelectorAll("button").forEach((b) => (b.disabled = true));
  const step = (t) => { if (line) line.innerHTML = `<span class="spin"></span> ${t}`; };
  try {
    const out = await updates.serverApply(step);
    if (!out.updated) { toast(out.message || "You already have the newest version."); bar?.remove(); return out; }
    if (out.requirements_changed) toast(`This version needs new Python parts. In Terminal run: ${out.pip}`, "warn");
    step("Loading the new version…");
    await refreshAndReload(bar);
    return out;
  } catch (e) {
    if (line) line.textContent = e.message;
    bar?.querySelectorAll("button").forEach((b) => (b.disabled = false));
    toast(e.message, "bad");
    throw e;
  }
}

// Browsers keep copies of app files for a while; fetch fresh ones of every file, then reload.
async function refreshAndReload(bar) {
  const f = bar?.querySelector(".faint"); if (f && !f.querySelector(".spin")) f.textContent = "Updating…";
  try {
    const list = await (await fetch("data/files.json", { cache: "reload" })).json();
    await Promise.all((list.files || []).map((f) => fetch(f, { cache: "reload" }).catch(() => {})));
  } catch { /* reload anyway */ }
  location.reload();
}

// ------------------------------------------------------------ start
async function boot() {
  try { await state.load(); await state.loadShipped(); await state.seedDemoIfEmpty(); }
  catch (error) { setMain(card("JobKit could not start", html`<p>${error.message}</p>`)); return; }
  activity.load();
  applyCustomSkills();
  theme.apply();
  if (state.isDemo()) {
    const b = $("#demo-banner");
    b.hidden = false;
    b.innerHTML = '<strong>Demo mode</strong><span class="demo-long">Sample person, jobs and courses. Your real data is not touched.</span><button class="small" data-demo="reset">Reset demo</button><button class="small primary" data-demo="leave">Leave demo</button>';
    b.onclick = (e) => { const d = e.target.closest("[data-demo]")?.dataset.demo; if (d === "leave") state.leaveDemo(); if (d === "reset" && confirm("Start the demo again from the sample data?")) state.resetDemo(); };
  }
  health.get();
  applyCustomRoles();
  import("./fx.js").then((fx) => fx.refresh()).catch(() => {}); // live exchange rates for pay in other currencies
  // offline use and "Add to home screen" (not on the dev server, whose files must always be fresh)
  if ("serviceWorker" in navigator && location.port !== "8766" && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").then(() => { if (navigator.onLine) setTimeout(() => navigator.serviceWorker.controller?.postMessage({ type: "refresh" }), 5000); }).catch(() => {});
  if (state.sync.mode === "folder") state.serverCall("PUT", "/api/store-access", { share: ai.share() }).catch(() => {});
  if (state.hasServer() && !state.isDemo() && !state.storageChosen()) setTimeout(askStorage, 600);
  // Enter or Space on a step of a map (workflow, journey) works like a click
  document.addEventListener("keydown", (e) => { const n = e.target.closest?.(".fl-node.click"); if (n && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); n.dispatchEvent(new MouseEvent("click", { bubbles: true })); } });
  // On your own computer, the JobKit server fetches job sources that a web page may not read (Adzuna, Jooble).
  if (ai.localAvailable()) setProxy(async ({ url, method, body }) => {
    const r = await fetch("/api/jobs/proxy", { method: "POST", headers: { "Content-Type": "application/json", "X-JobKit-Token": ai.localToken() }, body: JSON.stringify({ url, method, body }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
    return d.data;
  });
  setExampleName(state.DATA.exampleName);
  refreshChip();
  $("#side-foot").textContent = `Version ${state.DATA.version?.version || "?"} · data saved in this browser`;
  document.documentElement.dataset.version = state.DATA.version?.version || "";
  if (!location.hash || location.hash === "#") history.replaceState(null, "", theme.ui().start || "#/");
  await render();
  await announceUpdate();
  if (navigator.onLine !== false && !updates.canSelfUpdate()) checkForUpdate(false, { auto: true }).catch(() => {});
  setInterval(() => checkForUpdate().catch(() => {}), 30 * 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkForUpdate().catch(() => {}); pullFolder(); } });
  window.addEventListener("focus", pullFolder);
  setInterval(() => { wf.tick().then((started) => { if (started) toast("A timed workflow run has started."); }).catch(() => {}); }, 60000);
}
// An AI tool (python3 -m jobkit mcp) or another window changed the data folder: show it without a reload.
const NAMES = { jobs: "jobs", courses: "courses", apps: "applications", profile: "master CV", learning: "learning plan" };
async function pullFolder() {
  const changed = await state.pullNewer().catch(() => []);
  if (!changed.length) return;
  const busy = document.querySelector("#modal:not([hidden]), #drawer:not([hidden]), .modal:not([hidden]) .modal-box") || document.activeElement?.matches?.("input, textarea, select, [contenteditable]");
  const what = [...new Set(changed.map((k) => NAMES[k]).filter(Boolean))];
  if (!busy) await render();
  if (what.length) toast(`Updated from your data folder: ${what.join(", ")}.`);
}
window.addEventListener("unhandledrejection", (e) => fail(e.reason));
boot();

// First start under `python3 -m jobkit serve`: where should the data live? (Asked once; change it any time on Your data.)
function askStorage() {
  openModal("Where should your data live?", html`<p>JobKit is running on your computer, so it can keep your data as files in a folder next to the app. You can change this any time on <strong>Your data</strong>.</p>
    <label class="check"><input type="radio" name="where" value="folder" checked> <span><strong>A folder on this computer</strong> (recommended): plain files in <span class="mono small">data/</span>, with an inbox and an exports folder. Works offline in the browser too.</span></label>
    <label class="check"><input type="radio" name="where" value="browser"> <span><strong>This browser only</strong>, like the website.</span></label>
    <p class="faint small mt">Your phone and other devices can use the same data later, only if you switch on sharing and pair them. AI tools see only what you allow on the AI page.</p>`,
  (f) => { state.setStorageMode(f.where); location.reload(); }, "Save", { cancel: "Decide later" });
}