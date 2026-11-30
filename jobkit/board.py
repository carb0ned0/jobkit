"""Writes jobs/board.html: one page that shows every job, its status, its link and its resume."""
from __future__ import annotations

import html
import json

from .common import P, days_ago
from .sources import CREDIT

_PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Job board</title>
<style>
:root { --bg:#f6f7f9; --card:#fff; --ink:#15181d; --soft:#5d6673; --line:#dfe3e8; --accent:#1f5fbf; --good:#1a7f4b; --warn:#a15c00; }
@media (prefers-color-scheme: dark) { :root { --bg:#14161a; --card:#1c1f25; --ink:#e8eaee; --soft:#9aa3b0; --line:#2c313a; --accent:#7fb0ff; --good:#63c995; --warn:#e0a44a; } }
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:14px/1.45 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
main { max-width:1180px; margin:0 auto; padding:20px 16px 60px; }
h1 { font-size:20px; margin:0 0 2px; }
.sub { color:var(--soft); margin:0 0 14px; }
.box { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:10px 14px; margin-bottom:12px; }
.box b { font-weight:600; }
.box code { background:var(--bg); padding:1px 5px; border-radius:4px; }
.errors { border-color:var(--warn); }
.tabs { display:flex; flex-wrap:wrap; gap:6px; margin:14px 0 10px; }
.tabs button { border:1px solid var(--line); background:var(--card); color:var(--ink); border-radius:999px; padding:5px 12px; cursor:pointer; font:inherit; }
.tabs button.on { background:var(--accent); border-color:var(--accent); color:#fff; }
input[type=search] { width:100%; padding:8px 10px; border:1px solid var(--line); border-radius:8px; background:var(--card); color:var(--ink); font:inherit; margin-bottom:10px; }
table { width:100%; border-collapse:collapse; background:var(--card); border:1px solid var(--line); border-radius:8px; overflow:hidden; }
th, td { text-align:left; padding:8px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
th { font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:var(--soft); white-space:nowrap; }
tr.job { cursor:pointer; }
tr.job:hover { background:color-mix(in srgb, var(--accent) 6%, transparent); }
td.num { color:var(--soft); white-space:nowrap; }
td.score { font-weight:700; }
.title { font-weight:600; }
.company { color:var(--soft); }
.chip { display:inline-block; font-size:11px; padding:1px 7px; border-radius:999px; border:1px solid var(--line); color:var(--soft); margin-left:4px; white-space:nowrap; }
.chip.good { color:var(--good); border-color:var(--good); }
.chip.warn { color:var(--warn); border-color:var(--warn); }
a { color:var(--accent); }
td.links a { display:block; white-space:nowrap; }
tr.more td { background:var(--bg); color:var(--soft); }
tr.more ul { margin:4px 0 8px 18px; padding:0; }
tr.more p { margin:6px 0 0; white-space:pre-wrap; }
.empty { padding:26px; text-align:center; color:var(--soft); }
.scroll { overflow-x:auto; }
</style></head><body><main>
<h1>Job board</h1>
<p class="sub" id="sub"></p>
<div class="box">Tell Claude what to do with a job by its number: <code>tailor 12</code> makes a resume for it,
<code>applied 12</code> records that you sent it, <code>skip 14, too senior</code> removes it. Click a row to see why it was picked.</div>
<div id="errors"></div>
<div class="box" id="manual"></div>
<div class="tabs" id="tabs"></div>
<input type="search" id="q" placeholder="Search title, company, place or kind of work">
<div class="scroll"><table><thead><tr><th>#</th><th>Score</th><th>Job</th><th>Place</th><th>Experience</th><th>Pay</th><th>Posted</th><th>Status</th><th>Links</th></tr></thead><tbody id="rows"></tbody></table></div>
</main>
<script>
const DATA = __DATA__;
const TABS = [
  ["new", "New", r => r.status === "new" && !r.closed],
  ["shortlisted", "Shortlisted", r => r.status === "shortlisted"],
  ["tailored", "Resume ready", r => r.status === "tailored"],
  ["applied", "Applied", r => r.status === "applied"],
  ["talks", "Interview / offer", r => r.status === "interview" || r.status === "offer"],
  ["done", "Closed / skipped", r => ["rejected", "skipped", "hidden"].includes(r.status) || (r.closed && r.status === "new")],
  ["all", "All", r => true],
];
let tab = "new", query = "";
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
function draw() {
  document.getElementById("tabs").innerHTML = TABS.map(([id, label, test]) =>
    `<button class="${id === tab ? "on" : ""}" data-tab="${id}">${label} (${DATA.jobs.filter(test).length})</button>`).join("");
  const test = TABS.find(t => t[0] === tab)[2];
  const q = query.toLowerCase();
  const rows = DATA.jobs.filter(test).filter(r => !q || [r.title, r.company, r.place, r.lane].join(" ").toLowerCase().includes(q));
  rows.sort((a, b) => tab === "new" || tab === "shortlisted" ? b.score - a.score : b.number - a.number);
  document.getElementById("rows").innerHTML = rows.length ? rows.map(r => `
    <tr class="job" data-n="${r.number}">
      <td class="num">#${r.number}</td><td class="score">${r.score}</td>
      <td><span class="title">${esc(r.title)}</span> <span class="chip">${esc(r.lane)}</span>${r.stretch ? '<span class="chip warn">stretch</span>' : ""}${r.closed ? '<span class="chip warn">closed</span>' : ""}${r.follow_up ? '<span class="chip warn">follow up</span>' : ""}<br><span class="company">${esc(r.company)}${r.credit ? " · via " + esc(r.credit) : ""}</span></td>
      <td>${esc(r.place)}</td><td>${esc(r.years)}</td><td>${esc(r.pay)}</td><td>${esc(r.posted)}</td>
      <td>${esc(r.status_text)}</td>
      <td class="links"><a href="${esc(r.url)}" target="_blank" rel="noopener">Open job ↗</a>${r.resume ? `<a href="../${esc(r.resume)}" target="_blank">Resume PDF</a>` : ""}${r.notes ? `<a href="../${esc(r.notes)}" target="_blank">Notes</a>` : ""}</td>
    </tr>
    <tr class="more" id="more-${r.number}" hidden><td></td><td colspan="8"><b>Why it is here</b><ul>${r.why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>${r.note ? `<b>Your note:</b> ${esc(r.note)}<br>` : ""}<b>Start of the posting</b><p>${esc(r.excerpt)}</p></td></tr>`).join("")
    : `<tr><td colspan="9" class="empty">Nothing here yet.</td></tr>`;
}
document.getElementById("tabs").addEventListener("click", e => { if (e.target.dataset.tab) { tab = e.target.dataset.tab; draw(); } });
document.getElementById("q").addEventListener("input", e => { query = e.target.value; draw(); });
document.getElementById("rows").addEventListener("click", e => {
  if (e.target.closest("a")) return;
  const row = e.target.closest("tr.job");
  if (row) { const more = document.getElementById("more-" + row.dataset.n); more.hidden = !more.hidden; }
});
document.getElementById("sub").textContent = DATA.summary;
document.getElementById("errors").innerHTML = DATA.errors.length ? `<div class="box errors"><b>Some sources did not answer in the last run:</b> ${DATA.errors.map(esc).join("; ")}</div>` : "";
document.getElementById("manual").innerHTML = DATA.manual.length ? "<b>Sites a script may not read. Check these yourself, then give Claude the link of any job you like:</b> " + DATA.manual.map(m => `<a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.name)}</a>`).join(" · ") : "";
if (!DATA.manual.length) document.getElementById("manual").hidden = true;
draw();
</script></body></html>
"""

_STATUS_TEXT = {
    "new": "New",
    "shortlisted": "Shortlisted",
    "tailored": "Resume ready",
    "applied": "Applied",
    "interview": "Interview",
    "offer": "Offer",
    "rejected": "Rejected",
    "skipped": "Skipped",
    "hidden": "Hidden by your settings",
}


def _posted(record):
    age = days_ago(record.get("posted"))
    if age is None:
        return "?"
    return "today" if age <= 0 else f"{age} d ago"


def _row(record):
    status_text = _STATUS_TEXT.get(record["status"], record["status"])
    follow_up = False
    if record["status"] == "applied" and record.get("applied_on"):
        waited = days_ago(record["applied_on"]) or 0
        status_text = f"Applied {record['applied_on']}"
        follow_up = waited >= 7
    if record["status"] in ("skipped", "hidden") and (record.get("hidden_reason") or record.get("history")):
        last_note = record.get("hidden_reason") or (record["history"][-1].get("note") if record.get("history") else "")
        if last_note:
            status_text += f": {last_note}"
    pay = record.get("pay_label") or ""
    if record.get("pay_min_lpa") is not None and "lpa" not in pay.lower() and "lakh" not in pay.lower():
        low, high = record["pay_min_lpa"], record["pay_max_lpa"]
        pay = f"{pay} (≈ {low:g} LPA)" if low == high else f"{pay} (≈ {low:g}–{high:g} LPA)"
    notes = [h.get("note") for h in record.get("history", []) if h.get("note")]
    return {
        "number": record["number"],
        "score": record.get("score", 0),
        "title": record.get("title", ""),
        "company": record.get("company", ""),
        "credit": CREDIT.get(record.get("source"), ""),
        "place": record.get("location") or record.get("place_note") or "",
        "lane": record.get("lane", ""),
        "years": record.get("years_label", ""),
        "pay": pay or "not printed",
        "posted": _posted(record),
        "status": record["status"],
        "status_text": status_text,
        "closed": bool(record.get("closed")),
        "stretch": bool(record.get("stretch")),
        "follow_up": follow_up,
        "url": record.get("url", ""),
        "resume": record.get("resume", ""),
        "notes": record.get("notes_file", ""),
        "note": notes[-1] if notes else "",
        "why": record.get("why", []),
        "excerpt": (record.get("description") or "")[:900],
    }


def write(db, prefs):
    rows = [_row(record) for record in db["jobs"].values()]
    run = db.get("last_run") or {}
    summary = f"{len(rows)} jobs in the list."
    if run:
        summary = (
            f"Last search: {run.get('when', '?')}. Read {run.get('fetched', 0)} postings, "
            f"{run.get('kept', 0)} match your settings, {run.get('new', 0)} were new. {len(rows)} jobs in the list."
        )
    data = {
        "summary": summary,
        "errors": run.get("errors", []),
        "manual": prefs.get("manual_searches") or [],
        "jobs": rows,
    }
    payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    P.jobs_dir.mkdir(parents=True, exist_ok=True)
    P.board_html.write_text(_PAGE.replace("__DATA__", payload), encoding="utf-8")
    return P.board_html


def one_line(record):
    """A job as one line of text, for the terminal and for Claude."""
    flags = "".join([" [stretch]" if record.get("stretch") else "", " [closed]" if record.get("closed") else ""])
    pay = record.get("pay_label") or "pay not printed"
    return (
        f"#{record['number']:<4} {record.get('score', 0):>3}  {html.unescape(record.get('title', ''))} | {record.get('company', '')}"
        f" | {record.get('location') or record.get('place_note') or '?'} | {record.get('years_label', '?')} | {pay}"
        f" | {record.get('lane', '')} | {_posted(record)} | {record['status']}{flags}"
    )
