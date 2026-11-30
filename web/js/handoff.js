// Moving your data from one JobKit address to another on this computer (for example from the website to
// "python3 -m jobkit serve"). The old page opens the new one; the new one says it is ready; the old one sends
// a backup without any keys; the new page shows where it came from and asks before it imports anything.
export const READY = "jobkit-ready", DATA = "jobkit-data";

// Only plain local JobKit addresses, or the address the new page was told about, are accepted.
export function isLocalJobKit(origin) {
  try { const u = new URL(origin); return u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) && !u.pathname.replace("/", ""); } catch { return false; }
}
export function validOrigin(origin) {
  try { const u = new URL(origin); return (u.protocol === "https:" || isLocalJobKit(origin)) && u.origin === origin; } catch { return false; }
}
// The new page: accept a message only from the address in its link, and only a JobKit backup.
export function acceptData(event, expectedOrigin) {
  if (!expectedOrigin || event.origin !== expectedOrigin) return null;
  const m = event.data;
  if (!m || m.type !== DATA || !m.backup || m.backup.app !== "jobkit" || typeof m.backup.data !== "object") return null;
  return m.backup;
}
// A short summary for the "bring this data?" question.
export function summary(backup) {
  const d = backup?.data || {}, n = (v) => Array.isArray(v) ? v.length : v && typeof v === "object" ? Object.keys(v).length : 0;
  const parts = [];
  if (d.profile) parts.push("your master CV");
  if (n(d.jobs)) parts.push(`${n(d.jobs)} saved job${n(d.jobs) === 1 ? "" : "s"}`);
  if (n(d.courses)) parts.push(`${n(d.courses)} course${n(d.courses) === 1 ? "" : "s"}`);
  if (n(d.postings)) parts.push(`${n(d.postings)} market posting${n(d.postings) === 1 ? "" : "s"}`);
  if (d.prefs) parts.push("job search settings");
  return { parts, keys: Object.keys(d).length, saved: backup?.saved || "" };
}

// The old page. First choice: give the backup to the JobKit server once (it keeps it 10 minutes, for one
// pickup) and open the new page with the one-time code. That works even when the browser opens the page in
// the same tab or blocks new tabs. If the server cannot be reached from here, the pages pass it directly.
export async function sendTo(url, makeBackup, { win = window, fetcher = fetch, onDone = () => {}, onFail = () => {} } = {}) {
  const target = new URL(url), origin = target.origin, from = encodeURIComponent(win.location.origin);
  const child = win.open("about:blank", "_blank"); // opened during the click, so it is not blocked
  try {
    const r = await fetcher(`${origin}/api/handoff`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(makeBackup()), targetAddressSpace: "loopback" });
    const d = await r.json();
    if (!r.ok || !d.code) throw new Error(d.error || `JobKit answered ${r.status}`);
    target.hash = `#/receive?code=${encodeURIComponent(d.code)}&from=${from}`;
    if (child) child.location.href = target.href; else win.location.href = target.href;
    onDone();
    return () => {};
  } catch { /* fall back to passing it page to page */ }
  target.hash = `#/receive?from=${from}`;
  if (!child) { onFail(new Error("The browser blocked the new tab. Allow pop-ups for this page, or use Your data → Download backup.")); return () => {}; }
  child.location.href = target.href;
  let sent = false;
  const listen = (e) => {
    if (e.origin !== origin || e.source !== child || e.data?.type !== READY || sent) return;
    sent = true;
    child.postMessage({ type: DATA, backup: makeBackup() }, origin);
    stop(); onDone();
  };
  const stop = () => { win.removeEventListener("message", listen); clearTimeout(timer); };
  const timer = setTimeout(() => { if (!sent) { stop(); onFail(new Error("The new tab did not answer. Use Your data → Download backup, and load it there.")); } }, 120000);
  win.addEventListener("message", listen);
  return stop;
}
