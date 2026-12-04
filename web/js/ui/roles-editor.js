// "Kinds of job you want": one editor used on Settings, Jobs, Job market and Welcome.
// It works on a copy of your search settings (prefs) and changes three things together:
//   - prefs.ui.custom_roles: your own kinds of job (any field: "dental nurse", "bakery manager");
//   - prefs.ui.roles: the kinds you want, which add their title words to the job search (settings-map.toggleRole);
//   - titles.scope: switched to "The kinds of job I pick" when a kind outside engineering is chosen.
// Pages call the action handlers below and decide when to save (Settings saves with its Save button; the
// other pages save at once).
import { $, html, raw, toast, withBusy, icon, num, put } from "./dom.js";
import { openModal } from "./components.js";
import { needAI } from "./ai-ui.js";
import * as customRoles from "../custom-roles.js";
import * as features from "../ai/features.js";
import { CATALOG } from "../core/market.js";
import * as M from "../settings-map.js";
import * as state from "../state.js";

const clean = (w) => String(w || "").toLowerCase().replace(/\s+/g, " ").trim();
export const ownKinds = (prefs) => prefs?.ui?.custom_roles || [];
export const chosenIds = (prefs) => new Set(M.chosenRoles(prefs, CATALOG.roles));
const engineeringOnly = (prefs) => (prefs.titles?.scope || "engineering") === "engineering";

// Choose or drop a kind of job (catalog or your own). Returns a short note when the search scope changed.
export function setChosen(prefs, id, on) {
  prefs.titles ||= {};
  M.toggleRole(prefs, CATALOG.roles, id, on);
  const r = CATALOG.roles.find((x) => x.id === id);
  if (on && r?.kind && engineeringOnly(prefs)) { prefs.titles.scope = "chosen"; return `“What to search” is now “The kinds of job I pick”, so ${r.name} jobs can show.`; }
  return "";
}
// Add your own kind of job, and choose it. Returns its id.
export function addOwn(prefs, name, words = [], about = "") {
  const role = customRoles.make({ name, match: [name, ...words], about });
  if (CATALOG.roles.some((r) => r.id !== role.id && r.name.toLowerCase() === role.name.toLowerCase())) {
    const existing = CATALOG.roles.find((r) => r.name.toLowerCase() === role.name.toLowerCase());
    setChosen(prefs, existing.id, true);
    return existing.id;
  }
  const [id] = customRoles.addTo(prefs, [role]);
  customRoles.applyCustomRoles(prefs);
  setChosen(prefs, id, true);
  return id;
}
export function removeOwn(prefs, id) {
  if (chosenIds(prefs).has(id)) M.toggleRole(prefs, CATALOG.roles, id, false);
  customRoles.removeFrom(prefs, id);
  if (prefs.ui?.roles) prefs.ui.roles = prefs.ui.roles.filter((x) => x !== id);
  customRoles.applyCustomRoles(prefs);
}
// Title words of your own kind. The job search follows them while the kind is chosen.
export function setWords(prefs, id, words) {
  const r = ownKinds(prefs).find((x) => x.id === id);
  if (!r) return;
  const wasOn = chosenIds(prefs).has(id);
  if (wasOn) M.toggleRole(prefs, CATALOG.roles, id, false);
  r.match = [...new Set(words.map(clean).filter((w) => w.length >= 3))].slice(0, 20);
  customRoles.applyCustomRoles(prefs);
  if (wasOn) M.toggleRole(prefs, CATALOG.roles, id, true);
}

// ------------------------------------------------------------ the markup
// compact = only the chosen kinds and "add" (for a modal or a narrow card); otherwise also the catalog chips.
export function rolesEditor(prefs, { compact = false, counts = null } = {}) {
  const ch = chosenIds(prefs), mine = ownKinds(prefs);
  const chosen = CATALOG.roles.filter((r) => ch.has(r.id));
  const groups = [...new Set(CATALOG.roles.filter((r) => r.kind !== "custom").map((r) => r.group))];
  return html`<div class="re">
    <div class="re-chosen">${chosen.length ? html`<div class="chips">${chosen.map((r) => html`<span class="chip on">${r.name}${counts?.[r.id] != null ? html` <span class="faint">· ${num(counts[r.id])}</span>` : ""}<button type="button" class="chip-x" data-act="re-drop" data-id="${r.id}" aria-label="Stop looking for ${r.name}">×</button></span>`)}</div>`
      : html`<p class="muted small">No kind of job chosen yet. Pick from the list, add your own, or describe what you want.</p>`}</div>
    <div class="re-add">
      <label for="re-name">Add your own kind of job</label>
      <div class="row"><input id="re-name" list="re-names" placeholder="Any job, for example: dental nurse, bakery manager, UX writer" maxlength="60" autocomplete="off" data-re-enter="re-add"><button type="button" class="primary" data-act="re-add">${icon("plus")} Add</button></div>
      <datalist id="re-names">${CATALOG.roles.filter((r) => !ch.has(r.id)).map((r) => html`<option value="${r.name}">`)}</datalist>
      <p class="faint small">JobKit adds the job's name as a title word. Add more words below, or let the AI suggest them.</p>
    </div>
    <details class="re-wish"><summary>${icon("spark")} Describe what you want, and let the AI pick</summary>
      <div class="row mt-sm"><input id="re-wish" aria-label="Something you would like in a job" placeholder="For example: I like working with children, in Pune" maxlength="300" data-re-enter="re-wish"><button type="button" data-act="re-wish">Suggest</button></div></details>
    ${mine.length ? html`<h4 class="re-h">Your own kinds of job</h4><ul class="list re-own">${mine.map((r) => html`<li>
      <div class="spread"><label class="check"><input type="checkbox" data-re-on="${r.id}" ${ch.has(r.id) ? raw("checked") : ""}> <strong>${r.name}</strong></label>
        <span class="row nowrap"><button type="button" class="small ghost" data-act="re-ai" data-id="${r.id}">${icon("spark")} Suggest words</button><button type="button" class="small danger-ghost" data-act="re-del" data-id="${r.id}" aria-label="Remove ${r.name}">Remove</button></span></div>
      <div class="chips mt-xs">${r.match.map((w) => html`<span class="chip">${w}<button type="button" class="chip-x" data-act="re-unword" data-id="${r.id}" data-w="${w}" aria-label="Remove the word ${w}">×</button></span>`)}
        <span class="re-word"><input data-re-word="${r.id}" data-re-enter="re-addword" data-id="${r.id}" placeholder="+ title word" aria-label="Add a title word for ${r.name}" maxlength="40"></span></div></li>`)}</ul>` : ""}
    ${compact ? "" : html`<details class="re-cat" ${chosen.length ? "" : raw("open")}><summary>All kinds of job in JobKit (${CATALOG.roles.filter((r) => r.kind !== "custom").length})</summary>
      ${groups.map((g) => html`<p class="faint small mt-sm">${g}</p><div class="chips">${CATALOG.roles.filter((r) => r.group === g && r.kind !== "custom").map((r) => html`<button type="button" class="chip ${ch.has(r.id) ? "on" : ""}" data-act="re-pick" data-id="${r.id}" aria-pressed="${String(!!(ch.has(r.id)))}">${r.name}</button>`)}</div>`)}</details>`}
  </div>`;
}

// ------------------------------------------------------------ the actions
// getPrefs() returns the prefs object to change; after(note) saves and redraws.
export function roleHandlers(getPrefs, after) {
  const done = async (note = "") => { await after(); if (note) toast(note); };
  return {
    "re-pick": (el) => { const p = getPrefs(), on = !chosenIds(p).has(el.dataset.id); return done(setChosen(p, el.dataset.id, on)); },
    "re-drop": (el) => { setChosen(getPrefs(), el.dataset.id, false); return done(); },
    "re-del": (el) => { const p = getPrefs(), r = ownKinds(p).find((x) => x.id === el.dataset.id); if (!confirm(`Remove “${r?.name}”? Its postings go back to the other kinds of job.`)) return; removeOwn(p, el.dataset.id); return done("Removed"); },
    "re-unword": (el) => { const p = getPrefs(), r = ownKinds(p).find((x) => x.id === el.dataset.id); if (!r) return; if (r.match.length <= 1) return toast("Keep at least one title word.", "bad"); setWords(p, r.id, r.match.filter((w) => w !== el.dataset.w)); return done(); },
    "re-add": async () => {
      const box = $("#re-name"), name = String(box?.value || "").trim();
      if (name.length < 3) return toast("Type the job's name (3 letters or more).", "bad");
      addOwn(getPrefs(), name);
      await done(`Added “${name}”. Jobs with this title are found from the next search.`);
      setTimeout(() => $("#re-name")?.focus(), 30);
    },
    "re-addword": async (el) => {
      const p = getPrefs(), id = el.dataset.id, r = ownKinds(p).find((x) => x.id === id), input = document.querySelector(`[data-re-word="${id}"]`), w = clean(input?.value);
      if (!r) return;
      if (w.length < 3) return toast("Type a title word of 3 or more letters.", "bad");
      setWords(p, id, [...r.match, w]);
      await done();
      setTimeout(() => document.querySelector(`[data-re-word="${id}"]`)?.focus(), 30);
    },
    "re-wish": async (el) => {
      const wish = $("#re-wish")?.value.trim();
      if (!wish) return toast("Write a sentence about what you want first.", "bad");
      if (!needAI()) return;
      const r = await withBusy(el, () => features.proposeTargets(wish, "any level", CATALOG.roles.filter((x) => x.kind !== "custom")), "Thinking…");
      const p = getPrefs(), names = [];
      for (const id of (r.roles || []).filter((id) => CATALOG.roles.some((x) => x.id === id)).slice(0, 3)) { setChosen(p, id, true); names.push(CATALOG.roles.find((x) => x.id === id).name); }
      for (const n of (r.new_roles || []).filter((x) => x?.name).slice(0, 3)) { addOwn(p, n.name, n.match || [], n.about || ""); names.push(n.name); }
      return done(names.length ? `Added: ${names.join(", ")}. ${r.why || ""}` : "The AI did not find a kind of job. Try other words.");
    },
    "re-ai": async (el) => {
      if (!needAI()) return;
      const p = getPrefs(), role = ownKinds(p).find((x) => x.id === el.dataset.id);
      if (!role) return;
      const seen = M.seenTitleWords(state.get("lastfetch")?.jobs || []).map(([w]) => w).slice(0, 30);
      const r = await withBusy(el, () => features.roleWords(role.name, role.match, seen), "Thinking…");
      const fresh = (r.match || []).map(clean).filter((w) => w.length >= 3 && !role.match.includes(w));
      const related = (r.related || []).filter((x) => x?.name && !CATALOG.roles.some((c) => c.name.toLowerCase() === String(x.name).toLowerCase()));
      if (!fresh.length && !related.length) return toast("The AI found no new title words. Add a word yourself.");
      openModal(`Title words for ${role.name}`, html`<p class="faint small">${r.why || "Tick the words to add. Jobs with these words in the title are found and sorted under this kind of job."}</p>
        <div class="chips">${fresh.map((w) => html`<label class="chip"><input type="checkbox" name="w:${w}" checked> ${w}</label>`)}</div>
        ${related.length ? html`<h4 class="mt">Related kinds of job</h4><div class="chips">${related.map((x) => html`<label class="chip"><input type="checkbox" name="r:${x.name}|${(x.match || []).join(";")}"> ${x.name}</label>`)}</div>` : ""}`,
        async (form) => {
          const words = Object.keys(form).filter((k) => k.startsWith("w:")).map((k) => k.slice(2));
          const rel = Object.keys(form).filter((k) => k.startsWith("r:")).map((k) => k.slice(2).split("|"));
          setWords(p, role.id, [...role.match, ...words]);
          for (const [n, m] of rel) addOwn(p, n, (m || "").split(";").filter(Boolean));
          await done(`${words.length} words added${rel.length ? `, and ${rel.length} related kinds of job` : ""}`);
        }, "Add them");
    },
  };
}
// Enter in one of the editor's boxes presses its button. Call from the page's keydown listener. True = handled.
export function roleKeydown(e, acts) {
  const name = e.key === "Enter" && e.target.dataset?.reEnter;
  if (!name || !acts[name]) return false;
  e.preventDefault();
  const btn = e.target.closest(".row")?.querySelector(`[data-act="${name}"]`) || e.target;
  acts[name](btn === e.target ? e.target : btn);
  return true;
}
export async function roleChange(e, getPrefs, after) {
  const id = e.target.dataset?.reOn;
  if (!id) return false;
  setChosen(getPrefs(), id, e.target.checked);
  await after();
  return true;
}

// The editor in a dialog (Jobs page). Saves at once. Not inside a <form>, because the editor has its own boxes.
export function openRolesEditor(onSaved = () => {}) {
  let p = JSON.parse(JSON.stringify(state.prefs() || {}));
  const box = document.createElement("div");
  box.className = "modal";
  box.innerHTML = String(html`<div class="modal-box wide" role="dialog" aria-modal="true" aria-label="Kinds of job you want">
    <div class="spread mb"><h2>Kinds of job you want</h2><button type="button" class="ghost icon" data-x="close" aria-label="Close">✕</button></div>
    <p class="faint small">The job search looks for these titles. Changes are saved at once.</p><div id="re-modal">${rolesEditor(p)}</div>
    <div class="row mt"><button type="button" class="primary" data-x="close">Done</button></div></div>`);
  document.body.append(box);
  const close = () => { box.remove(); onSaved(); };
  const draw = () => { const el = box.querySelector("#re-modal"); if (el) el.innerHTML = String(rolesEditor(p)); };
  const save = async () => { await put("/settings", { data: p }); customRoles.applyCustomRoles(p); draw(); };
  const acts = roleHandlers(() => p, save);
  box.addEventListener("click", (e) => {
    if (e.target === box || e.target.closest("[data-x=close]")) return close();
    const b = e.target.closest("[data-act]"); if (b && acts[b.dataset.act]) acts[b.dataset.act](b);
  });
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); return close(); } roleKeydown(e, acts); });
  box.addEventListener("change", (e) => roleChange(e, () => p, save));
  box.querySelector("#re-name")?.focus();
}
