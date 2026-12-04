// One door for all AI work. It checks what data you allow the AI to see (and hides your contact details),
// adds the area's memory to the prompt, asks for JSON, repairs a broken answer once, records each step in
// the Activity panel, and saves the model's short notes for next time. When the provider fails (limit,
// busy, key refused, offline) it asks you what to do (retry, switch connection, copy and paste) and runs
// the same request again.
import * as ai from "./providers.js";
import * as memory from "./memory.js";
import * as activity from "./activity.js";
import * as privacy from "./privacy.js";
import * as state from "../state.js";

const NOTES_RULE = `Also include in your JSON a field "notes_for_next_time": {"worked": "...", "didnt": "...", "next": "..."} — one short line each about this task, to help you do better next time (what worked, what did not, what to try next).`;
const PRIVACY_RULE = "Some personal details are replaced by placeholders such as [NAME], [EMAIL] and [PHONE]. Keep the placeholders exactly as written wherever those details belong.";
const RECOVER = new Set(["limited", "busy", "invalid", "offline", "local", "missing"]);

export class AgentError extends Error { constructor(message, extra = {}) { super(message); Object.assign(this, extra); } }

// The interface registers a dialog here: (error, {title}) => {use: id} | {retry: true} | null (cancel).
let recovery = null;
export const setRecoveryHandler = (fn) => { recovery = fn; };
// One question at a time: calls that fail while the dialog is open (parts of a course built side by side) wait
// for the same answer instead of opening a dialog each.
let asking = null;
function askRecovery(error, title) {
  if (!asking) asking = Promise.resolve().then(() => recovery(error, { title })).finally(() => { asking = null; });
  return asking;
}
export const recoveryOpen = () => !!asking;

// run({ area, title, prompt, system, json, search, maxTokens, did, facts, remember, task, uses, use })
//   area      memory area, for example "learning:python" (empty = no memory)
//   json      true = the answer must be a JSON object (returned parsed)
//   did       one line saved to memory about what this run did
//   facts     hard facts the app knows (counts, choices), saved to memory
//   task      an existing activity handle to log into (optional); several calls may share one task
//   quiet     with task: log only what matters (retries, problems), not every routine step
//   uses      kinds of your data in the prompt: cv, jobs, learning, notes (see providers.SHARE_KINDS)
//   use       answer with this saved connection only (set by the recovery dialog)
//   tier      "heavy" (course design, lessons, research) or "light" (sorting, short answers): picks the model
export async function run(args = {}) {
  const { area = "", title = "AI task", json = true, remember = true, task = null, uses = [], did = "", facts = "" } = args;
  if (!ai.ready() && !args.use) throw new AgentError("No AI is connected. Open the AI page and choose a connection (the guide takes two minutes).", { kind: "setup" });
  const off = privacy.blocked(uses, ai.share());
  if (off.length) throw new AgentError(`This AI step needs ${off.map((k) => ai.SHARE_KINDS[k].replace(/^./, (c) => c.toLowerCase())).join(" and ")}, which you chose not to share with the AI. Change it on the AI page under “What the AI may see”.`, { kind: "share", blocked: off });
  const own = !task;
  const t = task || activity.begin(title, area);
  if (t.stopped) throw new AgentError("Stopped.", { kind: "stopped" });
  let use = args.use;
  for (let attempt = 0; ; attempt++) {
    try {
      const out = await once(args, t, use);
      if (own) t.done(json ? "Done" : String(out).slice(0, 120));
      return out;
    } catch (error) {
      if (!t.stopped && recovery && RECOVER.has(error.kind) && attempt < 4) {
        t.step(`Stopped: ${error.message}${error.tried?.length > 1 ? ` (also tried ${error.tried.slice(1).map((x) => x.name).join(", ")})` : ""}`);
        const choice = await askRecovery(error, title);
        if (t.stopped) throw new AgentError("Stopped.", { kind: "stopped" });
        if (choice) { use = choice.use || undefined; t.step(use ? `Trying again with ${ai.connName(use)}` : "Trying again"); continue; }
      }
      if (own) t.fail(error);
      if (area && remember && !t.stopped) await memory.add(area, { did: did || title, didnt: `failed: ${error.message}`, facts });
      throw error;
    }
  }
}

async function once({ area = "", title = "AI task", prompt, system = "", json = true, search = false, maxTokens, did = "", facts = "", remember = true, tier = "heavy", quiet = false }, t, use) {
  const paste = use ? use === "paste" : ai.isPaste();
  // Listeners for this call only, so calls running at the same time each log into their own task.
  const listen = { onNote: (msg) => t.step(msg), onUse: (u) => t.addUse?.(u), onCall: (c) => t.calling?.(c) };
  const say = (msg) => { if (!quiet) t.step(msg); };
  if (paste) t.step(`Waiting for you to paste the answer${quiet ? `: ${title}` : ""}`); else say("Preparing the request");
  const sh = ai.share();
  const pairs = sh.contact ? [] : privacy.contactMap(state.profile()?.person || {});
  const mem = area ? memory.forPrompt(area) : "";
  let full = [mem, prompt, json && remember && area ? NOTES_RULE : ""].filter(Boolean).join("\n\n");
  let sys = system;
  if (pairs.length) {
    const before = full + sys;
    full = privacy.redact(full, pairs); sys = privacy.redact(sys, pairs);
    if (full + sys !== before) { sys = [sys, PRIVACY_RULE].filter(Boolean).join("\n\n"); if (!quiet || !t.redacted) t.step("Your contact details were replaced by placeholders before sending"); t.redacted = true; } // once per task in a build
  }
  if (!paste) say(search && ai.canSearch(use) ? "Searching the web and writing the answer" : "Writing the answer");
  let text;
  try { text = await ai.ask({ system: sys, prompt: full, search, title, maxTokens, json, signal: t.signal, use, tier, ...listen }); }
  catch (e) {
    // Web search has its own, smaller free limit. When it is used up, carry on without it, and keep the real error if that fails too.
    if (!search || !(e.kind === "limited" || e.kind === "busy") || t.stopped) throw e;
    t.step(`Web search not available (${e.message}); continuing without web search`);
    try { text = await ai.ask({ system: sys, prompt: `${full}\n\nWeb search is not available now: do not invent links. Use the vetted resources, and leave "url" empty unless you are sure of an exact official link.`, search: false, title, maxTokens, json, signal: t.signal, use, tier, ...listen }); }
    catch (e2) { if (!e2.providerMessage && e.providerMessage) e2.providerMessage = e.providerMessage; throw e2; }
  }
  let out = text;
  if (json) {
    say("Reading the answer");
    try { out = ai.parseJson(text); }
    catch (parseError) {
      if (paste || t.stopped) throw new AgentError("The answer was not in the expected format (JSON). Try again.", { kind: "other" });
      t.step(`The answer was not valid JSON; asking once more${quiet ? ` (${title})` : ""}`);
      text = await ai.ask({ system: sys, prompt: `${full}\n\nYour last answer could not be read. Answer again with ONLY one valid JSON object, no other text.`, title, maxTokens, json: true, signal: t.signal, use, tier, ...listen });
      try { out = ai.parseJson(text); } catch { throw parseError; }
    }
  }
  out = privacy.restore(out, pairs);
  if (area && remember) {
    const n = (json && out && out.notes_for_next_time) || {};
    await memory.add(area, { did: did || title, worked: n.worked, didnt: n.didnt, next: n.next, facts });
  }
  return out;
}

// For work with several steps (searches plus AI): open one activity task and log into it.
export const begin = (title, area) => activity.begin(title, area);
