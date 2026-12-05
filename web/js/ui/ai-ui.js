// The AI parts of the interface: the live status chip and its panel, the Activity pill and panel
// (updated in place, without redrawing), and the copy-and-paste dialog used only when no AI is connected.
import { $, $$, html, raw, esc, toast, num, icon } from "./dom.js";
import { openDrawer, closeDrawer } from "./components.js";
import * as ai from "../ai/providers.js";
import * as health from "../ai/health.js";
import * as activity from "../ai/activity.js";
import * as memory from "../ai/memory.js";
import * as agent from "../ai/agent.js";
import * as usage from "../ai/usage.js";
import { explain } from "../ai/errors.js";
import * as chatApps from "../ai/chat-apps.js";
import { openConnect, whatToDo } from "./connect.js";

// ------------------------------------------------------------ status chip
export function refreshChip() {
  const s = ai.status(), chip = $("#ai-chip");
  chip.dataset.state = s.state;
  chip.title = s.long;
  chip.lastElementChild.textContent = s.text;
  if (statusOpen) drawStatus();
  document.dispatchEvent(new CustomEvent("ai-status", { detail: s }));
}
health.onChange(refreshChip);
setInterval(() => { const h = health.get(); if (h.retryAt && h.retryAt > Date.now() - 2000) refreshChip(); }, 1000);
addEventListener("online", refreshChip); addEventListener("offline", () => { health.fail({ kind: "offline", message: "You are offline.", providerMessage: "This computer is offline." }, {}); });

let statusOpen = false;
function drawStatus() {
  const box = $("#ai-status-body");
  if (!box) { statusOpen = false; return; }
  const s = ai.status(), h = health.get(), cfg = ai.settings(), e = h.lastError;
  const wait = h.retryAt && h.retryAt > Date.now() ? Math.ceil((h.retryAt - Date.now()) / 1000) : 0;
  box.innerHTML = String(html`
    <div class="notice ${{ connected: "good", demo: "good", busy: "warn", checking: "", paste: "warn" }[s.state] ?? "bad"}"><svg aria-hidden="true"><use href="#i-${s.state === "connected" || s.state === "demo" ? "check" : s.state === "busy" || s.state === "checking" ? "clock" : "warn"}"/></svg><div><strong>${s.text}</strong><br><span class="small">${s.state === "connected" ? "The last request worked." : s.long}</span></div></div>
    <dl class="status-row">
      <dt>Provider</dt><dd>${ai.PROVIDERS[cfg.provider]?.name || cfg.provider}</dd>
      ${cfg.provider === "local" ? html`<dt>Tool</dt><dd>${ai.PROVIDERS.local.tools[cfg.tool] || cfg.tool}</dd>` : html`<dt>Model chosen</dt><dd>${cfg.model || ai.PROVIDERS[cfg.provider]?.models?.[0] || "–"}</dd>`}
      ${h.fallback ? html`<dt>Last answered by</dt><dd>${h.fallback} (the chosen model was not available)</dd>` : ""}
      ${h.lastOk ? html`<dt>Last success</dt><dd>${new Date(h.lastOk).toLocaleTimeString()}</dd>` : ""}
      ${wait ? html`<dt>Try again in</dt><dd>${wait} s</dd>` : ""}
    </dl>
    ${e ? html`<h3>Last error</h3><dl class="status-row"><dt>What it means</dt><dd>${e.plain}</dd><dt>Provider said</dt><dd class="mono small">${e.message}</dd><dt>Code</dt><dd>${[e.status || "", e.code || ""].filter(Boolean).join(" · ") || "–"}${e.daily ? " · daily limit" : ""}</dd><dt>Model</dt><dd>${e.model || "–"}</dd><dt>When</dt><dd>${new Date(e.at).toLocaleString()}</dd></dl>` : ""}
    ${connList("st")}
    <div class="row mt"><button class="primary small" data-st="test">Reconnect and test</button><button class="small" data-st="connect">Add or change a connection</button><a class="btn small" href="#/ai" data-st="go">AI settings</a><button class="ghost small" data-st="activity">Activity</button></div>`);
}
export function openStatus() {
  statusOpen = true; panelOpen = false;
  openDrawer(html`<h2>AI status</h2><p class="faint">The real state of your AI connection, from the provider's last answer.</p><div id="ai-status-body" class="mt"></div>`, { opener: $("#ai-chip") });
  const d = $("#drawer");
  d.onclick = async (ev) => {
    if (ev.target.closest("[data-dact=close]")) { statusOpen = false; return closeDrawer(); }
    const st = ev.target.closest("[data-st]")?.dataset.st;
    if (st === "go") { statusOpen = false; closeDrawer(); }
    if (st === "activity") { statusOpen = false; openActivity(); }
    if (st === "test") { try { await ai.test(); toast("The AI answered."); } catch (err) { toast(explain(err), "bad"); } }
    if (st === "connect") { await openConnect(); refreshChip(); }
    if (st === "use") { await ai.setActive(ev.target.closest("[data-id]").dataset.id); toast(`${ai.connName(ai.store().active)} is now in use`); refreshChip(); }
  };
  drawStatus();
}
$("#ai-chip").addEventListener("click", () => (ai.ready() || ai.isPaste() ? openStatus() : openConnect().then(refreshChip)));

// Saved connections with their state and a button to use each one. prefix: the data-attribute group.
function connList(prefix) {
  const list = ai.connections();
  if (!list.length) return "";
  const tone = (c) => (!c.state ? "" : ["connected", "demo"].includes(c.state.state) ? "good" : "warn");
  return html`<h3 class="mt">Your connections</h3><ul class="list conn-list">${list.map((c) => html`<li class="spread"><span><strong>${c.name}</strong> <span class="faint small">${c.id === "local" ? "" : c.model}</span>
    ${c.active ? html`<span class="badge good">in use</span>` : ""} ${c.state ? html`<span class="badge ${tone(c)}">${health.LABEL[c.state.state] || c.state.state}${c.state.until && c.state.until > Date.now() ? ` until ${new Date(c.state.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}</span>` : html`<span class="badge">not tested</span>`}
    ${c.ready ? "" : html`<span class="badge warn">not set up</span>`}</span>${c.active ? "" : html`<button class="small" data-${prefix}="use" data-id="${c.id}" ${c.ready ? "" : raw("disabled")}>Use this</button>`}</li>`)}</ul>`;
}

// ------------------------------------------------------------ recovery: the AI failed, choose what to do and run it again
let queue = Promise.resolve();
agent.setRecoveryHandler((error, { title }) => (queue = queue.then(() => recoveryDialog(error, title))));
function recoveryDialog(error, title) {
  return new Promise((resolve) => {
    const id = error.provider || ai.store().active, others = ai.connections().filter((c) => c.id !== id && c.ready);
    const box = document.createElement("div");
    box.className = "modal";
    box.innerHTML = String(html`<div class="modal-box" role="alertdialog" aria-modal="true" aria-label="The AI could not finish">
      <div class="spread mb"><h2>The AI could not finish</h2><button type="button" class="ghost icon" data-r="cancel" aria-label="Close">✕</button></div>
      <p class="faint small">Task: ${title}</p>
      <div class="notice bad"><svg aria-hidden="true"><use href="#i-warn"/></svg><div><strong>${ai.connName(id)}: ${explain(error)}</strong><br><span class="small">What to do: ${whatToDo(error, id)}</span></div></div>
      <details class="mt"><summary class="small">Details</summary><dl class="status-row small"><dt>Provider said</dt><dd class="mono">${error.providerMessage || error.message}</dd><dt>Code</dt><dd>${[error.status, error.code].filter(Boolean).join(" · ") || "–"}${error.daily ? " · daily limit" : ""}</dd><dt>Model</dt><dd>${error.model || "–"}</dd>
        ${error.tried?.length > 1 ? html`<dt>Also tried</dt><dd>${error.tried.slice(1).map((x) => `${x.name}: ${x.message}`).join(" · ")}</dd>` : ""}</dl></details>
      <h3 class="mt">Run it again with</h3>
      <div class="stack">${others.map((c) => html`<button class="kpi" data-r="use" data-id="${c.id}"><span class="l">${icon("plug")} ${c.name} <span class="faint small">${c.id === "local" ? "" : c.model}</span></span><span class="s">${c.state ? health.LABEL[c.state.state] || c.state.state : "not tested yet"} · becomes the connection in use</span></button>`)}
        <button class="kpi" data-r="retry"><span class="l">${icon("refresh")} ${ai.connName(id)} again</span><span class="s">${error.kind === "busy" ? "Busy often passes in a minute" : "Only if you fixed the cause"}</span></button>
        <button class="kpi" data-r="add"><span class="l">${icon("plus")} Add another connection</span><span class="s">Gemini key, Claude Code on this computer, an API key…</span></button>
        <button class="kpi" data-r="paste"><span class="l">${icon("file")} Copy and paste, just this once</span><span class="s">Paste the prompt into any chat app yourself</span></button></div>
      <div class="row mt"><button data-r="cancel">Cancel the task</button></div></div>`);
    document.body.append(box);
    const done = (v) => { box.remove(); resolve(v); };
    box.addEventListener("click", async (e) => {
      const r = e.target.closest("[data-r]")?.dataset.r;
      if (!r) { if (e.target === box) done(null); return; }
      if (r === "cancel") done(null);
      if (r === "retry") done({ retry: true });
      if (r === "paste") done({ use: "paste" });
      if (r === "use") { const to = e.target.closest("[data-id]").dataset.id; await ai.setActive(to); refreshChip(); done({ use: to }); }
      if (r === "add") { box.hidden = true; const to = await openConnect({ title: "Add a connection, then run the task again" }); box.hidden = false; refreshChip(); if (to) done({ use: to }); }
    });
    box.addEventListener("keydown", (e) => { if (e.key === "Escape") done(null); });
    box.querySelector("[data-r=use], [data-r=retry]")?.focus();
  });
}

// ------------------------------------------------------------ activity pill (text fades instead of flashing)
let pillText = "";
function refreshPill() {
  const pill = $("#activity-pill"), run = activity.running(), last = activity.list()[0];
  let text = "", cls = "activity-pill", spin = false, title = "AI activity";
  if (run.length) {
    spin = true;
    const r = activity.ordered()[0];
    text = run.length > 1 ? `AI: ${run.length} tasks` : `AI: ${r.steps.at(-1)?.text || r.title}`;
    title = run.map((t) => `${t.title}${t.call ? ` (${activity.callText(t.call)})` : ""}`).join("\n");
  } else if (last && Date.now() - (last.finished || 0) < 90000) { cls += " idle"; text = last.status === "done" ? "✓ AI finished" : last.status === "failed" ? "AI task failed" : "AI stopped"; }
  if (!text) { pill.hidden = true; pillText = ""; return; }
  pill.hidden = false; pill.className = cls; pill.title = title;
  pill.setAttribute("aria-label", `${text} (open AI activity)`); // the name starts with the words on the pill
  pill.setAttribute("aria-expanded", String(panelOpen));
  if (!pill.querySelector(".txt")) pill.innerHTML = '<span class="spin"></span><span class="txt"></span>';
  pill.querySelector(".spin").hidden = !spin;
  if (text !== pillText) {
    const t = pill.querySelector(".txt");
    t.classList.add("fade");
    setTimeout(() => { t.textContent = text; t.classList.remove("fade"); }, 120);
    pillText = text;
  }
}
$("#activity-pill").addEventListener("click", () => (panelOpen ? closeDrawer() : openActivity()));

// ------------------------------------------------------------ activity panel (patched in place)
// "Running now" first, then "Earlier". Finished tasks fold to one line; click one to see its steps.
let panelOpen = false, filter = "all";
const opened = new Set(); // finished tasks you unfolded
const ICON = { running: '<span class="spin"></span>', done: "✓", failed: "✗", stopped: "■" };
const STATUS_WORD = { running: "Working", done: "Done", failed: "Failed", stopped: "Stopped" };
const ago = (ms) => { const s = Math.round((Date.now() - ms) / 1000); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(ms).toLocaleDateString(); };
function useText(u) {
  if (!u) return "";
  return `${u.calls} call${u.calls === 1 ? "" : "s"} · ${usage.fmtTokens(u.input)} in, ${usage.fmtTokens(u.output)} out${u.thinking ? ` (thinking ${usage.fmtTokens(u.thinking)})` : ""}${u.cost ? ` · about ${usage.fmtCost(u.cost)} at API prices` : ""}`;
}
function modelText(t) { return t.call ? activity.callText(t.call) : t.use?.models?.length ? t.use.models.join(", ") : ""; }
function taskEl(t) {
  const el = document.createElement("article");
  el.className = `act-task ${t.status}`; el.dataset.id = t.id;
  el.innerHTML = String(html`<button type="button" class="act-head" data-fold="${t.id}" aria-expanded="false">
      <span class="st" aria-label="${STATUS_WORD[t.status]}">${raw(ICON[t.status] || "")}</span>
      <span class="act-title"><strong>${t.title}</strong><span class="act-sub faint small"></span></span>
      <span class="act-time faint small"></span></button>
    <div class="act-model" hidden></div>
    <div class="act-more"><p class="faint small act-hidden" hidden></p><ul class="act-steps"></ul><p class="small res" hidden></p><div class="use faint small" hidden></div>
      <div class="row act-actions"><button class="small danger-ghost stop" data-stop="${t.id}" hidden>Stop</button></div></div>`);
  return el;
}
function patchTask(el, t) {
  const run = t.status === "running", open = run || opened.has(t.id);
  if (!el.classList.contains(t.status)) { el.className = `act-task ${t.status}`; const st = el.querySelector(".st"); st.innerHTML = ICON[t.status] || ""; st.setAttribute("aria-label", STATUS_WORD[t.status]); }
  el.classList.toggle("open", open);
  el.querySelector(".act-head").setAttribute("aria-expanded", String(open));
  el.querySelector(".stop").hidden = !run;
  const sub = run ? (t.steps.at(-1)?.text || "Starting") : (t.result || STATUS_WORD[t.status]);
  const subEl = el.querySelector(".act-sub"); if (subEl.textContent !== sub) subEl.textContent = sub;
  const secs = activity.seconds(t), time = run ? `${secs} s` : `${secs} s · ${ago(t.finished || t.started)}`;
  const timeEl = el.querySelector(".act-time"); if (timeEl.textContent !== time) timeEl.textContent = time;
  const mt = modelText(t), mEl = el.querySelector(".act-model");
  if (mt && mEl.dataset.v !== mt) { mEl.dataset.v = mt; mEl.innerHTML = `<svg aria-hidden="true"><use href="#i-spark"/></svg><span>${esc(mt)}</span>`; }
  mEl.hidden = !mt;
  const ul = el.querySelector(".act-steps"), hid = String(t.hidden || 0);
  // a long task keeps only its first and latest steps: redraw the list when older ones were dropped
  if (ul.dataset.hidden !== hid) { ul.textContent = ""; ul.dataset.hidden = hid; const hp = el.querySelector(".act-hidden"); hp.hidden = !t.hidden; hp.textContent = t.hidden ? `${t.hidden} earlier steps are not shown.` : ""; }
  const have = ul.children.length;
  for (let i = have; i < t.steps.length; i++) { const li = document.createElement("li"); li.innerHTML = `<span class="i"></span><span>${esc(t.steps[i].text)}</span>`; ul.append(li); }
  [...ul.children].forEach((li, i) => { const now = run && i === t.steps.length - 1; li.classList.toggle("now", now); const ic = li.firstElementChild; const want = now ? '<span class="spin"></span>' : ""; if (ic.innerHTML !== want) ic.innerHTML = want; });
  const useEl = el.querySelector(".use"), ut = useText(t.use);
  if (ut && useEl.textContent !== ut) { useEl.textContent = ut; useEl.hidden = false; }
  const res = el.querySelector(".res");
  if (t.result && res.textContent !== t.result) { res.textContent = t.result; res.hidden = false; res.className = `small res ${t.status === "failed" ? "bad-text" : "faint"}`; }
}
function section(body, cls, title) {
  let sec = body.querySelector(`.act-sec.${cls}`);
  if (!sec) { sec = document.createElement("section"); sec.className = `act-sec ${cls}`; sec.innerHTML = `<h3 class="act-h">${title} <span class="faint n"></span></h3><div class="act-list"></div>`; body.append(sec); }
  return sec;
}
function drawPanel() {
  const body = $("#act-body");
  if (!body) { panelOpen = false; refreshPill(); return; }
  const all = activity.ordered();
  const list = all.filter((t) => filter === "all" || (filter === "running" ? t.status === "running" : t.status === "failed" || t.status === "stopped"));
  const counts = { all: all.length, running: all.filter((t) => t.status === "running").length, failed: all.filter((t) => t.status === "failed" || t.status === "stopped").length };
  $$("#act-filters [data-f]").forEach((b) => { b.classList.toggle("on", b.dataset.f === filter); b.setAttribute("aria-pressed", String(b.dataset.f === filter)); b.querySelector(".n").textContent = counts[b.dataset.f] ? ` ${counts[b.dataset.f]}` : ""; });
  const clear = $("#act-clear"); if (clear) clear.hidden = !all.some((t) => t.status !== "running");
  let empty = body.querySelector(".act-empty");
  if (!list.length) {
    body.querySelectorAll(".act-sec").forEach((x) => x.remove());
    if (!empty) { empty = document.createElement("p"); empty.className = "faint act-empty"; body.append(empty); }
    empty.textContent = filter === "all" ? "Nothing yet. When the AI works on something, each step shows here." : filter === "running" ? "Nothing is running now." : "No failed or stopped tasks.";
    return;
  }
  empty?.remove();
  const groups = [["running", "Running now", list.filter((t) => t.status === "running")], ["earlier", "Earlier", list.filter((t) => t.status !== "running")]];
  for (const [cls, title, items] of groups) {
    if (!items.length) { body.querySelector(`.act-sec.${cls}`)?.remove(); continue; }
    const sec = section(body, cls, title), box = sec.querySelector(".act-list");
    if (cls === "running" && body.firstElementChild !== sec) body.prepend(sec);
    sec.querySelector(".n").textContent = items.length;
    items.forEach((t, i) => {
      let el = body.querySelector(`.act-task[data-id="${t.id}"]`);
      if (!el) el = taskEl(t);
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
      patchTask(el, t);
    });
    [...box.children].forEach((el) => { if (!items.some((t) => t.id === el.dataset.id)) el.remove(); });
  }
}
export function openActivity() {
  statusOpen = false;
  panelOpen = true;
  openDrawer(html`<div class="act-top"><h2>AI activity</h2><p class="faint small">What the AI is doing, step by step, and which model answers. Close this any time; work continues.</p>
    <div class="row act-bar"><div class="seg" id="act-filters" role="group" aria-label="Show">${[["all", "All"], ["running", "Running"], ["failed", "Failed"]].map(([f, t]) => html`<button type="button" data-f="${f}" class="${filter === f ? "on" : ""}" aria-pressed="${String(!!(filter === f))}">${t}<span class="n"></span></button>`)}</div>
      <button type="button" class="ghost small" id="act-clear" data-clear>Clear finished</button></div></div><div id="act-body" class="act-body"></div>`, { opener: $("#activity-pill") });
  const d = $("#drawer");
  d.classList.add("act-drawer");
  d.addEventListener("drawerclose", () => { panelOpen = false; d.classList.remove("act-drawer"); refreshPill(); }, { once: true });
  d.onclick = (e) => {
    if (e.target.closest("[data-dact=close]")) return closeDrawer();
    const s = e.target.closest("[data-stop]"); if (s) { e.stopPropagation(); return activity.stop(s.dataset.stop); }
    const f = e.target.closest("[data-f]"); if (f) { filter = f.dataset.f; return drawPanel(); }
    if (e.target.closest("[data-clear]")) { activity.clearFinished(); opened.clear(); return drawPanel(); }
    const h = e.target.closest("[data-fold]");
    if (h) { const id = h.dataset.fold, t = activity.list().find((x) => x.id === id); if (t?.status === "running") return; opened.has(id) ? opened.delete(id) : opened.add(id); drawPanel(); }
  };
  drawPanel();
  refreshPill();
}
function tick() { refreshPill(); if (panelOpen) drawPanel(); }
activity.onChange(tick);
// While something runs, the clocks move once a second; nothing redraws when all is quiet.
setInterval(() => { if (activity.running().length || (!$("#activity-pill").hidden && !pillText.startsWith("AI:"))) tick(); }, 1000);

// ------------------------------------------------------------ copy-and-paste (only when no AI is connected)
// One paste dialog at a time: parts of a course built side by side wait their turn. Stopping the task closes it.
let pasteTurn = Promise.resolve();
ai.setPasteHandler((args) => { const mine = pasteTurn.then(() => pasteDialog(args)); pasteTurn = mine.catch(() => {}); return mine; });
const pasteDialog = ({ system, prompt, title, search, json, signal }) => new Promise((resolve, reject) => {
  const stopped = () => reject(Object.assign(new Error("Stopped."), { kind: "stopped" }));
  if (signal?.aborted) return stopped();
  const box = document.createElement("div");
  box.className = "modal";
  const full = (system ? `${system}\n\n` : "") + prompt;
  const apps = chatApps.ordered(chatApps.lastApp());
  box.innerHTML = String(html`<div class="modal-box wide" role="dialog" aria-modal="true" aria-label="${title}">
    <div class="spread mb"><h2>${title}</h2><button type="button" class="ghost icon" data-x="cancel" aria-label="Close">✕</button></div>
    <p class="faint small">No AI is connected, so your own chat app does this step: the ChatGPT, Claude or Gemini plan you already have works, with no key. <a href="#/ai" data-x="setup">Connect an AI</a> to make it automatic.</p>
    <h3 class="paste-step"><span class="step-n">1</span> Open your AI with the prompt</h3>
    <div class="chat-apps">${apps.map((a) => { const l = chatApps.chatLink(a.id, full); return html`<a class="btn chat-app" href="${l.url}" target="_blank" rel="noopener noreferrer" data-app="${a.id}" data-pre="${l.prefilled ? "1" : ""}">${a.name}</a>`; })}<button type="button" class="ghost" data-x="copy">${icon("copy")} Copy the prompt</button></div>
    <p class="faint small">Each button copies the prompt and opens the app${search ? " (choose one that can search the web)" : ""}. If the prompt is not in the box yet, paste it (long-press, then Paste) and send it.</p>
    <details><summary class="faint small">Show the prompt (${num(full.length)} characters)</summary><div class="paste-prompt mt">${full}</div></details>
    <h3 class="paste-step"><span class="step-n">2</span> Bring the answer back</h3>
    <p class="faint small">Copy the whole answer${json ? " (JSON, starting with {)" : ""}, then press Paste. On Android and computers with JobKit installed you can also share the answer to JobKit.</p>
    <div class="row"><button type="button" data-x="paste">${icon("file")} Paste the answer</button></div>
    <label for="paste-answer" class="visually-hidden">The AI's answer</label><textarea id="paste-answer" class="mt" rows="7" placeholder="Or paste the answer here yourself"></textarea>
    <div class="row mt modal-actions"><button class="primary" data-x="ok">Use this answer</button><button data-x="cancel">Cancel</button></div></div>`);
  document.body.append(box);
  const close = () => box.remove();
  const copy = () => navigator.clipboard?.writeText(full).catch(() => {});
  box.addEventListener("click", async (e) => {
    const app = e.target.closest("[data-app]");
    if (app) { copy(); chatApps.rememberApp(app.dataset.app); toast(app.dataset.pre ? "Opening with the prompt filled in (it is copied too)." : "Prompt copied. Paste it into the chat and send it."); return; }
    const x = e.target.closest("[data-x]")?.dataset.x;
    if (x === "copy") { await copy(); toast("Prompt copied. Paste it into your AI chat."); }
    if (x === "paste") {
      try { const t = await navigator.clipboard.readText(); if (!t.trim()) throw new Error("empty"); $("#paste-answer", box).value = t; toast("Pasted. Check it, then press Use this answer."); }
      catch { $("#paste-answer", box).focus(); toast("This browser did not let JobKit read the clipboard. Long-press the box and choose Paste.", "warn"); }
    }
    if (x === "ok") { const v = $("#paste-answer", box).value; if (!v.trim()) return toast("Paste the answer first.", "bad"); close(); resolve(v); }
    // closing the step pauses the work (a course build stops and can continue); it is not a failed answer
    if (x === "cancel" || x === "setup") { close(); reject(Object.assign(new Error("You closed the copy-and-paste step."), { kind: "paused" })); }
  });
  signal?.addEventListener("abort", () => { if (box.isConnected) { close(); stopped(); } }, { once: true });
  box.querySelector(".chat-app")?.focus();
});

// Before an AI button runs: true when it can run now. Otherwise it says exactly why.
export function needAI() {
  if (!ai.ready()) { toast("Connect an AI first. The steps take about two minutes.", "bad"); openConnect().then(refreshChip); return false; }
  const why = ai.blockedReason();
  if (why) { toast(`${why} Choose another connection in the panel.`, "bad"); openStatus(); return false; }
  return true;
}
export const aiMode = () => ai.status().mode;

// Before a big AI job: what it will roughly use, what you used today, and your budget. Resolves true to go on.
//   parts: [{ calls, tier: "heavy" | "light" }]
export function confirmCost(title, parts, what = "") {
  if (!ai.ready() || ai.isPaste() || ai.store().active === "demo") return Promise.resolve(true);
  const id = ai.store().active, est = usage.estimate(parts), budget = Number(ai.settings(id).budget) || 0, c = usage.check(id, est, budget), name = ai.connName(id);
  return new Promise((resolve) => {
    const box = document.createElement("div");
    box.className = "modal";
    box.innerHTML = String(html`<div class="modal-box" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="spread mb"><h2>${title}</h2><button type="button" class="ghost icon" data-c="no" aria-label="Close">✕</button></div>
      ${what ? html`<p>${what}</p>` : ""}
      <div class="kpis"><div class="kpi"><span class="v">${est.calls}</span><span class="l">AI calls</span><span class="s">about ${usage.fmtTokens(est.tokens)} tokens</span></div>
        <div class="kpi"><span class="v">${c.usedCalls}</span><span class="l">used today</span><span class="s">${name}</span></div>
        <div class="kpi"><span class="v">${budget ? c.left : "–"}</span><span class="l">left in your budget</span><span class="s">${budget ? `of ${budget} calls a day` : "no daily budget set"}</span></div></div>
      ${c.over ? notice(html`This goes over your daily budget of ${budget} calls. It can still run; it may stop halfway if the provider's own limit is reached (you can then switch connection and continue).`, "warn", "warn") : notice(html`Estimates are rough. Free keys and plans have limits that providers do not tell apps; if one is reached, JobKit stops and lets you switch connection or continue later.`, "", "info")}
      <div class="row mt"><button class="primary" data-c="yes">Go ahead</button><button data-c="no">Not now</button><a class="btn ghost small" href="#/ai" data-c="no">Usage and budget</a></div></div>`);
    document.body.append(box);
    const done = (v) => { box.remove(); resolve(v); };
    box.addEventListener("click", (e) => { const c2 = e.target.closest("[data-c]")?.dataset.c; if (c2) done(c2 === "yes"); else if (e.target === box) done(false); });
    box.querySelector("[data-c=yes]").focus();
  });
}
function notice(body, tone = "", ic = "info") { return html`<div class="notice ${tone}"><svg aria-hidden="true"><use href="#i-${ic}"/></svg><div>${body}</div></div>`; }
// The check before a course build (learn/build-status.js preflightCheck): no AI, many copy-and-paste steps, a
// connection that cannot answer now, or the demo AI. Resolves "go", "outline" (build only the outline), or
// "cancel". Connecting an AI or switching connection here checks again.
//   calls: AI calls the build needs; outline: true when "Build just the outline" makes sense.
export async function preflight(calls, { outline = true, check } = {}) {
  for (let round = 0; round < 3; round++) {
    const p = check({ mode: ai.baseState(), calls, blocked: ai.blockedReason() });
    if (!p) return "go";
    const others = ai.connections().filter((c) => !c.active && c.ready && c.id !== "demo" && !health.unusable(c.id));
    const pick = await new Promise((resolve) => {
      const box = document.createElement("div");
      box.className = "modal";
      const b = (id, text, primary = false) => html`<button type="button" class="${primary ? "primary" : ""} wide-btn" data-c="${id}">${text}</button>`;
      box.innerHTML = String(html`<div class="modal-box" role="dialog" aria-modal="true" aria-label="${p.title}">
        <div class="spread mb"><h2>${p.title}</h2><button type="button" class="ghost icon" data-c="cancel" aria-label="Close">✕</button></div>
        <p>${p.text}</p>
        ${p.kind === "paste" ? html`<p class="small faint">Closing a copy-and-paste step pauses the build; Continue goes on from there.</p>` : ""}
        <div class="stack mt preflight-choices">
          ${p.kind === "demo" ? b("go", "Build samples with the demo AI", true) : ""}
          ${p.kind === "blocked" ? others.slice(0, 2).map((c, i) => b(`use:${c.id}`, `Use ${c.name}`, i === 0)) : ""}
          ${p.kind !== "demo" ? b("connect", p.kind === "blocked" ? "Open the AI page" : "Connect free Gemini (about 2 minutes)", p.kind !== "blocked" || !others.length) : ""}
          ${p.kind === "paste" ? b("go", "Copy and paste anyway") : ""}
          ${p.kind === "paste" && outline ? b("outline", "Build just the outline now (1 prompt)") : ""}
          ${p.kind === "blocked" ? b("go", "Try anyway") : ""}
          ${p.kind === "off" || p.kind === "paste" ? b("demo", "Try it with the demo AI") : ""}
          ${b("cancel", "Not now")}
        </div></div>`);
      document.body.append(box);
      const done = (v) => { box.remove(); resolve(v); };
      box.addEventListener("click", (e) => { const c = e.target.closest("[data-c]")?.dataset.c; if (c) done(c); else if (e.target === box) done("cancel"); });
      box.addEventListener("keydown", (e) => { if (e.key === "Escape") done("cancel"); });
      box.querySelector(".primary, [data-c]")?.focus();
    });
    if (pick === "go" || pick === "outline" || pick === "cancel") return pick;
    if (pick === "demo") { await ai.setActive("demo"); refreshChip(); return "go"; }
    if (pick.startsWith("use:")) { await ai.setActive(pick.slice(4)); refreshChip(); continue; }
    if (pick === "connect") {
      if (p.kind === "blocked") { location.hash = "#/ai"; return "cancel"; }
      await openConnect({ start: "gemini" }); refreshChip();
    }
  }
  return "cancel";
}
