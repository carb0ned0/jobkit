// Filters for the Job market page: does a posting fit your preset, and the Explore filters.
// Kept apart from the page so it can be tested on its own.
import { titleIsWanted, titleForRules, anyPhrase } from "./core/filters.js";
import { CATALOG, classify } from "./core/market.js";

const daysOld = (iso) => (iso ? Math.round((Date.now() - new Date(iso)) / 86400000) : null);

// Does a posting fit the active preset? Titles, place and years (postings keep no full text).
export function presetMatch(x, prefs) {
  if (!titleIsWanted(x.title, prefs)) return false;
  // the preset's kinds of job: the posting must be one of them, or have one of the preset's focus words in its title
  const want = prefs.ui?.roles || [];
  if (want.length && !want.includes(x.role || classify(x.title)) && !anyPhrase(titleForRules(x.title), prefs.titles?.focus_words || [])) return false;
  const pl = prefs.places || {};
  if (x.place === "india" && pl.india === false) return false;
  if (x.place === "remote" && pl.remote === false) return false;
  if (x.place === "abroad" && String(pl.abroad || "sponsorship") === "no") return false;
  const maxY = Number(prefs.experience?.stretch_years ?? prefs.experience?.max_years ?? 2);
  if (x.years != null && x.years > maxY) return false;
  return true;
}
export function filterPostings(items, f, prefs) {
  const q = (f.q || "").toLowerCase(), co = (f.company || "").toLowerCase();
  const groupRoles = f.group ? new Set(CATALOG.roles.filter((r) => r.group === f.group).map((r) => r.id)) : null;
  return items.filter((x) => (!f.preset || presetMatch(x, prefs)) && (!f.role || x.role === f.role) && (!groupRoles || groupRoles.has(x.role)) && (!f.place || x.place === f.place)
    && (f.years === "" || f.years == null || (x.years ?? 0) <= Number(f.years)) && (!f.pay || (x.pay_max ?? -1) >= Number(f.pay)) && (!f.days || (x.posted && daysOld(x.posted) <= Number(f.days)))
    && (!co || String(x.company).toLowerCase().includes(co)) && (!f.source || x.source === f.source) && (!q || `${x.title} ${x.company} ${x.location}`.toLowerCase().includes(q)));
}

// "Acme, greenhouse, acme" lines or a JSON list → {boards, bad}
export function parseBoards(text) {
  const ok = (b) => b && b.name && ["greenhouse", "lever", "ashby", "workable", "smartrecruiters"].includes(String(b.ats).toLowerCase()) && /^[\w.%-]+$/.test(String(b.slug || ""));
  const clean = (b) => ({ name: String(b.name).trim().slice(0, 80), ats: String(b.ats).toLowerCase().trim(), slug: String(b.slug).trim() });
  const t = String(text).trim();
  if (t.startsWith("[")) { let list = []; try { list = JSON.parse(t); } catch { return { boards: [], bad: ["not valid JSON"] }; } return { boards: list.filter(ok).map(clean), bad: list.filter((b) => !ok(b)).map((b) => JSON.stringify(b).slice(0, 40)) }; }
  const boards = [], bad = [];
  for (const line of t.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^name\s*,/i.test(l))) { const [name, ats, slug] = line.split(/\s*[,;\t]\s*/); const b = { name, ats, slug }; if (ok(b)) boards.push(clean(b)); else bad.push(line.slice(0, 40)); }
  return { boards, bad };
}
