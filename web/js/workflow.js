// The one-click workflow: search → shortlist → draft → AI reword → build → notes → ready to apply.
// Each step is "Auto" (runs by itself), "Wait for me" (stops so you can check or choose) or "Off".
// It never sends an application: the last step gives you the link and the resume, and you apply yourself.
import * as state from "./state.js";
import * as api from "./api.js";
import * as store from "./core/store.js";
import * as tailor from "./core/tailor.js";
import { Master } from "./core/resume.js";
import * as ai from "./ai/providers.js";
import * as features from "./ai/features.js";
import { learning } from "./state.js";
import { myLevels } from "./core/learn.js";

export const STEPS = [
  { id: "search", name: "Find jobs", about: "Read the company boards and job feeds, and keep jobs that match your search settings.", modes: ["auto", "wait", "off"], waitMeans: "pause after the search so you can look at the list" },
  { id: "shortlist", name: "Pick the best jobs", about: "Choose the top jobs by match score, within your limits.", modes: ["auto", "wait"], waitMeans: "show the picks and let you tick which ones to keep" },
  { id: "draft", name: "Draft a resume for each", about: "Choose and order lines from your master CV for each job (no AI).", modes: ["auto", "wait"], waitMeans: "pause so you can open each draft in the resume studio" },
  { id: "reword", name: "Reword with AI", about: "Say the same facts in each job's words. Any line that fails the fact check goes back to the original.", modes: ["auto", "wait", "off"], waitMeans: "show every change and let you keep or undo it" },
  { id: "build", name: "Build the one-page resume", about: "Fit each resume to one page; remove the weakest line if it is too long.", modes: ["auto", "wait"], waitMeans: "pause so you can read each resume" },
  { id: "notes", name: "Notes, cover note and interview prep", about: "Fit and gaps (no AI). With AI on: a short cover note and interview questions.", modes: ["auto", "wait", "off"], waitMeans: "pause so you can read the notes" },
  { id: "ready", name: "Ready to apply (you send it)", about: "A list of links with the resume for each. You apply on the company's site and press “I applied”.", modes: ["auto"], waitMeans: "" },
];
export const DEFAULTS = {
  modes: { search: "auto", shortlist: "wait", draft: "auto", reword: "wait", build: "auto", notes: "auto", ready: "auto" },
  deep: false, top: 5, min_score: 55, places: ["india", "remote", "abroad"], cover: true, prep: false, every_hours: 0,
};
export function config() { const w = state.get("workflow") || {}; return { ...DEFAULTS, ...(w.config || {}), modes: { ...DEFAULTS.modes, ...(w.config?.modes || {}) } }; }
export async function saveConfig(c) { const w = state.get("workflow") || {}; await state.set("workflow", { ...w, config: c }); }
export const lastRun = () => (state.get("workflow") || {}).run || null;
async function saveRun(run) { const w = state.get("workflow") || {}; await state.set("workflow", { ...w, run: { ...run } }); listeners.forEach((f) => f(run)); }
const listeners = new Set();
export const onChange = (f) => { listeners.add(f); return () => listeners.delete(f); };

let running = false;
export const isRunning = () => running;

export async function start() {
  if (running) throw new Error("The workflow is already running.");
  const run = { id: Date.now().toString(36), started: new Date().toISOString(), step: 0, status: "running", jobs: [], log: [], results: {}, gate: null, pending: null };
  running = true; // before the first save, so the page shows "running" at once
  await saveRun(run);
  return go(run);
}
export async function stop() { const run = lastRun(); if (run && run.status !== "done") { run.status = "stopped"; run.gate = null; await saveRun(run); } running = false; }

// Continue after a "Wait for me" step. `choice` carries what you chose at the gate.
export async function proceed(choice = {}) {
  const run = lastRun();
  if (!run || run.status !== "waiting") throw new Error("Nothing is waiting.");
  const step = STEPS[run.step];
  await applyGate(run, step.id, choice);
  run.gate = null; run.pending = null; run.step += 1; run.status = "running";
  running = true;
  await saveRun(run);
  return go(run);
}

async function go(run) {
  running = true;
  const cfg = config();
  const log = (line) => { run.log.push(`${new Date().toLocaleTimeString()}  ${line}`); run.log = run.log.slice(-300); saveRun(run); };
  try {
    while (run.step < STEPS.length) {
      const step = STEPS[run.step], mode = cfg.modes[step.id] || "auto";
      if (run.status === "stopped") return run;
      if (mode === "off") { run.results[step.id] = { skipped: true, summary: "Switched off" }; run.step++; continue; }
      run.current = step.id;
      await saveRun(run);
      const out = await STEP_FN[step.id](run, cfg, log, mode === "wait");
      if (lastRun()?.status === "stopped") { running = false; return lastRun(); }
      run.results[step.id] = { summary: out.summary };
      if (out.stopRun) { run.status = "done"; break; }
      if (mode === "wait" && out.gate !== false) {
        run.status = "waiting"; run.gate = out.gate || { kind: "review" }; run.pending = out.pending || null;
        await saveRun(run);
        running = false;
        return run;
      }
      run.step++;
    }
    run.status = "done"; run.current = null; run.finished = new Date().toISOString();
    await saveRun(run);
  } catch (e) {
    run.status = "failed"; run.error = e.message || String(e);
    log(`Stopped: ${run.error}`);
    await saveRun(run);
  } finally { running = false; }
  return run;
}

// ---------------------------------------------------------------- the steps
const STEP_FN = {
  async search(run, cfg, log) {
    const r = await api.runSearch({ deep: !!cfg.deep, log });
    return { summary: `Read ${r.fetched} postings; ${r.kept} match your settings; ${r.new.length} are new.${r.errors.length ? ` ${r.errors.length} sources did not answer.` : ""}` };
  },
  async shortlist(run, cfg, log, wait) {
    const db = state.jobsDb(), apps = state.apps();
    const picks = Object.values(db.jobs)
      .filter((r) => (r.status === "new" || r.status === "shortlisted") && !r.closed && !apps[r.number]?.html && (r.score || 0) >= Number(cfg.min_score || 0) && (!cfg.places?.length || cfg.places.includes(r.place_kind)))
      .sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, Math.max(1, Number(cfg.top || 5)));
    if (!picks.length) { log("No job passed your limits. Lower the score limit, allow more places, or run a deep search."); return { summary: "No job passed your limits.", stopRun: true }; }
    const numbers = picks.map((r) => r.number);
    if (wait) return { summary: `${picks.length} jobs proposed.`, gate: { kind: "pick", numbers }, pending: numbers };
    await markShortlisted(numbers);
    run.jobs = numbers;
    log(`Shortlisted ${numbers.length} jobs: ${numbers.map((n) => `#${n}`).join(", ")}`);
    return { summary: `Shortlisted ${numbers.length} jobs.` };
  },
  async draft(run, cfg, log) {
    for (const n of run.jobs) { const T = api.draftFor(n); await api.saveTailored(n, T); log(`Drafted the resume for #${n}.`); }
    return { summary: `Drafted ${run.jobs.length} resumes.`, gate: { kind: "review", what: "drafts" } };
  },
  async reword(run, cfg, log, wait) {
    if (!ai.ready() || ai.isPaste()) {
      log(ai.isPaste() ? "AI is in copy-and-paste mode, so the workflow skipped rewording. Use “Reword with AI” in the resume studio." : "AI is not set up, so rewording was skipped. Set it up on the AI model page.");
      return { summary: "Skipped: needs an AI model with a key (or use the studio button).", gate: false };
    }
    const master = state.profile(), changes = {};
    for (const n of run.jobs) {
      const app = state.apps()[n];
      if (!app?.tailored) continue;
      const rec = store.find(state.jobsDb(), n);
      log(`Asking the AI to reword the resume for #${n} (${rec.company})…`);
      try {
        const { tailored, report } = await features.reword(rec, master, app.tailored);
        changes[n] = { tailored, report, before: app.tailored };
        log(`#${n}: ${report.kept.length} lines reworded, ${report.reverted.length} put back because they failed the fact check.`);
        if (!wait) await api.saveTailored(n, tailored);
      } catch (e) { log(`#${n}: the AI step failed (${e.message}). The draft stays as it was.`); }
    }
    return { summary: `Reworded ${Object.keys(changes).length} resumes.`, gate: { kind: "reword", numbers: Object.keys(changes).map(Number) }, pending: changes };
  },
  async build(run, cfg, log) {
    let ok = 0;
    for (const n of run.jobs) {
      const T = state.apps()[n]?.tailored;
      if (!T) continue;
      const r = await api.buildResume(n, T, { trim: true, log: (l) => log(`#${n}: ${l}`) });
      if (r.ok) ok++; else log(`#${n}: not built. ${(r.problems || []).join(" ")}`);
    }
    return { summary: `Built ${ok} of ${run.jobs.length} resumes.`, gate: { kind: "review", what: "resumes" } };
  },
  async notes(run, cfg, log) {
    const master = state.profile(), levels = myLevels({ u: learning(), master, snaps: [], health: {}, github: {}, discover: {} });
    for (const n of run.jobs) {
      const rec = store.find(state.jobsDb(), n), apps = state.apps(), app = apps[n] || {};
      const T = app.tailored || api.draftFor(n);
      const extras = { ...(app.extras || {}) };
      let notes = app.notes || tailor.notes(rec, T, master, levels);
      if (ai.ready() && !ai.isPaste()) {
        if (cfg.cover && !extras.cover) { try { extras.cover = await features.writing("cover", rec, master, T); log(`#${n}: cover note written.`); } catch (e) { log(`#${n}: cover note failed (${e.message}).`); } }
        if (cfg.prep && !extras.prep) { try { extras.prep = await features.interviewPrep(rec, master, T, tailor.fit(rec, levels)); log(`#${n}: interview prep written.`); } catch (e) { log(`#${n}: interview prep failed (${e.message}).`); } }
      }
      const fresh = state.apps();
      fresh[n] = { ...(fresh[n] || {}), notes, extras };
      await state.set("apps", fresh);
    }
    return { summary: `Notes ready for ${run.jobs.length} jobs.`, gate: { kind: "review", what: "notes" } };
  },
  async ready(run) {
    return { summary: `${run.jobs.length} applications are ready for you to send.` };
  },
};

async function markShortlisted(numbers) {
  const db = state.jobsDb();
  for (const n of numbers) { const r = store.find(db, n); if (r && r.status === "new") store.setStatus(r, "shortlisted", "picked by the workflow"); }
  await state.set("jobs", db);
}

async function applyGate(run, stepId, choice) {
  if (stepId === "shortlist") {
    const keep = (choice.numbers || run.pending || []).map(Number);
    if (!keep.length) throw new Error("Tick at least one job, or press Stop.");
    await markShortlisted(keep);
    run.jobs = keep;
    run.log.push(`You kept ${keep.length} jobs: ${keep.map((n) => `#${n}`).join(", ")}`);
  }
  if (stepId === "reword") {
    const accept = new Set((choice.accept || Object.keys(run.pending || {})).map(String));
    for (const [n, c] of Object.entries(run.pending || {})) if (accept.has(String(n))) await api.saveTailored(Number(n), c.tailored);
    run.log.push(`You kept the AI changes for ${accept.size} resumes.`);
  }
}

// Automatic runs on a timer, while the app is open. They stop at the first "Wait for me" step.
export function dueAt() { const w = state.get("workflow") || {}; return w.next || null; }
export async function scheduleNext() {
  const cfg = config(), w = state.get("workflow") || {};
  const next = cfg.every_hours > 0 ? new Date(Date.now() + cfg.every_hours * 3600000).toISOString() : null;
  await state.set("workflow", { ...w, next });
  return next;
}
export async function tick() {
  const cfg = config(), next = dueAt();
  if (!cfg.every_hours || running || lastRun()?.status === "waiting") return false;
  if (next && new Date(next) > new Date()) return false;
  await scheduleNext();
  start().catch(() => {});
  return true;
}
export const masterOk = () => { const m = state.profile(); return !!(m && new Master(m).person.name); };
