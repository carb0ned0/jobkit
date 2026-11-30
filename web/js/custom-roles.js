// Your own kinds of job: anything the catalog does not have ("bakery manager", "dental nurse", "UX writer").
// Saved in your search settings (prefs.ui.custom_roles) and added to the catalog used everywhere, before the
// built-in ones, so postings with these titles are sorted under your own kind of job. Their skills come from
// the AI skill analysis on "Skills you need".
import * as state from "./state.js";
import { CATALOG, setCatalog } from "./core/market.js";

let BASE = null;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");
const clean = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

export function applyCustomRoles(prefs = state.prefs()) {
  BASE ||= CATALOG.roles;
  const custom = (prefs?.ui?.custom_roles || []).filter((r) => r?.id && !BASE.some((b) => b.id === r.id));
  setCatalog({ roles: [...custom, ...BASE] });
}

// Make a custom kind of job from a name and title words (from the AI or typed by you).
export function make({ name, match = [], about = "", group = "Your own kinds of job" }) {
  const n = clean(name, 60);
  if (!n) throw new Error("Give the kind of job a name.");
  const words = [...new Set([n.toLowerCase(), ...match.map((m) => clean(m, 40).toLowerCase())].filter((w) => w.length >= 3))].slice(0, 12);
  return { id: `my-${slug(n)}`, name: n, group, kind: "custom", match: words, about: clean(about, 300) || `Your own kind of job: ${n}.`, required: [], preferred: [], proof: "" };
}

// Add (or replace) custom roles in a prefs object. Returns their ids.
export function addTo(prefs, roles) {
  const ui = (prefs.ui ||= {});
  const list = (ui.custom_roles ||= []);
  const ids = [];
  for (const r of roles) {
    const i = list.findIndex((x) => x.id === r.id);
    if (i >= 0) list[i] = r; else list.push(r);
    ids.push(r.id);
  }
  return ids;
}
export function removeFrom(prefs, id) { if (prefs.ui?.custom_roles) prefs.ui.custom_roles = prefs.ui.custom_roles.filter((r) => r.id !== id); }
