"""Build web/data/demo.json: the sample data for the app's demo space (a made-up person, real public job
postings with every personal note removed, applications in every stage, a course with exercises, a study
log and AI notes). The demo is temporary, for trying every function; it never touches real data.

    python3 scripts/build_demo.py [--jobs path/to/jobs.json]
"""
from __future__ import annotations

import argparse
import copy
import json
import random
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jobkit import tailor, market  # noqa: E402
from jobkit.common import EXAMPLES, load_yaml, dump_yaml  # noqa: E402

OUT = ROOT / "web" / "data" / "demo.json"
JOB_FIELDS = ["source", "company", "ext_id", "title", "location", "remote", "country", "regions", "visa", "url", "posted", "description", "level", "kind", "pay", "pay_text",
              "key", "score", "why", "years_min", "years_max", "years_label", "pay_min_lpa", "pay_max_lpa", "pay_label", "place_kind", "place_note", "lane", "stretch"]
STAGES = [("shortlisted", 5), ("tailored", 3), ("applied", 5), ("interview", 2), ("offer", 1), ("rejected", 2), ("skipped", 2)]
TODAY = date.today()
day = lambda n: (TODAY - timedelta(days=n)).isoformat()  # noqa: E731


def master():
    m = load_yaml(EXAMPLES / "master_cv.example.yaml")
    m["person"]["name"] = "Demo Learner"
    m["person"]["email"] = "demo.learner@example.com"
    b = m["experience"][0]["bullets"][0]
    b["facts"] = {"did": "Built a reporting API that replaced a weekly manual spreadsheet", "tools": "Python, FastAPI, PostgreSQL", "result": "60 automated tests", "how": "hand"}
    m["experience"][0]["bullets"].append({"id": "intern-new", "label": "", "text": "", "confidence": "needs-input",
                                          "facts": {"did": "Wrote a script that checks the nightly data load and emails a summary", "tools": "Python", "result": "", "how": "hand"},
                                          "question": "Press “Write it for me” to turn these facts into a line."})
    m["answers"] = [{"question": "Notice period", "answer": "Available immediately"}, {"question": "Open to relocation?", "answer": "Yes, within India"}]
    return m


def prefs():
    p = load_yaml(EXAMPLES / "job_preferences.example.yaml")
    words = p["titles"]["focus_words"]
    ai = [w for w in words if w in ("ai", "ml", "machine learning", "llm", "genai", "gen ai", "generative ai", "agent", "agents", "agentic", "nlp", "voice", "speech", "asr", "tts", "conversational", "forward deployed")]
    robots = [w for w in words if w in ("robotics", "robot", "ros", "autonomy", "autonomous", "perception", "slam", "computer vision", "embedded", "firmware", "iot", "drone", "uav")]
    keys = ["titles", "experience", "pay", "places", "topics", "never", "skip_companies", "search_words", "company_boards"]
    p["titles"]["focus_words"] = ai
    first = {k: copy.deepcopy(p.get(k)) for k in keys}
    second = copy.deepcopy(first)
    second["titles"]["focus_words"] = robots
    second["places"] = {**(second.get("places") or {}), "india": True, "remote": True, "abroad": "sponsorship"}
    # each preset keeps its own settings, so switching really changes the list
    p["ui"] = {"setup_done": True, "roles": ["ai-engineer", "voice-ai"],
               "presets": [{"id": "p1", "name": "AI engineering in India", "roles": ["ai-engineer", "voice-ai"], "data": first},
                           {"id": "p2", "name": "Robotics, any place with visa help", "roles": ["robotics-software", "embedded-firmware"], "data": second}],
               "active_preset": "p1"}
    return p


def jobs(source):
    db = json.loads(Path(source).read_text())
    picked = sorted(db["jobs"].values(), key=lambda r: -(r.get("score") or 0))[:80]
    random.seed(7)
    out, number = {}, 1
    statuses = [s for s, n in STAGES for _ in range(n)]
    for i, r in enumerate(picked):
        rec = {k: copy.deepcopy(r.get(k)) for k in JOB_FIELDS}
        rec.update(number=number, status=statuses[i] if i < len(statuses) else "new", first_seen=day(random.randint(0, 20)), last_seen=day(0), closed=False, history=[], meta={})
        if rec["status"] in ("applied", "interview", "offer", "rejected"):
            rec["applied_on"] = day([9, 3, 5, 12, 2, 6, 14, 8, 4, 11][i % 10])
            rec["history"] = [{"date": rec["applied_on"], "from": "tailored", "to": "applied", "note": ""}]
        if rec["status"] == "interview":
            rec["history"].append({"date": day(1), "from": "applied", "to": "interview", "note": "First call booked"})
        out[rec["key"]] = rec
        number += 1
    return {"next_number": number, "jobs": out, "last_run": {"when": "demo data", "at": day(0) + "T09:00:00", "fetched": 12000, "kept": 80, "new": 12, "errors": [], "boards": 82, "deep": False}}


def postings(source):
    """Compact public postings for the Job market page (no full text, no personal notes)."""
    db = json.loads(Path(source).read_text())
    out = []
    for r in db["jobs"].values():
        out.append({"k": f"{str(r.get('company')).lower()}|{str(r.get('title')).lower()}", "title": r.get("title", "")[:140], "company": r.get("company", "")[:80], "location": (r.get("location") or "")[:80],
                    "place": r.get("place_kind") or "unknown", "role": market.classify(r.get("title", "")), "years": r.get("years_min"), "pay_min": r.get("pay_min_lpa"), "pay_max": r.get("pay_max_lpa"),
                    "posted": r.get("posted") or "", "source": r.get("source"), "url": r.get("url"), "visa": bool(r.get("visa")), "seen": day(random.randint(0, 6))})
    return {"updated": day(0) + "T09:00:00", "items": out}


def snapshots():
    """Three small market snapshots a week apart, so the trend charts have something to draw (scaled from the newest real one)."""
    files = sorted((ROOT / "market").glob("????-??-??.json"))
    if not files:
        return []
    base = json.loads(files[-1].read_text())
    snaps = []
    for weeks, scale in ((2, 0.8), (1, 0.9), (0, 1.0)):
        sn = copy.deepcopy(base)
        sn["date"] = day(weeks * 7)
        for r in sn["roles"].values():
            r["count"] = max(1, round(r["count"] * scale * random.uniform(0.9, 1.1)))
            r["examples"] = r.get("examples", [])[:3]
        sn["postings"] = sum(r["count"] for r in sn["roles"].values())
        snaps.append(sn)
    return snaps


def apps(jobs_db, m):
    out = {}
    for r in jobs_db["jobs"].values():
        if r["status"] in ("tailored", "applied", "interview", "offer"):
            out[str(r["number"])] = {"tailored": tailor.draft(r, m), "notes": "", "extras": {}}
    return out


def course():
    ex = [
        {"id": "ex1", "title": "Total of a list", "task": "Write total(numbers) that returns the sum of a list of numbers.", "starter": "def total(numbers):\n    \"\"\"Return the sum of the numbers.\"\"\"\n    pass\n",
         "tests": ["assert total([1, 2, 3]) == 6", "assert total([]) == 0", "assert total([-2, 2]) == 0"], "hint": "Start with 0 and add each number in a loop.", "solution": "def total(numbers):\n    result = 0\n    for n in numbers:\n        result += n\n    return result\n", "kind": "code", "choices": [], "answer": ""},
        {"id": "ex2", "title": "Count vowels", "task": "Write count_vowels(text) that counts a, e, i, o and u (upper or lower case).", "starter": "def count_vowels(text):\n    pass\n",
         "tests": ["assert count_vowels('Hello') == 2", "assert count_vowels('') == 0", "assert count_vowels('AEIOU xyz') == 5"], "hint": "Use text.lower() and check each character.", "solution": "def count_vowels(text):\n    return sum(1 for c in text.lower() if c in 'aeiou')\n", "kind": "code", "choices": [], "answer": ""},
        {"id": "ex3", "title": "Safe divide", "task": "Write safe_divide(a, b) that returns a / b, or None when b is 0.", "starter": "def safe_divide(a, b):\n    pass\n",
         "tests": ["assert safe_divide(6, 3) == 2", "assert safe_divide(1, 0) is None", "assert safe_divide(-4, 2) == -2"], "hint": "Check b before dividing.", "solution": "def safe_divide(a, b):\n    if b == 0:\n        return None\n    return a / b\n", "kind": "code", "choices": [], "answer": ""},
    ]
    content = {"explain": "A **function** is a named block of code that takes inputs and returns a result. You write it once and use it many times.\n\nIn Python you define one with `def`, give it parameters, and use `return` to send back the answer. Small functions with clear names make code easy to test and change.",
               "key_ideas": ["def creates a function", "parameters are the inputs", "return sends back the result", "test each function with a few inputs"],
               "example": "```python\ndef area(width, height):\n    return width * height\n\nprint(area(3, 4))  # 12\n```", "mistakes": ["Printing instead of returning", "Forgetting to handle empty input"], "next": ["Type hints", "Writing unit tests with pytest"]}
    def lesson(i, title, goal, done=False, with_content=False):
        return {"id": f"u1-l{i}", "title": title, "goal": goal, "minutes": 40, "practice": "code", "resources": [{"id": "", "title": "The Python Tutorial: defining functions", "url": "https://docs.python.org/3/tutorial/controlflow.html#defining-functions", "why": "Official documentation", "vetted": True}],
                "done": done, "content": content if with_content else None, "exercises": ex if with_content else None, "results": {"ex1": {"ok": True, "tried": True, "code": ex[0]["solution"]}} if with_content else {}}
    return {"python": {"version": 2, "by": "demo", "built": day(3) + "T10:00:00", "units": [
        {"id": "u1", "stage": 1, "title": "Foundations", "goal": "Write and test small Python programs.", "lessons": [lesson(1, "Variables and types", "Store and use values", done=True), lesson(2, "Functions", "Write functions with inputs and outputs", with_content=True), lesson(3, "Lists and loops", "Work through collections of data"), lesson(4, "Files and errors", "Read files and handle errors safely")],
         "prove_it": {"task": "Build a command-line to-do list app with add, list and delete.", "rubric": ["Add, list and delete work", "Code is on GitHub", "Has a short README"]}, "proof": None}]}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jobs", default=str(ROOT / "jobs" / "jobs.json"))
    args = ap.parse_args()
    m, p = master(), prefs()
    jdb = jobs(args.jobs)
    learning = {"targets": ["ai-engineer", "voice-ai"], "hours_per_week": 8, "levels": {"python": 2}, "progress": {}, "proofs": {}, "custom": [], "hidden": [], "dismissed": [], "countries": ["GB", "DE", "CA"], "reports": [],
                "log": [{"date": day(n), "hours": h, "what": w} for n, h, w in [(0, 1, "Functions lesson"), (1, 1.5, "Variables lesson"), (2, 0.5, "Read docs"), (4, 2, "Practice"), (6, 1, "Course plan")]]}
    memory = {"learning:python": [{"date": day(1), "did": "searched for resources", "worked": "official docs and university notes were kept", "didnt": "blog posts were dismissed", "next": "prefer official docs and practice sites", "facts": "6 public finds"}],
              "market": [{"date": day(2), "did": "wrote a market insight", "worked": "comparing kinds of job by share of postings", "didnt": "", "next": "add more company boards for voice AI", "facts": "12,000 postings read"}]}
    pack = {"app": "jobkit", "version": 1, "saved": day(0), "demo": True, "data": {
        "profile": {"data": m, "raw": dump_yaml(m)}, "prefs": {"data": p, "raw": dump_yaml(p)}, "learning": learning, "jobs": jdb, "apps": apps(jdb, m), "courses": course(), "memory": memory, "postings": postings(args.jobs), "snaps": snapshots(),
    "research_log": [{"at": day(0) + "T09:00:00", "deep": False, "fetched": 12000, "kept": 80, "boards": 82, "companies": 1500, "bySource": {"greenhouse": 5200, "lever": 2100, "ashby": 2600, "remotive": 900, "hn": 300}, "errors": []}],
        "ai": {"provider": "demo", "key": "", "model": "", "search": True, "max_tokens": 6000},
        "meta": {"last_backup": day(3) + "T12:00:00", "onboarding": {"done": True}, "ui": {}},
        "workflow": {"config": {"modes": {"search": "off", "shortlist": "wait", "draft": "auto", "reword": "auto", "build": "auto", "notes": "auto", "ready": "auto"}, "top": 3, "min_score": 50}}}}
    OUT.write_text(json.dumps(pack, ensure_ascii=False, separators=(",", ":")))
    print(f"wrote {OUT.relative_to(ROOT)}: {len(jdb['jobs'])} jobs, {len(pack['data']['apps'])} resumes, {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
