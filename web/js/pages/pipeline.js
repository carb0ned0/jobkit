// Applications: a board from Shortlisted to Offer, plus Closed (they said no) and I withdrew (you stopped).
import * as state from "../state.js";
import { $, $$, $main, S, html, raw, esc, api, post, put, del, setMain, setHTML, on, toast, fail, markDirty, markClean, withBusy, clone, debounce, plural, ago, pct, num, shortDate, when, sleep, icon, highlight, listen } from "../ui/dom.js";
import { STATUS_TEXT, STATUS_TONE, TRUST, HEALTH, COST, NEED_TONE, NEED_TEXT, STAGE_NAMES, badge, statusBadge, bar, scoreBox, extLink, empty, ring, pips, tip, card, kpi, pageHead, notice, select, segmented, payText, openDrawer, closeDrawer, openModal, closeModal, startTask, measure, resumeFileName, printHtml, download, previewFrame, md } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as ai from "../ai/providers.js";
import * as features from "../ai/features.js";
const PIPE = [["shortlisted", "Shortlisted", "jobs"], ["tailored", "Resume ready", "ai"], ["applied", "Applied", "apps"], ["interview", "Interview", "learn"], ["offer", "Offer", "home"], ["rejected", "Closed (they said no)", "you"], ["withdrawn", "I withdrew", "you"]];
const WITHDRAW_WHY = ["The pay is too low", "The place or travel does not suit me", "I took another job", "The role is not what I want", "I lost interest", "Other"];
const NEXT = { shortlisted: "tailored", tailored: "applied", applied: "interview", interview: "offer" };
export async function viewPipeline() {
  const [d, o] = await Promise.all([api("/jobs"), api("/overview")]);
  const column = (id) => d.jobs.filter((j) => (id === "rejected" ? j.status === "rejected" || (j.status === "skipped" && j.has_app) : j.status === id));
  const goal = Math.min(100, (100 * o.applied_this_week) / Math.max(1, o.weekly_goal));
  const moveSel = (j) => html`<select class="small" data-move="${j.number}" aria-label="Move ${j.title} to another stage">${PIPE.map(([id, label]) => html`<option value="${id}" ${(id === j.status || (id === "rejected" && j.status === "skipped")) ? raw("selected") : ""}>${label}</option>`)}</select>`;
  setMain(html`${pageHead("Applications", "Drag a card to another column as things happen (or use its menu). You send every application yourself.")}
    <div class="card"><div class="spread"><strong>This week: ${o.applied_this_week} of ${o.weekly_goal} applications</strong><a class="faint small" href="#/settings/sources">Change the goal</a></div>${bar(goal, goal >= 100 ? "good" : "")}</div>
    <div class="board">${PIPE.map(([id, label, area]) => {
      const jobs = column(id);
      return html`<div class="col" data-col="${id}" data-area="${area}"><h2><span class="row"><span class="ic">${icon(id === "applied" ? "board" : id === "interview" ? "user" : id === "offer" ? "check" : id === "tailored" ? "file" : id === "rejected" ? "close" : id === "withdrawn" ? "refresh" : "jobs")}</span>${label}</span><span class="badge">${jobs.length}</span></h2>
        ${jobs.map((j) => html`<div class="pcard" draggable="true" data-n="${j.number}"><div class="t"><a href="#/jobs/${j.number}">${j.title}</a></div><div class="faint small">${j.company} · #${j.number}</div>
          <div class="row small mt">${j.follow_up ? badge("follow up", "warn") : ""}${j.applied_on ? html`<span class="faint">applied ${shortDate(j.applied_on)}</span>` : ""}${j.meta?.referral_asked ? badge("referral asked", "info") : ""}</div>
          <div class="row mt">${NEXT[j.status] ? html`<button class="small tonal" data-act="move" data-n="${j.number}" data-s="${NEXT[j.status]}">→ ${STATUS_TEXT[NEXT[j.status]]}</button>` : ""}<a class="btn small ghost" href="#/studio/${j.number}">Resume</a>${moveSel(j)}${["withdrawn", "rejected", "offer"].includes(j.status) ? "" : html`<button class="small ghost" data-act="withdraw" data-n="${j.number}" title="You stop the process for this job">I withdrew</button>`}</div>
          ${j.status === "withdrawn" && j.withdraw_note ? html`<p class="faint small mt">${j.withdraw_note}</p>` : ""}</div>`)}
        ${jobs.length ? "" : html`<p class="faint pad small">Drop a job here</p>`}</div>`;
    })}</div>
    <p class="faint mt small">Shortlist jobs on the Jobs page. A job moves to “Resume ready” when you build its resume.</p>`);
  const move = async (n, status) => { await post(`/jobs/${n}/status`, { status }); toast(`Moved to ${STATUS_TEXT[status]}`); viewPipeline(); };
  on({
    move: (el) => move(el.dataset.n, el.dataset.s),
    // You drop the process yourself (not a rejection): keep the reason, so your history stays honest
    withdraw: (el) => openModal("You are withdrawing from this job", html`<p>The job moves to <strong>I withdrew</strong>. You can move it back any time.</p>
      <fieldset class="mt"><legend>Why? (optional, only for you)</legend>${WITHDRAW_WHY.map((w, i) => html`<label class="check"><input type="radio" name="why" value="${w}" ${i === 0 ? "" : ""}> ${w}</label>`)}</fieldset>
      <label for="wd-note">A note (optional)</label><input id="wd-note" name="note" placeholder="For example: they want 5 days in the office">`,
    async (f) => { const note = [f.why, f.note].filter(Boolean).join(": "); await post(`/jobs/${el.dataset.n}/status`, { status: "withdrawn", note }); toast("Moved to I withdrew"); viewPipeline(); }, "Withdraw"),
  });
  listen("change", (e) => { const sel = e.target.closest("[data-move]"); if (sel) move(sel.dataset.move, sel.value); });
  listen("dragstart", (e) => { const c = e.target.closest?.(".pcard"); if (c) { e.dataTransfer.setData("text/plain", c.dataset.n); e.dataTransfer.effectAllowed = "move"; } });
  listen("dragover", (e) => { const col = e.target.closest?.(".col"); if (col) { e.preventDefault(); col.classList.add("drop"); } });
  listen("dragleave", (e) => { const col = e.target.closest?.(".col"); if (col && !col.contains(e.relatedTarget)) col.classList.remove("drop"); });
  listen("drop", (e) => { const col = e.target.closest?.(".col"); if (!col) return; e.preventDefault(); col.classList.remove("drop"); const n = e.dataTransfer.getData("text/plain"); if (n) move(n, col.dataset.col); });
}
