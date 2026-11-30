// Skill analysis: for each target job, the AI researches which skills are needed, at what level, with
// evidence from your postings data, the catalog and official skill lists. You confirm the list; it then
// drives the learning plan. Skills the catalog does not have become your own custom skills.
import * as state from "../state.js";
import { CATALOG, setCatalog, roleById, roleDetail } from "../core/market.js";
import { normalizeUser, STAGES } from "../core/learn.js";
import * as features from "../ai/features.js";

let BASE = null;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");

// Add your custom skills to the catalog used everywhere (call at start and after saving).
export function applyCustomSkills(u = state.learning()) {
  BASE ||= CATALOG.skills;
  const custom = (u.custom_skills || []).filter((c) => !BASE.some((b) => b.id === c.id));
  setCatalog({ skills: [...BASE, ...custom] });
}

export function customSkill(name, area, why, stages) {
  const id = `my-${slug(name)}`;
  const levels = (stages?.length ? stages : STAGES.slice(0, 4).map((n, i) => ({ level: i, goal: `${n}: ${name}`, topics: [] }))).slice(0, 5).map((st, i) => ({ level: Number.isFinite(Number(st.level)) ? Number(st.level) : i, goal: String(st.goal || `${STAGES[i]}: ${name}`), topics: (st.topics || []).map(String).slice(0, 8), proof: String(st.proof || `Show a small piece of work that uses ${name}.`), hours: Number(st.hours) || [4, 12, 25, 35, 60][i], resources: [] }));
  return { id, name: String(name).slice(0, 60), area: area || "Your own skills", why: String(why || "Added by your skill analysis.").slice(0, 200), detect: [String(name).toLowerCase()], needs: [], levels, custom: true };
}

// Run the AI analysis for one kind of job. Returns {skills, summary, sources} without saving.
export async function analyse(roleId) {
  const role = roleById()[roleId];
  if (!role) throw new Error("Unknown kind of job.");
  const det = roleDetail(roleId, state.allSnaps());
  const tax = state.DATA.taxonomy || {};
  const live = det ? Object.entries(det.skills).sort((a, b) => b[1].any_pct - a[1].any_pct).slice(0, 25).map(([id, s]) => `${s.name} [${id}]: named in ${s.any_pct}% (requirements ${s.req_pct}%) of ${det.count} postings`).join("\n") : "no postings data yet";
  const onet = tax.onet?.roles?.[roleId]?.hot?.slice(0, 25).join(", ") || "";
  const esco = tax.esco?.roles?.[roleId]?.essential?.slice(0, 25).join(", ") || "";
  const catalog = CATALOG.skills.map((s) => `${s.id}: ${s.name}`).join("; ");
  const u = state.learning();
  const out = await features.analyseSkills(role, { live, onet, esco, catalog, curated: [...(role.required || []).map((x) => `${x} (required)`), ...(role.preferred || []).map((x) => `${x} (preferred)`)].join(", "), levels: u.levels });
  const ids = new Set(CATALOG.skills.map((s) => s.id));
  const skills = (out.skills || []).filter((x) => x && x.name).slice(0, 30).map((x) => {
    const cid = x.catalog_id && ids.has(x.catalog_id) ? x.catalog_id : null;
    return { name: String(x.name), skill: cid, need: x.need === "preferred" ? "preferred" : "required", level: Math.max(1, Math.min(5, Number(x.level) || 3)), why: String(x.why || ""), evidence: String(x.evidence || ""), sources: (x.sources || []).filter((s) => /^https?:\/\//.test(s?.url || "")).slice(0, 3), stages: cid ? null : x.stages || null, use: true };
  });
  return { roleId, at: new Date().toISOString(), skills, summary: String(out.summary || ""), postings: det?.count || 0 };
}

// Save a confirmed analysis: unknown skills become custom skills; the list then feeds the plan.
export async function confirm(result) {
  const u = normalizeUser(state.get("learning"));
  for (const x of result.skills) {
    if (!x.use || x.skill) continue;
    const c = customSkill(x.name, "Your own skills", x.why, x.stages);
    if (!u.custom_skills.some((s) => s.id === c.id)) u.custom_skills.push(c);
    x.skill = c.id;
  }
  u.analysis = { ...(u.analysis || {}), [result.roleId]: { at: result.at, summary: result.summary, postings: result.postings, skills: result.skills.map(({ stages, ...rest }) => rest) } };
  if (!u.targets.includes(result.roleId)) u.targets = [...u.targets, result.roleId].slice(0, 3);
  await state.set("learning", u);
  applyCustomSkills(u);
  return u;
}
