"""The list of jobs, kept in jobs/jobs.json. Every job gets a number you can use in commands."""
from __future__ import annotations

import hashlib
import json
from datetime import date

from .common import P, norm, today

# What a job's status can be. "hidden" is set by the program when a job stops matching your
# preferences; all the others are set by you (or by building a resume, which sets "tailored").
STATUSES = ["new", "shortlisted", "tailored", "applied", "interview", "offer", "rejected", "withdrawn", "skipped", "hidden"]

_REFRESHED = ("title", "location", "url", "posted", "description", "pay", "pay_text", "level", "kind", "remote", "country", "regions", "visa")
_VERDICT = ("score", "why", "years_min", "years_max", "years_label", "pay_min_lpa", "pay_max_lpa", "pay_label", "place_kind", "place_note", "lane", "stretch")


def load():
    if P.jobs_db.exists():
        return json.loads(P.jobs_db.read_text(encoding="utf-8"))
    return {"next_number": 1, "jobs": {}}


def save(db):
    P.jobs_dir.mkdir(parents=True, exist_ok=True)
    temp = P.jobs_db.with_suffix(".tmp")
    temp.write_text(json.dumps(db, ensure_ascii=False, indent=1), encoding="utf-8")
    temp.replace(P.jobs_db)  # swap in one step, so a crash cannot leave half a file


def key_of(job):
    text = f"{job['source']}|{norm(job['company'])}|{job['ext_id']}"
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


_COMPANY_BOARDS = {"greenhouse", "lever", "ashby", "workable", "smartrecruiters"}


def _twin(job):
    """Two postings with the same company, title and place count as one job."""
    return f"{norm(job['company'])}|{norm(job['title'])}|{norm(job.get('location', ''))[:24]}"


def _same_role(job):
    """Company and title only. Used to spot one job arriving through two different sources."""
    return f"{norm(job['company'])}|{norm(job['title'])}"


def merge(db, kept, hidden, boards_ok):
    """Put the result of one search into the list.

    kept       [(job, verdict)] for jobs that passed the filters
    hidden     {key: reason} for jobs that were fetched but did not pass
    boards_ok  company boards that answered; a known job missing from one of them has closed
    Returns the records that are new in this run.
    """
    jobs = db["jobs"]
    twins = {_twin(record): key for key, record in jobs.items()}
    same_role = {_same_role(record): key for key, record in jobs.items()}
    seen, new = set(), []
    # Company boards first: when a feed repeats a job, the copy from the company's own board is kept.
    for job, verdict in sorted(kept, key=lambda pair: pair[0]["source"] not in _COMPANY_BOARDS):
        key = key_of(job)
        record = jobs.get(key)
        if record is None:
            twin_key = twins.get(_twin(job))
            other = same_role.get(_same_role(job))
            if not twin_key and other and jobs[other]["source"] != job["source"]:
                twin_key = other  # same company and title, seen through a different source
            if twin_key:
                seen.add(twin_key)
                continue
            record = {**job, "key": key, "number": db["next_number"], "status": "new", "first_seen": today(), "history": []}
            db["next_number"] += 1
            jobs[key] = record
            twins[_twin(job)] = key
            same_role.setdefault(_same_role(job), key)
            new.append(record)
        else:
            for field in _REFRESHED:
                record[field] = job[field]
            if record["status"] == "hidden":  # it matches your preferences again
                record["status"] = "new"
                record.pop("hidden_reason", None)
        for field in _VERDICT:
            record[field] = verdict[field]
        record["last_seen"] = today()
        record["closed"] = False
        seen.add(key)

    for key, record in jobs.items():
        if key in seen or record["source"] == "manual":
            continue
        if key in hidden:
            if record["status"] == "new":
                record["status"] = "hidden"
                record["hidden_reason"] = hidden[key]
        elif (record["source"], record["company"]) in boards_ok:
            if not record.get("closed"):
                record["closed"] = True
                record["closed_on"] = today()
        elif record["status"] == "new" and _days_since(record.get("last_seen")) > 21:
            record["closed"] = True  # a remote-job feed stopped listing it three weeks ago
            record.setdefault("closed_on", today())
    return new


def _days_since(iso):
    try:
        return (date.today() - date.fromisoformat(iso)).days
    except (TypeError, ValueError):
        return 0


def find(db, ref):
    """Look a job up by its number ('12' or '#12'). Returns None when there is no such job."""
    text = str(ref).strip().lstrip("#")
    if not text.isdigit():
        return None
    number = int(text)
    return next((record for record in db["jobs"].values() if record["number"] == number), None)


def set_status(record, status, note=""):
    if status not in STATUSES:
        raise ValueError(f"Unknown status '{status}'. Use one of: {', '.join(STATUSES)}")
    record.setdefault("history", []).append({"date": today(), "from": record.get("status"), "to": status, "note": note})
    record["status"] = status
    if status == "applied":
        record["applied_on"] = today()


def add_manual(db, job, verdict):
    """Add a job you found yourself. It keeps its place in the list whatever the filters say."""
    key = key_of(job)
    if key in db["jobs"]:
        return db["jobs"][key], False
    record = {**job, "key": key, "number": db["next_number"], "status": "shortlisted", "first_seen": today(), "last_seen": today(), "closed": False, "history": []}
    for field in _VERDICT:
        record[field] = verdict[field]
    db["next_number"] += 1
    db["jobs"][key] = record
    return record, True
