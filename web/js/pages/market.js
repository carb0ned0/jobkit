// Job market: a research page over every posting JobKit reads. Overview with trends, Explore with filters
// (your preset or everything), AI Insights that improve on each run, Sources, and a Research log.
import * as state from "../state.js";
import * as market from "../core/market.js";
import { $, $$, $main, S, html, raw, esc, api, post, put, setMain, setHTML, on, toast, withBusy, debounce, pct, num, shortDate, when, icon, listen } from "../ui/dom.js";
import { NEED_TONE, NEED_TEXT, badge, bar, extLink, empty, ring, pips, tip, card, kpi, pageHead, notice, select, segmented, startTask, md, iconTitle, openModal, download } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as ai from "../ai/providers.js";
import * as features from "../ai/features.js";
import * as memory from "../ai/memory.js";
import * as charts from "../ui/charts.js";
import * as presets from "../presets.js";
import * as sources from "../core/sources.js";
import { presetMatch, filterPostings, parseBoards } from "../market-filter.js";
export { presetMatch, filterPostings };
import { CATALOG, roleDetail } from "../core/market.js";
import * as jt from "../job-trends.js";
import * as customRoles from "../custom-roles.js";
import { rolesEditor, roleHandlers, roleKeydown, roleChange, addOwn } from "../ui/roles-editor.js";

const TABS = [["overview", "Overview", "chart"], ["search", "Search a job", "search"], ["explore", "Explore postings", "search"], ["insights", "Insights", "spark"], ["sources", "Sources", "layers"], ["log", "Research log", "clock"]];
const PLACES = [["", "Any place"], ["india", "India"], ["remote", "Remote"], ["remote_limited", "Remote, limited"], ["abroad", "Abroad"], ["unknown", "Not stated"]];
const ROLE_NAME = () => Object.fromEntries([...CATALOG.roles.map((r) => [r.id, r.name]), ["other-eng", "Other engineering"], ["non-tech", "Other jobs"]]);
const daysOld = (iso) => (iso ? Math.round((Date.now() - new Date(iso)) / 86400000) : null);

export async function viewMarket() {
  const tab = TABS.some(([t]) => t === S.params.get("tab")) ? S.params.get("tab") : "overview";
  const d = await api("/learn/market");
  const prefs = state.prefs() || {};
  let items = state.get("postings")?.items || [];
  // Sort saved postings again whenever the kinds of job change (new families, or your own kinds of job).
  const sig = market.CATALOG.roles.map((r) => r.id).join(",");
  if (items.length && state.get("postings")?.sorted !== sig) {
    items = items.map((x) => ({ ...x, role: market.classify(x.title || "") }));
    await state.set("postings", { ...state.get("postings"), items, sorted: sig });
  }
  const f = (S.marketFilter ||= { preset: false, role: "", group: "", place: "", years: "", pay: "", days: "", company: "", q: "", sort: "new", page: 0 });
  const head = pageHead("Job market", "A research page over every posting JobKit reads, with trends and AI insights that get better each run.",
    html`<button data-act="search-all" title="Reads every company board JobKit knows (it finds more each run) and every feed, every kind of job, with no filters">${icon("search")} Search everything</button><button class="primary" data-act="insight">${icon("spark")} New insight</button>`);
  const tabs = html`<div class="tabs">${TABS.map(([id, label, ic]) => html`<a class="${tab === id ? "on" : ""}" href="#/learn/market?tab=${id}">${label}</a>`)}</div>`;
  const presetBar = html`<div class="preset-bar"><span class="ic" data-area="jobs">${icon("filter")}</span><label class="check"><input type="checkbox" data-act="use-preset" ${f.preset ? raw("checked") : ""}> Only my preset</label>${select("preset-pick", presets.list(prefs).map((p) => [p.id, p.name]), presets.activeId(prefs), "Preset")}</div>`;
  const body = { overview: overviewTab, search: searchTab, explore: exploreTab, insights: insightsTab, sources: sourcesTab, log: logTab }[tab](d, items, f, prefs);
  setMain(html`${head}${tabs}${["overview", "explore"].includes(tab) ? presetBar : ""}${body}`);
  const reload = () => viewMarket();
  let draft = null;
  const getDraft = () => (draft ||= JSON.parse(JSON.stringify(state.prefs() || {})));
  const rolesSaved = async () => { const p = draft; draft = null; await put("/settings", { data: p }); customRoles.applyCustomRoles(p); reload(); };
  const roleActs = roleHandlers(getDraft, rolesSaved);
  listen("keydown", (e) => roleKeydown(e, roleActs));
  listen("change", (e) => roleChange(e, getDraft, rolesSaved));
  on({
    "search-all": () => startTask(post("/search", { deep: true }), reload),
    insight: (el) => writeInsight(el, d, items, f, prefs).then(() => { location.hash = "#/learn/market?tab=insights"; }),
    "use-preset": (el) => { f.preset = el.checked; f.page = 0; reload(); },
    page: (el) => { f.page = Math.max(0, f.page + Number(el.dataset.d)); reload(); },
    add: async (el) => { const x = items.find((i) => i.k === el.dataset.k); const r = await post("/jobs/quick", x); toast(r.created ? `Added to your jobs as #${r.job.number}` : `Already in your jobs as #${r.job.number}`); },
    companies: (el) => suggestCompanies(el, prefs),
    addboard: async (el) => { const p = state.prefs(); presets.capture(p); (p.company_boards ||= []).push({ name: el.dataset.name, ats: el.dataset.ats, slug: el.dataset.slug }); presets.capture(p); await put("/settings", { data: p }); memory.add("market", { did: `added the ${el.dataset.name} board`, worked: "more postings for the targets" }); el.closest("li").remove(); toast(`${el.dataset.name} will be read on every search.`); },
    srcview: (el) => { Object.assign(f, { preset: false, company: el.dataset.company || "", source: el.dataset.source || "", q: "", page: 0 }); location.hash = "#/learn/market?tab=explore"; },
    srcadd: () => boardForm(null, async (b) => { const p = state.prefs(); presets.capture(p); (p.company_boards ||= []).push(b); presets.capture(p); await put("/settings", { data: p }); toast(`Added ${b.name}`); reload(); }),
    srcedit: (el) => { const i = Number(el.dataset.i), cur = state.prefs().company_boards[i]; boardForm(cur, async (b) => { const p = state.prefs(); p.company_boards[i] = b; presets.capture(p); await put("/settings", { data: p }); toast("Saved"); reload(); }); },
    srcdel: async (el) => { const p = state.prefs(), b = p.company_boards[Number(el.dataset.i)]; if (!confirm(`Remove ${b.name}? Its postings stay in the history.`)) return; p.company_boards.splice(Number(el.dataset.i), 1); presets.capture(p); await put("/settings", { data: p }); reload(); },
    srckeep: async (el) => { const b = (state.get("discovered_boards") || []).find((x) => sources.sourceKey(x) === el.dataset.key); const p = state.prefs(); if (!(p.company_boards || []).some((x) => sources.sourceKey(x) === el.dataset.key)) (p.company_boards ||= []).push({ name: b.name, ats: b.ats, slug: b.slug }); presets.capture(p); await put("/settings", { data: p }); toast(`${b.name} is now one of your boards (read on every search)`); reload(); },
    srcforget: async (el) => { await state.set("discovered_boards", (state.get("discovered_boards") || []).filter((x) => sources.sourceKey(x) !== el.dataset.key)); toast("Removed"); reload(); },
    srcmany: () => openModal("Add many boards", html`<p class="faint small">One board per line: <span class="mono">Company, service, slug</span> (service: greenhouse, lever, ashby, workable or smartrecruiters), or a JSON list like <span class="mono">[{"name": "Acme", "ats": "lever", "slug": "acme"}]</span>. Every line is checked; wrong lines are skipped and listed.</p><textarea name="text" rows="8" placeholder="Acme, greenhouse, acme&#10;Zed Bank, lever, zedbank"></textarea>`,
      async (form) => {
        const { boards, bad } = parseBoards(form.text || "");
        const p = state.prefs(), have = new Set((p.company_boards || []).map(sources.sourceKey));
        const fresh = boards.filter((b) => !have.has(sources.sourceKey(b)));
        (p.company_boards ||= []).push(...fresh); presets.capture(p); await put("/settings", { data: p });
        toast(`${fresh.length} boards added${bad.length ? `; ${bad.length} lines skipped (${bad.slice(0, 3).join("; ")})` : ""}`); reload();
      }, "Add them", { wide: true }),
    srcexport: () => { const p = state.prefs(), rows = [["name", "service", "slug", "list", "on", "last_postings", "last_error"], ...[["mine", p.company_boards || []], ["found", state.get("discovered_boards") || []], ["starter", CATALOG.boards || []]].flatMap(([list, bs]) => bs.map((b) => { const k = sources.sourceKey(b), r = (state.get("source_runs") || {})[k] || {}; return [b.name, b.ats, b.slug, list, (p.sources?.off || []).includes(k) ? "no" : "yes", r.n ?? "", r.error || ""]; }))]; download("jobkit-sources.csv", toCsv(rows), "text/csv"); },
    postexport: () => { const rows = [["title", "company", "location", "place", "kind_of_job", "years", "pay_min_lpa", "pay_max_lpa", "posted", "source", "url", "seen"], ...items.map((x) => [x.title, x.company, x.location, x.place, x.role, x.years ?? "", x.pay_min ?? "", x.pay_max ?? "", x.posted, x.source, x.url, x.seen])]; download("jobkit-postings.csv", toCsv(rows), "text/csv"); toast(`${items.length} postings exported`); },
    jqpostings: () => { Object.assign(f, { preset: false, company: "", source: "", role: "", group: "", q: (f.jq || "").split(",")[0].trim(), page: 0 }); location.hash = "#/learn/market?tab=explore"; },
    jqrun: (el) => { f.jq = el.dataset.q; location.hash = "#/learn/market?tab=search"; reload(); },
    track: async (el) => {
      const t = jt.trends(items, f.jq), name = f.jq.trim().replace(/\b\w/g, (c) => c.toUpperCase());
      const words = [...jt.parseQuery(f.jq).map((p) => p.join(" ")), ...t.titles.map((x) => x.label.toLowerCase()).filter((x) => !/[,()|/—–-]/.test(x) && x.split(" ").length <= 4).slice(0, 4)];
      addOwn(getDraft(), name, words, `Your own kind of job, from a search for “${f.jq}”.`); await rolesSaved();
      toast(`${name} is now one of your kinds of job. Postings are sorted again.`);
    },
    ...roleActs,
    delinsight: async (el) => { const list = state.get("insights") || []; list.splice(Number(el.dataset.i), 1); await state.set("insights", list); reload(); },
  });
  listen("submit", (e) => { if (!e.target.matches("[data-jq-form]")) return; e.preventDefault(); const q = new FormData(e.target).get("jq")?.toString().trim(); if (!q) return; f.jq = q; rememberSearch(q); if (tab === "search") reload(); else location.hash = "#/learn/market?tab=search"; });
  listen("input", (e) => { if (e.target.id !== "jq") return; const list = document.getElementById("jq-list"); if (list) list.innerHTML = [...new Set([...jt.titleSuggestions(items, e.target.value), ...CATALOG.roles.filter((r) => r.name.toLowerCase().includes(e.target.value.toLowerCase())).map((r) => r.name)])].slice(0, 10).map((t) => `<option value="${esc(t)}">`).join(""); });
  listen("change", async (e) => {
    const id = e.target.id;
    if (e.target.dataset.srcOn) { const p = state.prefs(), k = e.target.dataset.srcOn, set = new Set(p.sources?.off || []); if (e.target.checked) set.delete(k); else set.add(k); p.sources = { ...(p.sources || {}), off: [...set] }; presets.capture(p); await put("/settings", { data: p }); toast(e.target.checked ? "On: read by the next search" : "Off: skipped by the next search"); e.target.closest("tr")?.classList.toggle("src-off", !e.target.checked); return; }
    if (id === "preset-pick") { const p = state.prefs(); presets.switchTo(p, e.target.value, CATALOG.roles); await put("/settings", { data: p }); toast(`Preset: ${presets.active(p).name}`); reload(); return; }
    const key = { "fx-role": "role", "fx-group": "group", "fx-place": "place", "fx-years": "years", "fx-pay": "pay", "fx-days": "days", "fx-sort": "sort" }[id];
    if (key) { f[key] = e.target.value; f.page = 0; reload(); }
  });
  listen("input", debounce((e) => { const key = { "fx-q": "q", "fx-company": "company" }[e.target.id]; if (key) { f[key] = e.target.value; f.page = 0; const pos = e.target.selectionStart; reload().then(() => { const el = document.getElementById(e.target.id); el?.focus(); el?.setSelectionRange(pos, pos); }); } }, 350));
}

function overviewTab(d, items, f, prefs) {
  const m = d.demand, names = ROLE_NAME();
  const view = f.preset ? items.filter((x) => presetMatch(x, prefs)) : items;
  const snaps = state.allSnaps();
  const targets = (state.learning().targets || []).slice(0, 4);
  const trend = targets.map((id) => ({ name: names[id] || id, points: snaps.map((s) => { const tot = Object.entries(s.roles).filter(([k]) => !["other-eng", "non-tech"].includes(k)).reduce((a, [, v]) => a + v.count, 0) || 1; return { x: s.date, y: Math.round((1000 * (s.roles[id]?.count || 0)) / tot) / 10 }; }) }));
  const place = {}; for (const x of view) place[x.place || "unknown"] = (place[x.place || "unknown"] || 0) + 1;
  const comp = {}; for (const x of view) comp[x.company] = (comp[x.company] || 0) + 1;
  const roleCount = {}; for (const x of items) roleCount[x.role] = (roleCount[x.role] || 0) + 1;
  const entry = view.filter((x) => x.years != null && x.years <= 1).length, withYears = view.filter((x) => x.years != null).length;
  const pays = view.filter((x) => x.pay_min && x.place === "india").map((x) => (x.pay_min + x.pay_max) / 2).sort((a, b) => a - b);
  const medPay = pays.length >= 5 ? Math.round(pays[pays.length >> 1] * 10) / 10 : null;
  const t0 = targets[0], det = t0 ? roleDetail(t0, snaps) : null;
  const skills = det ? Object.entries(det.skills).sort((a, b) => b[1].any_pct - a[1].any_pct).slice(0, 8).map(([id, s]) => ({ label: s.name, value: s.any_pct, href: `#/learn/skill/${id}` })) : [];
  const finder = html`<form class="jq-form card-lite" data-jq-form><span class="ic" data-area="market">${icon("search")}</span><input id="jq" name="jq" list="jq-list" type="search" enterkeyhint="search" placeholder="Search any job title, for example “data analyst” or “pilot”" aria-label="Search any job title" autocomplete="off"><datalist id="jq-list"></datalist><button class="primary small" type="submit">See its trend</button></form>`;
  if (!items.length) return html`${notice("No postings yet. Press “Search everything” to read every board and feed (2 to 4 minutes). Each search adds to the history, so trends appear over time.", "", "info")}`;
  return html`${finder}<div class="kpis stagger">
      ${kpi(f.preset ? "Postings for your preset" : "Postings read", num(view.length), `of ${num(items.length)} in the last 30 days`, "#/learn/market?tab=explore")}
      ${kpi("Companies", num(Object.keys(comp).length), "hiring in this view", "#/learn/market?tab=explore")}
      ${kpi("Entry-level", withYears ? pct((100 * entry) / withYears) : "–", "ask for 1 year or less", "#/learn/market?tab=explore")}
      ${kpi("Pay in India", medPay != null ? `${medPay} LPA` : "–", medPay != null ? `median of ${pays.length} India postings that print pay` : `India postings with pay: ${pays.length} (5 needed)`, "#/learn/market?tab=explore")}
    </div>
    <div class="grid-2">
      ${card(iconTitle("trend", "Share of postings for your targets", "market"), charts.line(trend, { unit: "%", label: "Share of engineering postings per target job over time" }), "", `${snaps.length} snapshots`)}
      ${card(iconTitle("map", "Where the jobs are", "market"), charts.donut(Object.entries(place).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: (PLACES.find((p) => p[0] === k) || [k, k])[1], value: v })), { center: num(view.length), label: "Postings by place" }))}
    </div>
    <div class="grid-2">
      ${card(iconTitle("chart", "Kinds of job (all postings)", "market"), charts.bars(Object.entries(roleCount).filter(([k]) => !["non-tech", "other-eng"].includes(k)).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => ({ label: names[k] || k, value: v, href: CATALOG.roles.some((r) => r.id === k) ? `#/learn/role/${k}` : "" })), { color: "var(--c-market)" }), "", `${num(Object.keys(roleCount).length)} kinds of job · plus ${num(roleCount["other-eng"] || 0)} other engineering and ${num(roleCount["non-tech"] || 0)} not yet sorted`)}
      ${card(iconTitle("jobs", "Companies hiring most", "jobs"), charts.bars(Object.entries(comp).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => ({ label: k, value: v })), { color: "var(--c-jobs)" }))}
    </div>
    ${t0 ? card(iconTitle("target", `Skills ${names[t0] || t0} postings ask for`, "learn"), charts.bars(skills, { unit: "%", color: "var(--c-learn)" }), html`<a href="#/learn/needed">Skills you need →</a>`, "Share of postings that name each skill") : ""}
    ${m.available ? card("All kinds of job", html`<div class="table-wrap"><table><thead><tr><th>Kind of job</th><th>Postings</th><th>Trend</th><th>Entry-level</th><th>Years asked</th><th>Pay in India</th></tr></thead><tbody>
      ${m.roles.map((r) => html`<tr><td><a href="#/learn/role/${r.id}"><strong>${r.name}</strong></a><br><span class="faint small">${r.group}</span></td><td class="nowrap">${num(r.count)} <span class="faint">(${pct(r.share)})</span></td>
        <td class="nowrap">${r.trend == null ? "–" : r.trend > 0 ? badge(`▲ ${r.trend} pts`, "good") : r.trend < 0 ? badge(`▼ ${Math.abs(r.trend)} pts`, "bad") : "flat"}</td><td>${pct(r.entry_pct)}</td><td>${r.years_median == null ? "–" : `${r.years_median} yrs`}</td><td>${r.pay_india.median_lpa != null ? `${r.pay_india.median_lpa} LPA` : "–"}</td></tr>`)}</tbody></table></div>`, "", `From the snapshot of ${shortDate(m.date)}`) : ""}`;
}

// Search any job title: its trend and details from the postings you have, even when it is not a listed kind of job.
async function rememberSearch(q) {
  const meta = state.get("meta") || {}, list = [q, ...(meta.job_searches || []).filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
  await state.set("meta", { ...meta, job_searches: list });
}
function searchTab(d, items, f, prefs) {
  const names = ROLE_NAME(), q = f.jq || "", mine = prefs.ui?.custom_roles || [], recent = state.get("meta")?.job_searches || [];
  const form = html`<form class="jq-form card-lite" data-jq-form><span class="ic" data-area="market">${icon("search")}</span><input id="jq" name="jq" list="jq-list" type="search" enterkeyhint="search" value="${q}" placeholder="Any job title: “data analyst”, “pilot”, “bakery manager”. Use a comma for either one." aria-label="Search any job title" autocomplete="off"><datalist id="jq-list"></datalist><button class="primary small" type="submit">See its trend</button></form>
    ${recent.length ? html`<div class="chips mt-sm"><span class="faint small">Recent:</span>${recent.map((r) => html`<button type="button" class="chip" data-act="jqrun" data-q="${r}">${r}</button>`)}</div>` : ""}`;
  let result = "";
  if (q) {
    const t = jt.trends(items, q), tracked = mine.some((r) => r.name.toLowerCase() === q.trim().toLowerCase());
    const plabel = (k) => (PLACES.find((p) => p[0] === k) || [k, k])[1];
    result = t.n ? html`<div class="kpis stagger mt">
        ${kpi("Postings", num(t.n), `${t.share < 0.1 ? "<0.1" : t.share.toFixed(1)}% of ${num(items.length)} read`, "#/learn/market?tab=explore")}
        ${kpi("Last 4 weeks", t.change == null ? "new" : `${t.change > 0 ? "▲" : t.change < 0 ? "▼" : ""} ${Math.abs(t.change)}%`, "compared with the 4 weeks before", "#/learn/market?tab=search")}
        ${kpi("Entry-level", t.withYears ? pct((100 * t.entry) / t.withYears) : "–", t.withYears ? `of ${t.withYears} that say the years` : "no years stated", "#/learn/market?tab=search")}
        ${kpi("Pay in India", t.pay ? `${t.pay.median} LPA` : "–", t.pay ? `median of ${t.pay.n} that print pay` : "fewer than 3 print pay", "#/learn/market?tab=search")}
      </div>
      <div class="row">${tracked ? badge("one of your kinds of job", "good") : html`<button class="primary small" data-act="track">${icon("plus")} Track this as a kind of job</button>`}<button class="small" data-act="jqpostings">See these postings</button><span class="faint small">Tracking sorts these postings under their own kind of job everywhere (market, skills, plan).</span></div>
      <div class="grid-2">
        ${card(iconTitle("trend", `Postings per week: ${t.q}`, "market"), charts.line([{ name: t.q, points: t.weeks.map((w) => ({ x: w.x, y: w.y })) }], { label: `Postings per week for ${t.q}` }), "", "By the day each posting was first seen")}
        ${card(iconTitle("map", "Where", "market"), charts.donut(t.places.map((x) => ({ label: plabel(x.label), value: x.value })), { center: num(t.n), label: "Postings by place" }))}
      </div>
      <div class="grid-2">
        ${card(iconTitle("jobs", "Companies hiring", "jobs"), charts.bars(t.companies, { color: "var(--c-jobs)" }))}
        ${card(iconTitle("file", "Titles employers use", "market"), html`<ul class="list">${t.titles.map((x) => html`<li class="spread"><button type="button" class="linkish" data-act="jqrun" data-q="${x.label}">${x.label}</button><span class="faint small">${x.value}</span></li>`)}</ul>`, "", "Click one to see only that title")}
      </div>
      ${card(iconTitle("chart", "Sorted under these kinds of job", "market"), html`<div class="chips">${t.roles.map((x) => html`<span class="chip">${names[x.label] || x.label} · ${x.value}</span>`)}</div>`)}`
      : html`<div class="mt">${notice(html`No posting titles match “${q}” yet. Press <strong>Search everything</strong> to read more boards, or track it so every future search sorts these jobs for you.`, "", "info")}<div class="row mt-sm">${tracked ? "" : html`<button class="small primary" data-act="track">${icon("plus")} Track this as a kind of job</button>`}</div></div>`;
  }
  const counts = {}; for (const x of items) if (x.role) counts[x.role] = (counts[x.role] || 0) + 1;
  const panel = card(iconTitle("target", "Kinds of job you want", "market"), html`<p class="faint small">Your job search looks for these titles, and postings are sorted under them. Add any job of your own; the number shows how many saved postings it has.</p>${rolesEditor(prefs, { compact: true, counts })}`);
  return html`${form}${result}${panel}`;
}

function exploreTab(d, items, f, prefs) {
  const names = ROLE_NAME(), groups = [...new Set(CATALOG.roles.map((r) => r.group))];
  let rows = filterPostings(items, f, prefs);
  const sorts = { new: (a, b) => String(b.posted).localeCompare(String(a.posted)), pay: (a, b) => (b.pay_max || 0) - (a.pay_max || 0), company: (a, b) => a.company.localeCompare(b.company) };
  rows = rows.sort(sorts[f.sort] || sorts.new);
  const per = 50, pages = Math.max(1, Math.ceil(rows.length / per)), page = Math.min(f.page, pages - 1);
  return html`<div class="filters">
      <input id="fx-q" type="search" enterkeyhint="search" placeholder="Search title, company, place" value="${f.q}" aria-label="Search postings">
      ${select("fx-role", [["", "Any kind of job"], ...CATALOG.roles.map((r) => [r.id, r.name]), ["other-eng", "Other engineering"], ["non-tech", "Other jobs"]], f.role, "Kind of job")}
      ${select("fx-group", [["", "Any area"], ...groups.map((g) => [g, g])], f.group, "Area")}
      ${select("fx-place", PLACES, f.place, "Place")}
      ${select("fx-years", [["", "Any experience"], [0, "Fresher"], [1, "Up to 1 year"], [2, "Up to 2 years"], [3, "Up to 3 years"], [5, "Up to 5 years"]], f.years, "Experience")}
      ${select("fx-pay", [["", "Any pay"], [6, "6+ LPA"], [10, "10+ LPA"], [15, "15+ LPA"], [25, "25+ LPA"]], f.pay, "Pay")}
      ${select("fx-days", [["", "Any date"], [3, "Last 3 days"], [7, "Last week"], [14, "Last 2 weeks"], [30, "Last month"]], f.days, "Posted")}
      <input id="fx-company" placeholder="Company" value="${f.company}" aria-label="Company">
      ${select("fx-sort", [["new", "Newest first"], ["pay", "Highest pay"], ["company", "Company A–Z"]], f.sort, "Sort")}
    </div>
    <p class="faint small">${num(rows.length)} postings${f.preset ? ` match “${presets.active(prefs).name}”` : ""} · from ${num(items.length)} read in the last 30 days, every kind of job · ${num(new Set(items.map((x) => x.company)).size)} companies</p>
    ${rows.length ? html`<div class="table-wrap"><table><thead><tr><th>Job</th><th>Place</th><th>Experience</th><th>Pay</th><th>Posted</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>
      ${rows.slice(page * per, page * per + per).map((x) => html`<tr><td><span class="title">${x.title}</span><br><span class="faint small">${x.company} · ${names[x.role] || x.role}</span></td><td class="small">${x.location || x.place || "?"}${x.visa ? html` ${badge("visa", "info")}` : ""}</td>
        <td class="nowrap small">${x.years == null ? "–" : x.years === 0 ? "entry" : `${x.years}+ yrs`}</td><td class="nowrap small">${x.pay_min ? `${x.pay_min}–${x.pay_max} LPA` : "–"}</td><td class="nowrap small">${x.posted ? shortDate(x.posted) : "–"}</td>
        <td class="nowrap"><a class="btn small ghost" href="${x.url}" target="_blank" rel="noopener noreferrer">Open ↗</a><button class="small" data-act="add" data-k="${x.k}">Add</button></td></tr>`)}</tbody></table></div>
      <div class="pager"><button class="small" data-act="page" data-d="-1" ${page === 0 ? raw("disabled") : ""}>← Previous</button><span class="faint small">Page ${page + 1} of ${pages}</span><button class="small" data-act="page" data-d="1" ${page >= pages - 1 ? raw("disabled") : ""}>Next →</button></div>`
      : empty("Nothing matches", "Loosen a filter, untick “Only my preset”, or press “Search everything”.")}`;
}

function insightsTab(d, items, f, prefs) {
  const list = state.get("insights") || [];
  const notes = memory.notes("market");
  return html`${notice(html`Each insight is written by the AI from your own job data (postings counts, skills, places, pay) and trusted reports, and says what changed since the last one. It keeps notes on what to cover better next time.`, "", "spark")}
    <div class="row mb"><button class="primary" data-act="insight">${icon("spark")} Write a new insight</button><button data-act="companies">${icon("plus")} Find more companies to cover</button></div>
    <div id="companies-out"></div>
    ${list.length ? list.map((r, i) => card(html`${iconTitle("spark", r.scope, "market")}`, html`${md(r.text)}<p class="faint small mt">Based on ${num(r.postings)} postings · ${r.model || ""}</p>`, html`<span class="faint small">${when(r.at)}</span><button class="ghost small" data-act="delinsight" data-i="${i}" aria-label="Delete this insight">✕</button>`)) : empty("No insight yet", "Press “Write a new insight”.")}
    ${notes.length ? card("What the AI will do better next time", html`<ul class="list">${notes.map((n) => html`<li><span class="faint small">${n.date}</span> ${n.next || n.worked || n.did}</li>`)}</ul>`) : ""}`;
}

// Every source JobKit reads, with its last result, and switches to turn each one off. Your own boards can be
// edited and removed; boards found by "coverage that grows" can be kept or removed; you can add one or many.
function sourcesTab(d, items, f, prefs) {
  const runs = state.get("source_runs") || {}, off = new Set((prefs.sources?.off || []).map((x) => String(x).toLowerCase()));
  const own = prefs.company_boards || [], found = state.get("discovered_boards") || [], cat = CATALOG.boards || [];
  const counted = {}; for (const x of items) counted[`${x.source}|${String(x.company).toLowerCase()}`] = (counted[`${x.source}|${String(x.company).toLowerCase()}`] || 0) + 1;
  const keys = state.get("source_keys") || {};
  const row = (key, name, kind, extra = "", actions = "") => { const r = runs[key], isOff = off.has(key); return html`<tr class="src-row ${isOff ? "src-off" : ""}"><td><strong>${name}</strong><br><span class="faint small">${kind}</span>${extra}</td>
    <td class="nowrap small">${r ? html`${r.error ? html`<span class="fail">failed</span><br><span class="faint">${r.error.slice(0, 80)}</span>` : html`${num(r.n)} postings`}<br><span class="faint">${when(r.at)}</span>` : html`<span class="faint">not read yet</span>`}</td>
    <td class="nowrap"><label class="check"><input type="checkbox" data-src-on="${key}" ${isOff ? "" : raw("checked")}> on</label></td><td class="nowrap">${actions}</td></tr>`; };
  const view = (b) => html`<button class="small ghost" data-act="srcview" data-company="${b.name}">Postings</button>`;
  const ats = ["greenhouse", "lever", "ashby", "workable", "smartrecruiters"];
  return html`${notice(html`Everything here is read from public job boards and feeds made for programs. Turn a source off and the next search skips it. <strong>Your boards</strong> are always read; the others are read by “Search everything”.`, "", "info")}
    <div class="row mb"><button class="primary" data-act="srcadd">${icon("plus")} Add a board</button><button data-act="srcmany">${icon("layers")} Add many (paste CSV or JSON)</button><button class="ghost" data-act="srcexport">${icon("file")} Export sources (CSV)</button><button class="ghost" data-act="postexport">Export postings (CSV)</button></div>
    ${card(iconTitle("jobs", `Your boards (${own.length})`, "market"), own.length ? html`<div class="table-wrap"><table><thead><tr><th>Board</th><th>Last search</th><th>Read</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>${own.map((b, i) => row(sources.sourceKey(b), b.name, `${b.ats} · ${b.slug}`, "", html`${view(b)}<button class="small ghost" data-act="srcedit" data-i="${i}">Edit</button><button class="small ghost danger" data-act="srcdel" data-i="${i}">Remove</button>`))}</tbody></table></div>` : empty("No boards of your own yet", "Add the companies you want to follow."))}
    ${card(iconTitle("layers", "Job feeds", "market"), html`<div class="table-wrap"><table><thead><tr><th>Feed</th><th>Last search</th><th>Read</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>
      ${Object.entries(sources.FEEDS).map(([k, name]) => row(k, name, "feed", "", html`<button class="small ghost" data-act="srcview" data-source="${k}">Postings</button>`))}
      ${Object.entries(sources.KEY_SOURCES).map(([k]) => row(k, k === "adzuna" ? "Adzuna (every kind of job)" : "Jooble (India)", keys[k] ? "your free key" : "needs a free key", "", keys[k] ? html`<button class="small ghost" data-act="srcview" data-source="${k}">Postings</button>` : html`<a class="btn small ghost" href="#/settings/sources">Add the key</a>`))}</tbody></table></div>`)}
    ${card(iconTitle("trend", `Found by coverage that grows (${found.length})`, "market"), found.length ? html`<div class="table-wrap"><table><thead><tr><th>Board</th><th>Last search</th><th>Read</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>${found.slice().reverse().map((b) => row(sources.sourceKey(b), b.name, `${b.ats} · ${b.slug} · found ${b.found || ""}`, "", html`${view(b)}<button class="small ghost" data-act="srckeep" data-key="${sources.sourceKey(b)}">Make it mine</button><button class="small ghost danger" data-act="srcforget" data-key="${sources.sourceKey(b)}">Remove</button>`))}</tbody></table></div>` : empty("Nothing found yet", "Run “Search everything”: JobKit then looks for more company boards by itself."))}
    <details class="card"><summary><strong>Starter list (${cat.length} boards, read by “Search everything”)</strong></summary><div class="table-wrap mt"><table><tbody>${cat.map((b) => row(sources.sourceKey(b), b.name, `${b.ats} · ${b.slug}`, "", view(b)))}</tbody></table></div></details>
    <template id="ats-opts">${ats.join(",")}</template>
    ${sourcesCard(d)}${card("Trusted reports", html`<ul class="list">${d.reports.map((r) => html`<li><div class="spread"><strong>${extLink(r.url, r.title)}</strong>${badge(r.kind, ["government", "international body"].includes(r.kind) ? "good" : "info")}</div><div class="faint small">${r.source} · ${r.region} · ${r.date}${r.age_months > 12 ? " · older than a year" : ""}</div><ul class="bullets small">${(r.findings || []).map((x) => html`<li>${x}</li>`)}</ul></li>`)}</ul>`)}${indeedCard(d)}`; }

function logTab() {
  const log = state.get("research_log") || [];
  const found = (state.get("discovered_boards") || []).slice().reverse();
  const ch = log[0]?.change, sign = (n) => (n > 0 ? `+${num(n)}` : num(n || 0));
  const growth = card(iconTitle("trend", "Coverage that grows", "market"), html`<p class="faint small">After each search JobKit looks for the job boards of companies it saw in the feeds (and a starter list from many industries). Boards that answer are read by every later “Search everything”.</p>
    <div class="grid-3 mt">${[["Postings kept (30 days)", num(log[0]?.stored ?? (state.get("postings")?.items || []).length)], ["Company boards found", num(found.length)], ["Kinds of job seen", num(log[0]?.families ?? 0)]].map(([l, v]) => html`<div class="kpi"><span class="v">${v}</span><span class="l">${l}</span></div>`)}</div>
    ${ch ? html`<p class="small mt">Since the search before: ${sign(ch.postings)} postings, ${sign(ch.companies)} companies, ${sign(ch.families)} kinds of job.</p>` : ""}
    ${found.length ? html`<details class="mt"><summary class="small">Boards found so far (${found.length})</summary><p class="small">${found.slice(0, 80).map((b) => `${b.name} (${b.ats}, ${b.jobs} jobs)`).join(" · ")}</p></details>` : ""}`);
  return html`${growth}${card(iconTitle("clock", "Every search", "market"), log.length ? html`<div class="table-wrap"><table><thead><tr><th>When</th><th>Kind</th><th>Postings</th><th>Companies</th><th>Kinds of job</th><th>Boards</th><th>New boards</th><th>Problems</th></tr></thead><tbody>${log.map((r) => html`<tr><td class="nowrap small">${when(r.at)}</td><td>${r.deep ? badge("everything", "accent") : "normal"}</td><td>${num(r.fetched)}</td><td>${num(r.companies)}</td><td>${r.families ?? "–"}</td><td>${num(r.boards)}</td><td>${r.discovered ?? "–"}</td><td class="small">${(r.errors || []).length ? r.errors.join("; ") : "none"}</td></tr>`)}</tbody></table></div>` : empty("No search yet"))}
    ${card("Coverage by source (last search)", log[0] ? charts.bars(Object.entries(log[0].bySource || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, value: v })), { color: "var(--c-market)" }) : empty("No data yet"))}`;
}

// Write an insight report with the AI, from your data. Memory area "market" carries what to improve.
async function writeInsight(el, d, items, f, prefs) {
  if (!needAI()) return;
  const view = f.preset ? items.filter((x) => presetMatch(x, prefs)) : items;
  const names = ROLE_NAME(), rc = {}, place = {}, comp = {};
  for (const x of view) { rc[x.role] = (rc[x.role] || 0) + 1; place[x.place] = (place[x.place] || 0) + 1; comp[x.company] = (comp[x.company] || 0) + 1; }
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${names[k] || k}: ${v}`).join("; ");
  const targets = state.learning().targets || [];
  const skills = targets.map((t) => { const det = roleDetail(t, state.allSnaps()); return det ? `${names[t]}: ${Object.values(det.skills).sort((a, b) => b.any_pct - a.any_pct).slice(0, 8).map((s) => `${s.name} ${s.any_pct}%`).join(", ")}` : ""; }).filter(Boolean).join("\n");
  const prev = (state.get("insights") || [])[0];
  const scope = f.preset ? `Preset: ${presets.active(prefs).name}` : "Whole job market";
  const summary = `Scope: ${scope}\nPostings in view: ${view.length} (of ${items.length} read in 30 days)\nKinds of job: ${top(rc, 10)}\nPlaces: ${top(place, 6)}\nTop companies: ${top(comp, 12)}\nEntry-level (≤1 year): ${view.filter((x) => x.years != null && x.years <= 1).length}\nSkills named for target jobs:\n${skills}\nTrusted reports: ${d.reports.slice(0, 6).map((r) => `${r.title} (${r.source}, ${r.date})`).join("; ")}\n${prev ? `Last insight (${prev.at.slice(0, 10)}): ${prev.text.slice(0, 700)}` : ""}`;
  const out = await withBusy(el, () => features.marketInsight(summary), "Writing…");
  const list = state.get("insights") || [];
  await state.set("insights", [{ at: new Date().toISOString(), scope, text: out.text || "", postings: view.length, model: ai.status().text }, ...list].slice(0, 20));
  toast("New insight ready.");
}

// The AI names companies that hire for your targets; each is checked live for an open job board before it is offered.
async function suggestCompanies(el, prefs) {
  if (!needAI()) return;
  const names = ROLE_NAME(), targets = (state.learning().targets || []).map((t) => names[t] || t);
  const known = (prefs.company_boards || []).map((b) => b.name);
  const out = await withBusy(el, () => features.suggestCompanies(targets, known), "Thinking…");
  const box = $("#companies-out");
  setHTML(box, card("Checking each company for an open job board…", html`<span class="skel"></span><span class="skel"></span>`));
  const found = [];
  for (const c of (out.companies || []).slice(0, 10)) {
    try { const r = await post("/boards/probe", { name: c.name }); if (r.hits?.[0]) found.push({ ...r.hits[0], why: c.why }); } catch { /* not found */ }
    setHTML(box, card(`Checked ${found.length ? `${found.length} found` : "…"}`, html`<span class="skel"></span>`));
  }
  memory.add("market", { did: `suggested ${(out.companies || []).length} companies`, worked: `${found.length} had open job boards`, didnt: `${(out.companies || []).length - found.length} had no readable board`, next: "suggest companies known to use Greenhouse, Lever or Ashby" });
  setHTML(box, card(iconTitle("plus", `Companies to cover (${found.length} with open boards)`, "jobs"), found.length ? html`<ul class="list">${found.map((h) => html`<li class="spread"><span><strong>${h.name}</strong> · ${h.ats} · ${h.jobs} jobs (${h.in_india} in India)<br><span class="faint small">${h.why || ""} — e.g. ${h.sample.slice(0, 2).join("; ")}</span></span><button class="small primary" data-act="addboard" data-name="${h.name}" data-ats="${h.ats}" data-slug="${h.slug}">Add to my searches</button></li>`)}</ul>` : empty("None found this time", "The AI will remember and try different companies next time.")));
}

function indeedCard(d) {
  const data = d.indeed?.countries || {};
  const codes = Object.keys(data);
  const pick = S.indeedCountry && data[S.indeedCountry] ? S.indeedCountry : codes[0];
  const c = data[pick];
  const all = { AU: "Australia", CA: "Canada", DE: "Germany", FR: "France", GB: "United Kingdom", US: "United States" };
  const rows = c ? [...c.sectors.filter((s) => s.tech), ...c.sectors.filter((s) => !s.tech).slice(0, 5)] : [];
  return card("Demand abroad by kind of work", html`
    ${c ? html`<div class="tabs">${codes.map((k) => html`<button class="${k === pick ? "on" : ""}" data-act="country" data-c="${k}">${data[k].country}</button>`)}</div>
      <p class="faint">Job postings index up to ${shortDate(c.date)}. 100 = the level of February 2020; higher means more postings than then.</p>
      <div class="table-wrap"><table><thead><tr><th>Kind of work</th><th>Index</th><th>Last 90 days</th></tr></thead><tbody>${rows.map((s) => html`<tr><td>${s.sector} ${s.tech ? badge("tech", "info") : ""}</td><td>${s.index}</td><td>${s.change_90d == null ? "–" : `${s.change_90d > 0 ? "+" : ""}${s.change_90d}%`}</td></tr>`)}</tbody></table></div>`
      : html`<p class="muted">Not available yet. It is refreshed weekly on the website.</p>`}
    <details class="mt"><summary>Countries to download</summary><div class="chips mt">${Object.entries(all).map(([k, v]) => html`<label class="check chip"><input type="checkbox" data-country="${k}" ${d.countries.includes(k) ? raw("checked") : ""}> ${v}</label>`)}</div><button class="small mt" data-act="countries">Save countries</button></details>
    <p class="faint mt">Source: Indeed Hiring Lab job postings tracker, used under CC BY 4.0.</p>`);
}
function sourcesCard(d) {
  const t = d.taxonomy || {};
  const rows = [
    ["Company job boards", "Jobs that employers publish on Greenhouse, Lever, Ashby, Workable and SmartRecruiters, read through the open data those services provide.", "every search"],
    ["Job feeds", "Remotive, Remote OK, Jobicy, Himalayas, Working Nomads and Arbeitnow. Each job links back to its source, as their terms ask.", "every search"],
    ["Hacker News: Who is hiring", "A monthly thread where companies post their own jobs.", "every search"],
    ["O*NET (US Department of Labor)", "The software and technologies each occupation uses, with “hot” and “in demand” flags taken from job postings. CC BY 4.0.", t.onet ? when(t.onet) : "not yet"],
    ["ESCO (European Commission)", "Essential and optional skills for each occupation.", t.esco ? when(t.esco) : "not yet"],
    ["Indeed Hiring Lab", "Job postings index by kind of work for six countries. CC BY 4.0.", t.indeed ? when(t.indeed) : "not yet"],
    ["Trusted reports", "Government, international and industry reports, each with its date and link.", "updated by hand"],
  ];
  return card("Where the numbers come from", html`<div class="table-wrap"><table><thead><tr><th>Source</th><th>What it adds</th><th>Last refreshed</th></tr></thead><tbody>${rows.map(([a, b, c]) => html`<tr><td><strong>${a}</strong></td><td>${b}</td><td class="nowrap">${c}</td></tr>`)}</tbody></table></div>`);
}

export async function viewRole(id) {
  const d = await api(`/learn/roles/${id}`);
  const r = d.role;
  const chips = (list) => html`<div class="chips">${list.map((s) => html`<span class="chip">${s}</span>`)}</div>`;
  setMain(html`<div class="page-h"><div><p><a href="#/learn/market">← Job market</a></p><h1>${r.name}</h1><p>${r.about}</p></div>
    <div class="actions"><button class="${d.is_target ? "" : "primary"}" data-act="target">${d.is_target ? "Remove from my targets" : "Make this a target"}</button></div></div>
    <div class="kpis">
      ${kpi("Postings", num(d.count), `${pct(d.share)} of tracked tech postings`, "#/learn/market")}
      ${kpi("In India / remote", `${num(d.places.india || 0)} / ${num(d.places.remote || 0)}`, "postings", "#/learn/market")}
      ${kpi("Entry-level", pct(d.entry_pct), `typical ask: ${d.years_median ?? "–"} years`, "#/learn/market")}
      ${kpi("Pay in India", d.pay_india.median_lpa != null ? `${d.pay_india.median_lpa} LPA` : "–", d.pay_india.median_lpa != null ? `median of ${d.pay_india.n} printed ranges` : (d.pay_india.n ? `only ${d.pay_india.n} postings print pay` : "no postings here print pay"), "#/learn/market")}
      ${kpi("You are", `${d.readiness}% ready`, "required skills count double", "#/learn/plan")}
    </div>
    ${card("What this job asks for", d.needs.length ? html`<div class="table-wrap"><table><thead><tr><th>Skill</th><th>Need</th><th>In requirements</th><th>In nice-to-have</th><th>Named anywhere</th><th>Your level</th></tr></thead><tbody>
      ${d.needs.map((s) => html`<tr><td><a href="#/learn/skill/${s.id}">${s.name}</a><br><span class="faint">${s.area}</span></td>
        <td>${badge(s.need, NEED_TONE[s.need])}${s.curated && s.live && s.curated !== s.live ? html`<br><span class="faint">list says ${s.curated}; postings say ${s.live}</span>` : ""}</td>
        <td>${pct(s.req_pct)}</td><td>${pct(s.pref_pct)}</td><td>${pct(s.any_pct)}</td>
        <td class="nowrap">${pips(s.level, 5, s.target)} ${s.gap ? html`<span class="faint">${s.gap} to go</span>` : badge("ready", "good")}</td></tr>`)}</tbody></table></div>
      <p class="faint mt">A skill is “required” when the hand-made list says so, or when at least a quarter of postings name it under requirements. Percentages count only with 15 or more postings. The orange square marks the level to reach.</p>` : empty("No data yet."))}
    <div class="grid-2">
      ${card("Official skill lists", html`
        ${d.esco ? html`<h3>ESCO: ${d.esco.occupation}</h3><p class="faint">Essential skills, like “required”</p>${chips(d.esco.essential.slice(0, 30))}<p class="faint mt">Optional skills, like “preferred”</p>${chips(d.esco.optional.slice(0, 30))}` : html`<p class="faint">${r.esco ? "The ESCO list is not downloaded yet." : "ESCO has no matching occupation for this job."}</p>`}
        ${d.onet ? html`<h3>O*NET ${d.onet_version}: ${d.onet.occupation}</h3><p class="faint">Hot technologies: often named in job postings</p>${chips(d.onet.hot.slice(0, 40))}${d.onet.in_demand.length ? html`<p class="faint mt">In demand</p>${chips(d.onet.in_demand.slice(0, 30))}` : ""}
          <p class="faint mt">Information from O*NET OnLine by the U.S. Department of Labor, Employment and Training Administration, used under CC BY 4.0.</p>` : html`<p class="faint">The O*NET list is not downloaded yet.</p>`}
        `)}
      ${card("Technologies named most", d.tech.length ? html`<div class="chips">${d.tech.map((t) => html`<span class="chip">${t.term} <span class="faint">${pct(t.pct)}</span></span>`)}</div>` : empty("No data yet."))}
    </div>
    <div class="grid-2">
      ${card("How to prove you can do this job", html`<p>${r.proof}</p>`)}
      ${card("Recent postings", d.examples.length ? html`<ul class="list">${d.examples.map((e) => html`<li>${extLink(e.url, e.title)}<br><span class="faint">${e.company} · ${e.place || "?"} · ${e.years == null ? "years not stated" : `${e.years}+ years`} · ${shortDate(e.posted)}</span></li>`)}</ul>` : empty("None in the latest snapshot."))}
    </div>`);
  on({
    target: async () => {
      const plan = await api("/learn/plan");
      const set = new Set(plan.targets.map((t) => t.id));
      if (d.is_target) set.delete(id); else set.add(id);
      if (!set.size) return toast("Keep at least one target job.", "bad");
      await put("/learn/settings", { targets: [...set] });
      toast(d.is_target ? "Removed from your targets" : "Added to your targets");
      viewRole(id);
    },
    tax: () => startTask(post("/learn/refresh", { parts: ["taxonomy"] }), () => viewRole(id)),
  });
}

// Add or edit one board: a company name (JobKit finds its board) or the service and slug by hand.
function boardForm(cur, save) {
  openModal(cur ? `Edit ${cur.name}` : "Add a company board", html`${cur ? "" : html`<p class="faint small">Type a company name and press <strong>Find</strong>, or fill in the service and slug from its job page address (for example jobs.lever.co/<strong>acme</strong>).</p>
      <div class="row"><input id="bf-q" class="search" placeholder="Company name"><button type="button" data-bf="find">Find</button></div><div id="bf-hits" class="mt"></div>`}
    <div class="form-grid"><div><label for="bf-name">Name</label><input id="bf-name" name="name" required value="${cur?.name || ""}"></div>
      <div><label for="bf-ats">Service</label><select id="bf-ats" name="ats">${["greenhouse", "lever", "ashby", "workable", "smartrecruiters"].map((a) => html`<option ${cur?.ats === a ? raw("selected") : ""}>${a}</option>`)}</select></div>
      <div><label for="bf-slug">Slug</label><input id="bf-slug" name="slug" required pattern="[A-Za-z0-9._%-]+" value="${cur?.slug || ""}"></div></div>`,
  async (form) => {
    const b = { name: String(form.name).trim(), ats: form.ats, slug: String(form.slug).trim() };
    if (!b.name || !/^[\w.%-]+$/.test(b.slug)) throw new Error("Give a name and a slug (letters, numbers, dots or dashes).");
    await save(b);
  }, cur ? "Save" : "Add");
  const m = document.getElementById("modal");
  m.addEventListener("click", async (e) => {
    if (e.target.dataset.bf === "find") {
      const q = document.getElementById("bf-q").value.trim(); if (!q) return;
      const box = document.getElementById("bf-hits"); box.innerHTML = '<p class="faint"><span class="spin"></span> Looking on Greenhouse, Lever, Ashby and Workable…</p>';
      const hits = (await sources.findBoards(q)).filter((h) => h.jobs > 0);
      box.innerHTML = hits.length ? String(html`<ul class="list">${hits.map((h, i) => html`<li class="spread"><span><strong>${h.name}</strong> <span class="faint small">${h.ats} · ${h.slug} · ${h.jobs} jobs</span></span><button type="button" class="small" data-bf="pick" data-i="${i}">Use</button></li>`)}</ul>`) : String(html`<p class="faint">No open board found under that name. Fill in the service and slug by hand.</p>`);
      box.hits = hits;
    }
    if (e.target.dataset.bf === "pick") { const h = document.getElementById("bf-hits").hits[Number(e.target.dataset.i)]; document.getElementById("bf-name").value = h.name; document.getElementById("bf-ats").value = h.ats; document.getElementById("bf-slug").value = h.slug; }
  });
}
const toCsv = (rows) => rows.map((r) => r.map((v) => { const s2 = String(v ?? ""); return /[",\n]/.test(s2) ? `"${s2.replace(/"/g, '""')}"` : s2; }).join(",")).join("\n");