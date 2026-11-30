// Turns the friendly job-search choices (kinds of job, level, importance) into the same YAML keys the
// Python finder reads, and back. Nothing here talks to the page, so it can be tested on its own.
import { judge } from "./core/filters.js";
import { norm } from "./core/common.js";

// Title words that mark seniority or job types people often want to hide. On = such titles are hidden.
export const TITLE_FLAGS = [
  { id: "senior", label: "Senior", words: ["senior", "sr"], example: "Senior AI Engineer" },
  { id: "lead", label: "Lead / Head", words: ["lead", "head"], example: "Lead ML Engineer" },
  { id: "staff", label: "Staff / Principal", words: ["staff", "principal", "distinguished"], example: "Staff Software Engineer" },
  { id: "manager", label: "Manager / Director", words: ["manager", "director", "vp", "vice president", "chief"], example: "Engineering Manager" },
  { id: "level3", label: "Level III and up", words: ["iii", "iv", "3", "4", "5"], example: "Software Engineer III" },
  { id: "architect", label: "Architect", words: ["architect"], example: "Solutions Architect" },
  { id: "intern", label: "Intern / Trainee", words: ["intern", "internship", "trainee", "apprentice"], example: "AI Intern" },
  { id: "contract", label: "Contract / Part-time", words: ["contract", "contractor", "contractual", "freelance", "freelancer", "part time", "hourly"], example: "Contract Python Developer" },
];
export const ROLE_WORD_SUGGESTIONS = ["engineer", "engineering", "developer", "scientist", "researcher", "sde", "swe", "programmer", "mts", "architect"];
export const HIDE_SUGGESTIONS = ["security clearance", "us citizenship", "must be a us citizen", "per task", "unpaid", "commission only", "relocation not supported", "10+ years"];
export const COUNTRY_SUGGESTIONS = ["united states", "canada", "united kingdom", "germany", "israel", "russia", "china", "pakistan"];
export const CITY_SUGGESTIONS = ["bengaluru", "bangalore", "hyderabad", "pune", "chennai", "mumbai", "gurgaon", "gurugram", "noida", "delhi", "kolkata", "ahmedabad"];
export const YEARS = [[0, "Fresher"], [1, "Up to 1 year"], [2, "Up to 2 years"], [3, "Up to 3 years"], [5, "Up to 5 years"]];
export const WEIGHT_NAMES = { 2: "Nice", 4: "Important", 6: "Must" };

export const flagOn = (prefs, flag) => flag.words.every((w) => (prefs.titles?.avoid || []).map(norm).includes(norm(w)));
export function setFlag(prefs, flag, on) {
  const t = (prefs.titles ||= {});
  const avoid = (t.avoid || []).filter((w) => !flag.words.map(norm).includes(norm(w)));
  t.avoid = on ? [...avoid, ...flag.words] : avoid;
  return prefs;
}
// Avoid words that are not part of a flag (shown as free tags).
export function otherAvoid(prefs) {
  const flagged = new Set(TITLE_FLAGS.flatMap((f) => f.words.map(norm)));
  return (prefs.titles?.avoid || []).filter((w) => !flagged.has(norm(w)));
}
export function setOtherAvoid(prefs, list) {
  const keep = (prefs.titles?.avoid || []).filter((w) => TITLE_FLAGS.some((f) => f.words.map(norm).includes(norm(w))));
  (prefs.titles ||= {}).avoid = [...keep, ...list];
  return prefs;
}

// Kinds of job (from the catalog) -> title phrases. Choosing a kind adds its phrases to focus words.
export function rolePhrases(role, n = 6) { return (role.match || []).filter((p) => p.split(" ").length <= 3).slice(0, n); }
export function chosenRoles(prefs, roles) {
  if (Array.isArray(prefs.ui?.roles)) return prefs.ui.roles;
  const focus = new Set((prefs.titles?.focus_words || []).map(norm));
  return roles.filter((r) => rolePhrases(r).some((p) => focus.has(norm(p)))).map((r) => r.id);
}
// Words on the avoid list that would hide the titles you want (for example "support" or "lead" when you
// choose "Customer support team lead"). Choosing a kind of job removes them; returns the removed words.
export function freeTitles(prefs, phrases) {
  const t = (prefs.titles ||= {});
  const want = phrases.map(norm).join(" | ");
  const hit = (w) => new RegExp(`(^|[^a-z0-9])${norm(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(want);
  const removed = (t.avoid || []).filter(hit);
  if (removed.length) t.avoid = t.avoid.filter((w) => !removed.includes(w));
  return removed;
}
export function toggleRole(prefs, roles, roleId, on) {
  const role = roles.find((r) => r.id === roleId);
  if (!role) return prefs;
  const ui = (prefs.ui ||= {});
  const chosen = new Set(chosenRoles(prefs, roles));
  if (on) chosen.add(roleId); else chosen.delete(roleId);
  ui.roles = [...chosen];
  const t = (prefs.titles ||= {});
  const phrases = rolePhrases(role).map(norm);
  const stillWanted = new Set(roles.filter((r) => chosen.has(r.id)).flatMap((r) => rolePhrases(r).map(norm)));
  const focus = (t.focus_words || []).filter((w) => on || !phrases.includes(norm(w)) || stillWanted.has(norm(w)));
  for (const p of on ? rolePhrases(role) : []) if (!focus.map(norm).includes(norm(p))) focus.push(p);
  t.focus_words = focus;
  if (on) freeTitles(prefs, [role.name, ...(role.match || [])]);
  return prefs;
}

// Importance levels for score boosters: any number is shown as the nearest of 2 / 4 / 6.
export const nearestWeight = (w) => [2, 4, 6].reduce((a, b) => (Math.abs(b - Number(w)) < Math.abs(a - Number(w)) ? b : a));
export const weightsForDisplay = (topics) => Object.fromEntries(Object.entries(topics || {}).map(([k, v]) => [k, nearestWeight(v)]));

// How many jobs from the last search these settings would show, and why the others are hidden.
export function preview(prefs, jobs) {
  let kept = 0;
  const reasons = {}, sample = [], hiddenSample = [], seen = new Set();
  const unique = (jobs || []).filter((j) => { const k = `${norm(j.company)}|${norm(j.title)}`; if (seen.has(k)) return false; seen.add(k); return true; });
  for (const j of unique) {
    const v = judge(j, prefs);
    if (v.keep) { kept++; if (sample.length < 6 || v.score > (sample.at(-1)?.score ?? 0)) { sample.push({ title: j.title, company: j.company, score: v.score }); sample.sort((a, b) => b.score - a.score); sample.length = Math.min(sample.length, 6); } }
    else {
      const r = String(v.reason).replace(/\s*\(.*\)$/, "").replace(/'[^']*'/g, "…").replace(/\d+(\.\d+)?/g, "N");
      reasons[r] = (reasons[r] || 0) + 1;
      if (hiddenSample.length < 4 && !/title is not an engineering title/.test(v.reason)) hiddenSample.push({ title: j.title, company: j.company, reason: v.reason });
    }
  }
  return { total: unique.length, kept, reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 6), sample, hiddenSample };
}

// Title words seen in recent searches, with counts (to suggest focus words).
export function seenTitleWords(jobs, limit = 30) {
  const stop = new Set(["engineer", "engineering", "developer", "senior", "sr", "junior", "jr", "lead", "staff", "principal", "manager", "the", "and", "of", "for", "with", "i", "ii", "iii", "remote", "india", "us", "–", "-"]);
  const counts = {};
  for (const j of jobs || []) {
    const words = norm(j.title).split(" ").filter((w) => w.length > 1 && !stop.has(w));
    for (let i = 0; i < words.length; i++) {
      counts[words[i]] = (counts[words[i]] || 0) + 1;
      if (words[i + 1]) { const two = `${words[i]} ${words[i + 1]}`; counts[two] = (counts[two] || 0) + 1; }
    }
  }
  return Object.entries(counts).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, limit);
}
