// Where jobs come from. A port of jobkit/sources.py.
// Every source here is a public feed made for programs. Sites that forbid scripts
// (LinkedIn, Naukri, Wellfound, Instahyre, Cutshort, Indeed) are left out on purpose.
// A browser can only read feeds that allow it (CORS). A feed that does not is reported as failed.
import { fetchJson, htmlToText, isoDate } from "./common.js";

export function newJob(fields) {
  return { source: "", company: "", ext_id: "", title: "", location: "", remote: null, country: "", regions: null, visa: false, url: "", posted: "", description: "", level: "", kind: "", pay: null, pay_text: "", ...fields };
}
function regions(text) {
  if (Array.isArray(text)) return text.map((x) => String(x).trim()).filter(Boolean);
  return String(text || "").split(/,|;|\/|\band\b|\bor\b/).map((p) => p.trim()).filter(Boolean);
}
const enc = encodeURIComponent;

// ---------------------------------------------------------------- company boards
async function greenhouse(company, slug) {
  const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${enc(slug)}/jobs?content=true`);
  return (data.jobs || []).map((j) => newJob({ source: "greenhouse", company, ext_id: String(j.id), title: j.title || "", location: j.location?.name || "", url: j.absolute_url || "", posted: isoDate(j.first_published || j.updated_at), description: htmlToText(j.content || "") }));
}
async function lever(company, slug) {
  const data = await fetchJson(`https://api.lever.co/v0/postings/${enc(slug)}?mode=json`);
  return (Array.isArray(data) ? data : []).map((j) => {
    const cats = j.categories || {};
    const places = cats.allLocations || (cats.location ? [cats.location] : []);
    const parts = [j.descriptionPlain || htmlToText(j.description)];
    for (const b of j.lists || []) parts.push(`${b.text || ""}\n${htmlToText(b.content || "")}`);
    parts.push(j.additionalPlain || htmlToText(j.additional));
    const s = j.salaryRange || {};
    const pay = s.min || s.max ? { min: s.min, max: s.max, currency: s.currency || "", period: s.interval || "" } : null;
    const wp = String(j.workplaceType || "").toLowerCase();
    return newJob({ source: "lever", company, ext_id: String(j.id), title: j.text || "", location: places.join(", "), remote: wp === "remote" ? true : ["onsite", "hybrid"].includes(wp) ? false : null, country: j.country || "", url: j.hostedUrl || "", posted: isoDate(j.createdAt), description: parts.filter((p) => p && p.trim()).map((p) => p.trim()).join("\n\n"), kind: cats.commitment || "", pay, pay_text: j.salaryDescriptionPlain || "" });
  });
}
async function ashby(company, slug) {
  const data = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${enc(slug)}?includeCompensation=true`);
  const out = [];
  for (const j of data.jobs || []) {
    if (j.isListed === false) continue;
    const places = [j.location || "", ...(j.secondaryLocations || []).map((s) => s.location || "")];
    const comp = j.compensation || {};
    let pay = null;
    for (const p of comp.summaryComponents || []) if (String(p.compensationType || "").toLowerCase() === "salary" && (p.minValue || p.maxValue)) { pay = { min: p.minValue, max: p.maxValue, currency: p.currencyCode || "", period: p.interval || "" }; break; }
    out.push(newJob({ source: "ashby", company, ext_id: String(j.id), title: j.title || "", location: places.filter(Boolean).join("; "), remote: j.isRemote ?? null, country: j.address?.postalAddress?.addressCountry || "", url: j.jobUrl || "", posted: isoDate(j.publishedAt), description: j.descriptionPlain || htmlToText(j.descriptionHtml), kind: j.employmentType || "", pay, pay_text: comp.compensationTierSummary || comp.scrapeableCompensationSalarySummary || "" }));
  }
  return out;
}
async function workable(company, slug) {
  const data = await fetchJson(`https://apply.workable.com/api/v1/widget/accounts/${enc(slug)}?details=true`);
  return (data.jobs || []).map((j) => newJob({ source: "workable", company, ext_id: String(j.shortcode || j.code || j.url), title: j.title || "", location: [j.city, j.state, j.country].filter(Boolean).join(", "), remote: j.telecommuting ? true : null, country: j.country || "", url: j.url || j.shortlink || "", posted: isoDate(j.published_on || j.created_at), description: htmlToText(j.description), level: j.experience || "", kind: j.employment_type || "" }));
}
async function smartrecruiters(company, slug, wanted) {
  const out = [];
  for (let offset = 0; offset < 1000; ) {
    const page = await fetchJson(`https://api.smartrecruiters.com/v1/companies/${enc(slug)}/postings?limit=100&offset=${offset}`);
    const rows = page.content || [];
    for (const j of rows) {
      const title = j.name || "", place = j.location || {};
      let url = `https://jobs.smartrecruiters.com/${slug}/${j.id}`, description = "";
      if (!wanted || wanted(title)) {
        try {
          const d = await fetchJson(`https://api.smartrecruiters.com/v1/companies/${enc(slug)}/postings/${j.id}`);
          const sec = d.jobAd?.sections || {};
          description = ["jobDescription", "qualifications", "additionalInformation"].filter((k) => sec[k]).map((k) => htmlToText(sec[k].text)).join("\n\n");
          url = d.postingUrl || url;
        } catch { /* keep the job without its text */ }
      }
      out.push(newJob({ source: "smartrecruiters", company, ext_id: String(j.id), title, location: String(place.fullLocation || place.city || "").replace(/(,\s*)+/g, ", ").replace(/^[, ]+|[, ]+$/g, ""), remote: place.remote ? true : null, country: String(place.country || "").toUpperCase(), url, posted: isoDate(j.releasedDate), description, level: j.experienceLevel?.label || "", kind: j.typeOfEmployment?.label || "" }));
    }
    offset += 100;
    if (!rows.length || offset >= (page.totalFound || 0)) break;
  }
  return out;
}
export const BOARD_FETCHERS = { greenhouse, lever, ashby, workable, smartrecruiters };

// ---------------------------------------------------------------- remote feeds
async function remotive() {
  const data = await fetchJson("https://remotive.com/api/remote-jobs");
  return (data.jobs || []).map((j) => newJob({ source: "remotive", company: j.company_name || "", ext_id: String(j.id), title: j.title || "", location: "Remote", remote: true, regions: regions(j.candidate_required_location), url: j.url || "", posted: isoDate(j.publication_date), description: htmlToText(j.description), kind: j.job_type || "", pay_text: j.salary || "" }));
}
async function remoteok() {
  const data = await fetchJson("https://remoteok.com/api");
  return (Array.isArray(data) ? data : []).filter((j) => j.position).map((j) => {
    const tags = (j.tags || []).join(", ");
    return newJob({ source: "remoteok", company: j.company || "", ext_id: String(j.id), title: j.position, location: "Remote", remote: true, regions: regions(j.location), url: j.url || "", posted: isoDate(j.date), description: htmlToText(j.description) + (tags ? `\n\nTags: ${tags}` : ""), pay: j.salary_max ? { min: j.salary_min, max: j.salary_max, currency: "USD", period: "year" } : null });
  });
}
const jobicyJob = (j) => newJob({ source: "jobicy", company: htmlToText(j.companyName), ext_id: String(j.id), title: htmlToText(j.jobTitle), location: "Remote", remote: true, regions: regions(j.jobGeo), url: j.url || "", posted: isoDate(j.pubDate), description: htmlToText(j.jobDescription), level: j.jobLevel || "", kind: (j.jobType || []).join(", "), pay: j.salaryMax ? { min: j.salaryMin, max: j.salaryMax, currency: j.salaryCurrency || "", period: j.salaryPeriod || "" } : null });
async function jobicy(prefs, opts = {}) {
  const out = [], seen = new Set();
  // "Search everything": the newest 100 remote jobs of every industry, not only your search words.
  for (const words of opts.everything ? [""] : prefs.search_words || []) {
    if (opts.everything) {
      const data = await fetchJson("https://jobicy.com/api/v2/remote-jobs?count=100");
      for (const j of data.jobs || []) { if (seen.has(j.id)) continue; seen.add(j.id); out.push(jobicyJob(j)); }
      continue;
    }
    if (words.length < 3 || words.length > 20) continue;
    let data; try { data = await fetchJson(`https://jobicy.com/api/v2/remote-jobs?count=100&tag=${enc(words)}`); } catch { continue; }
    for (const j of data.jobs || []) {
      if (seen.has(j.id)) continue; seen.add(j.id);
      out.push(jobicyJob(j));
    }
  }
  return out;
}
async function himalayas(prefs) {
  const out = [], seen = new Set();
  for (const words of prefs.search_words || []) {
    let data; try { data = await fetchJson(`https://himalayas.app/jobs/api/search?q=${enc(words)}&country=IN`); } catch { continue; }
    for (const j of data.jobs || []) {
      const key = j.guid || j.applicationLink;
      if (seen.has(key)) continue; seen.add(key);
      out.push(newJob({ source: "himalayas", company: j.companyName || "", ext_id: String(key), title: j.title || "", location: "Remote", remote: true, regions: regions(j.locationRestrictions || []), url: j.guid || j.applicationLink || "", posted: isoDate(j.pubDate), description: htmlToText(j.description), level: (j.seniority || []).join(", "), kind: j.employmentType || "", pay: j.maxSalary ? { min: j.minSalary, max: j.maxSalary, currency: j.currency || "", period: j.salaryPeriod || "" } : null }));
    }
  }
  return out;
}
async function workingnomads() {
  const data = await fetchJson("https://www.workingnomads.com/api/exposed_jobs/");
  return (Array.isArray(data) ? data : []).filter((j) => j && typeof j === "object").map((j) => newJob({ source: "workingnomads", company: j.company_name || "", ext_id: String(j.url), title: j.title || "", location: "Remote", remote: true, regions: regions(j.location), url: j.url || "", posted: isoDate(j.pub_date), description: htmlToText(j.description) }));
}
async function arbeitnow(opts = {}) {
  const out = [];
  // Normally only jobs with visa help; "Search everything" reads every job on the board (Germany, all fields).
  for (const page of opts.everything ? [1, 2, 3, 4] : [1, 2]) {
    const data = await fetchJson(`https://www.arbeitnow.com/api/job-board-api?${opts.everything ? "" : "visa_sponsorship=true&"}page=${page}`);
    for (const j of data.data || []) out.push(newJob({ source: "arbeitnow", company: j.company_name || "", ext_id: String(j.slug), title: j.title || "", location: j.location || "", remote: j.remote ? true : null, visa: !!j.visa_sponsorship || !opts.everything, url: j.url || "", posted: isoDate(j.created_at), description: htmlToText(j.description), kind: (j.job_types || []).join(", ") }));
    if (!data.links?.next) break;
  }
  return out;
}
const ROLE_WORD = /\b(engineers?|engineering|developers?|scientists?|architects?|sre|devops|programmers?|researchers?)\b/i;
const PLACE_HINT = /\b(remote|onsite|on-site|hybrid|in office|anywhere|worldwide|usa|us|uk|eu|europe|emea|india|bangalore|bengaluru|london|berlin|amsterdam|paris|nyc|new york|sf|san francisco|bay area|seattle|boston|toronto|vancouver|singapore|sydney|tokyo|munich|dublin)\b/i;
async function hnWhosHiring() {
  const stories = await fetchJson("https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=8");
  const story = (stories.hits || []).find((s) => String(s.title || "").toLowerCase().includes("who is hiring"));
  if (!story) return [];
  const thread = await fetchJson(`https://hn.algolia.com/api/v1/items/${story.objectID}`, { timeout: 60000 });
  const out = [];
  for (const c of thread.children || []) {
    const text = htmlToText(c.text || ""), first = text.split("\n", 1)[0];
    const parts = first.split("|").map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2 || parts[0].length > 80) continue;
    const role = parts.slice(1).find((p) => ROLE_WORD.test(p)) || "";
    if (!role) continue;
    const place = parts.slice(1).find((p) => p !== role && PLACE_HINT.test(p)) || "";
    const remote = /\bremote\b/i.test(first);
    const visa = /\bvisa\b/i.test(first) && !/\bno visa|visa sponsorship (?:is )?not/i.test(first);
    out.push(newJob({ source: "hn", company: parts[0], ext_id: String(c.id), title: role.slice(0, 140), location: place.slice(0, 120) || (remote ? "Remote" : ""), remote: remote ? true : null, visa, url: `https://news.ycombinator.com/item?id=${c.id}`, posted: isoDate(c.created_at), description: text }));
  }
  return out;
}
// ---------------------------------------------------------------- optional sources with your own free key
// Adzuna (India and 15+ countries, every kind of job) and Jooble (India). Each user signs up for a free key;
// keys stay in this browser. Where a site does not let a web page read it, the JobKit server on your
// computer (python3 -m jobkit serve) fetches it for you; on a website it is reported as not available.
let proxy = null;
export const setProxy = (fn) => { proxy = fn; };
async function getJson(url, { method = "GET", body } = {}) {
  try {
    if (method === "GET") return await fetchJson(url, { retries: 0 });
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
    return await r.json();
  } catch (e) {
    if (e.status || !proxy) throw e;
    return proxy({ url, method, body });
  }
}
export const ADZUNA_COUNTRIES = { in: "India", gb: "United Kingdom", us: "United States", de: "Germany", ca: "Canada", au: "Australia", sg: "Singapore", nl: "Netherlands", fr: "France", nz: "New Zealand", za: "South Africa", pl: "Poland", it: "Italy", es: "Spain", at: "Austria", be: "Belgium", br: "Brazil", mx: "Mexico", ch: "Switzerland" };
async function adzuna(prefs, opts = {}) {
  const k = opts.keys?.adzuna || {};
  if (!k.app_id || !k.app_key) return [];
  const countries = (k.countries?.length ? k.countries : ["in"]).filter((c) => ADZUNA_COUNTRIES[c]);
  const queries = opts.everything ? [""] : (prefs.search_words || []).slice(0, 6);
  const out = [], seen = new Set();
  for (const c of countries) for (const what of queries) for (const page of opts.everything ? [1, 2, 3] : [1]) {
    const url = `https://api.adzuna.com/v1/api/jobs/${c}/search/${page}?app_id=${enc(k.app_id)}&app_key=${enc(k.app_key)}&results_per_page=50&max_days_old=30${what ? `&what=${enc(what)}` : ""}&content-type=application/json`;
    const data = await getJson(url);
    for (const j of data.results || []) {
      if (seen.has(j.id)) continue; seen.add(j.id);
      const lo = j.salary_min, hi = j.salary_max;
      out.push(newJob({ source: "adzuna", company: j.company?.display_name || "", ext_id: String(j.id), title: htmlToText(j.title || ""), location: j.location?.display_name || ADZUNA_COUNTRIES[c], country: c.toUpperCase(), url: j.redirect_url || "", posted: isoDate(j.created), description: htmlToText(j.description || ""), kind: j.contract_time || "", pay: lo || hi ? { min: lo, max: hi, currency: { in: "INR", gb: "GBP", us: "USD", de: "EUR", ca: "CAD", au: "AUD", sg: "SGD" }[c] || "", period: "year" } : null }));
    }
  }
  return out;
}
async function jooble(prefs, opts = {}) {
  const key = opts.keys?.jooble?.key;
  if (!key) return [];
  const queries = opts.everything ? [""] : (prefs.search_words || []).slice(0, 6);
  const out = [], seen = new Set();
  for (const keywords of queries) for (const page of opts.everything ? [1, 2, 3] : [1]) {
    const data = await getJson(`https://jooble.org/api/${enc(key)}`, { method: "POST", body: { keywords, location: opts.keys.jooble.location || "India", page: String(page) } });
    for (const j of data.jobs || []) {
      const id = String(j.id || j.link);
      if (seen.has(id)) continue; seen.add(id);
      out.push(newJob({ source: "jooble", company: j.company || "", ext_id: id, title: htmlToText(j.title || ""), location: j.location || "", url: j.link || "", posted: isoDate(j.updated), description: htmlToText(j.snippet || ""), kind: j.type || "", pay_text: j.salary || "" }));
    }
  }
  return out;
}
export const KEY_SOURCES = { adzuna, jooble };
export const REMOTE_FEEDS = { remotive, remoteok, jobicy, himalayas, workingnomads };
// These two feeds do not send the header that lets a web page read them, so only the desktop version can.
const NO_CORS = new Set(["himalayas", "workingnomads"]);
const IN_BROWSER = typeof document !== "undefined";
export const CREDIT = { adzuna: "Adzuna", jooble: "Jooble", remotive: "Remotive", remoteok: "Remote OK", jobicy: "Jobicy", himalayas: "Himalayas", workingnomads: "Working Nomads", arbeitnow: "Arbeitnow", hn: "Hacker News" };

async function pool(tasks, size, worker) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, async () => { while (i < tasks.length) await worker(tasks[i++]); }));
}

// One name per source: "greenhouse|acme" for a company board, the feed's name for a feed.
export const sourceKey = (b) => `${b.ats}|${String(b.slug).toLowerCase()}`;
export const FEEDS = { remotive: "Remotive (remote jobs, all fields)", remoteok: "Remote OK (remote jobs)", jobicy: "Jobicy (remote jobs, all industries)", himalayas: "Himalayas (remote jobs)", workingnomads: "Working Nomads (remote jobs)", arbeitnow: "Arbeitnow (Germany and Europe)", hn: "Hacker News: Who is hiring" };
// Fetch every source that is switched on. Returns {jobs, boardsOk, errors, runs: [{key, n, error}]}.
export async function collect(prefs, { only = null, wanted = null, log = () => {}, extraBoards = [], everything = false, keys = {} } = {}) {
  const opts = { everything, keys };
  const tasks = [], seen = new Set();
  // sources you switched off on the Job market page (board keys "ats|slug", or feed names)
  const off = new Set((prefs.sources?.off || []).map((x) => String(x).toLowerCase()));
  for (const b of [...(prefs.company_boards || []), ...extraBoards]) {
    if (!b || typeof b !== "object" || !b.slug) continue;
    const key = sourceKey(b);
    if (seen.has(key) || off.has(key)) continue; seen.add(key);
    if (!BOARD_FETCHERS[b.ats] || (only && ![b.ats, "boards", b.name].includes(only))) continue;
    tasks.push({ key, label: `${b.name} (${b.ats})`, source: b.ats, company: b.name, run: () => BOARD_FETCHERS[b.ats](b.name, b.slug, wanted) });
  }
  const sw = prefs.sources || {};
  const skipped = [];
  if (sw.remote_feeds !== false) for (const [name, f] of Object.entries(REMOTE_FEEDS)) {
    if (only && ![name, "feeds"].includes(only)) continue;
    if (IN_BROWSER && NO_CORS.has(name)) { skipped.push(`${CREDIT[name]}: does not allow reading from a web page (the desktop version reads it)`); continue; }
    if (off.has(name)) continue;
    tasks.push({ key: name, label: name, source: name, run: () => f(prefs, opts) });
  }
  if ((sw.germany_visa_feed !== false || everything) && !off.has("arbeitnow") && (!only || ["arbeitnow", "feeds"].includes(only))) tasks.push({ key: "arbeitnow", label: "arbeitnow", source: "arbeitnow", run: () => arbeitnow(opts) });
  for (const [name, f] of Object.entries(KEY_SOURCES)) if (keys?.[name] && sw[name] !== false && !off.has(name) && (!only || [name, "feeds"].includes(only))) tasks.push({ key: name, label: CREDIT[name], source: name, run: () => f(prefs, opts) });
  if (sw.hn_whos_hiring !== false && !off.has("hn") && (!only || ["hn", "feeds"].includes(only))) tasks.push({ key: "hn", label: "Hacker News: Who is hiring", source: "hn", run: hnWhosHiring });
  const jobs = [], boardsOk = new Set(), errors = [...skipped], runs = [];
  let done = 0;
  await pool(tasks, 8, async (t) => {
    try {
      const found = await t.run();
      jobs.push(...found);
      if (t.company) boardsOk.add(`${t.source}|${t.company}`);
      runs.push({ key: t.key, n: found.length });
      log(`${t.label}: ${found.length} jobs`, ++done / tasks.length);
    } catch (e) {
      const why = /Failed to fetch|NetworkError|Load failed/i.test(String(e.message)) ? "this feed does not allow reading from a web page (or is offline)" : String(e.message).slice(0, 120);
      errors.push(`${t.label}: ${why}`);
      runs.push({ key: t.key, n: 0, error: why });
      log(`${t.label}: failed`, ++done / tasks.length);
    }
  });
  return { jobs, boardsOk, errors, runs };
}

const BOARD_URLS = [["greenhouse", /greenhouse\.io\/(?:embed\/job_app\?for=)?([\w-]+)\/jobs\/(\d+)/], ["lever", /jobs\.(?:eu\.)?lever\.co\/([\w-]+)\/([0-9a-f-]{36})/], ["ashby", /jobs\.ashbyhq\.com\/([\w.%-]+)\/([0-9a-f-]{36})/], ["workable", /apply\.workable\.com\/([\w-]+)\/j\/([A-Z0-9]+)/], ["smartrecruiters", /jobs\.smartrecruiters\.com\/([\w-]+)\/(\d+)/]];
export async function fromBoardUrl(url, company = null) {
  for (const [ats, re] of BOARD_URLS) {
    const m = String(url || "").match(re);
    if (!m) continue;
    const [, slug, extId] = m;
    const name = company || slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    for (const job of await BOARD_FETCHERS[ats](name, slug, null)) if (job.ext_id === extId) return job;
  }
  return null;
}

// Find a company's board by trying the usual slugs on each service (like `jobkit boards`).
export async function findBoards(name) {
  const base = String(name).toLowerCase().trim();
  const slugs = [...new Set([base.replace(/[^a-z0-9]+/g, ""), base.replace(/[^a-z0-9]+/g, "-"), base.replace(/\s+(ai|inc|labs?|technologies|tech)$/, "").replace(/[^a-z0-9]+/g, "")])].filter(Boolean);
  const found = [];
  await Promise.all(Object.entries(BOARD_FETCHERS).filter(([a]) => a !== "smartrecruiters").flatMap(([ats, f]) => slugs.map(async (slug) => {
    try { const jobs = await f(name, slug); if (jobs.length || ats !== "workable") found.push({ name, ats, slug, jobs: jobs.length }); } catch { /* not on this service */ }
  })));
  const uniq = new Map(found.map((b) => [`${b.ats}|${b.slug}`, b]));
  return [...uniq.values()].sort((a, b) => b.jobs - a.jobs);
}
