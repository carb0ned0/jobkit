// "Search any job": trends for any job title, read from the postings you already have, even when the title
// is not one of the listed kinds of job. Plain counting, no AI.
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").trim();

// "data analyst, bi analyst" = either one. Each part: every word must be in the title (a word may be a prefix:
// "engineer" matches "engineering").
export function parseQuery(q) {
  return String(q || "").split(/,|\bor\b|\|/i).map((p) => norm(p).split(" ").filter(Boolean)).filter((p) => p.length);
}
export function matches(title, parts) {
  if (!parts.length) return false;
  const words = norm(title).split(" ");
  return parts.some((p) => p.every((w) => words.some((t) => t.startsWith(w))));
}

const top = (counts, n = 8) => Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, n).map(([label, value]) => ({ label, value }));
const tally = (list, key) => { const c = {}; for (const x of list) { const k = typeof key === "function" ? key(x) : x[key]; if (k) c[k] = (c[k] || 0) + 1; } return c; };
const day = (x) => String(x.posted || x.seen || "").slice(0, 10);

// trends(items, "pilot") → {n, share, weeks, companies, places, titles, roles, entry, withYears, pay}
export function trends(items, q, { now = Date.now(), weeks = 8 } = {}) {
  const parts = parseQuery(q), hits = items.filter((x) => matches(x.title, parts));
  const weekOf = (iso) => Math.floor((now - new Date(iso).getTime()) / (7 * 86400000));
  const perWeek = Array.from({ length: weeks }, () => 0), allWeek = Array.from({ length: weeks }, () => 0);
  for (const x of items) { const d = day(x); if (!d) continue; const w = weekOf(d); if (w >= 0 && w < weeks) allWeek[w]++; }
  for (const x of hits) { const d = day(x); if (!d) continue; const w = weekOf(d); if (w >= 0 && w < weeks) perWeek[w]++; }
  const series = perWeek.map((v, i) => ({ x: new Date(now - (weeks - 1 - i) * 7 * 86400000).toISOString().slice(0, 10), y: perWeek[weeks - 1 - i], all: allWeek[weeks - 1 - i] }));
  const withYears = hits.filter((x) => x.years != null), entry = withYears.filter((x) => x.years <= 1).length;
  const pays = hits.filter((x) => x.pay_min && x.place === "india").map((x) => (x.pay_min + (x.pay_max || x.pay_min)) / 2).sort((a, b) => a - b);
  const recent = series.slice(-4).reduce((a, s) => a + s.y, 0), before = series.slice(0, 4).reduce((a, s) => a + s.y, 0);
  return {
    q: String(q || "").trim(), n: hits.length, share: items.length ? (100 * hits.length) / items.length : 0, hits,
    weeks: series, change: before || recent ? (before ? Math.round((100 * (recent - before)) / before) : null) : 0,
    companies: top(tally(hits, "company"), 10), places: top(tally(hits, (x) => x.place || "unknown"), 6),
    titles: top(tally(hits, (x) => String(x.title || "").replace(/\s+/g, " ").trim()), 10), roles: top(tally(hits, "role"), 6),
    entry, withYears: withYears.length, pay: pays.length >= 3 ? { median: Math.round(pays[pays.length >> 1] * 10) / 10, n: pays.length } : null,
  };
}

// Titles seen in your postings that contain what you typed (for suggestions while typing).
export function titleSuggestions(items, typed, n = 8) {
  const t = norm(typed);
  if (t.length < 2) return [];
  const c = {};
  for (const x of items) { const title = String(x.title || "").replace(/\s+/g, " ").trim(); if (title.length < 80 && norm(title).includes(t)) c[title] = (c[title] || 0) + 1; }
  return top(c, n).map((x) => x.label);
}
