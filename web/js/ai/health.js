// The live state of the AI connections, shown in the top bar. Updated after every AI call, so it always
// reflects the last real answer (or error) from each provider. Kept in meta.ai_health between visits.
//   h.state/provider/lastError  the last call, whichever connection made it
//   h.conns[id]                  each saved connection's own last state (connected, limit reached until …)
//   h.via                        when another connection answered because the active one could not
import * as state from "../state.js";
import { explain } from "./errors.js";

export const LABEL = { off: "AI not set up", paste: "No AI connected", checking: "Checking…", connected: "connected", busy: "busy", limited: "limit reached", invalid: "key refused", missing: "model unavailable", offline: "offline", local: "tool problem", demo: "Demo AI" };
const listeners = new Set();
let h = null;
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((f) => { try { f(h); } catch { /* closed view */ } });
export function get() { if (!h) { h = state.get("meta")?.ai_health || { state: "off" }; h.conns ||= {}; } return h; }
async function save() { const meta = state.get("meta") || {}; await state.set("meta", { ...meta, ai_health: h }); }
const conns = () => get().conns;

export function reset(base) { h = { state: base, at: Date.now(), conns: conns(), via: null }; emit(); save(); }
export function forget(id) { delete conns()[id]; save(); }
export function checking(provider, model) { h = { ...get(), state: "checking", provider, model, at: Date.now() }; emit(); }
export function ok({ provider, model, asked, fallback }) {
  const st = provider === "demo" ? "demo" : "connected", now = Date.now();
  conns()[provider] = { state: st, at: now, lastOk: now, model, lastError: conns()[provider]?.lastError || null };
  h = { ...get(), state: st, provider, model, asked, fallback: fallback || null, at: now, lastOk: now };
  emit(); save();
}
const SOFT = new Set(["stopped", "cutoff", "refused", "bad-request", "other"]);
export function fail(e, { provider, model } = {}) {
  const id = provider || e.provider, err = pack(e, id, model);
  if (SOFT.has(e.kind)) { h = { ...get(), lastError: err }; if (id) conns()[id] = { ...(conns()[id] || {}), lastError: err }; emit(); save(); return; }
  const kindToState = { limited: "limited", busy: "busy", invalid: "invalid", missing: "missing", offline: "offline", local: "local" };
  const st = kindToState[e.kind] || get().state, retryAt = e.retryAfter && !e.daily ? Date.now() + e.retryAfter * 1000 : null;
  // A daily limit lasts until it resets (midnight Pacific time for Google, about 08:00 UTC); others are checked again in an hour.
  const until = e.daily ? (id === "gemini" ? nextResetUtc8() : Date.now() + 3600 * 1000) : retryAt;
  if (id) conns()[id] = { ...(conns()[id] || {}), state: st, at: Date.now(), lastError: err, retryAt, until };
  h = { ...get(), state: st, provider: id, model: model || e.model, at: Date.now(), lastError: err, retryAt };
  emit(); save();
}
export function nextResetUtc8(now = new Date()) { const d = new Date(now); d.setUTCHours(8, 0, 0, 0); if (d <= now) d.setUTCDate(d.getUTCDate() + 1); return d.getTime(); }
export function usedFallback(from, to) { h = { ...get(), via: { from, to, at: Date.now() } }; emit(); save(); }
const pack = (e, provider, model) => ({ kind: e.kind, status: e.status, code: e.code, message: e.providerMessage || e.message, plain: explain(e), daily: !!e.daily, model: model || e.model, provider: provider || e.provider, at: Date.now() });

export const connState = (id) => conns()[id] || null;
// A saved connection that should not be tried now: its key was refused, or its limit has not reset yet.
export function unusable(id) {
  const c = conns()[id];
  if (!c) return false;
  if (c.state === "invalid") return true;
  return (c.state === "limited" || c.state === "busy") && c.until && c.until > Date.now();
}
// Why the active connection should wait, or "" when it can run. Busy is allowed (the call retries).
export function blockedReason(id) {
  const c = conns()[id];
  if (!c) return "";
  if (c.state === "invalid") return "The API key was refused. Fix it on the AI page.";
  if (c.state === "offline" && typeof navigator !== "undefined" && navigator.onLine === false) return "You are offline.";
  if (c.state === "limited" && c.retryAt && c.retryAt > Date.now()) return `Rate limit: try again in ${Math.ceil((c.retryAt - Date.now()) / 1000)} s.`;
  if (c.state === "limited" && c.until && c.until > Date.now()) return c.lastError?.plain || "The limit for this connection is used up.";
  return "";
}
