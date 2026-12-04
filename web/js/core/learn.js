// Learning paths: what to learn for the jobs you want, in what order, with the best resources.
// A port of jobkit/learn.py. All functions take a context:
//   ctx = { u (learning data), master (master CV data), snaps (market snapshots), health, github, discover, taxonomy }
// Functions that change data change ctx.u; the caller saves it.
import { norm, todayIso, JobKitError } from "./common.js";
import { sha1Hex } from "./store.js";
import { CATALOG, roleById, roleDetail, needFromLive, skillDemand, demand } from "./market.js";
import { cleanUrl, repoOf, score as trustScore } from "./trust.js";

export const STAGES = ["Start from zero", "Foundations", "Build things", "Job-ready", "Advanced"];
export const TARGET_DONE = { required: 4, preferred: 3 };
const CV_DONE = { used: 3, "ai-built": 2, course: 2 };
export const DEFAULTS = { targets: [], hours_per_week: 10, levels: {}, progress: {}, proofs: {}, custom: [], hidden: [], dismissed: [], countries: ["GB", "DE", "CA"], reports: [], courses: {}, log: [], analysis: {}, custom_skills: [], tests: {}, days_per_week: 5, plan_mode: "balanced", intake: {}, builder: {} };
export const KINDS = ["course", "book", "docs", "video", "practice", "article", "project", "paper", "tool"];
export const COSTS = ["free", "free-audit", "freemium", "paid"];
export const TRUSTS = ["official", "university", "expert", "platform", "community", "unknown"];
export const INDEED_COUNTRIES = { AU: "Australia", CA: "Canada", DE: "Germany", FR: "France", GB: "United Kingdom", US: "United States" };

export const rid = (url) => sha1Hex(cleanUrl(url)).slice(0, 10);
const clone = (x) => JSON.parse(JSON.stringify(x));

export function normalizeUser(data) {
  data = data || {};
  const out = {};
  for (const [k, v] of Object.entries(DEFAULTS)) out[k] = data[k] != null ? data[k] : clone(v);
  if (!out.targets.length) out.targets = ["ai-engineer"];
  return out;
}

let catalogCache = null, catalogSrc = null;
export function catalog() {
  if (catalogSrc === CATALOG.skills && catalogCache) return catalogCache;
  catalogSrc = CATALOG.skills;
  catalogCache = clone(CATALOG.skills).map((s) => {
    for (const st of s.levels || []) {
      st.name = STAGES[st.level] ?? `Stage ${st.level}`;
      for (const r of st.resources || []) Object.assign(r, { id: rid(r.url), skill: s.id, level: st.level, source: "catalog" });
    }
    return s;
  });
  return catalogCache;
}
export const skillIndex = () => Object.fromEntries(catalog().map((s) => [s.id, s]));
export const maxDone = (s) => Math.max(...s.levels.map((l) => l.level)) + 1;

export function cvLevels(master) {
  const mine = (master?.skills || []).map((s) => [new Set([s.name || "", ...(s.aliases || [])].filter(Boolean).map(norm)), CV_DONE[s.level || "used"] ?? 2]);
  const levels = {};
  for (const sk of CATALOG.skills) {
    const names = new Set([norm(sk.name), ...(sk.detect || []).map(norm)]);
    let best = 0;
    for (const [keys, lv] of mine) if ([...keys].some((k) => names.has(k))) best = Math.max(best, lv);
    if (best) levels[sk.id] = best;
  }
  return levels;
}
export function myLevels(ctx) {
  const levels = cvLevels(ctx.master);
  for (const [s, v] of Object.entries(ctx.u.levels || {})) levels[s] = Number(v);
  return levels;
}

export function roleNeeds(roleId, ctx) {
  const role = roleById()[roleId];
  if (!role) return {};
  const detail = roleDetail(roleId, ctx.snaps || []) || {};
  const enough = (detail.count || 0) >= 15;
  const needs = {};
  for (const s of role.required || []) needs[s] = { need: "required", curated: "required" };
  for (const s of role.preferred || []) needs[s] ||= { need: "preferred", curated: "preferred" };
  for (const [s, st] of Object.entries(detail.skills || {})) {
    const e = (needs[s] ||= { need: null, curated: null });
    const live = enough ? needFromLive(st) : null;
    Object.assign(e, { live, req_pct: st.req_pct, pref_pct: st.pref_pct, any_pct: st.any_pct });
    if (live === "required") e.need = "required"; else if (live === "preferred" && !e.need) e.need = "preferred";
  }
  // Skills you confirmed after the AI skill analysis win over the hand-made list and the live numbers.
  for (const o of ctx.u?.analysis?.[roleId]?.skills || []) if (o.use !== false && o.skill) needs[o.skill] = { ...(needs[o.skill] || {}), need: o.need === "preferred" ? "preferred" : "required", curated: needs[o.skill]?.curated ?? null, ai: true, level_needed: o.level || null };
  return Object.fromEntries(Object.entries(needs).filter(([, e]) => e.need));
}

export function readiness(roleId, ctx, levels = myLevels(ctx), index = skillIndex()) {
  let total = 0, got = 0;
  for (const [s, e] of Object.entries(roleNeeds(roleId, ctx))) {
    if (!index[s]) continue;
    const target = Math.min(TARGET_DONE[e.need], maxDone(index[s])), w = e.need === "required" ? 2 : 1;
    total += w; got += (w * Math.min(levels[s] || 0, target)) / target;
  }
  return total ? Math.round((100 * got) / total) : 0;
}

function annotate(items, ctx) {
  const out = [];
  for (const raw of items) {
    const r = { ...raw };
    r.id ||= rid(r.url);
    if ((ctx.u.hidden || []).includes(r.id)) continue;
    const pr = (ctx.u.progress || {})[r.id] || {};
    const h = (ctx.health || {})[r.url] || null;
    let g = (ctx.github || {})[repoOf(r.url) || ""] || null;
    if (g?.missing) g = null;
    Object.assign(r, { progress: pr.status || null, rating: pr.rating || null, note: pr.note || r.note || null, health: h, github: g });
    r.score = trustScore(r, h, g, pr.rating);
    out.push(r);
  }
  return out.sort((a, b) => b.score - a.score);
}
export function stageResources(skill, stage, ctx) {
  const items = skill.levels.filter((l) => l.level === stage).flatMap((l) => l.resources || []);
  for (const c of ctx.u.custom || []) if (c.skill === skill.id && Number(c.level || 0) === stage) items.push({ ...c, source: "yours" });
  return annotate(items, ctx);
}
export const allUrls = (ctx) => [...catalog().flatMap((s) => s.levels.flatMap((l) => (l.resources || []).map((r) => r.url))), ...(ctx.u.custom || []).map((c) => c.url).filter(Boolean)];
const slim = (r) => Object.fromEntries(["id", "title", "url", "by", "kind", "cost", "trust", "hours", "progress", "health", "source", "note", "why"].map((k) => [k, r[k] ?? null]));

const addWeeks = (d, w) => new Date(d.getTime() + w * 7 * 86400000).toISOString().slice(0, 10);

export function plan(ctx) {
  const index = skillIndex(), roles = roleById(), levels = myLevels(ctx);
  const perWeek = Math.max(1, Number(ctx.u.hours_per_week) || 10);
  const wanted = {};
  for (const roleId of ctx.u.targets) {
    if (!roles[roleId]) continue;
    for (const [s, e] of Object.entries(roleNeeds(roleId, ctx))) {
      if (!index[s]) continue;
      const target = Math.min(TARGET_DONE[e.need], maxDone(index[s]));
      const weight = (e.need === "required" ? 2 : 1) * (1 + (e.any_pct || 40) / 100);
      const w = (wanted[s] ||= { target: 0, priority: 0, roles: [], need: e.need, for: [] });
      w.target = Math.max(w.target, target); w.priority = Math.max(w.priority, weight);
      if (!w.roles.includes(roleId)) w.roles.push(roleId);
      if (e.need === "required") w.need = "required";
    }
  }
  const stack = Object.keys(wanted);
  while (stack.length) {
    const s = stack.pop();
    for (const pre of index[s].needs || []) {
      if (!index[pre]) continue;
      const target = Math.min(3, maxDone(index[pre])), w = wanted[pre];
      if (!w) { wanted[pre] = { target, priority: wanted[s].priority + 0.05, roles: [], need: "foundation", for: [s] }; stack.push(pre); }
      else { w.target = Math.max(w.target, target); w.priority = Math.max(w.priority, wanted[s].priority + 0.05); if (!w.for.includes(s)) w.for.push(s); }
    }
  }
  const remaining = new Set(Object.keys(wanted).filter((s) => (levels[s] || 0) < wanted[s].target));
  const order = [];
  while (remaining.size) {
    let ready = [...remaining].filter((s) => !(index[s].needs || []).some((p) => remaining.has(p)));
    if (!ready.length) ready = [...remaining];
    const pick = ready.reduce((a, b) => (wanted[b].priority > wanted[a].priority ? b : a));
    order.push(pick); remaining.delete(pick);
  }
  const steps = [], start = new Date();
  let week = 0;
  for (const s of order) {
    const skill = index[s], w = wanted[s], done = levels[s] || 0;
    for (const st of [...skill.levels].sort((a, b) => a.level - b.level)) {
      if (st.level < done || st.level >= w.target) continue;
      const hours = Number(st.hours || 10), begin = week;
      week += hours / perWeek;
      steps.push({ skill: s, name: skill.name, area: skill.area, stage: st.level, stage_name: st.name, goal: st.goal, proof: st.proof || null, hours, need: w.need, roles: w.roles.map((r) => roles[r].name), for: w.for.filter((f) => index[f]).map((f) => index[f].name), start: addWeeks(start, begin), end: addWeeks(start, week), resources: stageResources(skill, st.level, ctx).slice(0, 2).map(slim) });
    }
  }
  const ready = Object.entries(wanted).filter(([s, w]) => (levels[s] || 0) >= w.target).map(([s, w]) => ({ skill: s, name: index[s].name, level: levels[s] || 0, target: w.target }));
  return { targets: ctx.u.targets.filter((r) => roles[r]).map((r) => ({ id: r, name: roles[r].name, readiness: readiness(r, ctx, levels, index) })), hours_per_week: perWeek, steps, weeks: Math.round(week * 10) / 10, total_hours: Math.round(steps.reduce((a, s) => a + s.hours, 0)), finish: steps.length ? addWeeks(start, week) : null, ready };
}

export function skillsOverview(ctx) {
  const levels = myLevels(ctx), index = skillIndex(), need = {}, dem = {};
  for (const roleId of ctx.u.targets) for (const [s, e] of Object.entries(roleNeeds(roleId, ctx))) { if (need[s] !== "required") need[s] = e.need; dem[s] = Math.max(dem[s] || 0, e.any_pct || 0); }
  const rows = Object.values(index).map((s) => {
    const ids = s.levels.flatMap((l) => (l.resources || []).map((r) => r.id));
    const done = ids.filter((i) => ctx.u.progress?.[i]?.status === "done").length;
    return { id: s.id, name: s.name, area: s.area, why: s.why, level: levels[s.id] || 0, max: maxDone(s), need: need[s.id] || null, demand: dem[s.id] ?? null, done, total: ids.length, course: !!ctx.u.courses?.[s.id] };
  });
  return { skills: rows, targets: ctx.u.targets };
}

export function skillPage(skillId, ctx) {
  const index = skillIndex(), skill = index[skillId];
  if (!skill) throw new JobKitError("There is no skill with that name in the catalog.");
  const levels = myLevels(ctx), dismissed = new Set((ctx.u.dismissed || []).map(cleanUrl)), proofs = ctx.u.proofs?.[skillId] || {};
  const stages = [...skill.levels].sort((a, b) => a.level - b.level).map((l) => ({ level: l.level, name: l.name, goal: l.goal, topics: l.topics || [], proof: l.proof, hours: l.hours, proof_state: proofs[String(l.level)] || null, resources: stageResources(skill, l.level, ctx) }));
  const found = ctx.discover?.[skillId] || {};
  const items = (found.items || []).filter((i) => !dismissed.has(cleanUrl(i.url)));
  return {
    skill: { id: skill.id, name: skill.name, area: skill.area, why: skill.why, detect: skill.detect }, level: levels[skillId] || 0, cv_level: cvLevels(ctx.master)[skillId] || 0, max: maxDone(skill), stages,
    frontier: items.filter((i) => i.source === "OpenAlex").slice(0, 6), candidates: items.filter((i) => i.source !== "OpenAlex").slice(0, 16),
    discovered: found.when || null, discover_errors: found.errors || [], demand: skillDemand(skillId, ctx.snaps || []),
    needs: (skill.needs || []).filter((p) => index[p]).map((p) => ({ id: p, name: index[p].name, level: levels[p] || 0 })),
    unlocks: Object.values(index).filter((s) => (s.needs || []).includes(skillId)).map((s) => ({ id: s.id, name: s.name })),
    kinds: KINDS, costs: COSTS, course: ctx.u.courses?.[skillId] || null,
  };
}

export function library(ctx) {
  const rows = [];
  for (const s of catalog()) for (const l of s.levels) for (const r of stageResources(s, l.level, ctx)) rows.push({ ...slim(r), skill: s.id, skill_name: s.name, stage: l.level, stage_name: l.name, score: r.score, rating: r.rating, github: r.github });
  const counts = {};
  for (const r of rows) { const st = r.health?.status || "unchecked"; counts[st] = (counts[st] || 0) + 1; }
  return { resources: rows, health: counts, checked: rows.reduce((m, r) => (r.health?.checked > m ? r.health.checked : m), "") };
}

export function rolePage(roleId, ctx) {
  const detail = roleDetail(roleId, ctx.snaps || []);
  if (!detail) throw new JobKitError("There is no job kind with that name.");
  const levels = myLevels(ctx), index = skillIndex(), rows = [];
  for (const [s, e] of Object.entries(roleNeeds(roleId, ctx))) {
    if (!index[s]) continue;
    const target = Math.min(TARGET_DONE[e.need], maxDone(index[s]));
    rows.push({ id: s, name: index[s].name, area: index[s].area, ...e, level: levels[s] || 0, target, gap: Math.max(0, target - (levels[s] || 0)) });
  }
  rows.sort((a, b) => (a.need !== "required") - (b.need !== "required") || (b.any_pct || 0) - (a.any_pct || 0));
  const tax = ctx.taxonomy || {};
  return { ...detail, needs: rows, is_target: ctx.u.targets.includes(roleId), readiness: readiness(roleId, ctx, levels, index), esco: tax.esco?.roles?.[roleId] || null, onet: tax.onet?.roles?.[roleId] || null, onet_version: tax.onet?.version || null };
}

export function marketPage(ctx) {
  const reports = [...(CATALOG.reports || []), ...(ctx.u.reports || [])].map((r) => ({ ...r }));
  const now = new Date();
  for (const r of reports) { const s = String(r.date || ""); const y = parseInt(s.slice(0, 4), 10), m = parseInt(s.slice(5, 7) || "1", 10); r.age_months = Number.isFinite(y) ? (now.getFullYear() - y) * 12 + now.getMonth() + 1 - (m || 1) : null; }
  reports.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  const tax = ctx.taxonomy || {};
  return { demand: demand(ctx.snaps || []), reports, indeed: tax.indeed || null, targets: ctx.u.targets, countries: ctx.u.countries, taxonomy: { esco: tax.esco?.when || null, onet: tax.onet?.when || null, indeed: tax.indeed ? "weekly" : null }, roles: CATALOG.roles.map((r) => ({ id: r.id, name: r.name })) };
}

export function summary(ctx) {
  try { const p = plan(ctx); return { targets: p.targets, next: p.steps[0] || null, steps: p.steps.length, weeks: p.weeks }; } catch { return null; }
}

// ---------------------------------------------------------------- changes (on ctx.u)
export function setSettings(ctx, { targets, hours_per_week, countries } = {}) {
  const u = ctx.u;
  if (targets != null) {
    const bad = targets.filter((t) => !roleById()[t]);
    if (bad.length) throw new JobKitError(`Unknown job kind: ${bad.join(", ")}`);
    u.targets = [...new Set(targets)];
  }
  if (hours_per_week != null) { const h = Number(hours_per_week); if (!(h >= 1 && h <= 80)) throw new JobKitError("Hours per week must be between 1 and 80."); u.hours_per_week = h; }
  if (countries != null) u.countries = countries.map((c) => c.toUpperCase()).filter((c) => INDEED_COUNTRIES[c]);
  return u;
}
export function setLevel(ctx, skillId, level) {
  const s = skillIndex()[skillId];
  if (!s) throw new JobKitError("Unknown skill.");
  level = Number(level);
  if (!(level >= 0 && level <= maxDone(s))) throw new JobKitError("That level is out of range.");
  ctx.u.levels[skillId] = level;
}
export const clearLevel = (ctx, skillId) => { delete ctx.u.levels[skillId]; };

export function logHours(ctx, hours, what = "") {
  hours = Number(hours);
  if (!(hours > 0 && hours <= 24)) throw new JobKitError("Hours must be between 0 and 24.");
  ctx.u.log.push({ date: todayIso(), hours, what: String(what).slice(0, 200) });
  ctx.u.log = ctx.u.log.slice(-500);
}

export function setProgress(ctx, resourceId, { status, rating, note } = {}) {
  const e = { ...(ctx.u.progress[resourceId] || {}) };
  if (status != null) {
    if (!["", "todo", "doing", "done"].includes(status)) throw new JobKitError("Unknown status.");
    e.status = status || null;
    if (status === "done") e.done_on = todayIso();
  }
  if (rating != null) { rating = Number(rating); if (!(rating >= 0 && rating <= 5)) throw new JobKitError("Rating must be 1 to 5 (0 clears it)."); e.rating = rating || null; }
  if (note != null) e.note = String(note).slice(0, 1000) || null;
  const clean = Object.fromEntries(Object.entries(e).filter(([, v]) => v));
  if (Object.keys(clean).length) ctx.u.progress[resourceId] = clean; else delete ctx.u.progress[resourceId];
  return clean;
}

export function setProof(ctx, skillId, stage, done, link = "") {
  const s = skillIndex()[skillId];
  if (!s || !s.levels.some((l) => l.level === Number(stage))) throw new JobKitError("Unknown skill or stage.");
  if (link && !/^https?:\/\//.test(link)) throw new JobKitError("The proof link must start with http:// or https://");
  const proofs = (ctx.u.proofs[skillId] ||= {});
  if (done) {
    proofs[String(stage)] = { done: true, link: link || null, date: todayIso() };
    if ((myLevels(ctx)[skillId] || 0) < Number(stage) + 1) ctx.u.levels[skillId] = Number(stage) + 1;
  } else delete proofs[String(stage)];
}

export function addResource(ctx, { skill, level, url, title = "", kind = "article", cost = "free", by = "", note = "", trust = "unknown", module = null, part = null }) {
  const s = skillIndex()[skill];
  if (!s) throw new JobKitError("Unknown skill.");
  url = String(url || "").trim();
  if (!/^https?:\/\//.test(url) || url.length > 1000) throw new JobKitError("Give a full link that starts with https://");
  level = Number(level);
  if (!s.levels.some((l) => l.level === level)) throw new JobKitError("That stage does not exist for this skill.");
  const id = rid(url);
  if (ctx.u.custom.some((c) => c.id === id) || s.levels.some((l) => (l.resources || []).some((r) => r.id === id))) throw new JobKitError("That link is already in the list.");
  const entry = { id, skill, level, title: String(title || url).trim().slice(0, 200), url, by: String(by || "").slice(0, 120), kind: KINDS.includes(kind) ? kind : "article", cost: COSTS.includes(cost) ? cost : "free", trust: TRUSTS.includes(trust) ? trust : "unknown", note: String(note || "").slice(0, 300), added: todayIso() };
  if (module) entry.module = String(module).slice(0, 120);
  if (part) entry.part = ["theory", "practice", "next"].includes(part) ? part : null;
  ctx.u.custom.push(entry);
  ctx.u.hidden = ctx.u.hidden.filter((h) => h !== id);
  return entry;
}
export function updateResource(ctx, id, fields) {
  const c = ctx.u.custom.find((x) => x.id === id);
  if (!c) throw new JobKitError("Only resources you added can be edited.");
  const s = skillIndex()[fields.skill || c.skill];
  if (!s) throw new JobKitError("Unknown skill.");
  for (const k of ["skill", "level", "title", "kind", "cost", "trust", "by", "note", "module", "part"]) if (fields[k] !== undefined) c[k] = k === "level" ? Number(fields[k]) : fields[k];
  return c;
}
export function removeResource(ctx, id) {
  const before = ctx.u.custom.length;
  ctx.u.custom = ctx.u.custom.filter((c) => c.id !== id);
  if (ctx.u.custom.length === before && !ctx.u.hidden.includes(id)) ctx.u.hidden.push(id);
}
export function restoreHidden(ctx) { const n = ctx.u.hidden.length; ctx.u.hidden = []; return n; }
export function knownUrls(ctx, skill) { return [...skill.levels.flatMap((l) => (l.resources || []).map((r) => r.url)), ...ctx.u.custom.map((c) => c.url), ...ctx.u.dismissed]; }
export function acceptCandidate(ctx, skillId, url, level) {
  const found = ctx.discover?.[skillId] || {};
  const item = (found.items || []).find((i) => cleanUrl(i.url) === cleanUrl(url));
  if (!item) throw new JobKitError("That suggestion is no longer in the list. Search again.");
  return addResource(ctx, { skill: skillId, level, url: item.url, title: item.title, kind: KINDS.includes(item.kind) ? item.kind : "article", cost: "free", by: item.site || "", note: `Found on ${item.source}: ${item.signal}` });
}
export function dismissCandidate(ctx, url) { const c = cleanUrl(url); if (!ctx.u.dismissed.includes(c)) ctx.u.dismissed.push(c); }
