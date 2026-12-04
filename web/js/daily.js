// Once a day: a quiet bar offers today's research (the job market, and growing the library where your plan
// has gaps). Pages never fetch again just because you opened them: the postings you have are the cache.
// You can run it, leave it for later, skip it for today, or let the market part run by itself each day.
import * as state from "./state.js";
// the page helpers are loaded only when the bar is drawn (so the timing rules can be tested on their own)
let ui = null;
const loadUi = async () => (ui ||= { ...(await import("./ui/dom.js")), ...(await import("./ui/components.js")) });

export const DUE_HOURS = 20;
const today = () => new Date().toISOString().slice(0, 10);
const cfg = () => state.get("meta")?.daily || {};
async function saveCfg(patch) { await state.set("meta", { ...(state.get("meta") || {}), daily: { ...cfg(), ...patch } }); }

// When was the last full market research ("Search everything")? Hours since then, or Infinity.
export function hoursSinceResearch(log = state.get("research_log") || [], now = Date.now()) {
  const last = log.find((r) => r.deep);
  return last ? (now - new Date(last.at).getTime()) / 3600000 : Infinity;
}
export const marketDue = (log, now) => hoursSinceResearch(log, now) >= DUE_HOURS;

let hiddenThisVisit = false;
export async function check() {
  const { $, html, toast, icon, api } = await loadUi();
  const bar = $("#daily-banner");
  if (!bar || hiddenThisVisit || !state.prefs()) return;
  const c = cfg();
  const due = marketDue();
  if (due && c.auto && c.autoRan !== today()) { await saveCfg({ autoRan: today() }); runMarket(true); return; }
  if (c.dismissed === today()) { bar.hidden = true; return; }
  let gaps = 0;
  try {
    const [lib, plan] = await Promise.all([api("/learn/library"), api("/learn/plan")]);
    const { coverage } = await import("./learn/library-grow.js");
    const { skillIndex } = await import("./core/learn.js");
    gaps = coverage(lib.resources, plan, skillIndex()).gaps.length;
  } catch { /* no learning data yet */ }
  const libDue = gaps > 0 && c.libraryDone !== today();
  if (!due && !libDue) { bar.hidden = true; return; }
  const h = hoursSinceResearch();
  bar.innerHTML = String(html`<span class="ic" data-area="market">${icon("compass")}</span><div><strong>Today's research</strong> <span class="faint small">${due ? (h === Infinity ? "The market has not been researched yet." : `Market last researched ${Math.round(h / 24) >= 1 ? `${Math.round(h / 24)} day(s)` : `${Math.round(h)} hours`} ago.`) : ""} ${libDue ? `Your library has ${gaps} gap${gaps === 1 ? "" : "s"} in what your plan needs.` : ""}</span></div>
    ${due ? html`<button class="small primary" data-d="market">${icon("search")} <span>Research<span class="wide-only"> the market</span></span></button>` : ""}${libDue ? html`<button class="small" data-d="library">${icon("shelf")} <span class="wide-only">Grow my library</span><span class="narrow-only">Library</span></button>` : ""}
    <button class="small ghost wide-only" data-d="later">Later</button><button class="small ghost wide-only" data-d="skip">Not today</button><button class="small ghost icon narrow-only" data-d="later" aria-label="Hide for now">${icon("close")}</button>
    <label class="check small"><input type="checkbox" data-d="auto" ${c.auto ? "checked" : ""}> research the market by itself each day</label>`);
  bar.hidden = false;
  bar.onclick = async (e) => {
    const d = e.target.closest("[data-d]")?.dataset.d;
    if (d === "market") { bar.hidden = true; runMarket(false); }
    if (d === "library") { bar.hidden = true; await saveCfg({ libraryDone: today() }); location.hash = "#/learn/library?grow=1"; }
    if (d === "later") { hiddenThisVisit = true; bar.hidden = true; }
    if (d === "skip") { await saveCfg({ dismissed: today() }); bar.hidden = true; toast("Fine. Tomorrow it asks again."); }
  };
  bar.onchange = async (e) => { if (e.target.dataset.d === "auto") { await saveCfg({ auto: e.target.checked }); toast(e.target.checked ? "The market research runs by itself once a day while JobKit is open (it is free: no AI)." : "Daily research: only when you press the button."); } };
}
async function runMarket(auto) {
  const { toast, startTask, post } = await loadUi();
  toast(auto ? "Today's market research started by itself (2 to 5 minutes, free)." : "Market research started (2 to 5 minutes). You can keep working.");
  startTask(post("/search", { deep: true }), () => { if (location.hash.startsWith("#/learn/market")) location.reload(); });
}
