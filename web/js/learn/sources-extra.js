// Extra places to look for learning resources, used in turns. Each run uses the two that have been used
// least or that gave resources you kept, so every run looks somewhere new. Results are suggestions only.
import * as state from "../state.js";
import { fetchJson } from "../core/common.js";
import { cleanUrl, host } from "../core/trust.js";

const enc = encodeURIComponent;
export const EXTRA = {
  crossref: { name: "Crossref (research papers)", kind: "paper", async run(q) {
    const d = await fetchJson(`https://api.crossref.org/works?query=${enc(`${q} tutorial OR survey OR introduction`)}&rows=12&select=title,URL,is-referenced-by-count,published&sort=is-referenced-by-count&order=desc`);
    return (d.message?.items || []).filter((x) => x.title?.[0] && (x["is-referenced-by-count"] || 0) >= 50).map((x) => ({ title: x.title[0], url: x.URL, kind: "paper", signal: `cited ${x["is-referenced-by-count"]} times`, score: 12 * Math.log10((x["is-referenced-by-count"] || 0) + 1) }));
  } },
  stackoverflow: { name: "Stack Overflow (most-voted questions)", kind: "article", async run(q) {
    const d = await fetchJson(`https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=votes&q=${enc(q)}&site=stackoverflow&pagesize=10&filter=default`);
    return (d.items || []).filter((x) => x.score >= 200).map((x) => ({ title: x.title.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&"), url: x.link, kind: "practice", signal: `${x.score} votes, ${x.answer_count} answers`, score: 10 * Math.log10(x.score + 1) }));
  } },
  wikipedia: { name: "Wikipedia (topic overviews)", kind: "article", async run(q) {
    const d = await fetchJson(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${enc(q)}&format=json&origin=*&srlimit=4`);
    return (d.query?.search || []).map((x) => ({ title: `${x.title} (Wikipedia overview)`, url: `https://en.wikipedia.org/wiki/${enc(x.title.replace(/ /g, "_"))}`, kind: "article", signal: "encyclopedia overview, good for first context", score: 14 }));
  } },
  devto: { name: "DEV Community (popular articles)", kind: "article", async run(q) {
    const tag = String(q).toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, "");
    const d = await fetchJson(`https://dev.to/api/articles?tag=${enc(tag)}&top=365&per_page=10`);
    return (Array.isArray(d) ? d : []).filter((x) => x.positive_reactions_count >= 100).map((x) => ({ title: x.title, url: x.url, kind: "article", signal: `${x.positive_reactions_count} reactions (community blog: quality varies)`, score: 6 * Math.log10(x.positive_reactions_count + 1) }));
  } },
};

export const stats = () => state.get("source_stats") || {};
async function bump(source, field, n = 1) { const s = stats(); s[source] = { offered: 0, kept: 0, dismissed: 0, runs: 0, ...(s[source] || {}) }; s[source][field] += n; s[source].last = new Date().toISOString(); await state.set("source_stats", s); }
export const kept = (source) => bump(source, "kept");
export const dismissed = (source) => bump(source, "dismissed");

// Pick the extra sources for this run: least recently used first, then those with the best keep rate.
export const isOff = (id) => !!stats()[id]?.off;
export async function setOff(id, off) { const s = stats(); s[id] = { offered: 0, kept: 0, dismissed: 0, runs: 0, ...(s[id] || {}), off: !!off }; await state.set("source_stats", s); }
export const keepRate = (id) => { const x = stats()[id] || {}; return x.offered ? Math.round((100 * (x.kept || 0)) / x.offered) : null; };
export function pick(n = 2) {
  const s = stats();
  return Object.keys(EXTRA).filter((id) => !s[id]?.off).map((id) => { const x = s[id] || {}; const rate = x.offered ? (x.kept + 1) / (x.offered + 2) : 0.5; return { id, last: x.last || "", rate }; })
    .sort((a, b) => a.last.localeCompare(b.last) || b.rate - a.rate).slice(0, n).map((x) => x.id);
}

// Run the chosen extra sources. Returns {items, used, errors}; known links are skipped.
export async function run(query, known, log = () => {}) {
  const used = pick(2), knownSet = new Set(known.map(cleanUrl)), items = [], errors = [];
  for (const id of used) {
    try {
      const found = (await EXTRA[id].run(query)).filter((x) => /^https?:\/\//.test(x.url) && !knownSet.has(cleanUrl(x.url)));
      for (const x of found) items.push({ ...x, source: EXTRA[id].name.split(" (")[0], sourceId: id, site: host(x.url), evidence: x.url, level: null });
      await bump(id, "offered", found.length); await bump(id, "runs");
      log(`${EXTRA[id].name}: ${found.length} new`);
    } catch (e) { errors.push(`${EXTRA[id].name}: ${e.message}`); log(`${EXTRA[id].name} did not answer`); }
  }
  return { items, used, errors };
}
