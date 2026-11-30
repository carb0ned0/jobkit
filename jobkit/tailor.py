"""A first draft of a tailored resume, and an honest fit check, made without AI.

The draft only chooses and orders lines from the master CV. It never writes new claims, and the
resume builder's fact check still runs on it. Rewording lines for a job is left to you.
"""
from __future__ import annotations

import re
from collections import Counter

from . import learn, market, resume
from .common import P, load_yaml, norm

SUMMARY_FOR = {"voice-ai": "voice", "robotics-software": "robotics", "embedded-firmware": "robotics", "computer-vision": "robotics"}
COURSES_FOR = {"robotics-software", "embedded-firmware", "computer-vision", "voice-ai", "research-engineer"}
_WORD = re.compile(r"[a-z][a-z0-9+#]{2,}")
_STOP = set(
    "the and for with you our are will your have this that from who work team about able more into than what when where which "
    "while their they them using use build building strong experience years year skills ability across within including such "
    "other also must should would could help make new all can way well want looking role company join".split()
)


def _stems(text):
    return {resume._stem(w) for w in _WORD.findall(str(text).lower()) if w not in _STOP}


def _as_written(alias, text):
    """A skill word the way the posting writes it ('pytorch' -> 'PyTorch')."""
    pattern = r"(?<![A-Za-z0-9])" + r"[\W_]+".join(re.escape(part) for part in alias.split()) + r"(?![A-Za-z0-9])"
    match = re.search(pattern, text, re.I)
    return match.group(0) if match else alias


def requirements(job):
    """Skills a posting names, split by where they appear."""
    text = f"{job.get('title', '')}\n{job.get('description') or ''}"
    kinds, aliases = market.posting_skills(text)
    index = learn.skill_index()
    names = {s: index[s]["name"] for s in kinds if s in index}
    return {"required": [s for s, k in kinds.items() if k == "req"], "preferred": [s for s, k in kinds.items() if k == "pref"],
            "mentioned": [s for s, k in kinds.items() if k == "any"], "aliases": sorted(aliases), "names": names}


def fit(job, levels=None):
    """How well your skills cover what a posting asks for. "have" means at least the Foundations stage is done."""
    req = requirements(job)
    levels = levels if levels is not None else learn.my_levels()

    def row(skill):
        level = levels.get(skill, 0)
        return {"id": skill, "name": req["names"].get(skill, skill), "level": level, "have": level >= 2}

    required = [row(s) for s in req["required"]]
    preferred = [row(s) for s in req["preferred"]]
    mentioned = [row(s) for s in req["mentioned"]]
    basis = required or mentioned  # with no clear headings, every skill named counts as asked for
    total = 2 * len(basis) + len(preferred)
    got = 2 * sum(r["have"] for r in basis) + sum(r["have"] for r in preferred)
    return {"score": round(100 * got / total) if total else None, "required": required, "preferred": preferred,
            "mentioned": mentioned if required else [], "basis": "requirements section" if required else "whole posting",
            "aliases": req["aliases"]}


def draft(record, master_data=None):
    """Choose and order master CV lines for one job. Returns a tailored.yaml structure."""
    master_data = master_data or load_yaml(P.master_cv)
    job_text = f"{record.get('title', '')}\n{record.get('description') or ''}"
    req = requirements(record)
    alias_skill = market.matcher().alias_skill
    by_skill = {}
    for alias in req["aliases"]:
        by_skill.setdefault(alias_skill.get(alias), set()).add(alias)
    asked = req["required"] or req["mentioned"]
    strong = {a for s in asked for a in by_skill.get(s, ())}
    weak = {a for s in req["preferred"] for a in by_skill.get(s, ())}
    counts = Counter(resume._stem(w) for w in _WORD.findall(job_text.lower()) if w not in _STOP)
    job_stems = {w for w, n in counts.items() if n >= 2}

    def score(text, tags=()):
        padded = f" {norm(text)} "
        points = 3 * sum(1 for a in strong if f" {a} " in padded) + 2 * sum(1 for a in weak if f" {a} " in padded)
        points += min(6.0, 0.5 * len(_stems(f"{text} {' '.join(tags)}") & job_stems))
        points += 4 if "built" in tags else 0
        points += 2 if "results" in tags else 0
        return points

    experience = []
    for position, entry in enumerate(master_data.get("experience") or []):
        ready = [b for b in entry.get("bullets") or [] if b.get("confidence", "ready") == "ready"]
        ranked = sorted(ready, key=lambda b: -score(f"{b.get('label', '')} {b.get('text', '')}", b.get("tags") or []))
        keep = ranked[: 8 if position == 0 else 2]
        if keep:
            experience.append({"id": entry["id"], "bullets": [b["id"] for b in keep]})

    projects = [p for p in master_data.get("projects") or [] if p.get("confidence", "ready") == "ready"]
    projects.sort(key=lambda p: -score(f"{p.get('name', '')} {p.get('tagline', '')} {p.get('text', '')} {p.get('tech', '')}", p.get("tags") or []))

    job_norm = f" {norm(job_text)} "
    groups = {}
    for s in master_data.get("skills") or []:
        names = [s["name"], *(s.get("aliases") or [])]
        named = any(norm(n) and f" {norm(n)} " in job_norm for n in names)
        level = s.get("level", "used")
        if level == "course" and not named:
            continue  # a course-only skill goes on the resume only when the job asks for it
        groups.setdefault(s.get("group") or "Other", []).append((named, level == "used", s["name"]))
    skill_groups = []
    for group, items in groups.items():
        items.sort(key=lambda x: (not x[0], not x[1]))
        skill_groups.append((sum(1 for x in items if x[0]), group, [x[2] for x in items][:8]))
    skill_groups.sort(key=lambda x: -x[0])

    certificates = sorted(master_data.get("certifications") or [], key=lambda c: -len(_stems(c.get("name", "")) & _stems(job_text)))
    role = market.classify(record.get("title", ""))
    summaries = master_data.get("summaries") or {}
    summary = summaries.get(SUMMARY_FOR.get(role, "ai")) or next(iter(summaries.values()), "")
    keywords = []
    for alias in sorted(strong, key=lambda a: -len(a)) + sorted(weak, key=lambda a: -len(a)):
        word = _as_written(alias, job_text)
        if alias not in market.GENERIC and word.lower() not in {k.lower() for k in keywords}:
            keywords.append(word)
    return {
        "job": {"number": record["number"], "company": record.get("company", ""), "title": record.get("title", ""),
                "url": record.get("url", ""), "keywords": keywords[:15]},
        "summary": str(summary).strip(),
        "sections": list(resume.SECTIONS),
        "experience": experience,
        "projects": [p["id"] for p in projects[:2]],
        "skills": [{"group": g, "items": items} for _, g, items in skill_groups[:6]],
        "education": {"show_courses": role in COURSES_FOR},
        "publications": [p["id"] for p in master_data.get("publications") or []],
        "certifications": [c["id"] for c in certificates[:3]],
    }


def notes(record, tailored, master_data=None):
    """A notes.md skeleton: fit, gaps, likely questions and form answers, from facts only."""
    master_data = master_data or load_yaml(P.master_cv)
    f = fit(record)
    chosen_ids = {b if isinstance(b, str) else b.get("id") for e in tailored.get("experience") or [] for b in e.get("bullets") or []}
    chosen = [b for e in master_data.get("experience") or [] for b in e.get("bullets") or [] if b.get("id") in chosen_ids]
    detect = {s["id"]: [norm(a) for a in s.get("detect") or []] for s in market.catalog_skills()}
    lines = [f"# {record.get('title', '')} at {record.get('company', '')} (job {record['number']})", "",
             f"Apply here: {record.get('url', '')}", "",
             f"**Fit: {f['score']}%** of the skills this posting asks for (based on its {f['basis']}).", "",
             "## Fit", "", "| The posting asks for | Your evidence |", "|---|---|"]
    gaps = []
    for row in f["required"] + f["preferred"] + f["mentioned"]:
        evidence = next((b.get("label") or b["text"][:60] for b in chosen
                         if any(f" {a} " in f" {norm(b.get('label', '') + ' ' + b['text'])} " for a in detect.get(row["id"], []))), None)
        if evidence:
            lines.append(f"| {row['name']} | {evidence} |")
        elif row["have"]:
            lines.append(f"| {row['name']} | In your skills list. Be ready with an example. |")
        else:
            lines.append(f"| {row['name']} | **Gap** |")
            gaps.append(row["name"])
    lines += ["", "## Gaps (say these plainly if asked)", ""]
    lines += [f"- {g}: you have not used this yet. Say what you would do to learn it fast." for g in gaps] or ["- None found in the skills list. Check the posting yourself."]
    if record.get("years_min"):
        lines.append(f"- The posting asks for {record.get('years_label')}. Point to what you built, not the years.")
    lines += ["", "## Be ready for", ""]
    questions = [b["prepare"] for b in chosen if b.get("prepare")][:6]
    lines += [f"- {q}" for q in questions] or ["- Walk through your strongest project for two minutes."]
    lines += ["", "## Form answers", ""]
    answers = master_data.get("answers") or []
    lines += [f"- **{a.get('question')}** {a.get('answer')}" for a in answers if a.get("question")] or ["- Add your standard answers on the Profile page (Form answers)."]
    lines += ["", "## Do not claim", "", "- Anything not in your resume for this job. Every line must be explainable without notes.", ""]
    return "\n".join(lines)
