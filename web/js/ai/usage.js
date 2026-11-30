// How much AI you used: calls, tokens and (when the provider says) cost, per connection, per day.
// Providers do not tell an app how much is left on a free key or a plan, so JobKit shows what it used,
// your own daily budget, and the real limit whenever a provider's error message states it (for example
// Gemini's "quota value"). Before a big job it shows an estimate and asks you to confirm.
import * as state from "../state.js";

const KEEP_DAYS = 60;
const day = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const data = () => state.get("meta")?.ai_usage || { days: {}, limits: {} };
async function save(u) {
  const keep = Object.keys(u.days).sort().slice(-KEEP_DAYS);
  u.days = Object.fromEntries(keep.map((k) => [k, u.days[k]]));
  await state.set("meta", { ...(state.get("meta") || {}), ai_usage: u });
}
const zero = () => ({ calls: 0, input: 0, output: 0, cost: 0, models: {} });

// One answer: { conn, model, input, output, cost }
export async function record({ conn, model = "", input = 0, output = 0, cost = 0 }) {
  if (!conn || conn === "paste" || conn === "demo") return;
  const u = data(), d = (u.days[day()] ||= {}), c = (d[conn] ||= zero());
  c.calls++; c.input += Number(input) || 0; c.output += Number(output) || 0; c.cost += Number(cost) || 0;
  if (model) c.models[model] = (c.models[model] || 0) + 1;
  await save(u);
}
export async function learnLimit(conn, model, limit, per = "day") {
  if (!conn || !(Number(limit) > 0)) return;
  const u = data();
  u.limits = { ...(u.limits || {}), [`${conn}:${model || "*"}:${per}`]: { limit: Number(limit), at: Date.now() } };
  await save(u);
}
export const limits = () => data().limits || {};
export function today(conn) { return (data().days[day()] || {})[conn] || zero(); }
export function lastDays(conn, n = 7) {
  const out = zero(), days = data().days;
  for (let i = 0; i < n; i++) { const d = new Date(); d.setDate(d.getDate() - i); const c = days[day(d)]?.[conn]; if (c) for (const k of ["calls", "input", "output", "cost"]) out[k] += c[k]; }
  return out;
}
export function series(conn, n = 14) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); out.push({ x: day(d).slice(5), y: data().days[day(d)]?.[conn]?.calls || 0 }); }
  return out;
}

// Rough size of AI work, by tier: heavy = course design, lessons, research; light = sorting, short answers.
export const TYPICAL = { heavy: { input: 3500, output: 4500 }, light: { input: 1500, output: 700 } };
export function estimate(parts) {
  // parts: [{ calls, tier }]
  let calls = 0, input = 0, output = 0;
  for (const p of parts) { const t = TYPICAL[p.tier || "heavy"]; calls += p.calls; input += p.calls * t.input; output += p.calls * t.output; }
  return { calls, input, output, tokens: input + output };
}
// How a planned job compares with today's use and your budget (calls a day; 0 = none set).
export function check(conn, est, budget = 0) {
  const t = today(conn), after = t.calls + est.calls;
  return { usedCalls: t.calls, afterCalls: after, budget, over: budget > 0 && after > budget, left: budget > 0 ? Math.max(0, budget - t.calls) : null };
}
export const fmtTokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
export const fmtCost = (c) => (c > 0 ? `$${c < 0.01 ? c.toFixed(4) : c.toFixed(2)}` : "");
