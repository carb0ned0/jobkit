// Job search settings as a guided page: kinds of job, title words, level, pay, places, score boosters and
// words to hide, with a live preview of how many jobs from your last search would show.
import * as state from "../state.js";
import { describe as fxDescribe } from "../fx.js";
const fxText = () => fxDescribe();
import { $, $main, S, html, raw, api, put, post, setMain, setHTML, on, toast, markDirty, markClean, withBusy, clone, debounce, num, highlight, listen, icon } from "../ui/dom.js";
import { card, badge, pageHead, notice, empty, tip, input, bindForm, listHandlers, moveButtons, versionsCard, segmented, tagInput, bindTags, getPath, setPath, extLink, scoreBox } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as features from "../ai/features.js";
import { CATALOG } from "../core/market.js";
import * as M from "../settings-map.js";
import * as presets from "../presets.js";
import * as sources from "../core/sources.js";
import * as ai from "../ai/providers.js";
import { rolesEditor, roleHandlers, roleKeydown, roleChange } from "../ui/roles-editor.js";

const TABS = [["setup", "Your job search"], ["boards", "Company boards"], ["sources", "Sources and goal"], ["advanced", "Advanced"]];

export async function viewSettings(tab = "setup") {
  if (!TABS.some(([t]) => t === tab)) tab = "setup";
  const d = await api("/settings");
  const D = clone(d.data) || {};
  D.titles ||= {}; D.pay ||= {}; D.experience ||= {}; D.places ||= {}; D.topics ||= {};
  let roles = CATALOG.roles;
  const fetched = state.get("lastfetch");
  let hits = [];
  let aiSuggest = null;

  const lists = {
    role_words: [() => D.titles.role_words || [], (v) => (D.titles.role_words = v)],
    focus_words: [() => D.titles.focus_words || [], (v) => (D.titles.focus_words = v)],
    avoid_other: [() => M.otherAvoid(D), (v) => M.setOtherAvoid(D, v)],
    topics: [() => M.weightsForDisplay(D.topics), (v) => (D.topics = v)],
    never: [() => D.never || [], (v) => (D.never = v)],
    skip_companies: [() => D.skip_companies || [], (v) => (D.skip_companies = v)],
    skip_countries: [() => D.places.skip_countries || [], (v) => (D.places.skip_countries = v)],
    cities: [() => D.places.india_cities_first || [], (v) => (D.places.india_cities_first = v)],
    search_words: [() => D.search_words || [], (v) => (D.search_words = v)],
  };
  const chosen = () => new Set(M.chosenRoles(D, roles));
  const focusSuggestions = () => {
    const fromRoles = roles.filter((r) => chosen().has(r.id)).flatMap((r) => M.rolePhrases(r, 10));
    return [...new Set([...(aiSuggest?.focus_words || []), ...fromRoles, ...M.seenTitleWords(fetched?.jobs).map(([w]) => w)])];
  };

  const section = (n, title, sub, bodyHtml, id) => html`<section class="card" id="${id}"><header class="card-h"><div><h2><span class="badge accent">${n}</span> ${title}</h2>${sub ? html`<p>${sub}</p>` : ""}</div></header>${bodyHtml}</section>`;
  const setupBody = () => {
    const scope = D.titles.scope || "engineering";
    return html`
      ${section(0, "What to search", "JobKit works for every kind of job, not only engineering.", html`${segmented("scope", [["engineering", "Engineering jobs"], ["chosen", "The kinds of job I pick"], ["everything", "Every job"]], scope, "What to search")}
        <p class="help mt">${{ engineering: "Only titles with a role word such as engineer or developer.", chosen: "Titles with a role word, or a word of the kinds of job you pick below (sales, nursing, design, any field).", everything: "Every title, from every field. Only the words you avoid are hidden. Good for research; the list gets long." }[scope]}</p>`, "s-scope")}
      ${section(1, "What kinds of job do you want?", "Pick one or more, or add any job of your own. JobKit adds the usual title words for each one.", rolesEditor(D), "s-kinds")}
      ${section(2, "Which job titles count?", "A title must contain a role word. Titles that also contain a focus word are the strongest matches.", html`
        <label>Role words ${tip("A job title must contain at least one of these, for example ‘engineer’ or ‘developer’. Without it the job is hidden.")}</label>${tagInput("role_words", lists.role_words[0](), { suggestions: M.ROLE_WORD_SUGGESTIONS, label: "Role words" })}
        <label>Focus words ${tip("Your areas, for example ‘llm’, ‘robotics’, ‘voice ai’. A title with a focus word ranks higher, and a general title is shown only if its posting talks about your areas.")}</label>${tagInput("focus_words", lists.focus_words[0](), { suggestions: focusSuggestions(), label: "Focus words" })}
        <div class="row mt"><button type="button" class="small" data-act="suggest">✨ Suggest more with AI</button>${aiSuggest?.why ? html`<span class="faint small">${aiSuggest.why}</span>` : ""}</div>
        <label>Other title words to avoid ${tip("Any title with one of these words is hidden.")}</label>${tagInput("avoid_other", lists.avoid_other[0](), { suggestions: ["sales", "account executive", "recruiter", "support", "marketing", ...(aiSuggest?.avoid || [])], label: "Words to avoid" })}`, "s-titles")}
      ${section(3, "Experience and level", "Jobs that ask for more years than this are hidden. Titles with the words you switch on below are hidden too.", html`
        <label>Most years of experience a job may ask for</label>${segmented("max_years", M.YEARS, D.experience.max_years ?? 2, "Most years")}
        <label class="check mt"><input type="checkbox" data-act="stretch" ${Number(D.experience.stretch_years ?? 0) > Number(D.experience.max_years ?? 2) ? raw("checked") : ""}> Also show jobs that ask for one year more, marked “stretch”</label>
        <label>Hide titles with these words</label>
        <div class="chips">${M.TITLE_FLAGS.map((f) => { const onF = M.flagOn(D, f); return html`<button type="button" class="chip ${onF ? "on" : ""}" data-act="flag" data-id="${f.id}" aria-pressed="${String(!!(onF))}" title="${onF ? `Hides titles like “${f.example}”` : `Shows titles like “${f.example}”`}">${onF ? "✓ Hide " : "Show "}${f.label}</button>`; })}</div>
        <p class="help">Highlighted = hidden. For example “Senior” hides “Senior AI Engineer”.</p>`, "s-level")}
      ${section(4, "Pay", "Jobs whose highest printed pay is below this are hidden. Jobs with no pay printed are always kept.", html`
        <div class="form-grid"><div><label for="pay-floor">Lowest pay you accept: <strong id="pay-floor-v">${D.pay.floor_lpa ?? 0} LPA</strong> ${tip("LPA = lakh rupees per year. 10 LPA = ₹10,00,000 a year. Dollar pay is converted at the rate below.")}</label><input id="pay-floor" type="range" min="0" max="60" step="1" data-path="pay.floor_lpa" value="${D.pay.floor_lpa ?? 0}"></div>
          <div><label for="pay-senior">Treat as senior above: <strong id="pay-senior-v">${D.pay.senior_above_lpa ? `${D.pay.senior_above_lpa} LPA` : "off"}</strong> ${tip("Very high starting pay usually means a senior job. 0 = off.")}</label><input id="pay-senior" type="range" min="0" max="200" step="5" data-path="pay.senior_above_lpa" value="${D.pay.senior_above_lpa ?? 0}"></div></div>
        <details class="mt"><summary class="faint small">Currency rate: ${fxText()}</summary><p class="faint small">Pay in other currencies is converted with live rates, updated each time JobKit runs (at most 12 hours old). Nothing about you is sent.</p>
          <label class="check"><input type="checkbox" data-path="pay.fx_manual" ${D.pay.fx_manual ? raw("checked") : ""}> Use my own rate instead</label>${input("Rupees per US dollar (your own rate, and the fallback when offline)", "pay.usd_to_inr", D.pay.usd_to_inr ?? 90, { type: "number" })}</details>`, "s-pay")}
      ${section(5, "Places", "", html`
        <div class="row"><label class="check"><input type="checkbox" data-path="places.india" ${D.places.india !== false ? raw("checked") : ""}> Jobs in India</label><label class="check"><input type="checkbox" data-path="places.remote" ${D.places.remote !== false ? raw("checked") : ""}> Remote jobs open to people in India or anywhere</label></div>
        <label>Jobs abroad</label>${segmented("abroad", [["sponsorship", "Only with visa or relocation help"], ["yes", "All"], ["no", "Never"]], D.places.abroad || "sponsorship", "Jobs abroad")}
        <div class="form-grid mt"><div><label>Cities to rank first</label>${tagInput("cities", lists.cities[0](), { suggestions: M.CITY_SUGGESTIONS, label: "Cities" })}</div>
          <div><label>Countries to skip ${tip("Jobs only in these countries are hidden. Your safety rule: change it as the world changes.")}</label>${tagInput("skip_countries", lists.skip_countries[0](), { suggestions: M.COUNTRY_SUGGESTIONS, label: "Countries to skip" })}</div></div>`, "s-places")}
      ${section(6, "What should rank higher?", "Topics you care about. Click the importance to change it: Nice, Important or Must.", tagInput("topics", lists.topics[0](), { weights: true, placeholder: "Add a topic, for example: rag", suggestions: ["python", "llm", "rag", "agents", "voice", "speech", "robotics", "ros", "pytorch", "evaluation", "fastapi", "embedded"], label: "Topics" }), "s-topics")}
      ${section(7, "Anything to hide? (optional)", "Most people leave this empty. Add a phrase only if you never want jobs whose posting contains it.", html`
        <label>Hide jobs whose posting mentions</label>${tagInput("never", lists.never[0](), { suggestions: M.HIDE_SUGGESTIONS, label: "Phrases to hide" })}
        <label>Companies to skip</label>${tagInput("skip_companies", lists.skip_companies[0](), { label: "Companies to skip", placeholder: "Company name" })}`, "s-hide")}
      <div class="row"><button class="primary" data-act="save">${D.ui?.setup_done ? "Save" : "Save and finish setup"}</button><span class="faint small">Changes apply to the next search.</span></div>`;
  };
  const previewBody = () => {
    if (!fetched?.jobs?.length) return card("Live preview", empty("No search yet", "After your first search, this shows how many jobs your settings would keep.", html`<a class="btn small" href="#/workflow">Run a search</a>`));
    const p = M.preview(D, fetched.jobs);
    return card("Live preview", html`<p><span class="kpi-inline"><strong>${num(p.kept)}</strong></span> of ${num(p.total)} engineering jobs from your last search would show.</p>
      ${p.sample.length ? html`<ul class="list">${p.sample.map((j) => html`<li>${scoreBox(j.score)} ${j.title} <span class="faint small">· ${j.company}</span></li>`)}</ul>` : notice("No job would show. Loosen a rule below.", "warn")}
      <h3>Why the others are hidden</h3><ul class="bullets small">${p.reasons.map(([r, n]) => html`<li>${r}: <strong>${num(n)}</strong></li>`)}</ul>
      <p class="faint small">Based on ${num(p.total)} postings read ${new Date(fetched.when).toLocaleString()}.</p>`);
  };
  const miniPreview = () => { if (!fetched?.jobs?.length) return ""; const p = M.preview(D, fetched.jobs); return html`<strong>${num(p.kept)}</strong>&nbsp;of ${num(p.total)} jobs from your last search would show. <button type="button" class="ghost small" data-act="topreview">Details ↓</button>`; };
  const redrawPreview = debounce(() => { setHTML($("#preview"), previewBody()); setHTML($("#preview-mini"), miniPreview()); }, 250);

  // Presets: switch, save as new, rename, delete. Edits so far are kept in the preset you leave.
  const presetBar = () => { const l = presets.list(D), id = presets.activeId(D); return html`<div class="preset-bar"><span class="ic" data-area="jobs">${icon("layers")}</span><label for="set-preset" class="small">Preset</label>
    <select id="set-preset" aria-label="Preset">${l.map((p) => html`<option value="${p.id}" ${p.id === id ? raw("selected") : ""}>${p.name}</option>`)}</select>
    <button type="button" class="small" data-act="psave">${icon("plus")} Save as new preset</button><button type="button" class="small ghost" data-act="prename">Rename</button>${l.length > 1 ? html`<button type="button" class="small ghost" data-act="pdelete">Delete</button>` : ""}</div>`; };
  const savePresets = async (msg) => { D.ui = { ...(D.ui || {}), setup_done: true }; await put("/settings", { data: D }); markClean(); toast(msg); viewSettings(tab); };
  const redraw = () => {
    setMain(html`${pageHead("Job search", "What the job finder looks for. Make choices below; the preview shows the effect right away.", html`<span id="dirty" class="badge warn" ${S.dirty ? "" : raw("hidden")}>Unsaved</span>${tab === "advanced" ? "" : html`<button class="primary" data-act="save">Save</button>`}`)}
      <div class="tabs">${TABS.map(([id, label]) => html`<a class="${tab === id ? "on" : ""}" href="#/settings/${id}">${label}</a>`)}</div>
      ${tab === "setup" ? html`${presetBar()}<div class="mini-preview" id="preview-mini">${miniPreview()}</div><div class="split"><div>${setupBody()}</div><div class="sticky" id="preview">${previewBody()}</div></div>`
        : tab === "boards" ? boardsBody(D, hits)
        : tab === "sources" ? sourcesBody(D, lists)
        : html`${card("The whole file", html`<p class="faint">Your settings as text (YAML). Saving checks it first.</p><textarea id="raw" class="code" spellcheck="false" aria-label="Settings file">${d.raw}</textarea><button class="primary mt" data-act="rawsave">Save the file</button>`)}${versionsCard(d.versions)}`}`);
  };
  const redrawTags = () => { const y = window.scrollY; redraw(); window.scrollTo(0, y); };
  redraw();
  bindForm(D, (el) => {
    if (el.id === "pay-floor") $("#pay-floor-v").textContent = `${el.value} LPA`;
    if (el.id === "pay-senior") $("#pay-senior-v").textContent = Number(el.value) ? `${el.value} LPA` : "off";
    redrawPreview();
  });
  bindTags($main, { get: (n) => lists[n][0](), set: (n, v) => { lists[n][1](v); redrawPreview(); }, redraw: redrawTags });
  const save = async () => { D.ui = { ...(D.ui || {}), setup_done: true }; await put("/settings", { data: D }); markClean(); toast("Saved. Changes apply to the next search."); };
  const rolesChanged = async () => { roles = CATALOG.roles; markDirty(); redrawTags(); redrawPreview(); };
  const roleActs = roleHandlers(() => D, rolesChanged);
  listen("keydown", (e) => roleKeydown(e, roleActs));
  listen("change", (e) => roleChange(e, () => D, rolesChanged));
  on({
    ...roleActs,
    ...listHandlers(D, redraw),
    save: () => save().then(redrawTags),
    psave: () => { const name = prompt("Name for the new preset (for example: Robotics, any place)", ""); if (!name?.trim()) return; presets.saveAsNew(D, name.trim()); savePresets(`Saved as “${name.trim()}”. It is now the active preset.`); },
    prename: () => { const cur = presets.active(D); const name = prompt("New name for this preset", cur.name); if (!name?.trim()) return; presets.rename(D, cur.id, name.trim()); savePresets("Renamed"); },
    pdelete: () => { const cur = presets.active(D); if (!confirm(`Delete the preset “${cur.name}”? Its settings are removed.`)) return; presets.remove(D, cur.id, roles); savePresets("Preset deleted"); },
    topreview: () => $("#preview")?.scrollIntoView({ behavior: "smooth" }),
    role: (el) => {
      const onNow = !chosen().has(el.dataset.id); M.toggleRole(D, roles, el.dataset.id, onNow);
      const r = roles.find((x) => x.id === el.dataset.id);
      if (onNow && r?.kind === "family" && (D.titles.scope || "engineering") === "engineering") { D.titles.scope = "chosen"; toast(`“What to search” is now “The kinds of job I pick”, so ${r.name} jobs can show.`); }
      markDirty(); redrawTags();
    },
    flag: (el) => { const f = M.TITLE_FLAGS.find((x) => x.id === el.dataset.id); M.setFlag(D, f, !M.flagOn(D, f)); markDirty(); redrawTags(); },
    stretch: (el) => { const mx = Number(D.experience.max_years ?? 2); D.experience.stretch_years = el.checked ? mx + 1 : mx; markDirty(); redrawPreview(); },
    suggest: async (el) => {
      if (!needAI()) return;
      const names = roles.filter((r) => chosen().has(r.id)).map((r) => r.name);
      aiSuggest = await withBusy(el, () => features.suggestTitles(names.length ? names : ["software engineering"], [...(D.titles.role_words || []), ...(D.titles.focus_words || [])], M.seenTitleWords(fetched?.jobs).map(([w, n]) => `${w} (${n})`)), "Thinking…");
      redrawTags(); highlight("#s-titles"); toast("Suggestions added below the boxes. Click one to add it.");
    },
    rawsave: async () => { await put("/settings", { raw: $("#raw").value }); S.dirty = false; toast("Saved"); viewSettings("advanced"); },
    restore: async (el) => { if (!confirm("Replace your settings with this earlier version?")) return; await post("/settings/restore", { version: el.dataset.v }); toast("Restored"); viewSettings("setup"); },
    probe: async (el) => { const name = $("#probe-name").value.trim(); if (!name) return; hits = (await withBusy(el, () => post("/boards/probe", { name }), "Looking…")).hits; if (!hits.length) toast("No open job board found for that name. The company may use another service.", "bad"); redraw(); },
    keysave: (el) => withBusy(el, () => saveKeys(el.dataset.s), "Testing…"),
    keydel: async (el) => { const k = { ...(state.get("source_keys") || {}) }; delete k[el.dataset.s]; await state.set("source_keys", k); toast("Key removed"); redraw(); },
    azc: async (el) => { const k = { ...(state.get("source_keys") || {}) }; const a = { ...(k.adzuna || {}) }; const set = new Set(a.countries || ["in"]); if (set.has(el.dataset.c)) set.delete(el.dataset.c); else set.add(el.dataset.c); a.countries = [...set]; if (!a.countries.length) a.countries = ["in"]; k.adzuna = a; await state.set("source_keys", k); redraw(); },
    addboard: (el) => { const h = hits[Number(el.dataset.i)]; (D.company_boards ||= []).push({ name: h.name, ats: h.ats, slug: h.slug }); hits = []; markDirty(); redraw(); toast("Added. Press Save to keep it."); },
  });
  listen("change", (e) => { if (e.target.id !== "set-preset") return; presets.switchTo(D, e.target.value, roles); savePresets(`Preset: ${presets.active(D).name}`); });
  // segmented controls
  listen("click", (e) => {
    const b = e.target.closest("[data-seg]");
    if (!b) return;
    if (b.dataset.seg === "max_years") { const v = Number(b.dataset.v), had = Number(D.experience.stretch_years ?? 0) > Number(D.experience.max_years ?? 2); D.experience.max_years = v; D.experience.stretch_years = had ? v + 1 : v; }
    if (b.dataset.seg === "abroad") D.places.abroad = b.dataset.v;
    if (b.dataset.seg === "scope") D.titles.scope = b.dataset.v;
    markDirty(); redrawTags();
  });
  if (tab === "advanced") $main.oninput = () => markDirty();
}

function boardsBody(D, hits) {
  return html`${card("Add a company", html`<p class="faint">Type a company name. JobKit checks Greenhouse, Lever, Ashby, Workable and SmartRecruiters for an open job board and shows sample jobs so you can confirm it.</p>
      <div class="row"><input id="probe-name" class="search" placeholder="Company name, for example Sarvam AI"><button data-act="probe">Find its board</button></div>
      ${hits.length ? html`<ul class="list mt">${hits.map((h, i) => html`<li><div class="spread"><strong>${h.name}</strong><button class="small primary" data-act="addboard" data-i="${i}">Add</button></div><div class="faint small">${h.ats} “${h.slug}”: ${h.jobs} jobs, ${h.in_india} in India. For example: ${h.sample.join("; ")}</div></li>`)}</ul>` : ""}`)}
    ${card(`Boards read on every search (${(D.company_boards || []).length})`, html`<div class="table-wrap"><table><thead><tr><th>Company</th><th>Service</th><th>Board name</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>
      ${(D.company_boards || []).map((b, i) => html`<tr><td><input data-path="company_boards.${i}.name" value="${b.name}" aria-label="Company"></td>
        <td><select data-path="company_boards.${i}.ats" aria-label="Service">${["greenhouse", "lever", "ashby", "workable", "smartrecruiters"].map((a) => html`<option ${a === b.ats ? raw("selected") : ""}>${a}</option>`)}</select></td>
        <td><input data-path="company_boards.${i}.slug" value="${b.slug}" aria-label="Board name"></td><td>${moveButtons(`company_boards.${i}`)}</td></tr>`)}</tbody></table></div>`)}`;
}
function sourcesBody(D, lists) {
  const src = D.sources || {}, auto = D.automation || {};
  return html`<div class="grid-2">${card("Job feeds", html`${input("Remote job feeds (Remotive, Remote OK, Jobicy)", "sources.remote_feeds", src.remote_feeds !== false, { type: "checkbox" })}
      ${input("Arbeitnow: jobs whose employers sponsor visas, mostly in Europe", "sources.germany_visa_feed", src.germany_visa_feed !== false, { type: "checkbox" })}
      ${input("Hacker News “Who is hiring”", "sources.hn_whos_hiring", src.hn_whos_hiring !== false, { type: "checkbox" })}
      <label>Search words for the remote feeds</label>${tagInput("search_words", lists.search_words[0](), { label: "Search words", suggestions: ["ai engineer", "machine learning engineer", "llm", "voice ai", "robotics", "python"] })}
      <p class="faint small mt">LinkedIn, Naukri, Wellfound and Indeed do not allow programs. Add a job you like with “Add a job”: the AI reads pasted text.</p>`)}
    ${keysCard()}
    ${card("Your weekly goal", html`${input("Applications per week", "automation.weekly_goal", auto.weekly_goal ?? 6, { type: "number", help: "Five to eight careful applications a week beat many careless ones." })}
      <p class="faint small mt">Timed runs are set on the <a href="#/workflow">Workflow</a> page.</p>`)}</div>
    ${card("Links to check by hand", html`${(D.manual_searches || []).map((m, i) => html`<div class="form-grid"><div>${input("Name", `manual_searches.${i}.name`, m.name)}</div><div>${input("Address", `manual_searches.${i}.url`, m.url, { type: "url" })}</div><div><label>&nbsp;</label>${moveButtons(`manual_searches.${i}`)}</div></div>`)}
      <button class="small mt" data-act="add" data-path="manual_searches" data-template="manual">Add a link</button>
      ${(D.manual_searches || []).length ? html`<div class="chips mt">${D.manual_searches.map((m) => html`<a class="chip" href="${m.url}" target="_blank" rel="noopener noreferrer">${m.name} ↗</a>`)}</div>` : ""}`)}`;
}
// Optional job sources with your own free key: every kind of job, India and many other countries.
function keysCard() {
  const k = state.get("source_keys") || {}, az = k.adzuna || {}, jb = k.jooble || {}, countries = new Set(az.countries || ["in"]);
  const local = ai.localAvailable();
  return card(html`Every kind of job: free keys ${badge("optional", "")}`, html`<p class="faint small">These two sites list jobs from every field (sales, nursing, teaching, trades and more). Each person signs up for a free key. Keys stay in this browser and are never put in backups.${local ? "" : " On the website, a site that does not let pages read it is reported; on your own computer (python3 -m jobkit serve) JobKit fetches it for you."}</p>
    <h3 class="mt">Adzuna <span class="faint small">India and 18 more countries</span></h3>
    <ol class="steps-list"><li>Open ${extLink("https://developer.adzuna.com/signup", "developer.adzuna.com")} and make a free account.</li><li>Open <strong>Dashboard → API Access Details</strong> and copy the <strong>Application ID</strong> and <strong>Application Key</strong>.</li><li>Paste them here, pick countries, press <strong>Save and test</strong>.</li></ol>
    <div class="form-grid"><div><label for="az-id">Application ID</label><input id="az-id" autocomplete="off" value="${az.app_id || ""}"></div><div><label for="az-key">Application Key</label><input id="az-key" type="password" autocomplete="off" value="${az.app_key || ""}"></div></div>
    <label class="mt">Countries</label><div class="chips">${Object.entries(sources.ADZUNA_COUNTRIES).map(([c, n]) => html`<button type="button" class="chip ${countries.has(c) ? "on" : ""}" data-act="azc" data-c="${c}" aria-pressed="${String(!!(countries.has(c)))}">${n}</button>`)}</div>
    <div class="row mt"><button type="button" class="primary small" data-act="keysave" data-s="adzuna">Save and test</button>${az.app_id ? html`<button type="button" class="ghost small danger" data-act="keydel" data-s="adzuna">Remove</button>` : ""}</div><div id="out-adzuna" class="mt"></div>
    <h3 class="mt">Jooble <span class="faint small">India</span></h3>
    <ol class="steps-list"><li>Open ${extLink("https://jooble.org/api/about", "jooble.org/api/about")} and ask for a free key with the form.</li><li>The key comes by email. Paste it here.</li></ol>
    <div class="form-grid"><div><label for="jb-key">Jooble key</label><input id="jb-key" type="password" autocomplete="off" value="${jb.key || ""}"></div><div><label for="jb-loc">Place</label><input id="jb-loc" value="${jb.location || "India"}"></div></div>
    <div class="row mt"><button type="button" class="primary small" data-act="keysave" data-s="jooble">Save and test</button>${jb.key ? html`<button type="button" class="ghost small danger" data-act="keydel" data-s="jooble">Remove</button>` : ""}</div><div id="out-jooble" class="mt"></div>`);
}
async function saveKeys(which) {
  const k = { ...(state.get("source_keys") || {}) };
  if (which === "adzuna") k.adzuna = { ...(k.adzuna || {}), app_id: $("#az-id").value.trim(), app_key: $("#az-key").value.trim(), countries: k.adzuna?.countries || ["in"] };
  if (which === "jooble") k.jooble = { key: $("#jb-key").value.trim(), location: $("#jb-loc").value.trim() || "India" };
  await state.set("source_keys", k);
  const out = $(`#out-${which}`);
  out.innerHTML = '<p class="faint"><span class="spin"></span> Testing…</p>';
  try {
    const jobs = await sources.KEY_SOURCES[which]({ search_words: ["sales"] }, { keys: { [which]: which === "adzuna" ? { ...k.adzuna, countries: [k.adzuna.countries[0]] } : k.jooble } });
    out.innerHTML = String(notice(html`It works: ${jobs.length} sample jobs read. “Search everything” now includes ${which === "adzuna" ? "Adzuna" : "Jooble"}.`, "good", "check"));
  } catch (e) {
    const blocked = /Failed to fetch|NetworkError|Load failed/i.test(String(e.message));
    out.innerHTML = String(notice(blocked ? html`The site does not let a web page read it directly. Run JobKit on your computer (<code>python3 -m jobkit serve</code>) and JobKit fetches it for you. The key is saved.` : html`Not working: ${e.message}. Check the key and try again.`, blocked ? "warn" : "bad"));
  }
}
export { badge, notice, extLink, getPath, setPath };
