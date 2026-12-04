// Jobs: every matching job, filters, the job drawer with fit, adding a job (the AI can read pasted text).
import * as state from "../state.js";
import { $, $$, $main, S, html, raw, esc, api, post, put, del, setMain, setHTML, on, toast, fail, markDirty, markClean, withBusy, clone, debounce, plural, ago, pct, num, shortDate, when, sleep, icon, highlight, listen } from "../ui/dom.js";
import { STATUS_TEXT, STATUS_TONE, TRUST, HEALTH, COST, NEED_TONE, NEED_TEXT, STAGE_NAMES, badge, statusBadge, bar, scoreBox, extLink, empty, ring, pips, tip, card, kpi, pageHead, notice, select, segmented, payText, openDrawer, closeDrawer, openModal, closeModal, startTask, measure, resumeFileName, printHtml, download, previewFrame, md } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import { shareOrCopy } from "../share.js";
import * as ai from "../ai/providers.js";
import * as features from "../ai/features.js";
import * as presets from "../presets.js";
import { presetMatch } from "./market.js";
import { CATALOG } from "../core/market.js";
import { openRolesEditor } from "../ui/roles-editor.js";
const startSearch = (deep = false) => startTask(post("/search", { deep }), () => { if (!S.dirty && location.hash.startsWith("#/jobs")) viewJobs(); });

const JOB_TABS = [["new", "New"], ["shortlisted", "Shortlisted"], ["tailored", "Resume ready"], ["applied", "Applied"], ["talks", "Interview / offer"], ["closed", "Closed / skipped"], ["all", "All"]];
function inTab(j, tab) {
  if (tab === "new") return j.status === "new" && !j.closed;
  if (tab === "talks") return j.status === "interview" || j.status === "offer";
  if (tab === "closed") return ["rejected", "skipped", "hidden"].includes(j.status) || (j.closed && j.status === "new");
  return tab === "all" || j.status === tab;
}
export async function viewJobs(openNumber) {
  const d = await api("/jobs");
  const f = (S.jobFilter ||= { tab: "new", q: "", role: "", place: "", sort: "score", preset: true });
  const prefs = state.prefs() || {};
  if (S.params.get("status")) f.tab = S.params.get("status");
  const roleName = Object.fromEntries(d.roles.map((r) => [r.id, r.name]));
  setMain(html`
    ${pageHead("Jobs", `${d.last_run ? `Last search: ${d.last_run.when}. ` : ""}Jobs that match your search. Click one to see why it was picked and how well you fit.`, html`<button data-act="hidden">What was hidden</button><button data-act="add">${icon("plus")} Add a job</button><button class="primary" data-act="search">${icon("search")} Find new jobs</button>`)}
    <div class="preset-bar"><span class="ic" data-area="jobs">${icon("filter")}</span><label class="check"><input type="checkbox" id="job-preset" ${f.preset ? raw("checked") : ""}> Only my preset</label>${select("job-preset-pick", presets.list(prefs).map((p) => [p.id, p.name]), presets.activeId(prefs), "Preset")}<a class="small" href="#/learn/market?tab=explore">See all postings →</a></div>
    <div class="tabs" id="job-tabs"></div>
    <div class="row mb"><input class="search" type="search" enterkeyhint="search" id="job-q" placeholder="Search title, company or place" value="${f.q}" aria-label="Search jobs">
      ${select("job-role", [["", "All kinds of job"], ...d.roles.map((r) => [r.id, r.name]), ["other-eng", "Other engineering"]], f.role)}<button type="button" data-act="kinds" title="Choose or add the kinds of job you want">${icon("target")} Kinds of job</button>
      ${select("job-place", [["", "Any place"], ["india", "India"], ["remote", "Remote"], ["abroad", "Abroad"]], f.place)}
      ${select("job-sort", [["score", "Best match first"], ["new", "Newest first"], ["pay", "Highest pay first"]], f.sort, "Sort")}</div>
    <div id="job-rows"></div>`);
  const draw = () => {
    const q = f.q.toLowerCase();
    setHTML($("#job-tabs"), JOB_TABS.map(([id, label]) => String(html`<button class="${f.tab === id ? "on" : ""}" data-act="tab" data-tab="${id}">${label} (${d.jobs.filter((j) => inTab(j, id)).length})</button>`)).join(""));
    const rows = d.jobs.filter((j) => inTab(j, f.tab) && (!f.preset || j.source === "manual" || presetMatch({ title: j.title, place: j.place_kind, years: j.years_min }, prefs)) && (!f.role || j.role === f.role) && (!f.place || j.place_kind === f.place) && (!q || `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(q)));
    const sorts = { score: (a, b) => (b.score || 0) - (a.score || 0), new: (a, b) => b.number - a.number, pay: (a, b) => (b.pay_max_lpa || 0) - (a.pay_max_lpa || 0) };
    rows.sort(sorts[f.sort]);
    setHTML($("#job-rows"), rows.length ? html`<div class="table-wrap"><table><thead><tr><th>#</th><th>Match</th><th>Job</th><th>Place</th><th>Experience</th><th>Pay</th><th>Posted</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>
      ${rows.slice(0, 400).map((j) => html`<tr class="click" data-act="open" data-n="${j.number}">
        <td class="num">#${j.number}</td><td>${scoreBox(j.score)}</td>
        <td><span class="title">${j.title}</span> ${j.stretch ? badge("stretch", "warn", "Asks for one year more than your limit") : ""} ${j.closed ? badge("closed") : ""} ${j.follow_up ? badge("follow up", "warn") : ""} ${j.visa ? badge("visa help", "info") : ""}
          <br><span class="faint">${j.company}${j.credit ? ` · via ${j.credit}` : ""} · ${roleName[j.role] || "Other"}</span></td>
        <td>${j.location || j.place_note || "?"}</td><td class="nowrap">${j.years_label || "?"}</td><td>${payText(j)}</td><td class="nowrap">${ago(j.age)}</td>
        <td>${statusBadge(j.status)}</td><td class="nowrap"><a href="${j.url}" target="_blank" rel="noopener noreferrer">Open ↗</a></td></tr>`)}
      </tbody></table></div>${rows.length > 400 ? html`<p class="faint mt">Showing the first 400 of ${num(rows.length)}. Use the search box to narrow down.</p>` : ""}`
      : empty("No jobs here. Change the filters or run a search."));
  };
  draw();
  $main.oninput = (e) => { if (e.target.id === "job-q") { f.q = e.target.value; draw(); } };
  $main.onchange = async (e) => {
    if (e.target.id === "job-preset") { f.preset = e.target.checked; draw(); return; }
    if (e.target.id === "job-preset-pick") { const pr = state.prefs(); presets.switchTo(pr, e.target.value, CATALOG.roles); await put("/settings", { data: pr }); toast(`Preset: ${presets.active(pr).name}`); viewJobs(); return; } const key = { "job-role": "role", "job-place": "place", "job-sort": "sort" }[e.target.id]; if (key) { f[key] = e.target.value; draw(); } };
  on({
    tab: (el) => { f.tab = el.dataset.tab; draw(); },
    open: (el, e) => { if (!e.target.closest("a")) openJob(Number(el.dataset.n), () => viewJobs()); },
    search: () => startSearch(false),
    kinds: () => openRolesEditor(() => { toast("Saved. The next search looks for these titles."); viewJobs(); }),
    add: () => addJobModal(),
    hidden: () => hiddenJobs(),
  });
  if (openNumber) await openJob(Number(openNumber), () => viewJobs());
}
export function fitLists(fit) {
  const list = (rows) => (rows.length ? html`<ul class="bullets">${rows.map((r) => html`<li class="${r.have ? "ok-line" : "no-line"}"><a href="#/learn/skill/${r.id}">${r.name}</a></li>`)}</ul>` : html`<p class="faint">None found.</p>`);
  return html`<div class="grid-2"><div><strong>Asked for</strong>${list(fit.required.length ? fit.required : fit.mentioned)}</div><div><strong>Nice to have</strong>${list(fit.preferred)}</div></div>`;
}
export async function openJob(n, refresh) {
  const d = await api(`/jobs/${n}`);
  const j = d.job;
  const m = j.meta || {};
  openDrawer(html`
    <h2>${j.title}</h2><p class="muted">${j.company} · ${j.location || j.place_note || "?"} · job #${j.number}</p>
    <div class="row mb">${statusBadge(j.status)} ${scoreBox(j.score)} <span class="faint">${j.years_label} · ${payText(j)} · posted ${ago(j.age)}</span></div>
    <div class="row mb">
      <a class="btn primary" href="#/studio/${j.number}">${d.app.exists ? "Open resume studio" : "Make a resume"}</a>
      <a class="btn" href="${j.url}" target="_blank" rel="noopener noreferrer">Open the posting ↗</a>
      <button data-dact="share" aria-label="Share this job">${icon("share")} Share</button>
      ${j.status !== "shortlisted" ? html`<button data-dact="status" data-s="shortlisted">Shortlist</button>` : ""}
      ${j.status !== "applied" ? html`<button data-dact="status" data-s="applied">I applied</button>` : ""}
      <button data-dact="skip">Skip</button>
      <select data-dselect="status" aria-label="Change status">${Object.entries(STATUS_TEXT).map(([v, t]) => html`<option value="${v}" ${v === j.status ? raw("selected") : ""}>${t}</option>`)}</select>
    </div>
    <h3>How well you fit: ${d.fit.score ?? "–"}%</h3>${(() => { const rows = [...(d.fit.required.length ? d.fit.required : d.fit.mentioned), ...d.fit.preferred]; const have = rows.filter((r) => r.have).length; return rows.length ? raw(`<div class="fitbar" role="img" aria-label="${have} of ${rows.length} skills"><span class="have" data-w="${(100 * have) / rows.length}"></span></div>`) : ""; })()}
    <p class="faint">Read from the posting's ${d.fit.basis}. ✓ means you have at least the foundations of that skill.</p>
    ${fitLists(d.fit)}
    <h3>Why it is in your list</h3><ul class="bullets">${(j.why || []).map((w) => html`<li>${w}</li>`)}</ul>
    <h3>Your checklist</h3>
    <label class="check"><input type="checkbox" data-meta="resume_checked" ${m.resume_checked ? raw("checked") : ""}> I read the resume before sending it</label>
    <label class="check"><input type="checkbox" data-meta="referral_asked" ${m.referral_asked ? raw("checked") : ""}> I asked someone at the company for a referral</label>
    <label class="check"><input type="checkbox" data-meta="followed_up" ${m.followed_up ? raw("checked") : ""}> I followed up</label>
    <label for="meta-contact">Contact person</label><input id="meta-contact" data-metatext="contact" value="${m.contact || ""}" placeholder="Name and how you reached them">
    <label for="meta-note">Notes</label><textarea id="meta-note" data-metatext="note" rows="3">${m.note || ""}</textarea>
    <button class="small mt" data-dact="meta">Save notes</button>
    ${j.history?.length ? html`<h3>History</h3><ul class="bullets">${j.history.map((h) => html`<li>${h.date}: ${STATUS_TEXT[h.from] || h.from || "?"} → ${STATUS_TEXT[h.to] || h.to}${h.note ? ` (${h.note})` : ""}</li>`)}</ul>` : ""}
    <h3>The posting</h3><div class="posting" tabindex="0" role="region" aria-label="The posting">${j.description || "No text was saved for this posting."}</div>`);
  const drawer = $("#drawer");
  const setStatus = async (status, note = "") => { await post(`/jobs/${n}/status`, { status, note }); toast(`Marked as ${STATUS_TEXT[status]}`); await refresh?.(); await openJob(n, refresh); };
  drawer.onclick = async (e) => {
    const el = e.target.closest("[data-dact]");
    if (!el) return;
    try {
      if (el.dataset.dact === "close") closeDrawer();
      if (el.dataset.dact === "share") await shareOrCopy({ title: `${j.title} at ${j.company}`, text: `${j.title} at ${j.company} (${j.location || "?"})`, url: j.url });
      if (el.dataset.dact === "status") await setStatus(el.dataset.s);
      if (el.dataset.dact === "skip") { const why = prompt("Why skip it? (optional; it helps you tune your settings later)"); if (why !== null) await setStatus("skipped", why); }
      if (el.dataset.dact === "meta") { const body = {}; $$("[data-metatext]", drawer).forEach((x) => (body[x.dataset.metatext] = x.value)); await post(`/jobs/${n}/meta`, body); toast("Notes saved"); }
    } catch (error) { fail(error); }
  };
  drawer.onchange = async (e) => {
    try {
      if (e.target.dataset.meta) { await post(`/jobs/${n}/meta`, { [e.target.dataset.meta]: e.target.checked }); toast("Saved"); await refresh?.(); }
      if (e.target.dataset.dselect === "status") await setStatus(e.target.value);
    } catch (error) { fail(error); }
  };
}
export function addJobModal(prefill = {}) {
  openModal("Add a job", html`
    <p class="muted">Paste the link. Jobs on Greenhouse, Lever, Ashby, Workable and SmartRecruiters are read directly. For any other site, also paste the posting text${ai.ready() ? " and press “Read it with AI” to fill in the rest" : ", and fill in the company and the title"}.</p>
    <label for="m-url">Link</label><input id="m-url" name="url" inputmode="url" autocomplete="url" autocapitalize="off" spellcheck="false" enterkeyhint="next" placeholder="https://…" value="${prefill.url || ""}">
    <label for="m-text">Posting text</label><textarea id="m-text" name="text" rows="8" placeholder="Copy the whole posting here">${prefill.text || ""}</textarea>
    ${ai.ready() ? html`<button type="button" class="small mt" id="m-ai">Read it with AI</button>` : ""}
    <div class="form-grid"><div><label for="m-co">Company</label><input id="m-co" name="company" value="${prefill.company || ""}"></div><div><label for="m-ti">Job title</label><input id="m-ti" name="title" value="${prefill.title || ""}"></div></div>
    <label for="m-loc">Place</label><input id="m-loc" name="location" value="${prefill.location || ""}">`,
  async (data) => { const r = await post("/jobs", data); toast(r.created ? `Added as job #${r.job.number}` : `Already in your list as job #${r.job.number}`); location.hash = `#/jobs/${r.job.number}`; }, "Add job");
  $("#m-ai")?.addEventListener("click", async (e) => {
    const text = $("#m-text").value.trim();
    if (!text) return toast("Paste the posting text first.", "bad");
    try {
      const j = await withBusy(e.target, () => features.parseJob(text, $("#m-url").value.trim()));
      if (j.company) $("#m-co").value = j.company;
      if (j.title) $("#m-ti").value = j.title;
      if (j.location) $("#m-loc").value = j.location + (j.remote && !/remote/i.test(j.location) ? " (remote)" : "");
      toast("Filled in. Check the fields, then press Add job.");
    } catch (error) { fail(error); }
  });
}
async function hiddenJobs() {
  const d = await api("/hidden?near=1");
  openDrawer(html`<h2>Jobs hidden in the last search</h2>
    <p class="muted">These had a title you want, but another rule hid them. If a rule hides jobs you would apply to, change it in <a href="#/settings">Search settings</a>.</p>
    <div class="chips mb">${d.reasons.map(([reason, n]) => html`<span class="chip">${reason}: ${n}</span>`)}</div>
    ${d.rows.length ? html`<ul class="list">${d.rows.slice(0, 200).map((r) => html`<li><strong>${r.title}</strong> · ${r.company} · ${r.location || "?"}<br><span class="faint">${r.why_hidden}</span> · ${extLink(r.url, "Open ↗")}
      <button class="small" data-dact="keep" data-url="${r.url}" data-co="${r.company}" data-ti="${r.title}" data-loc="${r.location}">Add anyway</button></li>`)}</ul>` : empty("Nothing was hidden with a good title.")}
    ${d.total > 200 ? html`<p class="faint">Showing 200 of ${num(d.total)}.</p>` : ""}`);
  $("#drawer").onclick = async (e) => {
    const el = e.target.closest("[data-dact]");
    if (!el) return;
    if (el.dataset.dact === "close") return closeDrawer();
    if (el.dataset.dact === "keep") {
      try { const r = await post("/jobs", { url: el.dataset.url, company: el.dataset.co }); toast(`Added as job #${r.job.number}`); el.disabled = true; el.textContent = "Added"; } catch (error) {
        closeDrawer();
        addJobModal({ url: el.dataset.url, company: el.dataset.co, title: el.dataset.ti, location: el.dataset.loc });
        toast(error.message, "bad");
      }
    }
  };
}

