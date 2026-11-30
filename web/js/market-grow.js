// Coverage that grows on each run. After a search, company names seen in the feeds (and a starter list of
// employers from many industries) are checked for a public job board on Greenhouse, Lever, Ashby or
// Workable. Boards that answer are kept in "discovered_boards" and read by every later "Search everything",
// so each run covers more postings. Names already tried are not tried again for 30 days.
import * as state from "./state.js";
import * as sources from "./core/sources.js";
import { CATALOG } from "./core/market.js";
import { todayIso, daysAgo } from "./core/common.js";

export const PER_RUN = 15;
const norm = (s) => String(s || "").toLowerCase().replace(/\b(inc|llc|ltd|limited|pvt|private|gmbh|corp|corporation|co)\b\.?/g, "").replace(/[^a-z0-9]+/g, " ").trim();

export const discovered = () => state.get("discovered_boards") || [];
const tried = () => state.get("discovery_tried") || {};

// Which names to try next: feed companies seen most often first, then the starter list; skip known and recent.
export function candidates(jobs, { boards = [], triedMap = tried(), seeds = CATALOG.seeds || [], limit = PER_RUN, today = todayIso() } = {}) {
  const known = new Set(boards.map((b) => norm(b.name)));
  const count = new Map();
  for (const j of jobs) {
    if (sources.BOARD_FETCHERS[j.source]) continue; // already a board
    const n = norm(j.company);
    if (n.length < 2 || n.length > 40 || /confidential|stealth|recruit|staffing|hiring|agency/.test(n)) continue;
    const e = count.get(n) || { name: String(j.company).trim(), n: 0 };
    e.n++; count.set(n, e);
  }
  const fromFeeds = [...count.values()].sort((a, b) => b.n - a.n).map((x) => x.name);
  const out = [];
  for (const name of [...fromFeeds, ...seeds]) {
    const n = norm(name);
    if (!n || known.has(n) || out.some((x) => norm(x) === n)) continue;
    const t = triedMap[n];
    if (t && (daysAgo(t, today) ?? 0) < 30) continue;
    out.push(name);
    if (out.length >= limit) break;
  }
  return out;
}

// Check the candidates (a few at a time) and keep the boards that answer. Returns {tried, found}.
export async function grow(jobs, { log = () => {}, limit = PER_RUN } = {}) {
  const own = (state.prefs()?.company_boards || []);
  const boards = [...own, ...(CATALOG.boards || []), ...discovered()];
  const names = candidates(jobs, { boards, limit });
  if (!names.length) return { tried: 0, found: [] };
  log(`Looking for the job boards of ${names.length} more companies, so the next search covers more…`);
  const t = { ...tried() }, found = [];
  let i = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (i < names.length) {
      const name = names[i++];
      t[norm(name)] = todayIso();
      try {
        const hits = (await sources.findBoards(name)).filter((h) => h.jobs > 0);
        if (hits[0]) found.push({ name, ats: hits[0].ats, slug: hits[0].slug, jobs: hits[0].jobs, found: todayIso() });
      } catch { /* not found on any service */ }
    }
  }));
  const list = discovered();
  for (const b of found) if (!list.some((x) => x.ats === b.ats && x.slug === b.slug)) list.push(b);
  await state.set("discovered_boards", list.slice(-600));
  await state.set("discovery_tried", t);
  log(found.length ? `Found ${found.length} new job boards (${found.map((b) => b.name).slice(0, 6).join(", ")}${found.length > 6 ? "…" : ""}). The next “Search everything” reads them too.` : "No new job boards this time; other companies will be tried next run.");
  return { tried: names.length, found };
}

// How this run compares with the last one, for the research log.
export function compare(now, before) {
  if (!before) return null;
  const d = (k) => (now[k] ?? 0) - (before[k] ?? 0);
  return { postings: d("fetched"), companies: d("companies"), families: d("families"), countries: d("countries") };
}
