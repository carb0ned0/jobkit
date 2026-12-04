"""JobKit for your AI tools: a Model Context Protocol (MCP) server over stdio.

    python3 -m jobkit mcp

Claude Code, Claude Desktop, Gemini CLI, Codex and other MCP clients start this command and talk to it on
stdin and stdout (JSON-RPC 2.0, one message per line). It gives them tools to read your jobs, applications,
master CV, learning plan and courses, and to add a job, change a job's status or write a lesson.

It works on the data folder the web app uses when it runs on your computer (python3 -m jobkit serve), and it
follows "What the AI may see" (data/ai-access.json) exactly like `python3 -m jobkit data get`: a kind of data you
do not share is neither read nor written, and contact details are hidden unless you share them. Every write
keeps the version before it (the last 20, in data/app/.history). Reload JobKit to see what an AI tool changed.

Standard library only. Messages that are not JSON-RPC get an error answer; nothing here ever crashes the
client's session.
"""
from __future__ import annotations

import json
import sys
import time
from datetime import date

from . import datastore
from .common import P

PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
STATUSES = ["new", "shortlisted", "tailored", "applied", "interview", "offer", "rejected", "withdrawn", "skipped", "hidden"]
MAX_TEXT = 12000


def _version():
    try:
        return json.loads((P.root / "web" / "version.json").read_text(encoding="utf-8")).get("version") or "0"
    except (OSError, ValueError):
        return "0"


INSTRUCTIONS = ("JobKit is the user's job search and learning app. Use these tools to read their saved jobs, applications, "
                "master CV, learning plan and courses, and to add jobs, change a job's status or write lessons. Never invent "
                "experience for the CV. The user sees changes after reloading JobKit.")


class ToolError(Exception):
    """A problem the AI should read and act on (shown as a tool result with isError)."""


class RpcError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


# ---------------------------------------------------------------- data, through "What the AI may see"

def _read(key, default=None):
    if not datastore.readable(key):
        raise ToolError(f"The user does not share this kind of data ({datastore.KIND_OF_KEY.get(key, 'notes')}) with AI tools. "
                        "They can change it in JobKit under AI, What the AI may see.")
    rec = datastore.get(key) or {}
    value = rec.get("value")
    return default if value is None else value


def _write(key, value):
    if not datastore.readable(key):
        raise ToolError("The user does not share this kind of data with AI tools, so it cannot be changed from here.")
    return datastore.put(key, value)


def _jobs_db():
    db = _read("jobs", None)
    if not isinstance(db, dict) or not isinstance(db.get("jobs"), dict):
        db = {"next_number": 1, "jobs": {}}
    return db


def _clip(text, n=MAX_TEXT):
    text = str(text or "")
    return text if len(text) <= n else text[:n] + f"\n… [{len(text) - n} more characters]"


def _summary(job):
    return {k: job.get(k) for k in ("number", "title", "company", "location", "status", "score", "pay_label", "posted", "url", "lane") if job.get(k) not in (None, "")}


def _find(db, number):
    try:
        number = int(number)
    except (TypeError, ValueError):
        raise ToolError("Give the job's number, for example 12.") from None
    for job in db["jobs"].values():
        if job.get("number") == number:
            return job
    raise ToolError(f"There is no job number {number}. Use search_jobs to find the number.")


def _course(courses, skill):
    if not isinstance(courses, dict) or not courses:
        raise ToolError("There are no courses yet. The user can build one in JobKit under Learning, Course builder.")
    want = str(skill or "").strip().lower()
    for key, course in courses.items():
        if key.lower() == want:
            return key, course
    raise ToolError(f"There is no course for '{skill}'. Courses: {', '.join(sorted(courses))}.")


def _lessons(course):
    for unit in (course or {}).get("units") or []:
        for lesson in unit.get("lessons") or []:
            yield unit, lesson


# ---------------------------------------------------------------- tools

def search_jobs(query="", status="", limit=20):
    db = _jobs_db()
    q = str(query or "").lower().split()
    status = str(status or "").lower()
    if status and status != "all" and status not in STATUSES:
        raise ToolError(f"Unknown status '{status}'. Use one of: {', '.join(STATUSES)} or all.")
    rows = []
    for job in db["jobs"].values():
        if status and status != "all" and job.get("status") != status:
            continue
        if not status and job.get("status") == "hidden":
            continue
        text = " ".join(str(job.get(k) or "") for k in ("title", "company", "location", "description", "lane")).lower()
        if all(word in text for word in q):
            rows.append(job)
    rows.sort(key=lambda j: (-(j.get("score") or 0), -(j.get("number") or 0)))
    limit = max(1, min(int(limit or 20), 100))
    return {"total": len(rows), "jobs": [_summary(j) for j in rows[:limit]]}


def get_job(number):
    job = dict(_find(_jobs_db(), number))
    job["description"] = _clip(job.get("description"))
    job.pop("meta", None)
    return job


def add_job(title, company, url="", location="", description=""):
    from . import filters, sources, store

    title, company = str(title or "").strip(), str(company or "").strip()
    url, location = str(url or "").strip(), str(location or "").strip()
    if not title or not company:
        raise ToolError("A job needs a title and a company.")
    if url and not url.startswith(("http://", "https://")):
        raise ToolError("The link must start with https://")
    job = sources.new_job(source="manual", company=company, ext_id=url or f"{company}|{title}", title=title,
                          location=location, url=url, description=str(description or "").strip()[:60000])
    db = _jobs_db()
    key = store.key_of(job)
    if key in db["jobs"]:
        return {"created": False, "job": _summary(db["jobs"][key]), "note": "This job was already in the list."}
    prefs = (datastore.get("prefs") or {}).get("value") or {}
    try:
        verdict = filters.judge(job, prefs, force=True)
    except Exception:  # odd preferences must not stop the job being saved
        verdict = {}
    today = date.today().isoformat()
    record = {**job, "key": key, "number": int(db.get("next_number") or 1), "status": "shortlisted",
              "first_seen": today, "last_seen": today, "closed": False, "history": []}
    for f in ("score", "why", "years_min", "years_max", "years_label", "pay_min_lpa", "pay_max_lpa", "pay_label", "place_kind", "place_note", "lane", "stretch"):
        record[f] = verdict.get(f)
    db["next_number"] = record["number"] + 1
    db["jobs"][key] = record
    _write("jobs", db)
    return {"created": True, "job": _summary(record), "note": "Saved. Reload JobKit to see it."}


def set_job_status(number, status, note=""):
    status = str(status or "").lower()
    if status not in STATUSES:
        raise ToolError(f"Unknown status '{status}'. Use one of: {', '.join(STATUSES)}.")
    db = _jobs_db()
    job = _find(db, number)
    if job.get("status") == status:
        return {"changed": False, "job": _summary(job)}
    job.setdefault("history", []).append({"date": date.today().isoformat(), "from": job.get("status"), "to": status, "note": str(note or "")[:500]})
    job["status"] = status
    if status == "applied":
        job["applied_on"] = date.today().isoformat()
    _write("jobs", db)
    return {"changed": True, "job": _summary(job)}


def list_applications():
    apps = _read("apps", {}) or {}
    db = _jobs_db() if datastore.readable("jobs") else {"jobs": {}}
    by_number = {str(j.get("number")): j for j in db["jobs"].values()}
    out = []
    for number, app in apps.items():
        job = by_number.get(str(number)) or (app.get("tailored") or {}).get("job") or {}
        out.append({"number": int(number) if str(number).isdigit() else number, "title": job.get("title"), "company": job.get("company"),
                    "status": by_number.get(str(number), {}).get("status"), "has_tailored_resume": bool(app.get("tailored"))})
    return {"applications": out}


def get_master_cv():
    profile = _read("profile", None)
    if not profile:
        raise ToolError("There is no master CV yet. The user adds it in JobKit under Master CV.")
    if not datastore.access().get("contact"):
        profile = datastore.strip_contact(profile)
    if isinstance(profile, dict) and isinstance(profile.get("raw"), str):
        profile = {**profile, "raw": _clip(profile["raw"], 30000)}
    return profile


def get_learning_plan():
    learning = _read("learning", {}) or {}
    plan = None
    try:
        plan = _read("plan2", None)
    except ToolError:
        pass
    keep = ("targets", "hours_per_week", "levels", "progress", "custom", "countries")
    return {"learning": {k: learning.get(k) for k in keep if k in learning}, "plan": plan}


def list_courses():
    courses = _read("courses", {}) or {}
    out = []
    for skill, course in sorted(courses.items()):
        lessons = list(_lessons(course))
        out.append({"skill": skill, "units": len(course.get("units") or []), "lessons": len(lessons),
                    "done": sum(1 for _, l in lessons if l.get("done")), "written": sum(1 for _, l in lessons if l.get("content"))})
    return {"courses": out}


def get_course(skill):
    key, course = _course(_read("courses", {}), skill)
    units = []
    for unit in course.get("units") or []:
        units.append({"id": unit.get("id"), "stage": unit.get("stage"), "title": unit.get("title"), "goal": unit.get("goal"),
                      "lessons": [{"id": l.get("id"), "title": l.get("title"), "goal": l.get("goal"), "minutes": l.get("minutes"),
                                   "done": bool(l.get("done")), "written": bool(l.get("content"))} for l in unit.get("lessons") or []]})
    return {"skill": key, "units": units}


def get_lesson(skill, lesson_id):
    key, course = _course(_read("courses", {}), skill)
    for unit, lesson in _lessons(course):
        if str(lesson.get("id")) == str(lesson_id):
            return {"skill": key, "unit": unit.get("title"), **{k: lesson.get(k) for k in ("id", "title", "goal", "minutes", "practice", "done", "content")}}
    raise ToolError(f"There is no lesson '{lesson_id}' in the {key} course. Use get_course to see the lesson ids.")


def save_lesson(skill, lesson_id, explain, key_ideas=None, example="", mistakes=None, next=""):  # noqa: A002 (the field's name)
    explain = str(explain or "").strip()
    if len(explain) < 40:
        raise ToolError("Write the explanation (explain) first: at least a few sentences.")
    courses = _read("courses", {}) or {}
    key, course = _course(courses, skill)
    for _, lesson in _lessons(course):
        if str(lesson.get("id")) == str(lesson_id):
            as_list = lambda v: [str(x).strip()[:600] for x in (v or []) if str(x).strip()][:12]  # noqa: E731
            lesson["content"] = {"explain": explain[:20000], "key_ideas": as_list(key_ideas), "example": str(example or "")[:12000],
                                 "mistakes": as_list(mistakes), "next": str(next or "")[:2000], "by": "mcp", "at": int(time.time() * 1000)}
            _write("courses", courses)
            return {"saved": True, "skill": key, "lesson": lesson.get("title"), "note": "Saved. Reload JobKit to read it."}
    raise ToolError(f"There is no lesson '{lesson_id}' in the {key} course. Use get_course to see the lesson ids.")


def _schema(props=None, required=()):
    return {"type": "object", "properties": props or {}, "required": list(required), "additionalProperties": False}


S, I = {"type": "string"}, {"type": "integer"}
READ = {"readOnlyHint": True, "openWorldHint": False}
TOOLS = {
    "search_jobs": (search_jobs, "Search the user's saved jobs by words in the title, company, place or posting. Hidden jobs are left out unless status is 'hidden' or 'all'. Best matches first.",
                    _schema({"query": {**S, "description": "Words to look for, e.g. 'data analyst remote'"}, "status": {**S, "enum": STATUSES + ["all"]},
                             "limit": {**I, "minimum": 1, "maximum": 100, "default": 20}}), {**READ, "title": "Search jobs"}),
    "get_job": (get_job, "One saved job with its full posting, verdict and status history.", _schema({"number": {**I, "description": "The job's number"}}, ["number"]), {**READ, "title": "Get a job"}),
    "add_job": (add_job, "Add a job the user found. It is shortlisted and rated against their preferences. Adding the same job twice does nothing.",
                _schema({"title": S, "company": S, "url": {**S, "description": "The posting's link (https://…)"}, "location": S, "description": {**S, "description": "The posting text"}}, ["title", "company"]),
                {"title": "Add a job", "readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False}),
    "set_job_status": (set_job_status, f"Change a job's status. Statuses: {', '.join(STATUSES)}. The change is kept in the job's history.",
                       _schema({"number": I, "status": {**S, "enum": STATUSES}, "note": S}, ["number", "status"]),
                       {"title": "Change a job's status", "readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False}),
    "list_applications": (list_applications, "The jobs the user has started an application for, and whether a tailored resume exists.", _schema(), {**READ, "title": "List applications"}),
    "get_master_cv": (get_master_cv, "The user's master CV: everything true about their experience. Contact details are hidden unless the user shares them. Never add experience that is not here.",
                      _schema(), {**READ, "title": "Get the master CV"}),
    "get_learning_plan": (get_learning_plan, "The skills the user is learning, their levels, hours per week and their study plan.", _schema(), {**READ, "title": "Get the learning plan"}),
    "list_courses": (list_courses, "The user's courses, one per skill, with how many lessons are written and done.", _schema(), {**READ, "title": "List courses"}),
    "get_course": (get_course, "One course's units and lessons, with lesson ids.", _schema({"skill": S}, ["skill"]), {**READ, "title": "Get a course"}),
    "get_lesson": (get_lesson, "One lesson, with its written content if there is any.", _schema({"skill": S, "lesson_id": S}, ["skill", "lesson_id"]), {**READ, "title": "Get a lesson"}),
    "save_lesson": (save_lesson, "Write (or rewrite) one lesson of a course: a clear explanation, key ideas, a worked example, common mistakes and what comes next. The version before is kept.",
                    _schema({"skill": S, "lesson_id": S, "explain": {**S, "description": "The lesson, in plain words, with markdown"},
                             "key_ideas": {"type": "array", "items": S}, "example": S, "mistakes": {"type": "array", "items": S}, "next": S}, ["skill", "lesson_id", "explain"]),
                    {"title": "Write a lesson", "readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False}),
}


def tool_list():
    return [{"name": name, "title": ann.get("title"), "description": desc, "inputSchema": schema, "annotations": ann} for name, (fn, desc, schema, ann) in TOOLS.items()]


def call_tool(name, args):
    if name not in TOOLS:
        raise RpcError(-32602, f"Unknown tool: {name}")
    fn, _, schema, _ = TOOLS[name]
    if not isinstance(args, dict):
        raise RpcError(-32602, "arguments must be an object")
    known = schema["properties"]
    extra = [k for k in args if k not in known]
    missing = [k for k in schema["required"] if args.get(k) in (None, "")]
    if extra or missing:
        return {"content": [{"type": "text", "text": (f"Unknown arguments: {', '.join(extra)}. " if extra else "") + (f"Missing: {', '.join(missing)}." if missing else "")}], "isError": True}
    try:
        result = fn(**args)
    except ToolError as e:
        return {"content": [{"type": "text", "text": str(e)}], "isError": True}
    except Exception as e:  # never break the client's session
        return {"content": [{"type": "text", "text": f"JobKit could not do that: {e}"}], "isError": True}
    text = json.dumps(result, ensure_ascii=False, indent=1)
    out = {"content": [{"type": "text", "text": text}]}
    if isinstance(result, dict):
        out["structuredContent"] = result
    return out


# ---------------------------------------------------------------- JSON-RPC

def handle(msg):
    """Answer one message (a dict). Returns the answer, or None for a notification."""
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
        return {"jsonrpc": "2.0", "id": msg.get("id") if isinstance(msg, dict) else None, "error": {"code": -32600, "message": "Invalid Request"}}
    method, params, mid = msg["method"], msg.get("params") or {}, msg.get("id")
    is_note = "id" not in msg
    try:
        if not isinstance(params, dict):
            raise RpcError(-32602, "params must be an object")
        if method == "initialize":
            asked = params.get("protocolVersion")
            result = {"protocolVersion": asked if asked in PROTOCOLS else PROTOCOLS[0],
                      "capabilities": {"tools": {"listChanged": False}, "resources": {}, "prompts": {}},
                      "serverInfo": {"name": "jobkit", "title": "JobKit", "version": _version()}, "instructions": INSTRUCTIONS}
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": tool_list()}
        elif method == "tools/call":
            result = call_tool(params.get("name"), params.get("arguments") or {})
        elif method == "resources/list":
            result = {"resources": []}
        elif method == "resources/templates/list":
            result = {"resourceTemplates": []}
        elif method == "prompts/list":
            result = {"prompts": []}
        elif method.startswith("notifications/"):
            return None
        else:
            raise RpcError(-32601, f"Method not found: {method}")
    except RpcError as e:
        return None if is_note else {"jsonrpc": "2.0", "id": mid, "error": {"code": e.code, "message": str(e)}}
    return None if is_note else {"jsonrpc": "2.0", "id": mid, "result": result}


def handle_line(line):
    """One line from stdin → the line to write back, or None."""
    line = line.strip()
    if not line:
        return None
    try:
        msg = json.loads(line)
    except ValueError:
        return json.dumps({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}})
    if isinstance(msg, list):  # a batch (older clients)
        answers = [a for a in (handle(m) for m in msg) if a is not None] if msg else [{"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}]
        return json.dumps(answers, ensure_ascii=False) if answers else None
    answer = handle(msg)
    return json.dumps(answer, ensure_ascii=False) if answer is not None else None


def serve(stdin=None, stdout=None):
    stdin, stdout = stdin or sys.stdin, stdout or sys.stdout
    for line in stdin:
        out = handle_line(line)
        if out is not None:
            stdout.write(out + "\n")
            stdout.flush()
