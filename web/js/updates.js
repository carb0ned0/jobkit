// Updates. Two cases:
//   - JobKit runs on your computer from a git clone (python3 -m jobkit serve): the server checks GitHub and
//     installs the new files with one click, then restarts itself; the page reloads with the new version.
//   - The website (GitHub Pages) or a copy without git: new files arrive on reload (the existing check).
import * as state from "./state.js";
import { localAvailable, localToken } from "./ai/providers.js";

const headers = () => ({ "Content-Type": "application/json", "X-JobKit-Token": localToken() });
export const canSelfUpdate = () => localAvailable();
// Apply a newer website version at start by itself: only when nothing would be lost, and once per version per tab.
export const autoUpdateOk = ({ latest, mine, dirty, building, tried }) => !!latest && !!mine && latest !== mine && !dirty && !building && tried !== latest;

// What the server says about GitHub: {git, available, current, latest, notes, blocked, error, how}. Null = no answer.
export async function serverCheck(force = false, fetcher = fetch) {
  if (!canSelfUpdate()) return null;
  try {
    const r = await fetcher(`/api/update/check${force ? "?force=1" : ""}`, { headers: headers(), cache: "no-store" });
    if (!r.ok) return null;
    const info = await r.json();
    await remember(info);
    return info;
  } catch { return null; }
}
async function remember(info) {
  const meta = state.get("meta") || {};
  await state.set("meta", { ...meta, update_info: { at: Date.now(), git: info.git, available: !!info.available, latest: info.latest || "", blocked: info.blocked || "", error: info.error || "" } }).catch(() => {});
}

// Install it. Calls step(text) as it goes. Resolves when the new server answers; then the caller reloads.
export async function serverApply(step = () => {}, { fetcher = fetch, wait = waitForServer } = {}) {
  step("Downloading and installing the new files…");
  const before = await fetcher(`/api/hello?t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
  const r = await fetcher("/api/update/apply", { method: "POST", headers: headers(), body: "{}" });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || out.error) throw new Error(out.error || `The JobKit server answered ${r.status}.`);
  if (!out.updated) return out;
  step("Restarting JobKit with the new version…");
  const ok = await wait(out.version, { fetcher, notStarted: before.started });
  if (!ok) throw new Error("JobKit did not come back after the update. Start it again in Terminal: python3 -m jobkit serve");
  return out;
}

// Ask /api/hello until the NEW server answers (another start id) with the new version. The old server already
// reads the new version number from disk, so the version alone is not enough.
export async function waitForServer(version, { fetcher = fetch, timeout = 45000, every = 700, notStarted = "", sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const end = Date.now() + timeout;
  await sleep(every);
  while (Date.now() < end) {
    try {
      const r = await fetcher(`/api/hello?t=${Date.now()}`, { cache: "no-store" });
      if (r.ok) { const h = await r.json(); if ((!version || h.version === version) && (!notStarted || (h.started && h.started !== notStarted))) return true; }
    } catch { /* restarting */ }
    await sleep(every);
  }
  return false;
}

// The words for the Settings card and the pop-up.
export function describe(info, mine) {
  if (!info) return { state: "unknown", text: "Could not check for updates right now." };
  if (info.git === false) return { state: "manual", text: info.how || "This copy cannot update itself." };
  if (info.error) return { state: "error", text: info.error };
  if (info.available && info.blocked) return { state: "blocked", text: `Version ${info.latest} is ready, but: ${info.blocked}` };
  if (info.available) return { state: "ready", text: `Version ${info.latest} is ready (${info.behind} change${info.behind === 1 ? "" : "s"}).` };
  return { state: "current", text: `You have the newest version (${info.current || mine}).` };
}
