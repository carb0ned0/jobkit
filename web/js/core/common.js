// Shared helpers for the browser app. Same rules as jobkit/common.py.

export const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim();
export const hasPhrase = (hayNorm, phrase) => ` ${hayNorm} `.includes(` ${norm(phrase)} `);
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function phraseRegex(phrases) {
  const cleaned = [...new Set([...phrases].map(norm).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!cleaned.length) return /(?!x)x/g;
  return new RegExp(`(?<![a-z0-9+#])(?:${cleaned.map(escRe).join("|")})(?![a-z0-9+#])`, "g");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", bull: "•", middot: "·" };
export function unescapeHtml(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") { const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(code) ? String.fromCodePoint(code) : m; }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function htmlToText(raw) {
  if (!raw) return "";
  let t = String(raw);
  if (t.includes("&lt;") && !t.includes("<")) t = unescapeHtml(t);
  t = t.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<h[1-6][^>]*>/gi, "\n\n").replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|h[1-6]|ul|ol|tr|section|li)>|<br\s*\/?>/gi, "\n").replace(/<p[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  t = unescapeHtml(t).replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n");
  return t.trim();
}

export function isoDate(v) {
  if (v === null || v === undefined || v === "" || v === 0) return "";
  if (typeof v === "number") { const ms = v > 1e11 ? v : v * 1000; const d = new Date(ms); return isNaN(d) ? "" : d.toISOString().slice(0, 10); }
  const s = String(v).trim();
  if (/^\d{10,13}$/.test(s)) return isoDate(Number(s));
  const m = s.match(/^\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : "";
}
// Local date and time, like Python's date.today() and datetime.now().
const localIso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString(); };
export const todayIso = () => localIso().slice(0, 10);
export const nowIso = () => localIso().slice(0, 19);
export function daysAgo(iso) {
  if (!iso) return null;
  const d = new Date(String(iso).slice(0, 10) + "T00:00:00Z");
  if (isNaN(d)) return null;
  const t = new Date(todayIso() + "T00:00:00Z");
  return Math.round((t - d) / 86400000);
}
export const slugify = (s, limit = 40) => (String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, limit).replace(/-+$/, "") || "x");
export const round1 = (x) => Number(Number(x).toFixed(1));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchJson(url, { retries = 1, timeout = 25000, headers } = {}) {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const r = await fetch(url, { headers: { Accept: "application/json", ...(headers || {}) }, signal: ctrl.signal });
      if (!r.ok) {
        const err = new Error(`HTTP ${r.status}`); err.status = r.status;
        if ([429, 500, 502, 503, 504].includes(r.status) && attempt < retries) { await sleep(1500 * (attempt + 1)); continue; }
        throw err;
      }
      return await r.json();
    } catch (e) {
      if (e.status || attempt >= retries) throw e.name === "AbortError" ? new Error("timed out") : e;
      await sleep(1500 * (attempt + 1));
    } finally { clearTimeout(timer); }
  }
}

export async function hashId(text, length = 12) {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest("SHA-1", data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, length);
}

// Small synchronous hash (for ids that must be computed without await).
export function quickId(text, length = 10) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const ch = text.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0").concat((h1 >>> 0).toString(16).padStart(8, "0")).slice(0, length);
}

export class JobKitError extends Error {}
