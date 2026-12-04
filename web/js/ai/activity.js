// What the AI is doing right now, step by step, plus a short history. The top bar shows a pill while
// something runs; the Activity panel lists every task with its steps, time and result.
import * as state from "../state.js";

const listeners = new Set();
let tasks = [];
let counter = 0;
const HISTORY = 30;
const MAX_STEPS = 200; // a long task (building a whole course) keeps its first step and the latest ones
// Keep at most HISTORY + 5 tasks; the oldest finished ones go first, running ones always stay.
function trim(list) {
  let extra = list.length - (HISTORY + 5);
  if (extra <= 0) return list;
  const out = [];
  for (let i = list.length - 1; i >= 0; i--) { if (extra > 0 && list[i].status !== "running") { extra--; continue; } out.push(list[i]); }
  return out.reverse();
}

export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((f) => { try { f(tasks); } catch { /* a closed panel */ } });
export const list = () => tasks;
export const running = () => tasks.filter((t) => t.status === "running");
// Running tasks first (the oldest running at the top), then the rest, newest first.
export const ordered = () => [...running().sort((a, b) => a.started - b.started), ...tasks.filter((t) => t.status !== "running")];
export function clearFinished() { tasks = tasks.filter((t) => t.status === "running"); emit(); save(); }
// "Claude Code · opus · effort high"
const LEVEL = { off: "lowest", low: "low", medium: "medium", high: "high" };
export function callText(c) {
  if (!c) return "";
  const model = String(c.model || "").replace(/^Claude Code \((.*)\)$/, "$1");
  return [c.name, model && model !== c.name ? model : "", LEVEL[c.thinking] ? `effort ${LEVEL[c.thinking]}` : ""].filter(Boolean).join(" · ");
}

export function load() { tasks = (state.get("activity") || []).map((t) => (t.status === "running" ? { ...t, status: "stopped", result: "Stopped when the page closed." } : t)); }
const save = () => state.set("activity", tasks.filter((t) => t.status !== "running").slice(0, HISTORY).map(({ controller, ...t }) => t));

// Start a task. Returns a handle: step(text), done(result), fail(error), and `signal` to stop network calls.
export function begin(title, area = "") {
  const controller = new AbortController();
  const t = { id: `a${Date.now().toString(36)}${counter++}`, title, area, status: "running", started: Date.now(), finished: null, steps: [], result: "", use: null, controller };
  tasks = trim([t, ...tasks]);
  emit();
  const handle = {
    id: t.id, signal: controller.signal,
    step(text) {
      if (t.status !== "running") return;
      const last = t.steps.at(-1), line = String(text).slice(0, 600);
      if (last?.text === line) return; // parallel calls in one task often say the same thing at once
      if (last) last.end = Date.now();
      t.steps.push({ text: line, at: Date.now() });
      if (t.steps.length > MAX_STEPS) { t.steps.splice(1, t.steps.length - MAX_STEPS); t.hidden = (t.hidden || 0) + 1; }
      emit();
    },
    done(result = "") { if (t.status !== "running") return; t.status = "done"; t.result = String(result).slice(0, 300); t.finished = Date.now(); const last = t.steps.at(-1); if (last) last.end = t.finished; emit(); save(); },
    fail(error) { if (t.status !== "running") return; t.status = controller.signal.aborted ? "stopped" : "failed"; t.result = controller.signal.aborted ? "Stopped by you." : String(error?.message || error).slice(0, 300); t.finished = Date.now(); emit(); save(); },
    // which connection and model is answering right now (told before each call)
    calling(c) { if (t.status !== "running" || !c) return; const before = t.call; t.call = { conn: c.conn, name: c.name, model: c.model, thinking: c.thinking, provider: c.provider }; if (before && before.conn !== c.conn) this.step(`Switched to ${c.name}`); emit(); },
    // what the AI used for this task: calls, tokens, thinking tokens, cost (when the provider says), models
    addUse(u) { const x = (t.use ||= { calls: 0, input: 0, output: 0, thinking: 0, cost: 0, models: [] }); x.calls++; x.input += u.input || 0; x.output += u.output || 0; x.thinking = (x.thinking || 0) + (u.thinking || 0); x.cost += u.cost || 0; if (u.model && !x.models.includes(u.model)) x.models.push(u.model); if (t.call && u.model) t.call.model = u.model; emit(); },
    get stopped() { return controller.signal.aborted; },
  };
  return handle;
}
export function stop(id) { const t = tasks.find((x) => x.id === id); if (t?.status === "running") { t.controller?.abort(); t.status = "stopped"; t.result = "Stopped by you."; t.finished = Date.now(); emit(); save(); } }
export const seconds = (t) => Math.max(0, Math.round(((t.finished || Date.now()) - t.started) / 1000));
