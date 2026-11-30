// The resume: fact check, HTML page, one-page fit. A port of jobkit/resume.py.
// The PDF is made by the browser's own "Save as PDF", from the page built here.
import { norm, hasPhrase, slugify } from "./common.js";

export const SECTIONS = ["summary", "experience", "projects", "skills", "education", "publications", "certifications"];
export const PAGE_MM = 297 - 10 - 9;
export const BASE_PT = 9.8;
export const MIN_SCALE = 0.92, MAX_SCALE = 1.07;

function* strings(node) {
  if (typeof node === "string") yield node;
  else if (Array.isArray(node)) for (const v of node) yield* strings(v);
  else if (node && typeof node === "object") for (const v of Object.values(node)) yield* strings(v);
}
export const words = (t) => String(t).match(/[A-Za-z][A-Za-z0-9+#]*(?:[./-][A-Za-z0-9+#]+)*/g) || [];
const parts = (w) => { const p = w.split(/[./-]/).filter(Boolean); return p.length > 1 ? p : []; };
export const numbers = (t) => (String(t).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => n.replace(/,/g, "").replace(/\.+$/, ""));
export function stem(word) {
  let w = word.toLowerCase();
  for (const end of ["ing", "ed", "es", "s"]) if (w.endsWith(end) && w.length - end.length >= 3) { w = w.slice(0, -end.length); break; }
  if (w.length > 3 && w.at(-1) === w.at(-2) && !"aeiouls".includes(w.at(-1))) w = w.slice(0, -1);
  return w.length > 3 ? w.replace(/e+$/, "") : w;
}

export class Master {
  constructor(data) {
    data = data || {};
    this.data = data;
    this.person = data.person || {};
    this.experience = {}; this.bullets = {}; this.projects = {}; this.education = {}; this.publications = {}; this.certifications = {}; this.skills = {};
    for (const e of data.experience || []) { this.experience[e.id] = e; for (const b of e.bullets || []) this.bullets[b.id] = [e, b]; }
    for (const p of data.projects || []) this.projects[p.id] = p;
    for (const e of data.education || []) this.education[e.id] = e;
    for (const p of data.publications || []) this.publications[p.id] = p;
    for (const c of data.certifications || []) this.certifications[c.id] = c;
    for (const s of data.skills || []) for (const n of [s.name, ...(s.aliases || [])]) this.skills[norm(n)] = s;
    const all = [...strings(data)].join(" ");
    this.stems = new Set();
    for (const w of words(all)) for (const p of [w, ...parts(w)]) this.stems.add(stem(p));
    this.numbers = new Set(numbers(all));
  }
}

// ---------------------------------------------------------------- word checks
const TECH_IF_CAPITAL = new Set("go rust swift ruby dart julia react angular spring express spark hive pig storm beam helm windows oracle snowflake tableau excel unity unreal blender raspberry torch lambda sage bedrock vertex gemini claude cursor copilot llama falcon mistral whisper moonshine chroma elastic prometheus apache node next nest tailwind bootstrap confluence slack notion linear agile scrum lean gazebo isaac jetson cypress jest mocha postman swagger flask kafka".split(" "));
const TECH_ALWAYS = new Set("python java docker linux unix kubernetes terraform django pandas numpy pytest airflow azure jenkins ansible git verilog android kotlin flutter selenium arduino redis mongo perl scala simulink junit ros mujoco".split(" "));
const EXTRA_ENGLISH = "app apps online email website startup startups workflow workflows codebase frontend backend dataset datasets onboarding realtime prototype prototypes internet smartphone login offline upload uploads download downloads".split(" ");
let ENGLISH = new Set(EXTRA_ENGLISH), englishLoaded = false;
export function setEnglish(list) { ENGLISH = new Set([...list.map((w) => w.toLowerCase()), ...EXTRA_ENGLISH]); englishLoaded = true; }
export const hasEnglish = () => englishLoaded;

export function isOrdinaryWord(word) {
  const lower = word.toLowerCase();
  if (TECH_ALWAYS.has(lower) || (TECH_IF_CAPITAL.has(lower) && /^[A-Z]/.test(word))) return false;
  if (!englishLoaded) return true;
  const s = stem(lower);
  const roots = [lower, s, s + "e", lower.replace(/s+$/, ""), lower.endsWith("ed") ? lower.slice(0, -2) : lower, lower.endsWith("ing") ? lower.slice(0, -3) : lower];
  return roots.some((r) => ENGLISH.has(r));
}

function checkWording(text, allowed, master, where, problems, newWords) {
  for (const n of numbers(text)) if (!allowed.has(n)) problems.push(`${where}: the number ${n} is not in the master CV line it comes from`);
  for (const w of words(text)) {
    if (master.stems.has(stem(w))) continue;
    for (const piece of parts(w).length ? parts(w) : [w]) {
      if (master.stems.has(stem(piece))) continue;
      if (isOrdinaryWord(piece)) (newWords[where] ||= []).push(piece);
      else problems.push(`${where}: '${piece}' is not in the master CV. Add the fact to the master CV first, or remove the word`);
    }
  }
}

const asPick = (p) => (typeof p === "string" ? { id: p } : p || {});

export function check(master, tailored) {
  const problems = [], newWords = {}, reminders = [];
  const allowStudy = !!tailored.allow_study_first;
  const confidenceOk = (item, where) => {
    const level = item.confidence || "ready";
    if (level === "needs-input") problems.push(`${where}: this line is waiting for facts from you (${item.question || "see the master CV"})`);
    else if (level === "study-first" && !allowStudy) problems.push(`${where}: marked study-first. Study it, then change it to 'ready' in the master CV`);
    else if (level === "study-first") reminders.push(`${where} is marked study-first. Be ready for: ${item.prepare || "detailed questions"}`);
  };
  const summary = String(tailored.summary || "").trim();
  if (summary) checkWording(summary, master.numbers, master, "summary", problems, newWords);
  for (const entry of tailored.experience || []) {
    if (!master.experience[entry.id]) { problems.push(`experience '${entry.id}' is not in the master CV`); continue; }
    for (const raw of entry.bullets || []) {
      const pick = asPick(raw), found = master.bullets[pick.id];
      if (!found || found[0].id !== entry.id) { problems.push(`line '${pick.id}' is not under '${entry.id}' in the master CV`); continue; }
      const b = found[1];
      confidenceOk(b, pick.id);
      if (pick.text) checkWording(pick.text, new Set(numbers(`${b.text} ${b.label || ""}`)), master, pick.id, problems, newWords);
    }
  }
  for (const raw of tailored.projects || []) {
    const pick = asPick(raw), p = master.projects[pick.id];
    if (!p) { problems.push(`project '${pick.id}' is not in the master CV`); continue; }
    confidenceOk(p, pick.id);
    if (pick.text) checkWording(pick.text, new Set(numbers(p.text)), master, pick.id, problems, newWords);
  }
  const notByHand = [];
  for (const g of tailored.skills || []) for (const item of g.items || []) {
    const s = master.skills[norm(item)];
    if (!s) problems.push(`skill '${item}' is not in the master CV skills list`);
    else if (s.level !== "used") notByHand.push(`${item} (${s.level})`);
  }
  if (notByHand.length) reminders.push("Listed skills you have not yet used by hand in a project: " + notByHand.join(", "));
  for (const [key, known] of [["publications", master.publications], ["certifications", master.certifications]])
    for (const ref of tailored[key] || []) if (!known[ref]) problems.push(`${key.slice(0, -1)} '${ref}' is not in the master CV`);
  for (const s of tailored.sections || []) if (!SECTIONS.includes(s)) problems.push(`unknown section '${s}'. Use: ${SECTIONS.join(", ")}`);
  return { problems, newWords, reminders };
}

// ---------------------------------------------------------------- HTML
const CSS = `
@page { size: A4; margin: 10mm 12mm 9mm 12mm; }
* { box-sizing: border-box; }
html { font-size: __SIZE__pt; background: #fff; }
body { margin: 0; color: #111; font-family: "Helvetica Neue", Helvetica, Arial, sans-serif; line-height: 1.3; }
.page { width: 186mm; }
a { color: inherit; text-decoration: none; }
header { display: flex; justify-content: space-between; align-items: flex-end; gap: 1rem; }
.name { font-size: 2.15rem; font-weight: 700; letter-spacing: .01em; line-height: 1.05; }
.contact { text-align: right; font-size: .95rem; line-height: 1.4; }
h2 { font-size: 1.02rem; font-weight: 700; text-transform: uppercase; letter-spacing: .09em; margin: .66rem 0 .3rem; padding-bottom: .1rem; border-bottom: .7pt solid #111; }
p { margin: 0; }
.entry { margin-bottom: .38rem; break-inside: avoid; }
.row { display: flex; justify-content: space-between; gap: 1rem; }
.row .r { white-space: nowrap; }
.row.sub { font-style: italic; }
ul { margin: .14rem 0 0; padding-left: 1.05rem; }
li { margin-bottom: .1rem; }
.tag { font-style: italic; }
.small { font-size: .93rem; }
.skills p { margin-bottom: .08rem; }
.flag { font-size: .85rem; font-weight: 700; color: #a15c00; }
.note { font-size: .88rem; color: #555; margin: .05rem 0 .15rem; }
@media screen { body { padding: 10mm 12mm; } }
`;
export const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const t = (s) => esc(String(s ?? "").trim()).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
const safeUrl = (u) => (/^(https?:|mailto:)/i.test(String(u || "")) ? String(u) : "#");
const link = (url, shown) => `<a href="${esc(safeUrl(url))}">${t(shown)}</a>`;
function reviewNotes(item) {
  let out = "";
  if (item.confidence && item.confidence !== "ready") out += ` <span class="flag">[${esc(item.confidence)}]</span>`;
  for (const [k, label] of [["question", "Needs from you"], ["check", "Please check"], ["prepare", "Be ready for"]]) if (item[k]) out += `<div class="note"><b>${label}:</b> ${t(item[k])}</div>`;
  return out;
}

export function renderBody(master, tailored, review = false) {
  const person = master.person, out = [];
  const one = [person.phone ? t(person.phone) : "", person.email ? link(`mailto:${person.email}`, person.email) : "", person.city ? t(person.city) : ""].filter(Boolean);
  const two = (person.links || []).map((l) => link(l.url, l.show || l.url));
  out.push(`<header><div class="name">${t(person.name)}</div><div class="contact">${one.join(" &nbsp;·&nbsp; ")}<br>${two.join(" &nbsp;·&nbsp; ")}</div></header>`);
  const section = (title, body) => { if (body) out.push(`<h2>${title}</h2>${body}`); };
  for (const name of tailored.sections || SECTIONS) {
    if (name === "summary") section("Summary", tailored.summary ? `<p>${t(tailored.summary)}</p>` : "");
    else if (name === "experience") {
      section("Experience", (tailored.experience || []).filter((e) => master.experience[e.id]).map((entry) => {
        const job = master.experience[entry.id];
        const items = (entry.bullets || []).map(asPick).filter((p) => master.bullets[p.id]).map((p) => {
          const b = master.bullets[p.id][1];
          return `<li>${b.label ? `<b>${t(b.label)}:</b> ` : ""}${t(p.text || b.text)}${review ? reviewNotes(b) : ""}</li>`;
        });
        return `<div class="entry"><div class="row"><b>${t(job.company)}</b><span class="r">${t(job.location)}</span></div><div class="row sub"><span>${t(job.title)}</span><span class="r">${t(job.dates)}</span></div>${review ? reviewNotes(job) : ""}<ul>${items.join("")}</ul></div>`;
      }).join(""));
    } else if (name === "projects") {
      section("Projects", (tailored.projects || []).map(asPick).filter((p) => master.projects[p.id]).map((pick) => {
        const p = master.projects[pick.id];
        const links = (p.links || []).map((l) => link(l.url, l.label)).join(" · ");
        const tech = p.tech ? ` <span class="tag">Tech: ${t(p.tech)}.</span>` : "";
        return `<div class="entry"><div class="row"><span><b>${t(p.name)}</b>, <span class="tag">${t(p.tagline)}</span></span><span class="r small">${links}</span></div><p>${t(pick.text || p.text)}${tech}</p>${review ? reviewNotes(p) : ""}</div>`;
      }).join(""));
    } else if (name === "skills") {
      const rows = (tailored.skills || []).filter((g) => g.items?.length).map((g) => `<p><b>${t(g.group)}:</b> ${t(g.items.join(", "))}</p>`);
      section("Skills", rows.length ? `<div class="skills">${rows.join("")}</div>` : "");
    } else if (name === "education") {
      const opt = tailored.education || {};
      section("Education", Object.values(master.education).map((s) => {
        const courses = s.courses && opt.show_courses !== false ? `<p class="small"><b>Courses:</b> ${t(s.courses)}</p>` : "";
        return `<div class="entry"><div class="row"><b>${t(s.school)}</b><span class="r">${t(s.location)}</span></div><div class="row sub"><span>${t(s.degree)}</span><span class="r">${t(s.dates)}</span></div>${courses}</div>`;
      }).join(""));
    } else if (name === "publications") {
      section("Publication", (tailored.publications || []).filter((r) => master.publications[r]).map((r) => {
        const p = master.publications[r];
        return `<div class="entry"><b>${t(p.title)}.</b> ${t(p.venue)}, ${t(p.date)}.${p.link ? ` ${link(p.link.url, p.link.label)}.` : ""}</div>`;
      }).join(""));
    } else if (name === "certifications") {
      const items = (tailored.certifications || []).filter((r) => master.certifications[r]).map((r) => { const c = master.certifications[r], text = `${c.name} (${c.by})`; return c.url ? link(c.url, text) : t(text); });
      section("Certificates", items.length ? `<p>${items.join(" &nbsp;·&nbsp; ")}</p>` : "");
    }
  }
  return `<div class="page">${out.join("")}</div>`;
}

export function render(master, tailored, scale = 1, review = false) {
  let css = CSS.replace("__SIZE__", (BASE_PT * scale).toFixed(2));
  if (review) css += ".entry { break-inside: auto; }";
  const title = `${master.person.name || "Resume"} - Resume`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${renderBody(master, tailored, review)}</body></html>`;
}

export function plainText(pageHtml) {
  let s = pageHtml.replace(/<(script|style|title)[^>]*>[\s\S]*?<\/\1>/gi, "").replace(/<h2>/gi, "\n\n").replace(/<\/(h2|div|p|li|header)>|<br>/gi, "\n").replace(/<li>/gi, "- ").replace(/<[^>]+>/g, " ");
  s = s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/ /g, " ");
  return s.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n\s*\n\s*\n+/g, "\n\n").trim() + "\n";
}

export function coverage(keywords, resumeText, master) {
  const text = norm(resumeText), stems = new Set();
  for (const w of words(resumeText)) for (const p of [w, ...parts(w)]) stems.add(stem(p));
  const present = [], missing = [];
  for (const kw of keywords || []) {
    const names = new Set([norm(kw)]);
    const s = master.skills[norm(kw)];
    if (s) { names.add(norm(s.name)); for (const a of s.aliases || []) names.add(norm(a)); }
    const exact = [...names].some((n) => hasPhrase(text, n));
    const ws = words(String(kw));
    const roots = ws.length ? ws.every((w) => stems.has(stem(w))) : false;
    (exact || roots ? present : missing).push(kw);
  }
  return { present, missing };
}

export function checkReport(tailored, master) {
  const { problems, newWords, reminders } = check(master, tailored);
  const report = { ok: !problems.length, problems, new_words: Object.fromEntries(Object.entries(newWords).map(([k, v]) => [k, [...new Set(v)]])), reminders };
  if (!problems.length) Object.assign(report, coverage(tailored.job?.keywords, plainText(render(master, tailored)), master));
  return report;
}

// Choose a text size that fills one page. measure(html) must return the .page height in mm (or null).
export async function fit(master, tailored, measure) {
  const fillAt = async (scale) => { const h = await measure(render(master, tailored, scale)); return h == null ? null : h / PAGE_MM; };
  let scale = 1, fill = await fillAt(1);
  if (fill == null) return { scale: 1, fill: null };
  const step = fill > 0.99 ? -0.02 : 0.02;
  while ((fill > 0.99 && scale > MIN_SCALE) || (step > 0 && fill < 0.93 && scale < MAX_SCALE)) {
    const cand = Math.round((scale + step) * 100) / 100, cf = await fillAt(cand);
    if (cf == null || (step > 0 && cf > 0.99)) break;
    scale = cand; fill = cf;
  }
  return { scale, fill };
}

export function masterView(master) {
  const d = master.data, keep = ["id", "label", "text", "confidence", "question", "prepare", "check", "tags"];
  const groups = {};
  for (const s of d.skills || []) (groups[s.group || "Other"] ||= []).push({ name: s.name, level: s.level || "used" });
  const pickKeys = (o, ks) => Object.fromEntries(ks.map((k) => [k, o[k] ?? null]));
  return {
    person: master.person, summaries: d.summaries || {},
    experience: (d.experience || []).map((e) => ({ id: e.id, company: e.company, title: e.title, dates: e.dates, bullets: (e.bullets || []).map((b) => pickKeys(b, keep)) })),
    projects: (d.projects || []).map((p) => pickKeys(p, ["id", "name", "tagline", "text", "confidence", "tech"])),
    skills: Object.entries(groups).map(([group, items]) => ({ group, items })),
    publications: (d.publications || []).map((p) => ({ id: p.id, title: p.title })),
    certifications: (d.certifications || []).map((c) => ({ id: c.id, name: c.name, by: c.by })),
    sections: SECTIONS,
  };
}

export const appFolderName = (r) => `${String(r.number).padStart(3, "0")}-${slugify(r.company, 24)}-${slugify(r.title, 36)}`;

export function jobMarkdown(r) {
  return [`# ${r.title || ""} at ${r.company || ""}`, "", `- Job number: ${r.number}`, `- Link: ${r.url || ""}`, `- Place: ${r.location || r.place_note || "not stated"}`, `- Experience asked: ${r.years_label || "not stated"}`, `- Pay: ${r.pay_label || "not printed"}`, `- Posted: ${r.posted || "unknown"}`, "", "## Posting", "", r.description || "(no text saved)", ""].join("\n");
}

// A starting tailored resume with every 'ready' line (same as `jobkit start`).
export function startTailored(master, r) {
  const d = master.data, groups = {};
  for (const s of d.skills || []) (groups[s.group] ||= []).push(s.name);
  return {
    job: { number: r.number, company: r.company || "", title: r.title || "", url: r.url || "", keywords: [] },
    summary: "", sections: [...SECTIONS],
    experience: (d.experience || []).map((e) => ({ id: e.id, bullets: (e.bullets || []).filter((b) => (b.confidence || "ready") === "ready").map((b) => ({ id: b.id })) })),
    projects: (d.projects || []).filter((p) => (p.confidence || "ready") === "ready").map((p) => ({ id: p.id })),
    skills: Object.entries(groups).map(([group, items]) => ({ group, items })),
    education: { show_courses: true },
    publications: Object.keys(master.publications), certifications: Object.keys(master.certifications),
  };
}

// The whole master CV with flags and notes, for review.
export function masterReviewTailored(master) {
  const d = master.data, groups = {};
  for (const s of d.skills || []) (groups[s.group] ||= []).push(s.name + (s.level === "used" ? "" : ` (${s.level})`));
  return {
    summary: Object.entries(d.summaries || {}).map(([k, v]) => `[${k}] ${v}`).join(" / "), sections: SECTIONS,
    experience: (d.experience || []).map((e) => ({ id: e.id, bullets: (e.bullets || []).map((b) => b.id) })),
    projects: (d.projects || []).map((p) => p.id), skills: Object.entries(groups).map(([group, items]) => ({ group, items })),
    publications: Object.keys(master.publications), certifications: Object.keys(master.certifications),
  };
}
