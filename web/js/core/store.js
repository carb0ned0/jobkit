// The list of jobs. A port of jobkit/store.py. Keys match the Python version, so an imported jobs.json merges cleanly.
import { norm, todayIso, daysAgo } from "./common.js";

export const STATUSES = ["new", "shortlisted", "tailored", "applied", "interview", "offer", "rejected", "withdrawn", "skipped", "hidden"];
const REFRESHED = ["title", "location", "url", "posted", "description", "pay", "pay_text", "level", "kind", "remote", "country", "regions", "visa"];
export const VERDICT = ["score", "why", "years_min", "years_max", "years_label", "pay_min_lpa", "pay_max_lpa", "pay_label", "place_kind", "place_note", "lane", "stretch"];
const COMPANY_BOARDS = new Set(["greenhouse", "lever", "ashby", "workable", "smartrecruiters"]);

// Small synchronous SHA-1 (same output as Python's hashlib.sha1), so keys stay identical.
export function sha1Hex(str) {
  const bytes = new TextEncoder().encode(str);
  const len = bytes.length, words = new Uint32Array((((len + 8) >> 6) + 1) * 16);
  for (let i = 0; i < len; i++) words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
  words[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
  words[words.length - 1] = len * 8;
  let [a0, b0, c0, d0, e0] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80), rol = (x, n) => (x << n) | (x >>> (32 - n));
  for (let i = 0; i < words.length; i += 16) {
    for (let t = 0; t < 80; t++) w[t] = t < 16 ? words[i + t] : rol(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
    let [a, b, c, d, e] = [a0, b0, c0, d0, e0];
    for (let t = 0; t < 80; t++) {
      const f = t < 20 ? (b & c) | (~b & d) : t < 40 ? b ^ c ^ d : t < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
      const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const tmp = (rol(a, 5) + f + e + k + w[t]) >>> 0;
      e = d; d = c; c = rol(b, 30) >>> 0; b = a; a = tmp;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0; e0 = (e0 + e) >>> 0;
  }
  return [a0, b0, c0, d0, e0].map((x) => x.toString(16).padStart(8, "0")).join("");
}

export const emptyDb = () => ({ next_number: 1, jobs: {} });
export const keyOf = (job) => sha1Hex(`${job.source}|${norm(job.company)}|${job.ext_id}`).slice(0, 12);
const twin = (j) => `${norm(j.company)}|${norm(j.title)}|${norm(j.location || "").slice(0, 24)}`;
const sameRole = (j) => `${norm(j.company)}|${norm(j.title)}`;

// kept: [[job, verdict]]; hidden: {key: reason}; boardsOk: Set of "source|company". Returns new records.
export function merge(db, kept, hidden, boardsOk) {
  const jobs = db.jobs, today = todayIso();
  const twins = new Map(Object.entries(jobs).map(([k, r]) => [twin(r), k]));
  const roles = new Map(Object.entries(jobs).map(([k, r]) => [sameRole(r), k]));
  const seen = new Set(), added = [];
  const ordered = [...kept].sort((a, b) => Number(!COMPANY_BOARDS.has(a[0].source)) - Number(!COMPANY_BOARDS.has(b[0].source)));
  for (const [job, verdict] of ordered) {
    const key = keyOf(job);
    let record = jobs[key];
    if (!record) {
      let twinKey = twins.get(twin(job));
      const other = roles.get(sameRole(job));
      if (!twinKey && other && jobs[other].source !== job.source) twinKey = other;
      if (twinKey) { seen.add(twinKey); continue; }
      record = { ...job, key, number: db.next_number++, status: "new", first_seen: today, history: [] };
      jobs[key] = record; twins.set(twin(job), key); if (!roles.has(sameRole(job))) roles.set(sameRole(job), key);
      added.push(record);
    } else {
      for (const f of REFRESHED) record[f] = job[f];
      if (record.status === "hidden") { record.status = "new"; delete record.hidden_reason; }
    }
    for (const f of VERDICT) record[f] = verdict[f];
    record.last_seen = today; record.closed = false;
    seen.add(key);
  }
  for (const [key, r] of Object.entries(jobs)) {
    if (seen.has(key) || r.source === "manual") continue;
    if (key in hidden) { if (r.status === "new") { r.status = "hidden"; r.hidden_reason = hidden[key]; } }
    else if (boardsOk.has(`${r.source}|${r.company}`)) { if (!r.closed) { r.closed = true; r.closed_on = today; } }
    else if (r.status === "new" && (daysAgo(r.last_seen) ?? 0) > 21) { r.closed = true; r.closed_on ||= today; }
  }
  return added;
}

export function find(db, ref) {
  const t = String(ref).trim().replace(/^#/, "");
  if (!/^\d+$/.test(t)) return null;
  return Object.values(db.jobs).find((r) => r.number === Number(t)) || null;
}
export function setStatus(record, status, note = "") {
  if (!STATUSES.includes(status)) throw new Error(`Unknown status '${status}'. Use one of: ${STATUSES.join(", ")}`);
  (record.history ||= []).push({ date: todayIso(), from: record.status, to: status, note });
  record.status = status;
  if (status === "applied") record.applied_on = todayIso();
}
export function addManual(db, job, verdict) {
  const key = keyOf(job);
  if (db.jobs[key]) return [db.jobs[key], false];
  const today = todayIso();
  const record = { ...job, key, number: db.next_number++, status: "shortlisted", first_seen: today, last_seen: today, closed: false, history: [] };
  for (const f of VERDICT) record[f] = verdict[f];
  db.jobs[key] = record;
  return [record, true];
}
