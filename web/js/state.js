// Where the web app keeps your data. Always in this browser (IndexedDB, one record per kind of data), so it
// works offline. When JobKit runs on your computer (python3 -m jobkit serve) the data folder is the main
// copy: every change is also written to data/app/<key>.json, and on start the newer copy of each key wins.
// "Download backup" writes every record into one JSON file; keys never go into it.
import yaml from "../vendor/js-yaml.mjs";
import { setCatalog } from "./core/market.js";
import { setEnglish } from "./core/resume.js";
import { normalizeUser } from "./core/learn.js";
import { emptyDb } from "./core/store.js";
import { nowIso } from "./core/common.js";

// Two separate spaces: your real data ("jobkit") and the demo ("jobkit-demo"). The demo never touches your data.
const SPACE_KEY = "jobkit-space";
const readSpace = () => { try { return localStorage.getItem(SPACE_KEY) === "demo" ? "demo" : "real"; } catch { return "real"; } };
export const space = readSpace();
export const isDemo = () => space === "demo";
const DB_NAME = space === "demo" ? "jobkit-demo" : "jobkit", STORE = "kv", VERSION = 1;
export function enterDemo() { try { localStorage.setItem(SPACE_KEY, "demo"); } catch { /* blocked storage: stay */ } location.hash = "#/"; location.reload(); }
export function leaveDemo() { try { localStorage.removeItem(SPACE_KEY); } catch { /* ignore */ } location.hash = "#/"; location.reload(); }
export async function resetDemo() { if (!isDemo()) return; await clearAll(); location.hash = "#/"; location.reload(); }
// Fill an empty demo space with the sample data shipped in data/demo.json.
export async function seedDemoIfEmpty() {
  if (!isDemo() || get("profile")) return false;
  const pack = await fetchMaybe("data/demo.json");
  if (!pack) throw new Error("The demo data (data/demo.json) is missing.");
  for (const [k, v] of Object.entries(pack.data || {})) await set(k, v);
  return true;
}
export const KEYS = ["profile", "prefs", "learning", "jobs", "apps", "snaps", "discover", "hidden", "ai", "workflow", "versions", "meta", "memory", "activity", "lastfetch", "courses", "postings", "research_log", "insights", "analysis", "reviews", "tests", "plan2", "source_stats", "source_keys", "discovered_boards", "discovery_tried", "source_texts", "source_runs", "library_finds", "library_searched", "fx"];
const NOT_IN_BACKUP = new Set(["ai", "lastfetch", "activity", "postings", "source_keys", "source_texts", "fx"]);
const mem = new Map();
let dbp = null;
let memoryOnly = false;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(DB_NAME, VERSION); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((e) => { memoryOnly = true; console.warn("IndexedDB is not available; data lives only until the tab closes.", e); return null; });
  return dbp;
}
async function idb(mode, fn) {
  const db = await open();
  if (!db) return undefined;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode), st = tx.objectStore(STORE), req = fn(st);
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}
export const isMemoryOnly = () => memoryOnly;

// ---------------------------------------------------------------- the data folder (under jobkit serve)
const STORAGE_KEY = "jobkit-storage";
export const serverToken = () => (typeof document === "undefined" ? "" : document.querySelector('meta[name="jobkit-token"]')?.content || "");
export const hasServer = () => !!serverToken() && !serverToken().startsWith("__");
// "folder" (default when the server is there) or "browser". The demo always stays in the browser.
export function storageMode() {
  if (isDemo() || !hasServer()) return "browser";
  try { return localStorage.getItem(STORAGE_KEY) === "browser" ? "browser" : "folder"; } catch { return "folder"; }
}
export function storageChosen() { try { return !!localStorage.getItem(STORAGE_KEY); } catch { return true; } }
export function setStorageMode(mode) { try { localStorage.setItem(STORAGE_KEY, mode === "browser" ? "browser" : "folder"); } catch { /* blocked storage */ } }
export const sync = { mode: "browser", lastSync: null, error: "", pending: 0, pulled: 0, pushed: 0 };
let stamps = {};
const queue = new Set();
let flushTimer = null;
async function server(method, path, body) {
  const r = await fetch(path, { method, headers: { "Content-Type": "application/json", "X-JobKit-Token": serverToken() }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(d.error || `The JobKit server answered ${r.status}.`);
  return d;
}
export const serverCall = server;
const SECRET = new Set(["ai", "source_keys"]);
async function flush() {
  flushTimer = null;
  for (const k of [...queue]) {
    try { await server("PUT", `/api/store/${k}`, { value: mem.get(k) ?? null, at: stamps[k] || Date.now() }); queue.delete(k); sync.pushed++; sync.error = ""; sync.lastSync = Date.now(); }
    catch (e) { sync.error = e.message; break; } // offline or server stopped: try again on the next change or when back online
  }
  sync.pending = queue.size;
}
function schedule(k) { queue.add(k); sync.pending = queue.size; clearTimeout(flushTimer); flushTimer = setTimeout(flush, 400); }
if (typeof addEventListener !== "undefined") addEventListener("online", () => { if (queue.size) flush(); });
export const flushNow = () => flush();
// On start: the newer copy of each key wins (folder or browser). An empty folder gets everything from the browser.
async function syncFromFolder() {
  sync.mode = "folder";
  let all;
  try { all = await server("GET", "/api/store/all"); } catch (e) { sync.error = `The data folder could not be read: ${e.message}. Working from this browser's copy.`; return; }
  const at = Object.fromEntries((all.items || []).map((i) => [i.key, i.at || 0]));
  for (const k of KEYS) {
    const folderAt = at[k] || 0, localAt = stamps[k] || 0;
    if (folderAt > localAt) {
      let value = all.values?.[k];
      if (SECRET.has(k)) value = (await server("GET", `/api/store/${k}`).catch(() => ({}))).value;
      if (value === undefined) continue;
      mem.set(k, value); stamps[k] = folderAt; sync.pulled++;
      await idb("readwrite", (st) => st.put(value, k)).catch(() => {});
    } else if (localAt > folderAt || (!folderAt && mem.get(k) !== undefined)) {
      if (!stamps[k]) stamps[k] = Date.now();
      queue.add(k);
    }
  }
  await idb("readwrite", (st) => st.put(stamps, "__at")).catch(() => {});
  sync.lastSync = Date.now();
  if (queue.size) await flush();
}

// While the app is open: take what another program wrote to the data folder since (an AI tool through
// python3 -m jobkit mcp, or the app in another window). Keys with changes still waiting to be saved here stay as they are.
// Returns the keys that changed.
let pulling = null;
export function pullNewer() {
  if (sync.mode !== "folder") return Promise.resolve([]);
  return (pulling ||= (async () => {
    const changed = [];
    try {
      const list = await server("GET", "/api/store");
      for (const item of list.items || []) {
        const k = item.key;
        if (!KEYS.includes(k) || SECRET.has(k) || queue.has(k) || !((item.at || 0) > (stamps[k] || 0))) continue;
        const rec = await server("GET", `/api/store/${k}`).catch(() => null);
        if (!rec || rec.value === undefined) continue;
        mem.set(k, rec.value); stamps[k] = rec.at || item.at; changed.push(k); sync.pulled++;
        await idb("readwrite", (st) => st.put(rec.value, k)).catch(() => {});
      }
      if (changed.length) await idb("readwrite", (st) => st.put(stamps, "__at")).catch(() => {});
      sync.lastSync = Date.now();
    } catch { /* the server stopped: keep working from this copy */ }
    return changed;
  })().finally(() => { pulling = null; }));
}

export async function load() {
  for (const k of KEYS) mem.set(k, await idb("readonly", (st) => st.get(k)).catch(() => undefined));
  stamps = (await idb("readonly", (st) => st.get("__at")).catch(() => null)) || {};
  if (storageMode() === "folder") await syncFromFolder();
}
export const get = (k) => mem.get(k);
export async function set(k, v) {
  mem.set(k, v);
  stamps[k] = Date.now();
  await idb("readwrite", (st) => { st.put(stamps, "__at"); return st.put(v, k); }).catch((e) => console.error("Save failed", e));
  if (sync.mode === "folder") schedule(k);
}
// Clear this browser's copy. With { folder: true } the data folder's files are emptied too.
export async function clearAll({ folder = false } = {}) {
  if (folder && sync.mode === "folder") for (const k of KEYS) { stamps[k] = Date.now(); await server("PUT", `/api/store/${k}`, { value: null, at: stamps[k] }).catch(() => {}); }
  mem.clear(); stamps = {}; queue.clear();
  await idb("readwrite", (st) => st.clear());
}

// ---------------------------------------------------------------- typed views
export const profile = () => get("profile")?.data || null;
export const prefs = () => get("prefs")?.data || null;
export const learning = () => normalizeUser(get("learning"));
export const jobsDb = () => get("jobs") || emptyDb();
export const apps = () => get("apps") || {};
export const snaps = () => get("snaps") || [];
export const discoverCache = () => get("discover") || {};

const MAX_VERSIONS = 30;
const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
// Save a YAML document (profile or prefs), keeping the old text as an earlier version.
export async function saveDoc(key, data, raw) {
  const old = get(key);
  if (old?.raw) {
    const versions = get("versions") || {};
    const list = versions[key] || [];
    list.unshift({ id: `${stamp()}-${list.length}`, when: new Date().toLocaleString(), size: old.raw.length, raw: old.raw });
    versions[key] = list.slice(0, MAX_VERSIONS);
    await set("versions", versions);
  }
  await set(key, { data, raw });
}
export const versions = (key) => (get("versions") || {})[key] || [];

export function dumpYaml(data, header = "") {
  const text = yaml.dump(data, { lineWidth: 100, noRefs: true, sortKeys: false });
  return (header ? header.trimEnd() + "\n\n" : "") + text;
}
export function parseYaml(text, where = "the text") {
  try { return yaml.load(text) ?? {}; } catch (e) { throw new Error(`${where} is not valid YAML${e.mark ? ` near line ${e.mark.line + 1}` : ""}: ${e.reason || e.message}`); }
}

// ---------------------------------------------------------------- shipped data
export const DATA = { version: null, catalog: null, links: {}, github: {}, taxonomy: {}, market: [], built: null, examples: {} };
async function fetchMaybe(path, kind = "json") {
  try { const r = await fetch(path, { cache: "no-cache" }); if (!r.ok) return null; return kind === "json" ? await r.json() : await r.text(); } catch { return null; }
}
export async function loadShipped() {
  const [catalog, words, links, github, taxonomy, market, cv, pr] = await Promise.all([
    fetchMaybe("data/catalog.json"), fetchMaybe("data/words.txt", "text"), fetchMaybe("data/links.json"), fetchMaybe("data/github.json"),
    fetchMaybe("data/taxonomy.json"), fetchMaybe("data/market.json"), fetchMaybe("data/master_cv.example.yaml", "text"), fetchMaybe("data/job_preferences.example.yaml", "text"),
  ]);
  if (!catalog) throw new Error("The app's data files are missing (data/catalog.json). Run scripts/build_data.py, or redeploy the site.");
  DATA.catalog = catalog; DATA.links = links?.links || links || {}; DATA.github = github?.repos || github || {};
  DATA.taxonomy = taxonomy || {}; DATA.market = market?.snapshots || []; DATA.built = catalog.built || null;
  DATA.examples = { master_cv: cv || "", prefs: pr || "" };
  DATA.version = await fetchMaybe("version.json");
  DATA.exampleName = ((cv || "").match(/^\s*name:\s*(.+)$/m) || [])[1]?.replace(/["']/g, "").trim() || "";
  setCatalog({ skills: catalog.skills || [], roles: catalog.roles || [], reports: catalog.reports || [], boards: catalog.boards || [], seeds: catalog.seeds || [] });
  if (words) setEnglish(words.split("\n").map((w) => w.trim()).filter(Boolean));
}

// All snapshots: the shared weekly one from the site, plus your own searches. Your own win on the same date.
export function allSnaps() {
  const byDate = new Map();
  for (const s of DATA.market || []) byDate.set(s.date, s);
  for (const s of snaps()) { const old = byDate.get(s.date); if (!old || s.postings >= old.postings * 0.8) byDate.set(s.date, s); }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// ---------------------------------------------------------------- backup
export function backup() {
  const out = { app: "jobkit", version: 1, saved: nowIso(), data: {} };
  for (const k of KEYS) if (mem.get(k) !== undefined && !NOT_IN_BACKUP.has(k)) out.data[k] = mem.get(k);
  // AI settings without any key: the old single key and every saved connection's key are left out
  const ai = mem.get("ai");
  if (ai) out.data.ai = { ...ai, key: "", conns: Object.fromEntries(Object.entries(ai.conns || {}).map(([id, c]) => [id, { ...c, key: "" }])) };
  return out;
}
export async function restore(obj) {
  if (!obj || obj.app !== "jobkit" || typeof obj.data !== "object") throw new Error("This is not a JobKit backup file.");
  const keep = mem.get("ai") || null;
  for (const k of KEYS) if (k in obj.data && k !== "ai" && k !== "source_keys") await set(k, obj.data[k]);
  // AI settings: take the backup's choices but keep the keys this browser already has
  if (obj.data.ai) {
    const conns = { ...(obj.data.ai.conns || {}) };
    for (const [id, c] of Object.entries(keep?.conns || {})) conns[id] = { ...(conns[id] || {}), key: c.key || conns[id]?.key || "" };
    await set("ai", { ...obj.data.ai, key: keep?.key || "", conns });
  }
}

// Ask the website which version it has now (to show "a new version is ready").
export async function latestVersion() { return fetchMaybe(`version.json?t=${Date.now()}`); }
