// Add a learning resource: paste a link; the AI suggests skill, stage and part of the course; you confirm.
import { html, raw, post, toast } from "../ui/dom.js";
import { openModal, COST } from "../ui/components.js";
import * as ai from "../ai/providers.js";
import * as features from "../ai/features.js";
import * as memory from "../ai/memory.js";
import { skillIndex, STAGES, KINDS, COSTS, TRUSTS } from "../core/learn.js";

export function addResourceFlow(defaultSkill, after) {
  const skills = Object.values(skillIndex());
  openModal("Add a learning resource", html`
    <p class="muted">Paste a link. ${ai.ready() ? "The AI reads it and suggests the skill, stage and module; you can change anything before it is saved." : "Then choose where it belongs."}</p>
    <label for="nr-url">Link</label><input id="nr-url" name="url" required placeholder="https://…">
    <label for="nr-title">Title <span class="faint">(optional)</span></label><input id="nr-title" name="title">
    ${ai.ready() ? html`<label class="check mt"><input type="checkbox" name="useai" checked> Let the AI sort it</label>
      <label for="nr-text">Page text <span class="faint">(optional: paste the start of the page if the AI cannot open links)</span></label><textarea id="nr-text" name="text" rows="4"></textarea>` : ""}`,
  async (form) => {
    let guess = { skill: defaultSkill || skills[0].id, level: 1, title: form.title, kind: "article", cost: "free", trust: "unknown", part: "theory", module: "", by: "", why: "", warning: "" };
    if (form.useai) {
      try { guess = { ...guess, ...(await features.classifyResource({ url: form.url, title: form.title, text: form.text }, skills, ai.canSearch())) }; }
      catch (error) { toast(`The AI could not sort it (${error.message}). Choose by hand.`, "bad"); }
    }
    confirmResource({ ...guess, url: form.url, title: guess.title || form.title || form.url }, after);
    return true;
  }, "Next");
}
export function confirmResource(r, after) {
  const skills = Object.values(skillIndex());
  if (!skillIndex()[r.skill]) r.skill = skills[0].id;
  const levels = skillIndex()[r.skill].levels.map((l) => l.level);
  openModal("Check and save", html`
    ${r.warning ? html`<div class="card bad"><p>${r.warning}</p></div>` : ""}${r.why ? html`<p class="faint">AI: ${r.why}</p>` : ""}
    <label for="cr-title">Title</label><input id="cr-title" name="title" value="${r.title}">
    <div class="form-grid"><div><label for="cr-skill">Skill</label><select id="cr-skill" name="skill">${skills.map((s) => html`<option value="${s.id}" ${s.id === r.skill ? raw("selected") : ""}>${s.name}</option>`)}</select></div>
      <div><label for="cr-level">Stage</label><select id="cr-level" name="level">${[0, 1, 2, 3, 4].map((l) => html`<option value="${l}" ${Number(r.level) === l ? raw("selected") : ""} ${levels.includes(l) ? "" : raw("disabled")}>${l} ${STAGES[l]}</option>`)}</select></div>
      <div><label for="cr-part">Part of the course</label><select id="cr-part" name="part">${[["theory", "Theory"], ["practice", "Practice"], ["next", "What comes next"]].map(([v, t]) => html`<option value="${v}" ${r.part === v ? raw("selected") : ""}>${t}</option>`)}</select></div>
      <div><label for="cr-module">Module</label><input id="cr-module" name="module" value="${r.module || ""}"></div>
      <div><label for="cr-kind">Kind</label><select id="cr-kind" name="kind">${KINDS.map((k) => html`<option ${k === r.kind ? raw("selected") : ""}>${k}</option>`)}</select></div>
      <div><label for="cr-cost">Cost</label><select id="cr-cost" name="cost">${COSTS.map((k) => html`<option value="${k}" ${k === r.cost ? raw("selected") : ""}>${COST[k]}</option>`)}</select></div>
      <div><label for="cr-trust">Who made it</label><select id="cr-trust" name="trust">${TRUSTS.map((k) => html`<option value="${k}" ${k === r.trust ? raw("selected") : ""}>${k}</option>`)}</select></div>
      <div><label for="cr-by">Made by</label><input id="cr-by" name="by" value="${r.by || ""}"></div></div>
    <p class="faint">${r.url}</p>`,
  async (form) => {
    const skill = skillIndex()[form.skill];
    let level = Number(form.level);
    if (!skill.levels.some((l) => l.level === level)) level = skill.levels[0].level;
    await post("/learn/resources", { ...form, url: r.url, level, note: [r.why, r.warning].filter(Boolean).join(" · ") });
    toast("Resource added");
    after?.();
  }, "Save resource");
}

