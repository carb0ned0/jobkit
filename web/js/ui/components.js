// Shared building blocks: badges, cards, stats, rings, tag inputs, segmented controls, help tips,
// forms bound to data, drawer, dialog, background-task cards and resume printing.
import { $, $$, $main, S, html, raw, esc, api, toast, fail, setHTML, applyWidths, markDirty, sleep, num, icon, listen } from "./dom.js";
import { render as renderMarkdown } from "./markdown.js";
import * as state from "../state.js";
import * as local from "../api.js";

// ------------------------------------------------------------ words used across pages
export const STATUS_TEXT = { new: "New", shortlisted: "Shortlisted", tailored: "Resume ready", applied: "Applied", interview: "Interview", offer: "Offer", rejected: "Rejected", withdrawn: "I withdrew", skipped: "Skipped", hidden: "Hidden" };
export const STATUS_TONE = { new: "info", shortlisted: "accent", tailored: "accent", applied: "good", interview: "good", offer: "good" };
export const TRUST = { official: "Made by the tool's own makers", university: "From a university course or professor", expert: "By a well-known practitioner or author", platform: "From a reputable learning platform", community: "A well-known community project", unknown: "Added by you, not reviewed" };
export const HEALTH = { ok: ["Link works", "good"], moved: ["Moves to another site", "warn"], dead: ["Broken link", "bad"], blocked: ["Site blocks checks (usually fine)", ""], error: ["Could not reach it", "warn"], unchecked: ["Not checked yet", ""] };
export const COST = { free: "Free", "free-audit": "Free to watch", freemium: "Partly free", paid: "Paid" };
export const NEED_TONE = { required: "accent", preferred: "info", foundation: "", mentioned: "" };
export const NEED_TEXT = { required: "Required", preferred: "Nice to have", foundation: "Foundation", mentioned: "Mentioned" };
export const STAGE_NAMES = ["Not started", "Start from zero", "Foundations", "Build things", "Job-ready", "Advanced"];

// ------------------------------------------------------------ small pieces
export const badge = (text, tone = "", title = "") => html`<span class="badge ${tone}" ${title ? raw(`title="${esc(title)}"`) : ""}>${text}</span>`;
export const statusBadge = (s) => badge(STATUS_TEXT[s] || s, STATUS_TONE[s] || "");
export const bar = (value, tone = "", label = "Progress") => html`<span class="bar" role="progressbar" aria-label="${label}" aria-valuenow="${Math.round(value || 0)}" aria-valuemin="0" aria-valuemax="100"><span class="bar-fill ${tone}" data-w="${value ?? 0}"></span></span>`;
export const scoreBox = (n) => html`<span class="score ${n >= 70 ? "hi" : n >= 50 ? "mid" : ""}" title="Match score out of 100">${n ?? "–"}</span>`;
export const extLink = (url, text) => html`<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`;
export function empty(title, text = "", action = "") {
  return html`<div class="empty">${icon("empty")}<strong>${title}</strong>${text ? html`<p>${text}</p>` : ""}${action ? html`<div class="row" style="justify-content:center">${action}</div>` : ""}</div>`;
}
export function ring(value, label = null, tone = "", size = 72) {
  const v = Math.max(0, Math.min(100, Math.round(value || 0)));
  return html`<span class="ring ${tone}" data-p="${v}" role="img" aria-label="${v}%">${raw(`<svg viewBox="0 0 72 72"><circle class="track" cx="36" cy="36" r="30"/><circle class="val" cx="36" cy="36" r="30" stroke-dasharray="188.5" stroke-dashoffset="188.5"/></svg>`)}<span class="lbl">${label ?? `${v}%`}</span></span>`;
}
export function pips(level, max, goal = 0) {
  let out = "";
  for (let i = 1; i <= max; i++) out += `<i class="${i <= level ? "on" : ""} ${i === goal ? "goal" : ""}"></i>`;
  return raw(`<span class="pips" title="${level} of ${max} stages finished${goal ? `, goal ${goal}` : ""}">${out}</span>`);
}
// A small "?" with a plain-English explanation on hover or keyboard focus.
export const tip = (text) => html`<button type="button" class="tip" aria-label="${text}">?<span class="tip-box" role="tooltip">${text}</span></button>`;
export function card(title, body, extra = "", sub = "") {
  return html`<section class="card">${title ? html`<header class="card-h"><div><h2>${title}</h2>${sub ? html`<p>${sub}</p>` : ""}</div><div class="row">${extra}</div></header>` : ""}${body}</section>`;
}
export const kpi = (label, value, sub, href) => html`<a class="kpi" href="${href}"><div class="v">${value}</div><div class="l">${label}</div><div class="s">${sub}</div></a>`;
export function pageHead(title, sub = "", actions = "", back = null) {
  const ic = S.pageIcon || "home";
  return html`<div class="page-h"><div>${back ? html`<a class="back" href="${back[0]}">← ${back[1]}</a>` : ""}<div class="title-row"><span class="ic lg" aria-hidden="true">${icon(ic)}</span><h1>${title}</h1></div>${sub ? html`<p>${sub}</p>` : ""}</div>${actions ? html`<div class="actions">${actions}</div>` : ""}</div>`;
}
// A card title with a coloured icon chip.
export const iconTitle = (ic, text, area = "") => html`<span class="ic" ${area ? raw(`data-area="${area}"`) : ""}>${icon(ic)}</span>${text}`;
export function notice(text, tone = "", ic = "info") { return html`<div class="notice ${tone}">${icon(ic)}<div>${text}</div></div>`; }
export function select(id, options, value, label) {
  return html`<select id="${id}" aria-label="${label || options[0][1]}">${options.map(([v, t]) => html`<option value="${v}" ${String(v) === String(value ?? "") ? raw("selected") : ""}>${t}</option>`)}</select>`;
}
// Segmented control: buttons where one is chosen. Each button has data-seg="<name>" data-v="<value>".
export function segmented(name, options, value, label) {
  return html`<div class="seg" role="radiogroup" aria-label="${label}">${options.map(([v, t]) => html`<button type="button" role="radio" aria-checked="${String(!!(String(v) === String(value)))}" class="${String(v) === String(value) ? "on" : ""}" data-seg="${name}" data-v="${v}">${t}</button>`)}</div>`;
}
export function payText(j) {
  if (!j.pay_label) return "not printed";
  if (j.pay_min_lpa == null || /lpa|lakh/i.test(j.pay_label)) return j.pay_label;
  const range = j.pay_min_lpa === j.pay_max_lpa ? j.pay_min_lpa : `${j.pay_min_lpa}–${j.pay_max_lpa}`;
  return `${j.pay_label} (≈ ${range} LPA)`;
}

// ------------------------------------------------------------ tag input
// Renders a box of removable tags plus suggestion chips. `weights` (optional) shows Nice / Important / Must.
export function tagInput(name, values, { placeholder = "Type and press Enter", suggestions = [], weights = null, label = "" } = {}) {
  const list = weights ? Object.entries(values || {}) : (values || []).map((v) => [v, null]);
  const have = new Set(list.map(([v]) => v.toLowerCase()));
  const W = { 2: "Nice", 4: "Important", 6: "Must" };
  return html`<div class="tags" data-tags="${name}" role="group" aria-label="${label || name}">
    ${list.map(([v, w]) => html`<span class="tag ${w ? `w${w}` : ""}">${v}${weights ? html` <button type="button" class="wt" data-tagw="${name}" data-v="${v}" title="Change importance" aria-label="Change importance of ${v}: now ${W[w] || w}">${W[w] || w}</button>` : ""}<button type="button" data-tagx="${name}" data-v="${v}" aria-label="Remove ${v}">×</button></span>`)}
    <input data-tagin="${name}" placeholder="${placeholder}" aria-label="Add to ${label || name}">
  </div>
  ${suggestions.filter((s) => !have.has(String(s).toLowerCase())).length ? html`<div class="chips suggest">${suggestions.filter((s) => !have.has(String(s).toLowerCase())).slice(0, 18).map((s) => html`<button type="button" class="chip" data-tagadd="${name}" data-v="${s}">${s}</button>`)}</div>` : ""}`;
}
// Wire tag inputs inside `root`. get(name) returns the list (or weight map); set(name, value) stores it; redraw() repaints.
export function bindTags(root, { get, set, redraw }) {
  const add = (name, v) => {
    v = String(v || "").trim().replace(/,$/, "");
    if (!v) return;
    const cur = get(name);
    if (Array.isArray(cur)) { if (!cur.some((x) => x.toLowerCase() === v.toLowerCase())) set(name, [...cur, v]); }
    else set(name, { ...(cur || {}), [v.toLowerCase()]: 4 });
    markDirty(); redraw(name);
  };
  listen("keydown", (e) => {
    const t = e.target;
    if (!t.dataset?.tagin) return;
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(t.dataset.tagin, t.value); }
    if (e.key === "Backspace" && !t.value) {
      const cur = get(t.dataset.tagin);
      if (Array.isArray(cur) && cur.length) { set(t.dataset.tagin, cur.slice(0, -1)); markDirty(); redraw(t.dataset.tagin); }
    }
  }, root);
  listen("focusout", (e) => { if (e.target.dataset?.tagin && e.target.value.trim()) add(e.target.dataset.tagin, e.target.value); }, root);
  listen("click", (e) => {
    const x = e.target.closest("[data-tagx],[data-tagadd],[data-tagw]");
    if (!x) return;
    e.preventDefault();
    if (x.dataset.tagadd) return add(x.dataset.tagadd, x.dataset.v);
    const name = x.dataset.tagx || x.dataset.tagw, cur = get(name);
    if (x.dataset.tagx) {
      if (Array.isArray(cur)) set(name, cur.filter((v) => v !== x.dataset.v));
      else { const c = { ...cur }; delete c[x.dataset.v]; set(name, c); }
    } else {
      const order = [2, 4, 6], w = Number(cur[x.dataset.v]) || 4;
      set(name, { ...cur, [x.dataset.v]: order[(order.indexOf(order.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a))) + 1) % 3] });
    }
    markDirty(); redraw(name);
  }, root);
}

// ------------------------------------------------------------ forms bound to data
export function getPath(obj, path) { return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj); }
export function setPath(obj, path, value) {
  const keys = path.split(".");
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) { if (o[keys[i]] == null) o[keys[i]] = /^\d+$/.test(keys[i + 1]) ? [] : {}; o = o[keys[i]]; }
  o[keys[keys.length - 1]] = value;
}
function parseValue(el) {
  const type = el.dataset.type;
  if (el.type === "checkbox") return el.checked;
  if (type === "number" || el.type === "range") return el.value === "" ? null : Number(el.value);
  if (type === "list") return el.value.split(",").map((s) => s.trim()).filter(Boolean);
  if (type === "lines") return el.value.split("\n").map((s) => s.trim()).filter(Boolean);
  return el.value;
}
function showValue(value, type) {
  if (type === "list") return (value || []).join(", ");
  if (type === "lines") return (value || []).join("\n");
  return value ?? "";
}
// Autofill and the right phone keyboard for the fields that hold your details.
const AUTOFILL = { "person.name": ["name"], "person.email": ["email", "email"], "person.phone": ["tel", "tel"], "person.city": ["address-level2"] };
function fieldExtras(path, type) {
  const [ac, forced] = AUTOFILL[path] || [];
  const t = forced || type;
  const bits = [];
  if (ac) bits.push(`autocomplete="${ac}"`);
  if (t === "url" || t === "email") bits.push('autocapitalize="off" spellcheck="false"');
  if (t === "url") bits.push('inputmode="url"');
  if (t === "number") bits.push('inputmode="decimal"');
  return [t, bits.join(" ")];
}
export function input(label, path, value, { type = "text", dataType = "", help = "", placeholder = "", options = null, rows = 0, hint = "", attrs = "" } = {}) {
  const id = "f-" + path.replace(/[^\w]/g, "-");
  const helpText = help ? html`<div class="help">${help}</div>` : "";
  const tipEl = hint ? tip(hint) : "";
  if (type === "checkbox") return html`<label class="check"><input type="checkbox" id="${id}" data-path="${path}" ${value ? raw("checked") : ""}> ${label} ${tipEl}</label>${helpText}`;
  let control;
  if (options) control = html`<select id="${id}" data-path="${path}">${options.map(([v, t]) => html`<option value="${v}" ${String(v) === String(value ?? "") ? raw("selected") : ""}>${t}</option>`)}</select>`;
  else if (rows) control = html`<textarea id="${id}" rows="${rows}" data-path="${path}" data-type="${dataType}" placeholder="${placeholder}">${showValue(value, dataType)}</textarea>`;
  else { const [t, extra] = fieldExtras(path, type); type = t; attrs = `${extra} ${attrs}`; }
  if (!options && !rows) control = html`<input id="${id}" type="${type}" data-path="${path}" data-type="${dataType || (type === "number" ? "number" : "")}" value="${showValue(value, dataType)}" placeholder="${placeholder}" ${type === "number" ? raw('step="any"') : ""} ${raw(attrs)}>`;
  return html`<label for="${id}">${label} ${tipEl}</label>${control}${helpText}`;
}
export function bindForm(data, after = null) {
  const handler = (e) => { const el = e.target.closest("[data-path]"); if (!el) return; setPath(data, el.dataset.path, parseValue(el)); markDirty(); after?.(el); };
  $main.oninput = handler;
  $main.onchange = handler;
}
function listAction(data, act, path) {
  const keys = path.split("."), index = Number(keys.pop()), list = getPath(data, keys.join("."));
  if (!Array.isArray(list)) return;
  if (act === "del") list.splice(index, 1);
  if (act === "up" && index > 0) [list[index - 1], list[index]] = [list[index], list[index - 1]];
  if (act === "down" && index < list.length - 1) [list[index + 1], list[index]] = [list[index], list[index + 1]];
  markDirty();
}
export const newId = (prefix) => `${prefix}-${Date.now().toString(36).slice(-5)}`;
export const moveButtons = (path, removeText = "Remove") => html`<span class="row nowrap"><button class="ghost small" data-act="up" data-path="${path}" title="Move up" aria-label="Move up">↑</button><button class="ghost small" data-act="down" data-path="${path}" title="Move down" aria-label="Move down">↓</button><button class="ghost small danger" data-act="del" data-path="${path}">${removeText}</button></span>`;
export const TEMPLATES = {
  bullet: () => ({ id: newId("line"), label: "", text: "", confidence: "needs-input", tags: [], facts: { did: "", tools: "", result: "", how: "hand" } }),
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
export function listHandlers(data, redraw) {
  return {
    add: (el) => { const list = getPath(data, el.dataset.path) || []; list.push(TEMPLATES[el.dataset.template]()); setPath(data, el.dataset.path, list); markDirty(); redraw(); },
    del: (el) => { listAction(data, "del", el.dataset.path); redraw(); },
    up: (el) => { listAction(data, "up", el.dataset.path); redraw(); },
    down: (el) => { listAction(data, "down", el.dataset.path); redraw(); },
  };
}
export function versionsCard(versions) {
  return card("Earlier versions", versions.length
    ? html`<p class="faint">A copy is kept each time you save (the newest 30). Restoring keeps the current one as a version too.</p><ul class="list">${versions.map((v) => html`<li class="spread"><span>${v.when} <span class="faint">${num(v.size)} characters</span></span><button class="small" data-act="restore" data-v="${v.id}">Restore</button></li>`)}</ul>`
    : empty("No earlier versions yet", "One is kept every time you save."));
}

// ------------------------------------------------------------ drawer and dialog
let lastFocus = null;
// The side panel closes with its Close button, Escape, or a click anywhere outside it (not inside a dialog,
// a toast or the button that opened it). It slides out instead of vanishing.
let drawerTimer = null, drawerOpener = null;
const KEEP_OPEN = "#drawer, #modal, .modal, #tasks, #toast, [data-keep-drawer]";
if (typeof document !== "undefined") document.addEventListener("pointerdown", (e) => {
  const d = document.getElementById("drawer");
  if (!d || d.hidden || d.classList.contains("out")) return;
  if (e.target.closest?.(KEEP_OPEN) || (drawerOpener && drawerOpener.contains?.(e.target))) return;
  closeDrawer(false);
}, true);
export const drawerOpen = () => { const d = document.getElementById("drawer"); return !!d && !d.hidden && !d.classList.contains("out"); };
export function openDrawer(content, { opener = null } = {}) {
  if (!drawerOpen()) lastFocus = document.activeElement;
  else document.getElementById("drawer").dispatchEvent(new CustomEvent("drawerclose")); // new content replaces the old panel
  drawerOpener = opener;
  clearTimeout(drawerTimer);
  const d = $("#drawer");
  d.classList.remove("out");
  d.hidden = false;
  setHTML(d, html`<button class="ghost small close" data-dact="close" aria-label="Close">✕ Close</button>${content}`);
  d.scrollTop = 0;
  d.setAttribute("aria-label", (d.querySelector("h1, h2, h3")?.textContent || "Details").trim().slice(0, 120));
  $("[data-dact=close]", d)?.focus();
}
export function closeDrawer(refocus = true) {
  const d = $("#drawer");
  if (d.hidden || d.classList.contains("out")) return;
  d.classList.add("out"); d.onclick = null; d.onchange = null; drawerOpener = null;
  d.dispatchEvent(new CustomEvent("drawerclose"));
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  drawerTimer = setTimeout(() => { d.hidden = true; d.classList.remove("out"); d.innerHTML = ""; }, reduce ? 0 : 170);
  if (refocus) lastFocus?.focus?.();
}
export function openModal(title, body, onSubmit, submitText = "Save", { wide = false, cancel = "Cancel" } = {}) {
  lastFocus = document.activeElement;
  const m = $("#modal");
  m.hidden = false;
  setHTML(m, html`<div class="modal-box ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-label="${title}"><form id="modal-form"><div class="spread mb"><h2>${title}</h2><button type="button" class="ghost icon" data-mact="close" aria-label="Close">✕</button></div>${body}<div class="row mt modal-actions">${submitText ? html`<button class="primary" type="submit">${submitText}</button>` : ""}${cancel ? html`<button type="button" data-mact="close">${cancel}</button>` : ""}</div></form></div>`);
  m.onclick = (e) => { if (e.target === m || e.target.closest("[data-mact=close]")) closeModal(); };
  $("#modal-form").onsubmit = async (e) => {
    e.preventDefault();
    const button = $("button[type=submit]", m);
    if (button) button.disabled = true;
    try { if ((await onSubmit(Object.fromEntries(new FormData(e.target)), e.target)) !== true) closeModal(); } catch (error) { fail(error); } finally { if (button?.isConnected) button.disabled = false; }
  };
  $("input, textarea, select", m)?.focus();
}
export function closeModal() { const m = $("#modal"); if (m.hidden) return; m.hidden = true; m.innerHTML = ""; lastFocus?.focus?.(); }
export function confirmBox(title, text, yes = "Yes") {
  return new Promise((resolve) => { openModal(title, html`<p>${text}</p>`, () => { resolve(true); }, yes); const m = $("#modal"); const off = m.onclick; m.onclick = (e) => { if (e.target === m || e.target.closest("[data-mact=close]")) { resolve(false); } off(e); }; });
}

// ------------------------------------------------------------ background tasks (search, build)
export async function startTask(request, onDone) {
  const { task } = await request;
  S.tasks.set(task.id, { ...task, onDone, open: false });
  drawTasks(); pollTasks();
  return task;
}
let polling = false;
async function pollTasks() {
  if (polling) return;
  polling = true;
  try {
    while ([...S.tasks.values()].some((t) => t.status === "running")) {
      await sleep(800);
      for (const t of [...S.tasks.values()]) {
        if (t.status !== "running") continue;
        try {
          const { task } = await api(`/tasks/${t.id}`);
          Object.assign(t, task);
          if (task.status !== "running") {
            toast(task.status === "done" ? `${task.label}: finished` : `${task.label} failed: ${task.error}`, task.status === "done" ? "ok" : "bad");
            try { await t.onDone?.(task); } catch (error) { fail(error); }
            setTimeout(() => { if (S.tasks.has(t.id) && !S.tasks.get(t.id).open) { S.tasks.delete(t.id); drawTasks(); } }, task.status === "done" ? 6000 : 30000);
          }
        } catch (error) { t.status = "failed"; t.error = error.message; }
      }
      drawTasks();
    }
  } finally { polling = false; }
}
export function drawTasks() {
  const box = $("#tasks");
  $$(".task[data-id]", box).forEach((el) => { if (!S.tasks.has(el.dataset.id)) el.remove(); });
  for (const t of S.tasks.values()) {
    let el = $(`.task[data-id="${t.id}"]`, box);
    if (!el) { el = document.createElement("div"); el.dataset.id = t.id; box.append(el); }
    el.className = `task ${t.status}`;
    el.innerHTML = String(html`<div class="spread"><strong>${t.status === "running" ? raw('<span class="spin"></span> ') : t.status === "done" ? "✓ " : "✗ "}${t.label}</strong>
      <span class="row nowrap"><button class="ghost small" data-task="toggle">${t.open ? "Hide" : "Details"}</button><button class="ghost small" data-task="close" aria-label="Close">✕</button></span></div>
      ${t.progress != null && t.status === "running" ? html`<div class="mt">${bar(t.progress * 100)}</div>` : ""}
      <div class="faint small mt">${t.error || (t.log || []).slice(-1)[0] || "Starting…"}</div>${t.open ? html`<pre>${(t.log || []).join("\n")}</pre>` : ""}`);
    applyWidths(el);
  }
}
$("#tasks").addEventListener("click", (e) => {
  const button = e.target.closest("[data-task]");
  if (!button) return;
  const id = button.closest(".task")?.dataset.id, t = S.tasks.get(id);
  if (!t) return;
  if (button.dataset.task === "close") S.tasks.delete(id); else t.open = !t.open;
  drawTasks();
});

// ------------------------------------------------------------ resume preview, print and download
const measureFrame = document.getElementById("measure");
export function measure(pageHtml) {
  return new Promise((resolve) => {
    const done = () => { try { const page = measureFrame.contentDocument?.querySelector(".page"); resolve(page ? (page.getBoundingClientRect().height * 25.4) / 96 : null); } catch { resolve(null); } };
    measureFrame.onload = () => setTimeout(done, 40); // a timer, not animation frames: those pause in background tabs
    measureFrame.setAttribute("sandbox", "allow-same-origin");
    measureFrame.srcdoc = pageHtml;
  });
}
local.setMeasurer(measure);
export function resumeFileName(job) {
  const name = (state.profile()?.person?.name || "Resume").trim().replace(/\s+/g, "_");
  const company = String(job?.company || "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return company ? `${name}_Resume_${company}` : `${name}_Resume`;
}
const withTitle = (pageHtml, title) => pageHtml.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
// Opens the page in a new tab and starts the print dialog. Choose "Save as PDF" there.
export function printHtml(pageHtml, title) {
  const url = URL.createObjectURL(new Blob([withTitle(pageHtml, title)], { type: "text/html" }));
  const w = window.open(url, "_blank");
  if (!w) { toast("Your browser blocked the new tab. Allow pop-ups for this site, or use “Download as HTML”.", "bad"); return; }
  w.addEventListener("load", () => setTimeout(() => { try { w.focus(); w.print(); } catch { /* the user can print from the tab */ } }, 300));
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}
export function download(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
export const previewFrame = (pageHtml) => html`<iframe class="preview" title="Resume preview" sandbox srcdoc="${pageHtml}"></iframe>`;

// Very small Markdown to HTML for AI text (headings, lists, bold, code). Everything is escaped first.
export function md(text) {
  return raw(`<div class="prose">${renderMarkdown(text)}</div>`);
}
