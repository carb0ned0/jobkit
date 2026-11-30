// A library that grows by itself, in the direction you need. It looks at the skills your target jobs need
// and the stages you still have to learn, finds the places with too few resources ("gaps"), searches
// different sources each run for those places (and the AI's web search when it is on), and keeps the finds
// for you to review, each with a short "what it is about". What you keep or dismiss steers the next run.
import * as state from "../state.js";
import * as extra from "./sources-extra.js";
import * as intake from "./intake.js";
import * as features from "../ai/features.js";
import * as ai from "../ai/providers.js";
import * as memory from "../ai/memory.js";
import { cleanUrl } from "../core/trust.js";

export const ENOUGH = 2; // resources per skill stage before it no longer counts as a gap
export const finds = () => state.get("library_finds") || [];

// Skill × stage counts, for the skills you need (from the plan) and every skill that has resources.
//   resources: rows from learn.library; plan: learn.plan(ctx) (steps with skill and stage)
export function coverage(resources, plan, catalog) {
  const need = new Map();
  for (const st of plan?.steps || []) { const n = need.get(st.skill) || new Set(); n.add(st.stage); need.set(st.skill, n); }
  const count = {};
  for (const r of resources) { if (r.health?.status === "dead") continue; ((count[r.skill] ||= {})[r.stage] = (count[r.skill][r.stage] || 0) + 1); }
  const ids = [...new Set([...need.keys(), ...Object.keys(count)])].filter((id) => catalog[id]);
  const rows = ids.map((id) => ({ id, name: catalog[id].name, needed: need.has(id), stages: catalog[id].levels.map((l) => ({ level: l.level, name: l.name, n: count[id]?.[l.level] || 0, needed: !!need.get(id)?.has(l.level) })) }));
  rows.sort((a, b) => b.needed - a.needed || a.name.localeCompare(b.name));
  const gaps = rows.flatMap((r) => r.stages.filter((s) => s.needed && s.n < ENOUGH).map((s) => ({ skill: r.id, name: r.name, level: s.level, stage: s.name, n: s.n })));
  return { rows, gaps };
}

// One growth run over the biggest gaps. Returns {found, searched}.
export async function grow({ resources, plan, catalog, log = () => {}, limit = 3, task = null }) {
  const { gaps } = coverage(resources, plan, catalog);
  // fewest resources first; skip places searched in the last 3 days
  const recent = state.get("library_searched") || {};
  const pickList = gaps.filter((g) => !recent[`${g.skill}:${g.level}`] || Date.now() - recent[`${g.skill}:${g.level}`] > 3 * 86400000).sort((a, b) => a.n - b.n).slice(0, limit);
  if (!pickList.length) { log(gaps.length ? "Every gap was searched in the last 3 days. Try again later." : "No gaps: every stage you need has resources."); return { found: [], searched: [] }; }
  return searchPlaces(pickList, { resources, recent, log, task, catalog });
}

// Search each place ({skill, level, name, stage, n, format?}) in public sources and with the AI's web search,
// describe the finds, keep them for review, and remember what was searched (so the next run looks further).
async function searchPlaces(pickList, { resources, recent, log, task, catalog = null }) {
  const cat = catalog || (await import("../core/learn.js")).skillIndex();
  const pending = finds();
  const known = [...resources.map((r) => r.url), ...pending.map((f) => f.url)];
  const wants = intake.summary("_library", "resources");
  const found = [];
  for (const g of pickList) {
    const skill = cat[g.skill], stage = skill.levels.find((l) => l.level === g.level);
    const fmt = g.format ? FORMAT_WORDS[g.format] || g.format : "";
    const query = `${(skill.discover || skill.name).replace(/\(.*?\)/g, " ")} ${(stage?.topics || []).slice(0, 2).join(" ")} ${fmt}`.replace(/\s+/g, " ").trim();
    log(`${skill.name}, stage ${g.level} (${g.stage}): ${g.n} resources${fmt ? `, looking for ${fmt}` : ""}…`);
    const ex = await extra.run(query, [...known, ...found.map((f) => f.url)], log);
    for (const it of ex.items.slice(0, 6)) found.push({ ...it, skill: g.skill, skill_name: skill.name, level: g.level, about: it.signal || "", found: new Date().toISOString() });
    if (ai.status().mode === "ok" && ai.canSearch()) {
      try {
        const want = [wants, fmt ? `Prefer: ${fmt}.` : "", g.have?.length ? `The library already has these kinds for this stage: ${g.have.join(", ")}; find other kinds or better ones.` : ""].filter(Boolean).join("\n");
        const out = await features.findResources({ ...skill, name: `${skill.name} (stage ${g.level}: ${stage?.goal || g.stage})` }, [...known, ...found.map((f) => f.url)], task, want);
        for (const it of (out.items || []).filter((x) => /^https?:\/\//.test(x.url || "")).slice(0, 5)) found.push({ title: it.title, url: it.url, kind: it.kind, cost: it.cost, by: it.by, source: "AI web search", sourceId: "ai", skill: g.skill, skill_name: skill.name, level: g.level, about: it.why || "", found: new Date().toISOString() });
      } catch (e) { log(`AI web search skipped: ${e.message.slice(0, 100)}`); }
    }
    const key = `${g.skill}:${g.level}`;
    recent[key] = Date.now();
    recent[`${key}:round`] = (recent[`${key}:round`] || 0) + 1;
  }
  // one short AI pass to say what each public find is about (when an AI is connected)
  const needAbout = found.filter((f) => f.sourceId !== "ai").slice(0, 15);
  if (needAbout.length && ai.status().mode === "ok") {
    try {
      const out = await features.describeFinds(needAbout.map((f) => ({ title: f.title, url: f.url, skill: f.skill_name, signal: f.about })));
      (out.items || []).forEach((x, i) => { if (needAbout[i] && x?.about) Object.assign(needAbout[i], { about: x.about, kind: x.kind || needAbout[i].kind, level: Number.isFinite(Number(x.level)) ? Number(x.level) : needAbout[i].level, useful: x.useful !== false }); });
    } catch (e) { log(`Short descriptions skipped: ${e.message.slice(0, 100)}`); }
  }
  // no duplicates: not twice in the finds, not something the library has (same address, or same title for the same skill)
  const libTitles = new Set(resources.map((r) => `${r.skill}|${normTitle(r.title)}`));
  const seen = new Set([...pending.map((f) => cleanUrl(f.url)), ...resources.map((r) => cleanUrl(r.url))]);
  const fresh = found.filter((f) => f.useful !== false && !libTitles.has(`${f.skill}|${normTitle(f.title)}`) && !seen.has(cleanUrl(f.url)) && seen.add(cleanUrl(f.url)));
  await state.set("library_finds", [...fresh, ...pending].slice(0, 200));
  await state.set("library_searched", recent);
  await memory.add("library", { did: `grew the library for ${pickList.map((g) => `${g.name} stage ${g.level}${g.format ? ` (${g.format})` : ""}`).join(", ")}`, facts: `${fresh.length} new finds from ${[...new Set(fresh.map((f) => f.source))].join(", ") || "no source"}` });
  return { found: fresh, searched: pickList };
}

// ------------------------------------------------------------ resources for the skills you need
export const FORMATS = ["course", "practice", "docs", "video", "book", "project"];
const FORMAT_WORDS = { course: "free course", practice: "practice exercises", docs: "official documentation", video: "video lessons", book: "free book", project: "hands-on project tutorial" };
export const normTitle = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Where to search for these skills. skills: [{id, from, to}] (stages from..to are needed).
// Each place: gaps first (fewest resources); a place with enough resources asks for a format it lacks,
// a different one each run. Places searched in the last day are skipped. Pure, so it can be tested.
export function skillPlaces(resources, skills, catalog, recent = {}, now = Date.now()) {
  const out = [];
  for (const sk of skills) {
    const c = catalog[sk.id];
    if (!c) continue;
    for (const l of c.levels) {
      if (l.level < (sk.from ?? 0) || l.level > (sk.to ?? 4)) continue;
      const here = resources.filter((r) => r.skill === sk.id && r.stage === l.level && r.health?.status !== "dead");
      const have = [...new Set(here.map((r) => r.kind).filter(Boolean))];
      const key = `${sk.id}:${l.level}`, round = recent[`${key}:round`] || 0;
      if (recent[key] && now - recent[key] < 86400000) continue;
      const missing = FORMATS.filter((f) => !have.includes(f));
      const format = here.length < ENOUGH ? "" : missing.length ? missing[round % missing.length] : FORMATS[round % FORMATS.length];
      out.push({ skill: sk.id, name: c.name, level: l.level, stage: l.name, n: here.length, have, format });
    }
  }
  return out.sort((a, b) => a.n - b.n || a.level - b.level);
}

// "Find resources for these skills" (from Skills you need), or "more like this" for one place.
export async function growSkills({ resources, skills, catalog, log = () => {}, limit = 4, task = null, places = null }) {
  const recent = state.get("library_searched") || {};
  const pickList = (places || skillPlaces(resources, skills, catalog, recent)).slice(0, limit);
  if (!pickList.length) { log("Every stage of these skills was searched in the last day. Try again tomorrow."); return { found: [], searched: [] }; }
  return searchPlaces(pickList, { resources, recent, log, task, catalog });
}

// Possible duplicates in the library: different resources (different ids) with nearly the same address
// (http/www/trailing slash) or the same title for the same skill. One resource used by two skills is not one.
export function duplicates(resources) {
  const by = new Map();
  for (const r of resources) for (const k of [`u:${cleanUrl(r.url).toLowerCase()}`, `t:${r.skill}|${normTitle(r.title)}`]) { if (!by.has(k)) by.set(k, new Map()); by.get(k).set(r.id || r.url, r); }
  const groups = [], used = new Set();
  for (const m of by.values()) {
    const list = [...m.values()];
    if (list.length < 2 || list.every((r) => used.has(r.id || r.url))) continue;
    list.forEach((r) => used.add(r.id || r.url)); groups.push(list);
  }
  return groups;
}

// Is the link still working? Uses the reader (Wikipedia, GitHub, JobKit on your computer, or the page).
export async function checkLink(url) {
  try { const { read } = await import("./read-source.js"); const r = await read(url); return r?.text ? "ok" : /404|410|not found/i.test(r?.error || "") ? "dead" : "unknown"; }
  catch (e) { return /404|410/.test(e.message) ? "dead" : "unknown"; }
}

export async function keep(f) {
  await state.set("library_finds", finds().filter((x) => x.url !== f.url));
  if (f.sourceId && extra.EXTRA[f.sourceId]) await extra.kept(f.sourceId);
  await memory.add("library", { did: `kept "${f.title}"`, worked: `${f.source} for ${f.skill_name}` });
}
export async function dismiss(f) {
  await state.set("library_finds", finds().filter((x) => x.url !== f.url));
  if (f.sourceId && extra.EXTRA[f.sourceId]) await extra.dismissed(f.sourceId);
  await memory.add("library", { did: `dismissed "${f.title}"`, didnt: `${f.source} for ${f.skill_name}` });
}
