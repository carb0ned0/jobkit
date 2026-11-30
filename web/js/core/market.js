// What employers ask for, measured from the postings the finder reads. A port of jobkit/market.py.
// Snapshots are passed in (newest last); the caller stores them.
import { norm, phraseRegex, todayIso } from "./common.js";
import { readPlace, requiredYears, readPay, titleForRules, INDIA_WORDS } from "./filters.js";
import { isOrdinaryWord } from "./resume.js";

export const CATALOG = { skills: [], roles: [], reports: [], boards: [] };
let cache = {};
export function setCatalog(c) { Object.assign(CATALOG, c); cache = {}; }
export const roles = () => CATALOG.roles;
export const catalogSkills = () => CATALOG.skills;
export const roleById = () => (cache.roleById ||= Object.fromEntries(CATALOG.roles.map((r) => [r.id, r])));

export const BUCKETS = { "other-eng": "Other engineering", "non-tech": "Other jobs" };
const ENG_WORD = /\b(engineer|engineers|engineering|developer|developers|scientist|programmer|architect|sre|devops)\b/;
export const GENERIC = new Set(["backend", "frontend", "front end", "cloud", "agents", "speech", "controls", "architecture", "statistics", "statistical", "networking", "concurrency", "optimization", "probability", "calculus", "mathematics", "apis", "embedded", "firmware", "classification", "regression", "segmentation", "benchmarks", "benchmarking", "experimentation", "stakeholder", "stakeholders", "communication skills", "problem solving", "algorithms", "data structures", "machine learning", "deep learning", "computer vision", "signal processing", "operating systems", "llm", "llms", "genai", "gen ai", "generative ai", "prompting", "containers", "containerization", "evaluations", "model evaluation", "cnn", "cnns"]);
const TOKEN = /\b(?:[A-Za-z]*[a-z][A-Z][A-Za-z0-9]*|[A-Z]{2,6}[0-9]{0,2}|[A-Z][a-z]{3,}[A-Za-z0-9]*|[A-Za-z]+[0-9]+[A-Za-z0-9]*)\b/g;
const STOP = new Set([..."ai ml it us usa uk eu hr ceo cto cfo coo cpo vp eeo pto ote esop llc inc ltd gdpr soc iso kpi kpis okr okrs b2b b2c saas api apis ui ux qa pm cv phd bs ms ba bsc msc mba btech mtech nyc sf la dc est pst cet ist gmt utc id ok faq pdf url ctc lpa inr usd eur gbp cad aud hq rsu rsus pdt edt emea apac latam amer dei ada eoe fte wfh tbd asap etc ie eg nb ps cx gtm smb ipo seo crm erp roi arr mrr yoe sde swe mts sre devops ii iii iv jr sr monday tuesday wednesday thursday friday january february march april june july august september october november december expertise mindset linkedin microsoft google robotics teamwork ownership proficiency london berlin paris toronto singapore amsterdam dublin munich seattle boston austin chicago denver francisco york california texas washington europe america germany canada netherlands ireland australia japan remote hybrid onsite".split(" "), ...INDIA_WORDS]);

export function classify(title) {
  const text = titleForRules(title);
  cache.roleRx ||= CATALOG.roles.map((r) => [r.id, phraseRegex(r.match || [])]);
  for (const [id, rx] of cache.roleRx) { rx.lastIndex = 0; if (rx.test(text)) return id; }
  return ENG_WORD.test(text) ? "other-eng" : "non-tech";
}

export class Matcher {
  constructor() {
    this.aliasSkill = {};
    for (const s of CATALOG.skills) for (const a of s.detect || []) { const n = norm(a); if (n && !(n in this.aliasSkill)) this.aliasSkill[n] = s.id; }
    this.pattern = phraseRegex(Object.keys(this.aliasSkill));
  }
  find(textNorm) { return new Set([...textNorm.matchAll(this.pattern)].map((m) => m[0])); }
}
export const matcher = () => (cache.matcher ||= new Matcher());

const Q = "['’]";
const HEAD_PREF = /\b(nice[- ]to[- ]haves?|good[- ]to[- ]haves?|bonus|preferred|pluses|a plus|extra credit|would be (?:great|nice)|great if|even better|ideally|desired|optional|stand out|set you apart)\b/i;
const HEAD_SKIP = /\b(about (?:us|the company|the team|[a-z]+ inc)|benefits|perks|why (?:join|us|work)|what we offer|we offer|compensation|salary|equal (?:employment )?opportunity|our values|diversity|how to apply|privacy|life at)\b/i;
const HEAD_TASK = new RegExp(`\\b(what you${Q}?(?:ll| will) do|responsibilit|the role|your role|day[- ]to[- ]day|in this role|you will|what you${Q}?ll be doing|your impact|the job|key duties|duties)\\b`, "i");
const HEAD_REQ = new RegExp(`\\b(requirements?|qualifications?|what (?:we${Q}?re|we are|you${Q}?ll|you) (?:looking for|need|bring|have)|must[- ]haves?|you (?:should )?have|who you are|about you|what you bring|skills|experience|minimum|basic|required|ideal candidate|we${Q}?re looking for|we are looking for|you are|you have)\\b`, "i");
const INLINE_PREF = /\b(nice to have|good to have|is a plus|a plus|bonus|preferred|ideally|not required|optional|is an advantage)\b/i;
const RANK = { req: 3, pref: 2, task: 1, intro: 1, skip: 0 };

// Returns {kinds: {skill: 'req'|'pref'|'any'}, aliases: Set}. Pushes requirement lines into `lines` when given.
export function postingSkills(text, foundBy = matcher(), lines = null) {
  let kind = "intro";
  const best = {}, aliases = new Set();
  for (const raw of String(text).split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const isItem = line.startsWith("- "), body = isItem ? line.slice(2) : line;
    if (!isItem && body.length <= 80) {
      const head = body.replace(/:+$/, "");
      if (HEAD_PREF.test(head)) kind = "pref"; else if (HEAD_SKIP.test(head)) kind = "skip"; else if (HEAD_TASK.test(head)) kind = "task"; else if (HEAD_REQ.test(head)) kind = "req";
    }
    const lineKind = ["req", "task", "intro"].includes(kind) && INLINE_PREF.test(body) ? "pref" : kind;
    if (lines && (lineKind === "req" || lineKind === "pref")) lines.push(body);
    const found = foundBy.find(norm(body));
    if (!found.size) continue;
    const rank = RANK[lineKind];
    for (const a of found) { aliases.add(a); const s = foundBy.aliasSkill[a]; if (rank > (best[s] ?? -1)) best[s] = rank; }
  }
  const kinds = Object.fromEntries(Object.entries(best).map(([s, r]) => [s, r === 3 ? "req" : r === 2 ? "pref" : "any"]));
  return { kinds, aliases };
}

export function needFromLive(stats) {
  if (!stats) return null;
  const { req_pct: req = 0, pref_pct: pref = 0, any_pct: any = 0 } = stats;
  if (req >= 25 || any >= 50) return "required";
  if (pref >= 8 || any >= 15) return "preferred";
  return any >= 5 ? "mentioned" : null;
}

const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const mostCommon = (o, n) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));

// Count skills per kind of job across all fetched postings. Returns a snapshot.
export function record(jobs, prefs, label = "search") {
  const foundBy = matcher();
  const aliasWords = new Set(Object.keys(foundBy.aliasSkill).flatMap((a) => a.split(" ")));
  const seen = new Set(), agg = {}, companies = new Set(), sources = {}, emerging = {};
  for (const job of jobs) {
    const ckey = norm(job.company), key = `${ckey}|${norm(job.title)}`;
    if (seen.has(key)) continue;
    seen.add(key); inc(sources, job.source || "?"); companies.add(ckey);
    const role = classify(job.title || "");
    const r = (agg[role] ||= { count: 0, places: {}, companies: {}, skills: {}, tech: {}, years: {}, entry: 0, pay: [], examples: [] });
    r.count++;
    const [place] = readPlace(job);
    inc(r.places, place); inc(r.companies, job.company || "");
    if (role in BUCKETS) continue;
    const text = `${job.title || ""}\n${job.description || ""}`, asked = [];
    const { kinds, aliases } = postingSkills(text, foundBy, asked);
    for (const [s, k] of Object.entries(kinds)) inc((r.skills[s] ||= {}), k);
    for (const a of aliases) inc(r.tech, a);
    const [low] = requiredYears(text);
    inc(r.years, low === null ? "?" : String(Math.min(low, 10)));
    const level = String(job.level || "").toLowerCase();
    if ((low !== null && low <= 1) || ["entry", "junior", "graduate", "intern"].some((w) => level.includes(w))) r.entry++;
    const [pmin, pmax] = readPay(job, prefs);
    if (pmin) r.pay.push([pmin, pmax, place]);
    r.examples.push({ title: String(job.title || "").slice(0, 120), company: job.company || "", url: job.url || "", place: String(job.location || "").slice(0, 60), posted: job.posted || "", years: low });
    const cw = new Set(ckey.split(" "));
    for (const tok of new Set(asked.join("\n").match(TOKEN) || [])) {
      const lt = tok.toLowerCase();
      if (STOP.has(lt) || aliasWords.has(lt) || cw.has(lt) || (lt.length < 3 && !/\d/.test(lt)) || isOrdinaryWord(tok)) continue;
      const e = (emerging[lt] ||= { term: tok, postings: 0, companies: new Set() });
      e.postings++;
      if (e.companies.size < 6) e.companies.add(ckey);
    }
  }
  const rolesOut = {};
  for (const [id, r] of Object.entries(agg)) {
    rolesOut[id] = { count: r.count, places: r.places, companies: mostCommon(r.companies, 15), skills: r.skills, tech: mostCommon(r.tech, 60), years: r.years, entry: r.entry, pay: r.pay.slice(0, 400), examples: [...r.examples].sort((a, b) => String(b.posted).localeCompare(String(a.posted))).slice(0, 12) };
  }
  const terms = Object.values(emerging).filter((e) => e.companies.size >= 4 && e.postings >= 6).map((e) => ({ term: e.term, postings: e.postings, companies: e.companies.size })).sort((a, b) => b.companies - a.companies || b.postings - a.postings);
  return { date: todayIso(), label, postings: seen.size, companies: companies.size, sources, roles: rolesOut, emerging: terms.slice(0, 60) };
}

// ---------------------------------------------------------------- reading snapshots
const techTotal = (s) => Object.entries(s.roles).filter(([k]) => !(k in BUCKETS)).reduce((a, [, v]) => a + v.count, 0) || 1;
const pct = (part, whole) => (whole ? Math.round((1000 * part) / whole) / 10 : 0);
function median(vals) {
  if (!vals.length) return null;
  const s = [...vals].sort((a, b) => a - b), m = s.length >> 1;
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
}
export function skillStats(rs) {
  const count = rs.count || 0, out = {};
  for (const [s, k] of Object.entries(rs.skills || {})) {
    const req = k.req || 0, pref = k.pref || 0, other = k.any || 0;
    out[s] = { req_pct: pct(req, count), pref_pct: pct(pref, count), any_pct: pct(req + pref + other, count), postings: req + pref + other };
  }
  return out;
}
function paySummary(pay, place = null) {
  const rows = pay.filter((p) => place === null || p[2] === place);
  if (rows.length < 5) return { median_lpa: null, n: rows.length, low: null, high: null };
  return { median_lpa: median(rows.map((p) => (p[0] + p[1]) / 2)), n: rows.length, low: median(rows.map((p) => p[0])), high: median(rows.map((p) => p[1])) };
}
function yearsMedian(years) { const v = []; for (const [k, n] of Object.entries(years || {})) if (k !== "?") for (let i = 0; i < n; i++) v.push(+k); return median(v); }
export function earlier(snaps, snap, minDays = 6) {
  if (!snap) return null;
  const ref = new Date(snap.date);
  const older = snaps.filter((s) => (ref - new Date(s.date)) / 86400000 >= minDays);
  return older.at(-1) || null;
}
const EMPTY_ROLE = { count: 0, places: {}, skills: {}, tech: {}, years: {}, pay: [], companies: {}, examples: [], entry: 0 };

export function demand(snaps) {
  const snap = snaps.at(-1);
  if (!snap) return { available: false };
  const prev = earlier(snaps, snap), total = techTotal(snap), prevTotal = prev ? techTotal(prev) : null;
  const names = Object.fromEntries(CATALOG.skills.map((s) => [s.id, s.name]));
  const rows = CATALOG.roles.map((role) => {
    const r = snap.roles[role.id] || EMPTY_ROLE, share = pct(r.count, total);
    const trend = prev ? Math.round((share - pct(prev.roles[role.id]?.count || 0, prevTotal)) * 10) / 10 : null;
    const top = Object.entries(skillStats(r)).sort((a, b) => b[1].any_pct - a[1].any_pct).slice(0, 6);
    return { id: role.id, name: role.name, group: role.group || "", count: r.count, share, trend, india: r.places.india || 0, remote: r.places.remote || 0, entry_pct: pct(r.entry || 0, r.count), years_median: yearsMedian(r.years), pay_india: paySummary(r.pay || [], "india"), pay_all: paySummary(r.pay || []), top_skills: top.map(([s, v]) => ({ id: s, name: names[s] || s, pct: v.any_pct })) };
  }).sort((a, b) => b.count - a.count);
  const buckets = Object.fromEntries(Object.keys(BUCKETS).map((k) => [k, snap.roles[k]?.count || 0]));
  return { available: true, date: snap.date, label: snap.label, postings: snap.postings, companies: snap.companies, sources: snap.sources || {}, tech_postings: total, buckets, roles: rows, emerging: (snap.emerging || []).slice(0, 40), previous: prev?.date || null, history: snaps.length };
}

export function roleDetail(roleId, snaps) {
  const role = roleById()[roleId];
  if (!role) return null;
  const snap = snaps.at(-1) || { roles: {}, date: null };
  const r = snap.roles[roleId] || EMPTY_ROLE, stats = skillStats(r);
  const names = Object.fromEntries(CATALOG.skills.map((s) => [s.id, s.name]));
  const tech = Object.entries(r.tech || {}).sort((a, b) => b[1] - a[1]).filter(([t]) => !GENERIC.has(t) && r.count).slice(0, 30).map(([term, n]) => ({ term, pct: pct(n, r.count) }));
  const trend = snaps.slice(-30).map((s) => ({ date: s.date, share: pct(s.roles[roleId]?.count || 0, techTotal(s)), count: s.roles[roleId]?.count || 0 }));
  return { role, date: snap.date, count: r.count, share: Object.keys(snap.roles).length ? pct(r.count, techTotal(snap)) : 0, places: r.places || {}, entry_pct: pct(r.entry || 0, r.count), years: r.years || {}, years_median: yearsMedian(r.years), pay_india: paySummary(r.pay || [], "india"), pay_all: paySummary(r.pay || []), skills: Object.fromEntries(Object.entries(stats).map(([s, v]) => [s, { ...v, name: names[s] || s }])), tech, companies: r.companies || {}, examples: (r.examples || []).slice(0, 10), trend };
}

export function skillDemand(skillId, snaps) {
  const snap = snaps.at(-1);
  if (!snap) return [];
  const rows = [];
  for (const role of CATALOG.roles) {
    const r = snap.roles[role.id];
    if (!r?.count) continue;
    const st = skillStats(r)[skillId];
    if (st && st.any_pct >= 3) rows.push({ role: role.id, name: role.name, count: r.count, ...st });
  }
  return rows.sort((a, b) => b.any_pct - a.any_pct);
}
