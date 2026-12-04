// Workflow page: one button for the whole routine, with Auto / Wait for me / Off steps.
import * as wf from "../workflow.js";
import { openActivity } from "../ui/ai-ui.js";
import * as state from "../state.js";
import { $, $$, $main, S, html, raw, esc, api, post, put, del, setMain, setHTML, on, toast, fail, markDirty, markClean, withBusy, clone, debounce, plural, ago, pct, num, shortDate, when, sleep, icon, highlight, listen } from "../ui/dom.js";
import { STATUS_TEXT, STATUS_TONE, TRUST, HEALTH, COST, NEED_TONE, NEED_TEXT, STAGE_NAMES, badge, statusBadge, bar, scoreBox, extLink, empty, ring, pips, tip, card, kpi, pageHead, notice, select, segmented, payText, openDrawer, closeDrawer, openModal, closeModal, startTask, measure, resumeFileName, printHtml, download, previewFrame, md } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as charts from "../ui/charts.js";
import { iconTitle } from "../ui/components.js";
import * as ai from "../ai/providers.js";
import * as features from "../ai/features.js";
const MODE_TEXT = { auto: "Auto", wait: "Wait for me", off: "Off" };
const FLOW_ICON = { search: "search", shortlist: "filter", draft: "file", reword: "spark", build: "layers", notes: "book", ready: "check" };
const PLACE_TEXT = { india: "India", remote: "Remote", abroad: "Abroad (with visa help)" };
const STATUS_TEXT_WF = { running: "Running", waiting: "Waiting for you", done: "Finished", failed: "Stopped with a problem", stopped: "Stopped" };
const optSummary = (id, cfg) => ({
  search: cfg.deep ? "Deep search (about 140 more boards)" : "Normal search",
  shortlist: `Top ${cfg.top} · score at least ${cfg.min_score} · ${cfg.places.map((k) => PLACE_TEXT[k].split(" (")[0]).join(", ") || "any place"}`,
  notes: [cfg.cover && "cover note", cfg.prep && "interview prep"].filter(Boolean).join(" and ") || "notes only",
})[id] || "";
// The AI that will answer the AI steps, in plain words.
function aiLine() {
  if (!ai.ready() || ai.isPaste()) return html`<span class="warn-text">${icon("warn")} No AI connected: rewording and cover notes are skipped.</span> <a href="#/ai">Connect an AI</a>`;
  const id = ai.store().active, cs = ai.settings(id);
  const name = ai.connName(id), tool = cs.provider === "local" ? (ai.PROVIDERS.local.tools[cs.tool] || cs.tool) : "";
  const model = [tool && tool !== name ? tool : "", cs.provider === "local" ? cs.model || "default model" : ai.modelFor(id, "heavy")].filter(Boolean).join(" · ");
  return html`${icon("spark")} AI steps use <strong>${name}</strong>${model ? html` · ${model}` : ""}${cs.thinking && cs.thinking !== "default" ? html` · effort ${(ai.THINKING[cs.thinking] || "").split(" (")[0].toLowerCase()}` : ""} <a href="#/ai" class="small">Change</a>`;
}
function waitText(cfg) {
  const w = wf.STEPS.filter((st) => cfg.modes[st.id] === "wait").length, off = wf.STEPS.filter((st) => cfg.modes[st.id] === "off").length;
  return [w ? `Stops ${plural(w, "time")} for you to check` : "Runs to the end by itself", off ? `${off} switched off` : ""].filter(Boolean).join(" · ");
}
function logTimeline(run) {
  const lines = (run?.log || []).slice(-40);
  if (!lines.length) return empty("No run yet. Press Run to start.");
  return html`<ol class="wf-log">${lines.map((l) => { const m = String(l).match(/^(\S+)\s{2}(.*)$/); return html`<li><time>${m ? m[1] : ""}</time><span>${m ? m[2] : l}</span></li>`; })}</ol>`;
}

let stopWatch = null;
export async function viewWorkflow() {
  const cfg = wf.config();
  const draw = () => {
    // the run's own status decides; a run marked "running" with nothing running was cut off (page closed)
    const run = wf.lastRun(), live = run?.status === "running" && wf.isRunning();
    const status = run ? (run.status === "running" && !live ? "stopped" : run.status) : null;
    const stepState = (i, id) => {
      if (!run) return "";
      if (run.status === "waiting" && run.step === i) return "waiting";
      if (run.current === id && live) return "running";
      if (run.status === "failed" && run.current === id) return "failed";
      if (run.results?.[id]) return run.results[id].skipped ? "off" : "done";
      return "";
    };
    const doneCount = run ? wf.STEPS.filter((st, i) => ["done", "off"].includes(stepState(i, st.id))).length : 0;
    const pctDone = run ? (status === "done" ? 100 : Math.round((100 * doneCount) / wf.STEPS.length)) : 0;
    const curIndex = run ? Math.min(run.step, wf.STEPS.length - 1) : 0;
    const head = !run ? "Ready to run" : status === "running" ? `Running step ${curIndex + 1} of ${wf.STEPS.length}: ${wf.STEPS[curIndex].name}` : status === "waiting" ? `Waiting for you at step ${curIndex + 1}: ${wf.STEPS[curIndex].name}` : STATUS_TEXT_WF[status] || status;
    const mainBtn = live ? html`<button class="danger" data-act="stop">${icon("close")} Stop</button>`
      : status === "waiting" ? html`<button data-act="run">Start a new run</button>`
      : html`<button class="primary" data-act="run">${icon("play")} ${run ? "Run again" : "Run the workflow"}</button>`;
    setMain(html`${pageHead("Workflow", "One button runs the whole routine: find jobs, pick the best, draft and reword each resume, build it, write notes. Set a step to Wait for me to check it first. You always send the applications yourself.", html`<button class="ghost" data-act="activity">${icon("spark")} AI activity</button>`)}
      ${!wf.masterOk() ? html`<div class="notice bad">${icon("warn")}<div>Add your details on the <a href="#/profile/details">Master CV</a> page first.</div></div>` : ""}
      <section class="wf-run ${status || "ready"}" aria-live="polite">
        <div class="wf-run-main">
          <div class="wf-run-text"><span class="wf-run-state">${status === "running" ? raw('<span class="spin"></span>') : status === "done" ? icon("check") : status === "waiting" ? icon("clock") : status === "failed" ? icon("warn") : icon("flow")}</span>
            <div><strong>${head}</strong><div class="faint small">${run ? `Started ${when(run.started)}${run.jobs?.length ? ` · ${plural(run.jobs.length, "job")}` : ""}` : waitText(cfg)}</div></div></div>
          <div class="wf-run-act">${mainBtn}</div>
        </div>
        <div class="wf-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pctDone}" aria-label="Workflow progress"><span data-w="${pctDone}"></span></div>
        <div class="wf-run-ai small">${aiLine()}</div>
        ${run?.status === "failed" ? html`<div class="notice bad mt">${icon("warn")}<div><strong>The run stopped.</strong> ${run.error}</div></div>` : ""}
      </section>
      <div class="wf-layout">
        <div class="wf-main">
          <ol class="wf-pipe" aria-label="Workflow steps">${wf.STEPS.map((st, i) => {
            const stt = stepState(i, st.id), mode = cfg.modes[st.id], res = run?.results?.[st.id];
            const sum = res?.summary && !res.skipped ? String(res.summary).replace(/<[^>]+>/g, "") : "";
            const opts = stepOptions(st.id, cfg);
            const state = stt || (mode === "off" ? "off" : "");
            return html`<li class="wf-step ${state}" data-step="${st.id}">
              <span class="wf-dot" aria-hidden="true">${stt === "running" ? raw('<span class="spin"></span>') : stt === "done" ? icon("check") : stt === "waiting" ? icon("clock") : stt === "failed" ? icon("warn") : icon(FLOW_ICON[st.id])}</span>
              <div class="wf-card">
                <div class="wf-card-head">
                  <div class="wf-card-title"><span class="faint small">Step ${i + 1}</span><strong>${st.name}</strong></div>
                  ${st.modes.length > 1 ? html`<div class="seg seg-sm" role="radiogroup" aria-label="Mode for ${st.name}">${st.modes.map((m) => html`<button type="button" role="radio" aria-checked="${String(!!(m === mode))}" class="${m === mode ? "on" : ""}" data-act="mode" data-id="${st.id}" data-v="${m}" ${live ? raw("disabled") : ""}>${MODE_TEXT[m]}</button>`)}</div>` : badge("You send it", "info")}
                </div>
                <p class="wf-about">${st.about}</p>
                ${stt === "running" ? html`<p class="wf-now small">${raw('<span class="spin"></span>')} ${String((run.log || []).at(-1) || "Working…").replace(/^\S+\s{2}/, "")}</p>` : ""}
                ${sum ? html`<p class="wf-sum small">${icon("check")} ${sum}</p>` : ""}
                ${mode === "wait" && st.waitMeans && !stt ? html`<p class="faint small">Wait for me: ${st.waitMeans}.</p>` : ""}
                ${opts ? html`<details class="wf-opts"><summary><span>Options</span><span class="faint small">${optSummary(st.id, cfg)}</span></summary><div class="opts">${opts}</div></details>` : ""}
                ${stt === "waiting" ? gateBlock(run) : ""}
              </div></li>`;
          })}</ol>
          ${run?.status === "done" ? readyBlock(run) : ""}
        </div>
        <aside class="wf-side">
          ${card(iconTitle("clock", "What happened", "ai"), logTimeline(run))}
          ${card(iconTitle("calendar", "Run it on a timer", "ai"), html`<label for="wf-every">Run every (hours)</label><input id="wf-every" class="small-input" type="number" min="0" max="168" data-cfg="every_hours" value="${cfg.every_hours}">
            <p class="faint small">0 = only when you press Run. Timed runs happen only while this page is open, and stop at the first Wait for me step. 12 or 24 hours is a good choice: job feeds ask not to be read more than a few times a day.</p>
            <p class="small">${wf.dueAt() ? `Next run: ${when(wf.dueAt())}` : "No timed run planned."}</p>`)}
        </aside>
      </div>`);
    const log = $(".wf-log"); if (log) log.scrollTop = log.scrollHeight;
  };
  draw();
  stopWatch?.();
  stopWatch = wf.onChange(() => { if (location.hash.startsWith("#/workflow")) draw(); else { stopWatch?.(); stopWatch = null; } });
  const saveCfg = async () => { await wf.saveConfig(cfg); await wf.scheduleNext(); };
  $main.onchange = async (e) => {
    const t = e.target;
    if (t.dataset.place) cfg.places = Object.keys(PLACE_TEXT).filter((k) => $(`[data-place="${k}"]`)?.checked);
    else if (t.dataset.cfg) cfg[t.dataset.cfg] = t.type === "checkbox" ? t.checked : Number(t.value);
    else return;
    const open = [...document.querySelectorAll(".wf-opts[open]")].map((d) => d.closest("[data-step]")?.dataset.step);
    await saveCfg();
    draw();
    open.forEach((id) => { const d = $(`[data-step="${id}"] .wf-opts`); if (d) d.open = true; });
  };
  on({
    mode: async (el) => { const st = wf.STEPS.find((x) => x.id === el.dataset.id); if (!st || cfg.modes[st.id] === el.dataset.v) return; cfg.modes[st.id] = el.dataset.v; await saveCfg(); toast(`${st.name}: ${MODE_TEXT[el.dataset.v]}`); draw(); },
    run: async () => { if (!wf.masterOk()) return toast("Add your details on the Master CV page first.", "bad"); wf.start().then(afterRun).catch(fail); setTimeout(draw, 50); },
    activity: () => openActivity(),
    stop: async () => { await wf.stop(); toast("Stopped"); draw(); },
    proceed: async () => {
      const run = wf.lastRun();
      const choice = {};
      if (run.gate.kind === "pick") choice.numbers = $$("[data-pick]").filter((x) => x.checked).map((x) => Number(x.dataset.pick));
      if (run.gate.kind === "reword") choice.accept = $$("[data-accept]").filter((x) => x.checked).map((x) => x.dataset.accept);
      wf.proceed(choice).then(afterRun).catch(fail);
      setTimeout(draw, 50);
    },
    print: (el) => { const app = state.apps()[el.dataset.n]; const rec = Object.values(state.jobsDb().jobs).find((r) => r.number === Number(el.dataset.n)); if (app?.html) printHtml(app.html, resumeFileName(rec)); },
    applied: async (el) => { await post(`/jobs/${el.dataset.n}/status`, { status: "applied" }); toast("Marked as applied. Good luck!"); draw(); },
  });
}
function stepOptions(id, cfg) {
  if (id === "search") return html`<label class="check"><input type="checkbox" data-cfg="deep" ${cfg.deep ? raw("checked") : ""}> Deep search (about 140 more company boards; 2 to 4 minutes)</label>`;
  if (id === "shortlist") return html`<label>Top <input class="small-input" type="number" min="1" max="30" data-cfg="top" value="${cfg.top}" aria-label="How many jobs"> jobs</label><label>with match score at least <input class="small-input" type="number" min="0" max="100" data-cfg="min_score" value="${cfg.min_score}" aria-label="Lowest score"></label>
    <span class="wf-places">${Object.entries(PLACE_TEXT).map(([k, v]) => html`<label class="check"><input type="checkbox" data-place="${k}" ${cfg.places.includes(k) ? raw("checked") : ""}> ${v}</label>`)}</span>`;
  if (id === "notes") return html`<label class="check"><input type="checkbox" data-cfg="cover" ${cfg.cover ? raw("checked") : ""}> Cover note (AI)</label><label class="check"><input type="checkbox" data-cfg="prep" ${cfg.prep ? raw("checked") : ""}> Interview prep (AI)</label>`;
  return "";
}
function afterRun(run) {
  if (!run) return;
  if (run.status === "waiting") toast("The workflow is waiting for you to check a step.");
  else if (run.status === "done") toast("Workflow finished. Your applications are ready to send.");
}
function jobLine(n) { return Object.values(state.jobsDb().jobs).find((r) => r.number === Number(n)); }
function gateBlock(run) {
  const g = run.gate || {};
  const step = wf.STEPS[run.step];
  let body = "";
  if (g.kind === "pick") {
    body = html`<p>Tick the jobs to make resumes for. Untick any you do not want.</p>${(g.numbers || []).map((n) => { const r = jobLine(n); return r ? html`<label class="wf-job"><input type="checkbox" data-pick="${n}" checked><span>${scoreBox(r.score)} <strong>${r.title}</strong> · ${r.company}<br><span class="faint">${r.location || r.place_note || "?"} · ${r.years_label || "?"} · ${r.pay_label || "pay not printed"}</span></span><a href="${r.url}" target="_blank" rel="noopener noreferrer">Posting ↗</a></label>` : ""; })}`;
  } else if (g.kind === "reword") {
    const pend = run.pending || {};
    body = html`<p>The AI reworded these resumes. Lines that failed the fact check were already put back. Untick a job to keep its original wording.</p>
      ${Object.entries(pend).map(([n, c]) => { const r = jobLine(n); return html`<details class="res"><summary><label class="check"><input type="checkbox" data-accept="${n}" checked> <strong>#${n} ${r?.title || ""}</strong> · ${r?.company || ""}: ${c.report.kept.length} lines changed, ${c.report.reverted.length} put back</label></summary>${rewordDiff(c)}</details>`; })}`;
  } else {
    const what = g.what || "results";
    body = html`<p>Check the ${what} now. Open each job's resume studio to change anything, then come back and continue.</p><ul class="list">${(run.jobs || []).map((n) => { const r = jobLine(n); return html`<li class="spread"><span>#${n} ${r?.title || ""} · ${r?.company || ""}</span><a class="btn small" href="#/studio/${n}">Open in the studio</a></li>`; })}</ul>`;
  }
  return html`<div class="gate wf-gate"><h3>Your turn: ${step?.name}</h3>${body}<div class="row mt"><button class="primary" data-act="proceed">Continue</button><button data-act="stop">Stop here</button></div></div>`;
}
function rewordDiff(c) {
  const before = new Map(), after = new Map();
  const pid = (b) => (typeof b === "string" ? b : b.id);
  const master = state.profile() || {};
  const original = Object.fromEntries((master.experience || []).flatMap((e) => (e.bullets || []).map((b) => [b.id, b.text])));
  for (const e of c.before.experience || []) for (const b of e.bullets || []) before.set(pid(b), typeof b === "object" && b.text ? b.text : original[pid(b)]);
  for (const e of c.tailored.experience || []) for (const b of e.bullets || []) after.set(pid(b), typeof b === "object" && b.text ? b.text : original[pid(b)]);
  const rows = [...after.entries()].filter(([id, t]) => t !== before.get(id));
  return html`${c.tailored.summary !== c.before.summary ? html`<p><strong>Summary:</strong> ${c.tailored.summary}</p>` : ""}
    ${rows.length ? html`<ul class="bullets">${rows.map(([id, t]) => html`<li><span class="faint">Was:</span> ${before.get(id)}<br><span class="faint">Now:</span> ${t}</li>`)}</ul>` : html`<p class="faint">No line changed.</p>`}
    ${c.report.reverted.length ? html`<p class="faint">Put back: ${c.report.reverted.map((r) => `${r.id} (${r.why})`).join("; ")}</p>` : ""}`;
}
function readyBlock(run) {
  const jobs = (run.jobs || []).map(jobLine).filter(Boolean);
  if (!jobs.length) return "";
  const apps = state.apps();
  return card("Ready to apply: you send each one", html`<p class="faint">Open the posting, apply on the company's own site with the resume (Save as PDF first), then press “I applied”. Read each resume before you send it.</p>
    <ul class="list">${jobs.map((r) => html`<li><div class="spread"><span>${scoreBox(r.score)} <strong>${r.title}</strong> · ${r.company} ${statusBadge(r.status)}</span>
      <span class="row nowrap"><a class="btn small" href="${r.url}" target="_blank" rel="noopener noreferrer">Open posting ↗</a>${apps[r.number]?.html ? html`<button class="small" data-act="print" data-n="${r.number}">Save as PDF</button>` : ""}<a class="btn small" href="#/studio/${r.number}">Studio</a>${r.status !== "applied" ? html`<button class="small primary" data-act="applied" data-n="${r.number}">I applied</button>` : ""}</span></div>
      ${apps[r.number]?.extras?.cover ? html`<details><summary class="faint">Cover note</summary><div class="ai-out">${apps[r.number].extras.cover}</div></details>` : ""}</li>`)}</ul>`);
}

