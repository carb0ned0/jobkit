// The AI's short notebook. For each area (jobs, market, a skill, an application…) it keeps what was
// tried, what worked, what did not, and ideas for next time. The newest few notes go into the next
// prompt for that area, so Retry and Refresh build on what happened before. Kept small on purpose.
import * as state from "../state.js";

export const KEEP = 8;           // notes kept per area
export const IN_PROMPT = 3;      // notes sent with a prompt
export const PROMPT_LIMIT = 700; // characters of memory in one prompt at most
const FIELD = 160;               // characters per field

const clip = (s, n = FIELD) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
export const all = () => state.get("memory") || {};
export const notes = (area) => all()[area] || [];

export function makeNote({ did = "", worked = "", didnt = "", next = "", facts = "" } = {}) {
  return { date: new Date().toISOString().slice(0, 10), did: clip(did), worked: clip(worked), didnt: clip(didnt), next: clip(next), facts: clip(facts, 200) };
}
export function addTo(mem, area, note) {
  const n = makeNote(note);
  if (!n.did && !n.worked && !n.didnt && !n.next && !n.facts) return mem;
  return { ...mem, [area]: [n, ...(mem[area] || [])].slice(0, KEEP) };
}
export async function add(area, note) { await state.set("memory", addTo(all(), area, note)); }
export async function clear(area) { const m = { ...all() }; if (area) delete m[area]; await state.set("memory", area ? m : {}); }
export async function replace(area, list) { await state.set("memory", { ...all(), [area]: (list || []).slice(0, KEEP).map(makeNote) }); }

// The memory block for a prompt: newest first, short, and empty when there is nothing yet.
export function forPrompt(area, mem = all()) {
  const list = (mem[area] || []).slice(0, IN_PROMPT);
  if (!list.length) return "";
  let text = "";
  for (const n of list) {
    const line = [`${n.date}: ${n.did}`, n.worked && `worked: ${n.worked}`, n.didnt && `did not work: ${n.didnt}`, n.next && `try next: ${n.next}`, n.facts && `facts: ${n.facts}`].filter(Boolean).join(" | ");
    if (text.length + line.length > PROMPT_LIMIT) break;
    text += `- ${line}\n`;
  }
  return text ? `Your notes from earlier runs in this area (use them: repeat what worked, avoid what did not):\n${text}` : "";
}
export const AREA_NAMES = { jobs: "Jobs", market: "Job market", resources: "Finding resources", workflow: "Workflow", profile: "Master CV", settings: "Job search settings" };
export function areaName(area) {
  if (AREA_NAMES[area]) return AREA_NAMES[area];
  const [kind, id] = area.split(":");
  return { learning: `Learning: ${id}`, applications: `Application #${id}`, course: `Course: ${id}` }[kind] || area;
}
