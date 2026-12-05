// Why a course build stopped, in plain words, and the check before a build starts. Pure functions (no page,
// no document), so they are tested; the build page and the course page draw the card, ai-ui.js the check sheet.
//   stop: {why, kind, provider, at} as builder.js saves it with the course and in learning.builder.last.

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

// The card's title for a kind of stop.
export function stopTitle(stop, failedCount = 0) {
  const k = stop?.kind || "", why = stop?.why || "";
  if (k === "you") return "Stopped by you";
  if (k === "paused") return "Paused: copy and paste";
  if (k === "limited") return /daily|per day|today|tomorrow|resets/i.test(`${why} ${stop?.provider || ""}`) ? "The AI's free limit is used up" : "Too many requests for now";
  if (k === "invalid") return "The AI key was refused";
  if (k === "missing") return "The AI model is not available";
  if (k === "offline") return "No connection";
  if (k === "busy") return "The AI took too long to answer";
  if (k === "local") return "The AI tool on this computer stopped";
  if (k === "setup") return "No AI is connected";
  if (k === "share") return "Your data is not shared with the AI";
  if (k === "gone") return "The course changed during the build";
  if (k === "cut") return "The page was closed while building";
  if (k === "crash") return "Something went wrong inside JobKit";
  if (failedCount) return `${failedCount} ${failedCount === 1 ? "part" : "parts"} could not be written`;
  return "The build stopped";
}

// What to do next, in one sentence.
export function stopHint(kind) {
  return {
    you: "Continue goes on from where it stopped; everything written so far is kept.",
    paused: "Continue opens the next copy-and-paste step. To build without copying, connect a free AI on the AI page.",
    limited: "Wait until the limit resets, or use another connection. Continue then goes on from where it stopped.",
    invalid: "Check the key on the AI page, or use another connection.",
    missing: "Choose another model on the AI page, or use another connection.",
    offline: "Check the internet connection, then Continue.",
    busy: "The service may be busy. Continue tries again.",
    local: "Check the AI tool in the terminal, or use another connection.",
    setup: "Connect an AI on the AI page (the free Gemini key takes about two minutes), then Continue.",
    share: "Allow sharing for this AI on the AI page, then Continue.",
    gone: "Open the course and build again.",
    cut: "Nothing written so far is lost. Continue goes on from there.",
    crash: "Continue usually works. If it stops again in the same place, try another connection.",
  }[kind] || "Continue tries the missing parts again.";
}

// A short reason for a line in a list: "stopped: the free limit is used up".
export const shortWhy = (stop) => (stop ? stopTitle(stop).replace(/^The /, "the ").replace(/^(No|Too|Paused|Stopped|Something|Your)\b/, (w) => w.toLowerCase()) : "");

// The "Why it stopped" card, as an HTML string.
//   opts: {ids: course ids for Continue, failed: [{label, error}], canContinue, others: other connection names}
export function whyCard(stop, { ids = [], failed = [], canContinue = true, others = [], title = "" } = {}) {
  if (!stop && !failed.length) return "";
  const kind = stop?.kind || "";
  const head = title || stopTitle(stop, failed.length);
  const why = stop?.why && stop.why !== head ? stop.why : "";
  const provider = stop?.provider && !why.includes(stop.provider) ? stop.provider : "";
  const showAI = ["limited", "invalid", "missing", "setup", "share", "local", "busy", "paused"].includes(kind);
  const tone = kind === "you" || kind === "paused" ? "info" : "warn";
  const when = stop?.at ? new Date(stop.at) : null;
  const at = when && !isNaN(when) ? when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
  const list = failed.length ? `<details class="why-list mt"><summary>Show what could not be written (${failed.length})</summary><ul>${failed.map((f) => `<li><strong>${esc(f.label)}</strong>${f.error ? `: ${esc(f.error)}` : ""}</li>`).join("")}</ul></details>` : "";
  return `<section class="why-card ${tone}" role="status" aria-label="Why the build stopped">
    <h3 class="why-title">${esc(head)}</h3>
    ${why ? `<p>${esc(why)}</p>` : ""}
    ${provider ? `<p class="small"><span class="faint">The AI said:</span> <q>${esc(provider)}</q></p>` : ""}
    <p class="small faint">${esc(stopHint(kind))}${at ? ` · ${esc(at)}` : ""}</p>
    <div class="row mt why-actions">
      ${canContinue && ids.length ? `<button type="button" class="primary" data-act="continue" data-ids="${esc(ids.join(","))}">Continue</button>` : ""}
      ${others.length && showAI ? `<button type="button" data-act="whyswitch">Use ${esc(others[0])}</button>` : ""}
      ${showAI ? `<a class="btn" href="#/ai">Open the AI page</a>` : ""}
    </div>${list}
  </section>`;
}

// Before a build: what could go wrong at once. Returns null (go ahead) or {kind, title, text, calls}.
//   mode: "paste" | "demo" | "off" | "connected"; calls: AI calls the build needs; blocked: blockedReason().
export function preflightCheck({ mode, calls = 0, blocked = "" }) {
  if (mode === "off") return { kind: "off", title: "No AI is connected", text: "Connect an AI first. The free Gemini key takes about two minutes.", calls };
  if (mode === "paste" && calls > 3) return { kind: "paste", title: "No AI is connected", text: `This build needs about ${calls} prompts to copy into a chat app and answers to paste back, one by one.`, calls };
  if (blocked && mode === "connected") return { kind: "blocked", title: "This AI cannot answer right now", text: blocked, calls };
  if (mode === "demo") return { kind: "demo", title: "The demo AI writes samples", text: "The parts it writes are short samples to show how a course looks, not real lessons.", calls };
  return null;
}
