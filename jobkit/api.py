"""The web app's API. One function per address; each gets a Request and returns data sent as JSON.
Every write goes through WRITE_LOCK and save_text, so files are written whole and earlier
versions are kept for undo."""
from __future__ import annotations

import csv
import re
import shutil
from collections import Counter
from datetime import date, timedelta

from . import board, discover as board_discovery, learn, market, resume, search, sources, store, tailor, tasks
from .common import EXAMPLES, P, WRITE_LOCK, JobKitError, days_ago, dump_yaml, load_yaml, parse_yaml, save_text, version_text, versions

ROUTES = []
TAILORED_HEADER = ("# Resume for one job. Only chooses and rewords what is in master_cv.yaml; never add a tool, a number or a duty.\n"
                   "# Edited in the web app (Resume studio) or by hand. Build with:  python3 -m jobkit resume <job number>")
PROFILE_HEADER = ("# MASTER CV: every true fact about your work. Every tailored resume is built only from this file.\n"
                  "# confidence: ready (explain it without notes) · study-first (true, study before claiming) · needs-input (facts missing)\n"
                  "# Never write an employer's internal system names, client names, internal web addresses or code here.")
PREFS_HEADER = "# What the job finder looks for. Edited in the web app (Settings) or by hand. Comments are kept when you edit the raw text."


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


class Request:
    def __init__(self, app, match, query, body):
        self.app, self.match, self.query, self.body = app, match, query, body


def route(method, pattern):
    def register(function):
        ROUTES.append((method, re.compile("^" + pattern + "$"), function))
        return function

    return register


def need(condition, message, status=400):
    if not condition:
        raise ApiError(status, message)


# ---------------------------------------------------------------- shapes

_SUMMARY_KEYS = ("number", "score", "title", "company", "location", "place_kind", "place_note", "lane", "years_label", "years_min",
                 "stretch", "pay_label", "pay_min_lpa", "pay_max_lpa", "posted", "status", "url", "source", "resume", "applied_on",
                 "first_seen", "visa", "notes_file")


def job_summary(record):
    meta = record.get("meta") or {}
    follow = record.get("status") == "applied" and (days_ago(record.get("applied_on")) or 0) >= 7 and not meta.get("followed_up")
    out = {k: record.get(k) for k in _SUMMARY_KEYS}
    out.update(closed=bool(record.get("closed")), age=days_ago(record.get("posted")), credit=sources.CREDIT.get(record.get("source"), ""),
               follow_up=follow, meta=meta, has_app=bool(record.get("app_dir")), role=market.classify(record.get("title", "")))
    return out


def job_full(record):
    out = job_summary(record)
    out.update(description=record.get("description") or "", why=record.get("why") or [], history=record.get("history") or [],
               hidden_reason=record.get("hidden_reason"))
    return out


def _record(number):
    db = store.load()
    record = store.find(db, number)
    need(record, f"There is no job number {number}.", 404)
    return db, record


def _rewrite_board(db):
    board.write(db, load_yaml(P.preferences, default={}) or {})


# ---------------------------------------------------------------- setup


@route("GET", "/api/setup")
def setup_state(req):
    return {"data_dir": str(P.root), "has_profile": P.master_cv.exists(), "has_prefs": P.preferences.exists()}


@route("POST", "/api/setup")
def setup(req):
    with WRITE_LOCK:
        if not P.preferences.exists():
            shutil.copy(EXAMPLES / "job_preferences.example.yaml", P.preferences)
        if not P.master_cv.exists():
            shutil.copy(EXAMPLES / "master_cv.example.yaml", P.master_cv)
    return setup_state(req)


# ---------------------------------------------------------------- overview


def profile_health(data=None):
    data = data if data is not None else (load_yaml(P.master_cv, default={}) or {})
    todo, counts = [], Counter()
    person = data.get("person") or {}
    if not person.get("name") or not person.get("email"):
        todo.append({"where": "Your details", "kind": "needs-input", "text": "Add your name and email."})
    for entry in data.get("experience") or []:
        if entry.get("check"):
            todo.append({"where": entry.get("company") or entry.get("id"), "kind": "check", "text": entry["check"]})
        for b in entry.get("bullets") or []:
            level = b.get("confidence", "ready")
            counts[level] += 1
            where = b.get("label") or b.get("id")
            if level == "needs-input":
                todo.append({"where": where, "kind": "needs-input", "text": b.get("question") or "Facts are missing."})
            if b.get("check"):
                todo.append({"where": where, "kind": "check", "text": b["check"]})
    for p in data.get("projects") or []:
        if p.get("check"):
            todo.append({"where": p.get("name"), "kind": "check", "text": p["check"]})
    if counts.get("study-first"):
        todo.append({"where": "Lines to study", "kind": "study-first",
                     "text": f"{counts['study-first']} lines are true but marked study-first. Study each, then mark it ready to use it."})
    order = {"needs-input": 0, "check": 1, "study-first": 2}
    return {"todo": sorted(todo, key=lambda t: order.get(t["kind"], 3)), "counts": dict(counts)}


@route("GET", "/api/overview")
def overview(req):
    db = store.load()
    records = list(db["jobs"].values())
    summaries = [job_summary(r) for r in records]
    counts = Counter(s["status"] for s in summaries if not (s["status"] == "new" and s["closed"]))
    week_start = (date.today() - timedelta(days=date.today().weekday())).isoformat()
    applied_week = sum(1 for s in summaries if s.get("applied_on") and s["applied_on"] >= week_start)
    prefs = load_yaml(P.preferences, default={}) or {}
    automation = prefs.get("automation") or {}
    top_skills = []
    try:
        u = learn.user()
        merged = {}
        for role_id in u["targets"]:
            for s, e in learn.role_needs(role_id).items():
                if e.get("any_pct"):
                    merged[s] = max(merged.get(s, 0), e["any_pct"])
        names = {s["id"]: s["name"] for s in market.catalog_skills()}
        levels = learn.my_levels(u)
        top_skills = [{"id": s, "name": names.get(s, s), "pct": pct, "level": levels.get(s, 0)}
                      for s, pct in sorted(merged.items(), key=lambda kv: -kv[1])[:8]]
    except Exception:
        pass
    return {
        "data_dir": str(P.root), "has_profile": P.master_cv.exists(), "has_prefs": P.preferences.exists(),
        "counts": dict(counts), "applied_this_week": applied_week, "weekly_goal": int(automation.get("weekly_goal") or 6),
        "top_new": sorted([s for s in summaries if s["status"] == "new" and not s["closed"]], key=lambda s: -(s["score"] or 0))[:6],
        "follow_ups": [s for s in summaries if s["follow_up"]][:10],
        "ready_to_send": [s for s in summaries if s["status"] == "tailored"][:10],
        "last_run": db.get("last_run"), "schedule": {"every_hours": automation.get("search_every_hours") or 0, "next": req.app.scheduler.next_run},
        "profile_todo": profile_health()["todo"][:8] if P.master_cv.exists() else [],
        "learning": learn.summary(), "top_skills": top_skills, "market_date": (market.latest() or {}).get("date"),
    }


# ---------------------------------------------------------------- jobs


@route("GET", "/api/jobs")
def jobs(req):
    db = store.load()
    return {"jobs": [job_summary(r) for r in db["jobs"].values()], "last_run": db.get("last_run"), "statuses": store.STATUSES,
            "roles": [{"id": r["id"], "name": r["name"]} for r in market.roles()]}


@route("GET", r"/api/jobs/(\d+)")
def job(req):
    _, record = _record(req.match[0])
    folder = resume.folder_of(record)
    return {"job": job_full(record), "fit": tailor.fit(record),
            "app": {"exists": (folder / "tailored.yaml").exists(), "pdf": record.get("resume"), "notes": (folder / "notes.md").exists()}}


@route("POST", r"/api/jobs/(\d+)/status")
def job_status(req):
    status = req.body.get("status")
    need(status in store.STATUSES, "Unknown status.")
    with WRITE_LOCK:
        db, record = _record(req.match[0])
        store.set_status(record, status, str(req.body.get("note") or "")[:300])
        if status == "applied":
            record.setdefault("meta", {})["applied"] = True
        store.save(db)
        _rewrite_board(db)
    return {"job": job_summary(record)}


@route("POST", r"/api/jobs/(\d+)/meta")
def job_meta(req):
    with WRITE_LOCK:
        db, record = _record(req.match[0])
        meta = record.setdefault("meta", {})
        for key in ("referral_asked", "followed_up", "applied", "resume_checked"):
            if key in req.body:
                meta[key] = bool(req.body[key])
        for key in ("note", "contact"):
            if key in req.body:
                meta[key] = str(req.body[key] or "")[:2000]
        store.save(db)
    return {"job": job_summary(record)}


@route("POST", "/api/jobs")
def add_job(req):
    url = str(req.body.get("url") or "").strip()
    company, title = str(req.body.get("company") or "").strip(), str(req.body.get("title") or "").strip()
    text, location = str(req.body.get("text") or "").strip(), str(req.body.get("location") or "").strip()
    need(not url or url.startswith(("http://", "https://")), "The link must start with https://")
    found = sources.from_board_url(url, company or None) if url else None
    if found is None:
        need(company and title and text, "This link cannot be read directly. Paste the posting text and fill in the company and title.")
        found = sources.new_job(source="manual", company=company, ext_id=url or f"{company}|{title}", title=title, location=location,
                                url=url, description=text)
    if location and not found.get("location"):
        found["location"] = location
    from . import filters

    prefs = load_yaml(P.preferences, default={}) or {}
    with WRITE_LOCK:
        db = store.load()
        record, created = store.add_manual(db, found, filters.judge(found, prefs, force=True))
        store.save(db)
        _rewrite_board(db)
    return {"job": job_summary(record), "created": created}


@route("GET", "/api/hidden")
def hidden(req):
    if not P.hidden_csv.exists():
        return {"rows": [], "total": 0}
    with open(P.hidden_csv, encoding="utf-8") as handle:
        rows = list(csv.DictReader(handle))
    near = req.query.get("near") == "1"
    picked = [r for r in rows if not near or r.get("right_title") == "yes"]
    query = (req.query.get("q") or "").lower()
    if query:
        picked = [r for r in picked if query in f"{r.get('title')} {r.get('company')} {r.get('why_hidden')}".lower()]
    return {"rows": picked[:500], "total": len(picked), "all": len(rows),
            "reasons": Counter(search.reason_group(r.get("why_hidden", "")) for r in rows if r.get("right_title") == "yes").most_common(12)}


@route("POST", "/api/search")
def start_search(req):
    task = req.app.start_search(deep=bool(req.body.get("deep")))
    return {"task": tasks.public(task)}


@route("GET", r"/api/tasks/(\w+)")
def task(req):
    found = req.app.tasks.get(req.match[0])
    need(found, "That task is no longer known (the app may have restarted).", 404)
    return {"task": tasks.public(found, full=True)}


@route("GET", "/api/tasks")
def recent_tasks(req):
    return {"tasks": [tasks.public(t) for t in req.app.tasks.recent()]}


# ---------------------------------------------------------------- settings and profile


def _check_prefs(data):
    need(isinstance(data, dict), "The settings must be a set of named values (a YAML mapping).")
    pay, experience = data.get("pay") or {}, data.get("experience") or {}
    try:
        need(float(pay.get("floor_lpa", 0)) >= 0, "The pay floor cannot be negative.")
        need(0 <= int(experience.get("max_years", 2)) <= 40, "Max years must be between 0 and 40.")
        need(int(experience.get("stretch_years", 0)) >= 0, "Stretch years cannot be negative.")
        need(0 <= float((data.get("automation") or {}).get("search_every_hours") or 0) <= 168, "Search every: 0 to 168 hours.")
    except (TypeError, ValueError) as error:
        raise ApiError(400, f"A number in the settings is not a number: {error}") from error
    titles = data.get("titles") or {}
    scope = titles.get("scope") or "engineering"
    need(scope in ("engineering", "chosen", "everything"), "titles > scope must be engineering, chosen or everything.")
    if scope == "engineering":
        need(titles.get("role_words"), "titles > role_words cannot be empty, or no job will match.")
    if scope == "chosen":
        need(titles.get("role_words") or titles.get("focus_words"), "Choose at least one kind of job (or add title words), or no job will match.")
    for b in data.get("company_boards") or []:
        need(isinstance(b, dict) and b.get("name") and b.get("slug"), "Every company board needs a name and a slug.")
        need(b.get("ats") in sources.BOARD_FETCHERS, f"Unknown job board service '{b.get('ats')}' for {b.get('name')}.")
        need(re.fullmatch(r"[\w.%-]+", str(b["slug"])), f"The slug for {b.get('name')} has odd characters.")


def _check_profile(data):
    need(isinstance(data, dict), "The master CV must be a set of named values (a YAML mapping).")
    need((data.get("person") or {}).get("name"), "Your name is missing (person > name).")
    seen = set()

    def new_id(value, what):
        need(value and re.fullmatch(r"[\w-]+", str(value)), f"Every {what} needs an id made of letters, numbers and dashes.")
        need(value not in seen, f"The id '{value}' is used twice. Ids must be unique.")
        seen.add(value)

    for entry in data.get("experience") or []:
        new_id(entry.get("id"), "experience entry")
        need(entry.get("company") and entry.get("title"), f"Experience '{entry.get('id')}' needs a company and a title.")
        for b in entry.get("bullets") or []:
            new_id(b.get("id"), "line")
            need(str(b.get("text") or "").strip(), f"Line '{b.get('id')}' has no text.")
            need(b.get("confidence", "ready") in ("ready", "study-first", "needs-input"), f"Line '{b.get('id')}': confidence must be ready, study-first or needs-input.")
    for p in data.get("projects") or []:
        new_id(p.get("id"), "project")
        need(p.get("name") and p.get("text"), f"Project '{p.get('id')}' needs a name and text.")
    for kind in ("education", "publications", "certifications"):
        for item in data.get(kind) or []:
            new_id(item.get("id"), kind[:-1] if kind != "education" else "education entry")
    for s in data.get("skills") or []:
        need(s.get("name"), "Every skill needs a name.")
        need(s.get("level", "used") in ("used", "ai-built", "course"), f"Skill '{s.get('name')}': level must be used, ai-built or course.")


def _yaml_resource(attribute, header, check):
    """GET, PUT and restore handlers for one YAML file in the data folder (looked up on each call)."""

    def get(req):
        path = getattr(P, attribute)
        text = path.read_text(encoding="utf-8") if path.exists() else ""
        data = parse_yaml(text) if text else {}
        extra = {"health": profile_health(data)} if attribute == "master_cv" else {}
        return {"data": data, "raw": text, "versions": versions(path.name)[:20], **extra}

    def put(req):
        path = getattr(P, attribute)
        if "raw" in req.body:
            text = str(req.body["raw"])
            check(parse_yaml(text, path.name))
        else:
            data = req.body.get("data")
            check(data)
            text = dump_yaml(data, header=header)
        with WRITE_LOCK:
            save_text(path, text)
        return get(req)

    def restore(req):
        path = getattr(P, attribute)
        text = version_text(path.name, str(req.body.get("version") or ""))
        check(parse_yaml(text, path.name))
        with WRITE_LOCK:
            save_text(path, text)
        return get(req)

    return get, put, restore


for _attr, _base, _header, _check in (("preferences", "/api/settings", PREFS_HEADER, _check_prefs),
                                      ("master_cv", "/api/profile", PROFILE_HEADER, _check_profile)):
    _get, _put, _restore = _yaml_resource(_attr, _header, _check)
    route("GET", _base)(_get)
    route("PUT", _base)(_put)
    route("POST", _base + "/restore")(_restore)


@route("POST", "/api/profile/review")
def profile_review(req):
    task = req.app.tasks.start("review", "Master CV review PDF", lambda log: {"pdf": P.rel(resume.build_master_review())})
    return {"task": tasks.public(task)}


@route("POST", "/api/boards/probe")
def probe_board(req):
    name = str(req.body.get("name") or "").strip()
    need(2 <= len(name) <= 80, "Type a company name.")
    hits = board_discovery.probe(name)
    return {"hits": [{"name": h["name"], "ats": h["ats"], "slug": h["slug"], "jobs": h["jobs"], "in_india": h["in_india"],
                      "sample": [f"{t} [{p}]" for t, p in h["sample"]]} for h in hits]}


# ---------------------------------------------------------------- resume studio


def _tailored_path(record):
    return resume.folder_of(record) / "tailored.yaml"


def _check_tailored(t):
    need(isinstance(t, dict), "The resume plan must be a set of named values.")
    for key in ("experience", "projects", "skills", "certifications", "publications"):
        need(isinstance(t.get(key, []), list), f"'{key}' must be a list.")


@route("GET", r"/api/applications/(\d+)")
def application(req):
    _, record = _record(req.match[0])
    folder = resume.folder_of(record)
    tailored = load_yaml(folder / "tailored.yaml") if (folder / "tailored.yaml").exists() else None
    master_data = load_yaml(P.master_cv)
    master = resume.Master(master_data)
    pdf = record.get("resume") if record.get("resume") and (P.root / record["resume"]).exists() else None
    return {"job": job_full(record), "tailored": tailored, "notes": (folder / "notes.md").read_text(encoding="utf-8") if (folder / "notes.md").exists() else None,
            "pdf": pdf, "master": resume.master_view(master), "fit": tailor.fit(record), "answers": master_data.get("answers") or [],
            "check": resume.check_report(tailored, master) if tailored else None, "folder": P.rel(folder) if folder.exists() else None}


@route("POST", r"/api/applications/(\d+)/draft")
def application_draft(req):
    with WRITE_LOCK:
        db, record = _record(req.match[0])
        folder = resume.start(record)
        drafted = tailor.draft(record)
        save_text(folder / "tailored.yaml", dump_yaml(drafted, header=TAILORED_HEADER))
        store.save(db)
    return {"tailored": drafted, "check": resume.check_report(drafted)}


@route("PUT", r"/api/applications/(\d+)")
def application_save(req):
    tailored = req.body.get("tailored")
    _check_tailored(tailored)
    with WRITE_LOCK:
        db, record = _record(req.match[0])
        resume.start(record)
        save_text(_tailored_path(record), dump_yaml(tailored, header=TAILORED_HEADER))
        store.save(db)
    return {"check": resume.check_report(tailored)}


@route("POST", r"/api/applications/(\d+)/check")
def application_check(req):
    tailored = req.body.get("tailored")
    _check_tailored(tailored)
    return {"check": resume.check_report(tailored)}


@route("POST", r"/api/applications/(\d+)/build")
def application_build(req):
    number = int(req.match[0])
    tailored, trim = req.body.get("tailored"), bool(req.body.get("trim"))
    with WRITE_LOCK:
        db, record = _record(number)
        resume.start(record)
        if tailored is not None:
            _check_tailored(tailored)
            save_text(_tailored_path(record), dump_yaml(tailored, header=TAILORED_HEADER))
        store.save(db)
        path = _tailored_path(record)

    def work(log):
        report = resume.build(path, log=log)
        tries = 0
        while trim and report.get("too_long") and tries < 4:
            plan = load_yaml(path)
            entry = max(plan.get("experience") or [{"bullets": []}], key=lambda e: len(e.get("bullets") or []))
            if len(entry.get("bullets") or []) <= 3:
                break
            removed = entry["bullets"].pop()
            save_text(path, dump_yaml(plan, header=TAILORED_HEADER))
            log(f"Too long: removed the weakest line ({removed if isinstance(removed, str) else removed.get('id')}) and building again.")
            report = resume.build(path, log=log)
            tries += 1
        if report.get("ok"):
            with WRITE_LOCK:
                db2 = store.load()
                rec = store.find(db2, number)
                rec["resume"] = report["pdf"]
                if (resume.folder_of(rec) / "notes.md").exists():
                    rec["notes_file"] = P.rel(resume.folder_of(rec) / "notes.md")
                if rec["status"] in ("new", "shortlisted", "hidden"):
                    store.set_status(rec, "tailored", "resume built")
                store.save(db2)
                _rewrite_board(db2)
        report["tailored"] = load_yaml(path)
        return report

    task = req.app.tasks.start(f"build-{number}", f"Resume for job {number}", work)
    return {"task": tasks.public(task)}


@route("PUT", r"/api/applications/(\d+)/notes")
def application_notes(req):
    with WRITE_LOCK:
        db, record = _record(req.match[0])
        folder = resume.start(record)
        save_text(folder / "notes.md", str(req.body.get("text") or ""))
        record["notes_file"] = P.rel(folder / "notes.md")
        store.save(db)
    return {"ok": True}


@route("POST", r"/api/applications/(\d+)/notes/draft")
def application_notes_draft(req):
    _, record = _record(req.match[0])
    path = _tailored_path(record)
    plan = load_yaml(path) if path.exists() else tailor.draft(record)
    return {"notes": tailor.notes(record, plan)}


# ---------------------------------------------------------------- learning


@route("GET", "/api/learn/market")
def learn_market(req):
    return learn.market_page()


@route("GET", r"/api/learn/roles/([\w-]+)")
def learn_role(req):
    return learn.role_page(req.match[0])


@route("GET", "/api/learn/skills")
def learn_skills(req):
    return learn.skills_overview()


@route("GET", r"/api/learn/skills/([\w-]+)")
def learn_skill(req):
    return learn.skill_page(req.match[0])


@route("GET", "/api/learn/plan")
def learn_plan(req):
    out = learn.plan()
    out["all_roles"] = [{"id": r["id"], "name": r["name"], "readiness": learn.readiness(r["id"])} for r in market.roles()]
    return out


@route("GET", "/api/learn/library")
def learn_library(req):
    return learn.library()


@route("PUT", "/api/learn/settings")
def learn_settings(req):
    learn.set_settings(req.body.get("targets"), req.body.get("hours_per_week"), req.body.get("countries"))
    return {"ok": True}


@route("PUT", "/api/learn/level")
def learn_level(req):
    if req.body.get("clear"):
        learn.clear_level(str(req.body.get("skill")))
    else:
        learn.set_level(str(req.body.get("skill")), req.body.get("level"))
    return {"ok": True}


@route("PUT", "/api/learn/progress")
def learn_progress(req):
    return {"progress": learn.set_progress(str(req.body.get("resource")), req.body.get("status"), req.body.get("rating"), req.body.get("note"))}


@route("PUT", "/api/learn/proof")
def learn_proof(req):
    learn.set_proof(str(req.body.get("skill")), int(req.body.get("stage", -1)), bool(req.body.get("done")), str(req.body.get("link") or ""))
    return {"ok": True}


@route("POST", "/api/learn/resources")
def learn_add(req):
    b = req.body
    return {"resource": learn.add_resource(str(b.get("skill")), b.get("level", 0), b.get("url"), b.get("title"), b.get("kind"), b.get("cost"), b.get("by"), b.get("note"))}


@route("DELETE", r"/api/learn/resources/(\w+)")
def learn_remove(req):
    learn.remove_resource(req.match[0])
    return {"ok": True}


@route("POST", "/api/learn/hidden/restore")
def learn_restore(req):
    return {"restored": learn.restore_hidden()}


@route("POST", r"/api/learn/skills/([\w-]+)/discover")
def learn_discover(req):
    skill_id = req.match[0]
    need(skill_id in learn.skill_index(), "Unknown skill.", 404)
    task = req.app.tasks.start(f"discover-{skill_id}", "Finding resources", lambda log: learn.discover(skill_id, log))
    return {"task": tasks.public(task)}


@route("POST", r"/api/learn/skills/([\w-]+)/candidates")
def learn_candidate(req):
    if req.body.get("action") == "dismiss":
        learn.dismiss_candidate(str(req.body.get("url")))
        return {"ok": True}
    return {"resource": learn.accept_candidate(req.match[0], str(req.body.get("url")), int(req.body.get("level", 1)))}


@route("POST", "/api/learn/refresh")
def learn_refresh(req):
    parts = [p for p in req.body.get("parts") or [] if p in ("market", "taxonomy", "links", "force")]
    need(parts, "Choose what to refresh.")
    labels = {"market": "deep search", "taxonomy": "official data", "links": "link check"}
    label = "Refreshing " + ", ".join(labels[p] for p in parts if p in labels)
    task = req.app.tasks.start("learn-refresh", label, lambda log: learn.refresh(parts, log))
    return {"task": tasks.public(task)}


# ---------------------------------------------------------------- AI tools on this computer (web app)


@route("GET", r"/api/handoff/([\w-]{10,60})")
def handoff_out(req):
    """The new page collects a handed-over backup once (it needs this page's token)."""
    import time

    item = req.app.handoffs.pop(req.match[0], None)
    need(item and time.time() - item["at"] < 600, "That handoff is gone (each one works once, for 10 minutes). Press the button on the other page again.", 404)
    return {"origin": item["origin"], "backup": item["body"]}


@route("GET", "/api/ai/cli/status")
def ai_cli_status(req):
    from . import cli_ai

    return cli_ai.status()


@route("GET", "/api/ai/cli/signin")
def ai_cli_signin(req):
    from . import cli_ai

    return cli_ai.signin(str(req.query.get("tool") or "claude"))


@route("GET", "/api/ai/cli/models")
def ai_cli_models(req):
    from . import cli_ai

    return cli_ai.models(str(req.query.get("tool") or "claude"))


@route("POST", "/api/ai/cli")
def ai_cli(req):
    from . import cli_ai

    return cli_ai.run(req.body)


@route("POST", "/api/jobs/proxy")
def jobs_proxy(req):
    from . import netproxy

    return netproxy.proxy(req.body)


@route("POST", "/api/fetch-text")
def fetch_text(req):
    from . import netproxy

    return netproxy.fetch_text(req.body)


# ---------------------------------------------------------------- data folder (web app under serve)

@route("GET", "/api/mcp")
def mcp_setup(req):
    """What an AI tool needs to start JobKit's MCP server on this computer (python3 -m jobkit mcp)."""
    import os
    import sys
    from pathlib import Path

    from . import datastore

    env = {"PYTHONPATH": str(Path(__file__).resolve().parent.parent)}
    if os.environ.get("JOBKIT_DATA_DIR"):
        env["JOBKIT_DATA_DIR"] = os.environ["JOBKIT_DATA_DIR"]
    return {"python": sys.executable or "python3", "args": ["-m", "jobkit", "--data", str(P.root), "mcp"], "env": env,
            "folder": str(datastore.root()), "access": datastore.access()}


@route("GET", "/api/store")
def store_list(req):
    from . import datastore

    return {"folder": str(datastore.folders()), "items": datastore.listing(), "share": bool(getattr(req.app, "share", False)), "access": datastore.access()}


@route("GET", "/api/store/all")
def store_all(req):
    from . import datastore

    return {"values": datastore.all_values(), "items": datastore.listing()}


@route("GET", "/api/store/inbox")
def store_inbox(req):
    from . import datastore

    return {"files": datastore.inbox(), "folder": str(datastore.folders() / "inbox")}


@route("GET", r"/api/store/([a-z0-9_]+)")
def store_get(req):
    from . import datastore

    return datastore.get(req.match[0]) or {"value": None, "at": 0}


@route("PUT", r"/api/store/([a-z0-9_]+)")
def store_put(req):
    from . import datastore

    return datastore.put(req.match[0], req.body.get("value"), req.body.get("at"))


@route("POST", "/api/store/open")
def store_open(req):
    import subprocess
    import sys

    from . import datastore

    if not getattr(req, "local", True):
        raise ApiError(403, "Open the folder from the computer running JobKit.")
    folder = str(datastore.folders() / str(req.body.get("sub") or "").replace("..", ""))
    opener = "open" if sys.platform == "darwin" else "explorer" if sys.platform.startswith("win") else "xdg-open"
    subprocess.Popen([opener, folder], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return {"folder": folder}


@route("POST", "/api/store/inbox/read")
def store_inbox_read(req):
    from . import datastore

    return datastore.read_inbox(req.body.get("name"))


@route("POST", "/api/store/export")
def store_export(req):
    from . import datastore

    return datastore.export(req.body.get("data") or {}, req.body.get("name"))


@route("PUT", "/api/store-access")
def store_access(req):
    from . import datastore

    return {"share": datastore.set_access(req.body.get("share") or {})}


# ---------------------------------------------------------------- paired devices (serve --share)

def _this_computer(req):
    if not getattr(req, "local", False):
        raise ApiError(403, "Only the computer running JobKit can do this.")


@route("GET", "/api/devices")
def devices_list(req):
    from . import devices

    return {"share": bool(getattr(req.app, "share", False)), "devices": devices.listing() if getattr(req, "local", False) else [], "this_computer": bool(getattr(req, "local", False))}


@route("POST", "/api/devices/code")
def devices_code(req):
    from . import devices

    _this_computer(req)
    if not getattr(req.app, "share", False):
        raise ApiError(400, "Sharing with other devices is off. Start JobKit with:  python3 -m jobkit serve --share")
    return devices.new_code()


@route("DELETE", r"/api/devices/(\w+)")
def devices_remove(req):
    from . import devices

    _this_computer(req)
    return {"removed": devices.remove(req.match[0])}


def check_routes():
    """Fail early if two routes clash (used by the tests)."""
    seen = Counter((m, p.pattern) for m, p, _ in ROUTES)
    clash = [k for k, n in seen.items() if n > 1]
    if clash:
        raise JobKitError(f"Duplicate routes: {clash}")
    return len(ROUTES)


# ---------------------------------------------------------------- updates (a copy cloned from GitHub)
@route("GET", "/api/update/check")
def update_check(req):
    from . import updater

    return updater.check(force=str(req.query.get("force") or "") in ("1", "true"))


@route("POST", "/api/update/apply")
def update_apply(req):
    from . import updater

    if not getattr(req, "local", False):
        raise ApiError(403, "Updates can be installed only on the computer that runs JobKit, not from a paired device.")
    result = updater.apply()
    if result.get("updated"):
        result["restarting"] = True
        updater.restart_soon(port=req.app.port)
    return result
