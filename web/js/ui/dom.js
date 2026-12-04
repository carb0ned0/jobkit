// Small helpers every page uses: safe HTML templates, finding elements, toasts, and the local API.
import * as local from "../api.js";

export const $main = document.getElementById("main");
// Shared page state: current query, unsaved changes, and filters that should survive page changes.
export const S = { params: new URLSearchParams(), dirty: false, hash: location.hash, tasks: new Map(), jobFilter: null, libFilter: null, reword: {}, indeedCountry: null };

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
export class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ""));
const fmt = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(fmt).join("") : v === false || v == null ? "" : esc(v));
// html`...` escapes every value unless it is already html`` or raw().
export const html = (strings, ...values) => raw(strings.reduce((out, s, i) => out + s + (i < values.length ? fmt(values[i]) : ""), ""));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const plural = (n, word, many = word + "s") => `${n} ${n === 1 ? word : many}`;
export const ago = (days) => (days == null ? "?" : days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`);
export const pct = (n) => (n == null ? "–" : `${Math.round(n)}%`);
export const num = (n) => (n == null ? "–" : Number(n).toLocaleString());
export const clone = (o) => JSON.parse(JSON.stringify(o ?? null));
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const icon = (name, cls = "") => raw(`<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`);

export function shortDate(iso) {
  if (!iso) return "–";
  const d = new Date(String(iso).length <= 10 ? `${iso}T00:00:00` : iso);
  return isNaN(d) ? String(iso) : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
export function when(iso) {
  if (!iso) return "never";
  const d = new Date(iso);
  return isNaN(d) ? String(iso) : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

// The app's API runs inside the page (see api.js). Same addresses as the desktop server.
export async function api(path, { method = "GET", body } = {}) {
  try { return await local.handle(path, { method, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)) }); }
  catch (error) { throw new Error(error?.message || String(error)); }
}
export const post = (path, body = {}) => api(path, { method: "POST", body });
export const put = (path, body = {}) => api(path, { method: "PUT", body });
export const del = (path) => api(path, { method: "DELETE", body: {} });

let toastTimer;
export function toast(message, tone = "ok") {
  const el = $("#toast");
  el.textContent = message;
  el.className = `toast show ${tone === "bad" ? "bad" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = "toast"), tone === "bad" ? 6500 : 2800);
}
export function fail(error) {
  if (/^Cancelled/.test(error?.message || "") || error?.kind === "stopped") return;
  console.error(error);
  toast(error?.message || String(error), "bad");
  if (error?.kind === "setup") import("./connect.js").then((m) => m.openConnect()); // no AI yet: show the steps
}

// Progress bars and rings get their size from data attributes (the security policy forbids inline styles in HTML).
export function applyWidths(root = document) {
  requestAnimationFrame(() => {
    $$("[data-w]", root).forEach((el) => { el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.w) || 0))}%`; });
    $$(".ring[data-p]", root).forEach((el) => { const c = el.querySelector(".val"); if (c) { const len = 2 * Math.PI * 30; c.style.strokeDasharray = len; c.style.strokeDashoffset = len * (1 - Math.max(0, Math.min(100, Number(el.dataset.p))) / 100); } });
  });
}
export function setMain(content) {
  $main.innerHTML = String(content);
  $main.classList.remove("page-in"); void $main.offsetWidth; $main.classList.add("page-in");
  applyWidths($main);
}
export function setHTML(el, content) { if (el) { el.innerHTML = String(content); applyWidths(el); } }
// One click handler per page: elements with data-act="name" call handlers[name](element, event).
export function on(handlers, root = $main) {
  root.__acts = handlers; // read by scripts/button_check.js (finds buttons that do nothing)
  root.onclick = (event) => {
    const el = event.target.closest("[data-act]");
    if (!el || !root.contains(el) || !handlers[el.dataset.act]) return;
    if (el.tagName === "A" || el.tagName === "BUTTON") event.preventDefault();
    Promise.resolve(handlers[el.dataset.act](el, event)).catch(fail);
  };
}
export function markDirty() { S.dirty = true; const b = $("#dirty"); if (b) b.hidden = false; }
export function markClean() { S.dirty = false; const b = $("#dirty"); if (b) b.hidden = true; }

// Show a busy spinner on a button while some work runs.
export async function withBusy(el, fn, label = "Working…") {
  const before = el?.innerHTML;
  const width = el?.style.minWidth;
  if (el) { el.style.minWidth = `${el.getBoundingClientRect().width}px`; el.disabled = true; el.setAttribute("aria-busy", "true"); el.classList.add("busy"); el.innerHTML = `<span class="spin"></span> ${esc(label)}`; }
  try { return await fn(); } finally { if (el && el.isConnected) { el.disabled = false; el.removeAttribute("aria-busy"); el.classList.remove("busy"); el.style.minWidth = width || ""; el.innerHTML = before; } }
}

// Jump to a field and make it flash, used by the "Fix it" buttons.
export function highlight(selector) {
  const go = (tries = 0) => {
    const el = typeof selector === "string" ? $(selector) : selector;
    if (!el) { if (tries < 20) setTimeout(() => go(tries + 1), 100); return; }
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
    const f = el.matches("input,textarea,select") ? el : el.querySelector("input,textarea,select");
    if (f) setTimeout(() => f.focus({ preventScroll: true }), 300);
  };
  go();
}

// Listeners on the main area that belong to one page. The router removes them when the page changes.
// key (optional): a page that redraws itself registers that listener again under the same key; the old one goes.
const pageListeners = [];
export function listen(type, fn, root = $main, key = null) {
  if (key) for (let i = pageListeners.length - 1; i >= 0; i--) if (pageListeners[i][3] === key) { const [r, t, f] = pageListeners[i]; r.removeEventListener(t, f); pageListeners.splice(i, 1); }
  root.addEventListener(type, fn); pageListeners.push([root, type, fn, key]);
}
export function clearListeners() { while (pageListeners.length) { const [root, type, fn] = pageListeners.pop(); root.removeEventListener(type, fn); } }
