// How much to trust a learning resource, and finding new ones. A port of jobkit/trust.py.
// Link checks and GitHub stats are made weekly by a GitHub Action (browsers cannot check any link);
// the results arrive in web/data/links.json and web/data/github.json.
import { fetchJson, nowIso } from "./common.js";

export const TRUST_POINTS = { official: 30, university: 30, expert: 26, platform: 18, community: 15, unknown: 5 };
export const COST_POINTS = { free: 10, "free-audit": 7, freemium: 5, paid: 0 };
export const FRONTIER_AREAS = new Set(["AI and machine learning", "Voice and audio", "Robotics and hardware", "Data"]);
const REPO = /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)\/?$/;
const LEARN = /\b(learn|learning|tutorials?|courses?|guide|handbook|book|introduction|intro to|from scratch|zero to|beginners?|explained|crash course|lectures?|notes|roadmap|curriculum|exercises|primer|illustrated|visual|workshop|cookbook|deep dive|build your own|how to build|101|interactive|textbook|lessons?|bootcamp|awesome)\b/i;
const SPAM = /\b(top \d+|\d+ best|best \d+|you won'?t believe|ultimate (?:list|guide to .* in 20\d\d)|make money|hacks?)\b/i;
const TRUSTED_HOST = /(\.edu$|\.ac\.[a-z]{2}$|^ocw\.mit\.edu$|^arxiv\.org$|^github\.com$|^docs\.|^developer\.|\.github\.io$|^huggingface\.co$|^pytorch\.org$|python\.org$|^course\.|^learn\.|\.readthedocs\.io$)/;
const MIXED_HOST = new Set(["medium.com", "towardsdatascience.com", "dev.to", "hashnode.dev", "substack.com", "linkedin.com", "quora.com"]);

export const cleanUrl = (u) => String(u || "").trim().replace(/^http:\/\//, "https://").replace(/^https:\/\/www\./, "https://").replace(/\/+$/, "");
export function host(u) { try { return new URL(String(u)).host.toLowerCase().replace(/^www\./, ""); } catch { return ""; } }
export function repoOf(u) { const m = String(u).match(REPO); return m ? `${m[1]}/${m[2]}` : null; }
export const isTrustedHost = (h) => TRUSTED_HOST.test(h);
export const isMixedHost = (h) => MIXED_HOST.has(h);

export function score(r, health = null, github = null, rating = null) {
  let p = (TRUST_POINTS[r.trust] ?? 5) + (COST_POINTS[r.cost] ?? 0);
  if (health) p -= { dead: 100, error: 4, moved: 2 }[health.status] || 0;
  if (github && !github.missing) {
    p += Math.min(10, 2 * Math.log10((github.stars || 0) + 1));
    if (github.archived) p -= 10;
    if (github.pushed && (Date.now() - new Date(github.pushed)) / 86400000 > 3 * 365) p -= 6;
  }
  if (rating) p += (Number(rating) - 3) * 6;
  return Math.round(p * 10) / 10;
}

const qs = (o) => new URLSearchParams(o).toString();
async function hackerNews(query) {
  const data = await fetchJson("https://hn.algolia.com/api/v1/search?" + qs({ query, tags: "story", numericFilters: "points>40", hitsPerPage: 80 }));
  return (data.hits || []).filter((h) => h.url && LEARN.test(h.title || "") && !SPAM.test(h.title || "")).map((h) => ({ title: h.title, url: h.url, source: "Hacker News", kind: "article", signal: `${(h.points || 0).toLocaleString("en-US")} points on Hacker News (${String(h.created_at || "").slice(0, 4)})`, score: 20 * Math.log10((h.points || 0) + 1), evidence: `https://news.ycombinator.com/item?id=${h.objectID}`, level: null }));
}
async function github(query) {
  const since = new Date(Date.now() - 730 * 86400000).toISOString().slice(0, 10);
  const data = await fetchJson("https://api.github.com/search/repositories?" + qs({ q: `${query} in:name,description,topics stars:>200 pushed:>${since}`, sort: "stars", order: "desc", per_page: 40 }), { retries: 0, headers: { Accept: "application/vnd.github+json" } });
  return (data.items || []).filter((r) => !r.archived && !r.fork && LEARN.test(`${r.name} ${r.description || ""}`)).map((r) => ({ title: `${r.full_name}: ${String(r.description || "").trim().slice(0, 110)}`, url: r.html_url, source: "GitHub", kind: "project", signal: `${(r.stargazers_count || 0).toLocaleString("en-US")} stars, updated ${String(r.pushed_at || "").slice(0, 10)}`, score: 18 * Math.log10((r.stargazers_count || 0) + 1), evidence: r.html_url, level: null }));
}
const QUERY_STOP = new Set(["and", "for", "with", "the", "learn", "course", "tutorial", "search", "systems", "using", "models", "model", "how"]);
async function openalex(query) {
  const since = new Date().getFullYear() - 6, topic = query.replace(/[,|:]/g, " ").trim();
  const data = await fetchJson("https://api.openalex.org/works?" + qs({ filter: `title.search:${topic},title.search:survey|review,from_publication_date:${since}-01-01`, sort: "cited_by_count:desc", "per-page": 15, select: "id,title,publication_year,cited_by_count,doi,open_access" }));
  const kws = (query.toLowerCase().match(/[a-z0-9+]+/g) || []).filter((w) => w.length > 2 && !QUERY_STOP.has(w));
  const need = Math.min(2, kws.length);
  return (data.results || []).filter((w) => {
    const title = String(w.title || "").toLowerCase();
    return (w.cited_by_count || 0) >= 20 && title && kws.filter((k) => new RegExp(`\\b${k.replace(/[+]/g, "\\+")}s?\\b`).test(title)).length >= need;
  }).map((w) => ({ title: w.title, url: w.open_access?.oa_url || w.doi || w.id, source: "OpenAlex", kind: "paper", signal: `cited ${(w.cited_by_count || 0).toLocaleString("en-US")} times (published ${w.publication_year})`, score: 15 * Math.log10((w.cited_by_count || 0) + 1), evidence: w.id, level: 4 }));
}

// Look for new resources for one skill. Returns a ranked list of suggestions (the caller saves it).
export async function discover(skill, knownUrls, log = () => {}) {
  const query = skill.discover || skill.name;
  const research = skill.frontier || skill.name.replace(/\(.*?\)|\b(learn|course|tutorial)\b/gi, " ").trim();
  const searches = [["Hacker News", hackerNews, query], ["GitHub", github, query]];
  if (FRONTIER_AREAS.has(skill.area)) searches.push(["OpenAlex", openalex, research]);
  const found = [], errors = [];
  await Promise.all(searches.map(async ([name, f, text]) => {
    try { const items = await f(text); found.push(...items); log(`${name}: ${items.length} possible resources`); }
    catch (e) { errors.push(`${name}: ${e.message}`); log(`${name} did not answer.`); }
  }));
  const known = new Set(knownUrls.map(cleanUrl)), seen = new Set(), ranked = [];
  for (const item of found.sort((a, b) => b.score - a.score)) {
    const key = cleanUrl(item.url);
    if (known.has(key) || seen.has(key)) continue;
    seen.add(key);
    const site = host(item.url);
    if (TRUSTED_HOST.test(site)) { item.score += 10; item.note = "from a kind of site that is usually reliable"; }
    else if (MIXED_HOST.has(site)) { item.score -= 10; item.note = "blog platform: quality varies, read before trusting"; }
    item.score = Math.round(item.score * 10) / 10; item.site = site;
    ranked.push(item);
  }
  ranked.sort((a, b) => b.score - a.score);
  return { skill: skill.id, when: nowIso(), items: ranked.slice(0, 24), errors };
}
