// Search everything: one box for pages, actions, courses, lessons and your saved jobs. Ctrl+K or ⌘K on a
// keyboard, the magnifier in the top bar everywhere. It is a combobox: arrow keys move, Enter opens, Escape
// closes. Keys: "/" searches on the page (or opens this), "g" then h / j / l / c / a goes home, to jobs,
// learning, courses or applications.
import * as state from "../state.js";
import * as course from "../learn/course.js";
import { skillIndex } from "../core/learn.js";
import { groups } from "./nav.js";

const ACTIONS = [
  ["Build a course", "#/learn/build", "Course builder: a whole course in one go", "layers", "learn"],
  ["Build several courses", "#/learn/build", "One after another", "layers", "learn"],
  ["Find new jobs", "#/jobs", "Search the job boards", "search", "jobs"],
  ["Run the workflow", "#/workflow", "Find, pick, draft and build resumes", "play", "ai"],
  ["Connect an AI", "#/ai", "Claude, ChatGPT, Gemini, a tool on your computer, or copy and paste", "spark", "ai"],
  ["Use JobKit from Claude Code, Gemini CLI or Codex", "#/ai?tab=tools", "Connect your AI tools to your JobKit data", "plug", "ai"],
  ["Appearance: dark mode, colour, text size", "#/app", "Settings and tests", "palette", "you"],
  ["Back up or move your data", "#/data", "Export, import, pair a phone", "db", "you"],
  ["Install the app", "install:", "On your phone or computer, works offline", "plus", "you"],
  ["Help and keyboard keys", "#/help", "How JobKit works", "help", "you"],
];
const KIND_WEIGHT = { Page: 6, Action: 5, Course: 4, Lesson: 2, Job: 1 };

export const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
// How well one text answers the query: whole start > a word's start > anywhere > letters in order. 0 = no match.
export function score(text, q) {
  const t = norm(text);
  if (!q) return 1;
  if (!t) return 0;
  if (t.startsWith(q)) return 100 - Math.min(20, t.length / 10);
  const at = t.indexOf(q);
  if (at > 0 && /[\s\-·:(/]/.test(t[at - 1])) return 70;
  if (at >= 0) return 45;
  const words = q.split(" ").filter(Boolean);
  if (words.length > 1 && words.every((w) => t.includes(w))) return 35;
  let i = 0;
  for (const ch of t) { if (ch === q[i]) i++; if (i === q.length) break; }
  return i === q.length && q.length >= 3 ? 10 : 0;
}
// items: [{kind, label, sub, href, words}] → the best matches, best first (ties: pages before jobs, then A to Z).
export function rank(items, query, limit = 40) {
  const q = norm(query);
  if (!q) return items.filter((x) => x.kind === "Page" || x.kind === "Action").slice(0, limit);
  return items
    .map((x) => ({ x, s: Math.max(score(x.label, q), score(x.words, q) * 0.6, score(x.sub, q) * 0.4) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s + (KIND_WEIGHT[b.x.kind] || 0) - (a.s + (KIND_WEIGHT[a.x.kind] || 0)) || a.x.label.localeCompare(b.x.label))
    .slice(0, limit).map((r) => r.x);
}

export function collect() {
  const items = [];
  const nav = document.getElementById("nav");
  for (const g of nav ? groups(nav) : []) for (const l of g.links) items.push({ kind: "Page", label: l.label, sub: g.title || "JobKit", href: l.href, icon: l.icon.replace("#i-", ""), area: l.area });
  for (const [label, href, sub, ic, area] of ACTIONS) items.push({ kind: "Action", label, sub, href, icon: ic, area });
  const skills = skillIndex();
  for (const [id, c] of Object.entries(course.all())) {
    const name = skills[id]?.name || id;
    items.push({ kind: "Course", label: name, sub: `${(c.units || []).length} units`, href: `#/learn/course/${id}`, icon: "book", area: "learn" });
    for (const u of c.units || []) for (const l of u.lessons || []) items.push({ kind: "Lesson", label: l.title || "Lesson", sub: `${name} · ${u.title || ""}`, words: l.goal, href: `#/learn/course/${id}/${l.id}`, icon: "learn", area: "learn" });
  }
  const jobs = state.jobsDb().jobs || {};
  for (const j of Array.isArray(jobs) ? jobs : Object.values(jobs)) if (j && j.number != null) items.push({ kind: "Job", label: j.title || "Job", sub: [j.company, j.location].filter(Boolean).join(" · "), words: j.company, href: `#/jobs/${j.number}`, icon: "jobs", area: "jobs" });
  return items;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
let wrap = null;

export function closePalette(refocus = true) {
  if (!wrap) return;
  const opener = wrap._opener;
  wrap.remove(); wrap = null;
  if (refocus) opener?.focus?.();
}
export function openPalette(initial = "") {
  if (wrap) return wrap.querySelector("input").focus();
  const all = collect();
  wrap = document.createElement("div");
  wrap._opener = document.activeElement;
  wrap.className = "modal palette-modal";
  wrap.innerHTML = `<div class="modal-box palette-box" role="dialog" aria-modal="true" aria-label="Search JobKit">
    <div class="palette-field"><svg aria-hidden="true"><use href="#i-search"/></svg><input type="search" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" aria-label="Search pages, actions, courses, lessons and jobs" placeholder="Search pages, courses, lessons, jobs…" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="go"><button type="button" class="ghost small" data-close>Cancel</button></div>
    <ul id="pal-list" class="palette-list" role="listbox" aria-label="Results"></ul><p class="palette-hint faint small" aria-hidden="true">↑ ↓ to move · Enter to open · Esc to close</p></div>`;
  document.body.append(wrap);
  const input = wrap.querySelector("input"), list = wrap.querySelector("ul");
  let shown = [], active = 0, frame = 0;
  const draw = () => {
    shown = rank(all, input.value);
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.innerHTML = shown.length ? shown.map((x, i) => `<li id="pal-${i}" role="option" aria-selected="${String(!!(i === active))}" data-i="${i}" data-area="${esc(x.area)}"><span class="ic"><svg aria-hidden="true"><use href="#i-${esc(x.icon)}"/></svg></span><span class="pl-t"><span class="pl-l">${esc(x.label)}</span><span class="pl-s">${esc(x.sub)}</span></span><span class="pl-k">${x.kind}</span></li>`).join("")
      : `<li class="palette-empty" role="option" aria-disabled="true" aria-selected="false">Nothing found for “${esc(input.value)}”</li>`;
    input.setAttribute("aria-activedescendant", shown.length ? `pal-${active}` : "");
  };
  const move = (d) => { if (!shown.length) return; active = (active + d + shown.length) % shown.length; list.querySelectorAll("[role=option]").forEach((li, i) => li.setAttribute("aria-selected", String(i === active))); input.setAttribute("aria-activedescendant", `pal-${active}`); list.querySelector(`#pal-${active}`)?.scrollIntoView({ block: "nearest" }); };
  const go = (x) => {
    if (!x) return;
    closePalette(false);
    if (x.href.startsWith("install:")) document.dispatchEvent(new CustomEvent("install-app"));
    else if (location.hash === x.href) document.getElementById("main")?.focus();
    else location.hash = x.href;
  };
  input.addEventListener("input", () => { active = 0; cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Home" && e.ctrlKey) { e.preventDefault(); move(-active); }
    else if (e.key === "Enter") { e.preventDefault(); go(shown[active]); }
  });
  wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); closePalette(); } });
  wrap.addEventListener("click", (e) => {
    if (e.target === wrap || e.target.closest("[data-close]")) return closePalette();
    const li = e.target.closest("li[data-i]");
    if (li) go(shown[Number(li.dataset.i)]);
  });
  input.value = initial;
  draw();
  input.focus();
}

const typing = (el) => el?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable=true]");
export function setup() {
  document.getElementById("tb-search")?.addEventListener("click", () => openPalette());
  let g = 0;
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); return wrap ? closePalette() : openPalette(); }
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || document.querySelector("body > .modal:not([hidden]), #modal:not([hidden])")) return;
    if (e.key === "/") {
      e.preventDefault();
      const field = document.querySelector('#main input[type="search" enterkeyhint="search"], #main .search input, #main input[name="q"]');
      return field ? field.focus() : openPalette();
    }
    if (e.key === "g") { g = Date.now(); return; }
    if (Date.now() - g < 1200) {
      const to = { h: "#/", j: "#/jobs", l: "#/learn", c: "#/learn/skills", a: "#/pipeline", w: "#/workflow" }[e.key];
      g = 0;
      if (to) { e.preventDefault(); location.hash = to; }
    }
  });
}
