// Search presets: several named sets of "what jobs I want". The active one is written into the normal
// settings keys (so the Python finder keeps working); the others are kept in prefs.ui.presets.
import { toggleRole } from "./settings-map.js";

export const PRESET_KEYS = ["titles", "experience", "pay", "places", "topics", "never", "skip_companies", "search_words", "company_boards"];
const clone = (x) => JSON.parse(JSON.stringify(x ?? null));
const newId = () => `p${Date.now().toString(36)}`;

export function list(prefs) {
  const ui = prefs.ui || {};
  if (!ui.presets?.length) return [{ id: "main", name: "My job search", roles: ui.roles || [] }];
  return ui.presets;
}
export function activeId(prefs) { const l = list(prefs); return l.some((p) => p.id === prefs.ui?.active_preset) ? prefs.ui.active_preset : l[0].id; }
export function active(prefs) { return list(prefs).find((p) => p.id === activeId(prefs)); }
const snapshot = (prefs) => Object.fromEntries(PRESET_KEYS.map((k) => [k, clone(prefs[k])]));

// Keep the current settings inside the active preset (call before saving or switching).
export function capture(prefs) {
  const ui = (prefs.ui ||= {});
  const l = clone(list(prefs)), id = activeId(prefs);
  ui.presets = l.map((p) => (p.id === id ? { ...p, roles: ui.roles || p.roles || [], data: snapshot(prefs) } : p));
  ui.active_preset = id;
  return prefs;
}
// Switch to another preset: its saved settings become the main ones.
export function switchTo(prefs, id, roles) {
  capture(prefs);
  const p = prefs.ui.presets.find((x) => x.id === id);
  if (!p) return prefs;
  if (p.data) {
    for (const k of PRESET_KEYS) if (p.data[k] !== undefined) prefs[k] = clone(p.data[k]);
  } else if (roles) { // a preset with only kinds of job: start from the current settings with those kinds chosen
    // turn off the kinds of job the old preset chose (their title words go too), then turn on this preset's
    for (const r of [...(prefs.ui.roles || [])]) if (!(p.roles || []).includes(r)) toggleRole(prefs, roles, r, false);
    for (const r of p.roles || []) toggleRole(prefs, roles, r, true);
  }
  prefs.ui.roles = clone(p.roles || prefs.ui.roles || []);
  prefs.ui.active_preset = id;
  return prefs;
}
export function saveAsNew(prefs, name) {
  capture(prefs);
  const id = newId();
  prefs.ui.presets.push({ id, name: String(name || "New preset").slice(0, 60), roles: clone(prefs.ui.roles || []), data: snapshot(prefs) });
  prefs.ui.active_preset = id;
  return id;
}
export function rename(prefs, id, name) { capture(prefs); const p = prefs.ui.presets.find((x) => x.id === id); if (p) p.name = String(name).slice(0, 60); return prefs; }
export function remove(prefs, id, roles) {
  capture(prefs);
  if (prefs.ui.presets.length <= 1) return prefs;
  const wasActive = prefs.ui.active_preset === id;
  prefs.ui.presets = prefs.ui.presets.filter((p) => p.id !== id);
  if (wasActive) switchTo(prefs, prefs.ui.presets[0].id, roles);
  return prefs;
}
