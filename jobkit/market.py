"""What employers ask for, measured from the postings the finder reads.

Each posting is sorted into a kind of job (catalog/roles.yaml). For every skill in the learning
catalog the program counts how many postings name it, and whether it appears under the
requirements, under "nice to have", or only in the job description. Totals are saved once a day
in market/YYYY-MM-DD.json in your data folder, so the app can show how demand changes. Only
totals and a few example links are saved, never the postings themselves.

The rules are plain pattern matching. They are right most of the time and wrong some of the time,
so the app always shows how many postings each number is based on.
"""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from datetime import date
from statistics import median

from . import filters
from .common import CATALOG, P, load_json, load_yaml, norm, phrase_regex, save_json, today

BUCKETS = {"other-eng": "Other engineering", "non-tech": "Other jobs"}
_ENG_WORD = re.compile(r"\b(engineer|engineers|engineering|developer|developers|scientist|programmer|architect|sre|devops)\b")

# Words that name a skill area rather than a specific tool. They count towards skills but are not
# listed as "technologies".
GENERIC = {
    "backend", "frontend", "front end", "cloud", "agents", "speech", "controls", "architecture", "statistics", "statistical",
    "networking", "concurrency", "optimization", "probability", "calculus", "mathematics", "apis", "embedded", "firmware",
    "classification", "regression", "segmentation", "benchmarks", "benchmarking", "experimentation", "stakeholder",
    "stakeholders", "communication skills", "problem solving", "algorithms", "data structures", "machine learning",
    "deep learning", "computer vision", "signal processing", "operating systems", "llm", "llms", "genai", "gen ai",
    "generative ai", "prompting", "containers", "containerization", "evaluations", "model evaluation", "cnn", "cnns",
}

_TOKEN = re.compile(r"\b(?:[A-Za-z]*[a-z][A-Z][A-Za-z0-9]*|[A-Z]{2,6}[0-9]{0,2}|[A-Z][a-z]{3,}[A-Za-z0-9]*|[A-Za-z]+[0-9]+[A-Za-z0-9]*)\b")
_STOP = {
    "ai", "ml", "it", "us", "usa", "uk", "eu", "hr", "ceo", "cto", "cfo", "coo", "cpo", "vp", "eeo", "pto", "ote", "esop",
    "llc", "inc", "ltd", "gdpr", "soc", "iso", "kpi", "kpis", "okr", "okrs", "b2b", "b2c", "saas", "api", "apis", "ui", "ux",
    "qa", "pm", "cv", "phd", "bs", "ms", "ba", "bsc", "msc", "mba", "btech", "mtech", "nyc", "sf", "la", "dc", "est", "pst",
    "cet", "ist", "gmt", "utc", "id", "ok", "faq", "pdf", "url", "ctc", "lpa", "inr", "usd", "eur", "gbp", "cad", "aud",
    "hq", "rsu", "rsus", "pdt", "edt", "emea", "apac", "latam", "amer", "dei", "ada", "eoe", "fte", "wfh", "tbd", "asap",
    "etc", "ie", "eg", "nb", "ps", "cx", "gtm", "smb", "ipo", "seo", "crm", "erp", "roi", "arr", "mrr", "yoe", "sde",
    "swe", "mts", "sre", "devops", "ii", "iii", "iv", "jr", "sr", "monday", "tuesday", "wednesday", "thursday", "friday",
    "january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december",
    "expertise", "mindset", "linkedin", "microsoft", "google", "robotics", "teamwork", "ownership", "proficiency",
}
_STOP |= {w for w in filters.INDIA_WORDS} | {"london", "berlin", "paris", "toronto", "singapore", "amsterdam", "dublin", "munich",
          "seattle", "boston", "austin", "chicago", "denver", "francisco", "york", "california", "texas", "washington", "europe",
          "america", "germany", "canada", "netherlands", "ireland", "australia", "japan", "remote", "hybrid", "onsite"}

# ---------------------------------------------------------------- catalog, cached

_cache = {}


def _cached(key, path, loader):
    stamp = path.stat().st_mtime if path.exists() else 0
    hit = _cache.get(key)
    if hit and hit[0] == stamp:
        return hit[1]
    value = loader()
    _cache[key] = (stamp, value)
    return value


def roles():
    return _cached("roles", CATALOG / "roles.yaml", lambda: load_yaml(CATALOG / "roles.yaml")["roles"])


def role_by_id():
    return {r["id"]: r for r in roles()}


def catalog_skills():
    return _cached("skills", CATALOG / "skills.yaml", lambda: load_yaml(CATALOG / "skills.yaml")["skills"])


def _role_patterns():
    return _cached("role_rx", CATALOG / "roles.yaml", lambda: [(r["id"], phrase_regex(r["match"])) for r in roles()])


def classify(title):
    """The kind of job a title names: a role id, 'other-eng' or 'non-tech'."""
    text = filters._title_for_rules(title)
    for role_id, pattern in _role_patterns():
        if pattern.search(text):
            return role_id
    return "other-eng" if _ENG_WORD.search(text) else "non-tech"


def is_tech_title(title):
    return classify(title) != "non-tech"


class Matcher:
    """Finds catalog skills in posting text, by the words listed under `detect` in skills.yaml."""

    def __init__(self):
        self.alias_skill = {}
        for skill in catalog_skills():
            for alias in skill.get("detect") or []:
                self.alias_skill.setdefault(norm(alias), skill["id"])
        self.pattern = phrase_regex(self.alias_skill)

    def find(self, text_norm):
        return {m.group(0) for m in self.pattern.finditer(text_norm)}


_matcher = None


def matcher():
    global _matcher
    if _matcher is None or _matcher_stamp() != getattr(_matcher, "stamp", None):
        _matcher = Matcher()
        _matcher.stamp = _matcher_stamp()
    return _matcher


def _matcher_stamp():
    path = CATALOG / "skills.yaml"
    return path.stat().st_mtime if path.exists() else 0


# ---------------------------------------------------------------- reading one posting

_Q = "['’]"
_HEAD_PREF = re.compile(rf"\b(nice[- ]to[- ]haves?|good[- ]to[- ]haves?|bonus|preferred|pluses|a plus|extra credit|would be (?:great|nice)|great if|even better|ideally|desired|optional|stand out|set you apart)\b", re.I)
_HEAD_SKIP = re.compile(rf"\b(about (?:us|the company|the team|[a-z]+ inc)|benefits|perks|why (?:join|us|work)|what we offer|we offer|compensation|salary|equal (?:employment )?opportunity|our values|diversity|how to apply|privacy|life at)\b", re.I)
_HEAD_TASK = re.compile(rf"\b(what you{_Q}?(?:ll| will) do|responsibilit|the role|your role|day[- ]to[- ]day|in this role|you will|what you{_Q}?ll be doing|your impact|the job|key duties|duties)\b", re.I)
_HEAD_REQ = re.compile(rf"\b(requirements?|qualifications?|what (?:we{_Q}?re|we are|you{_Q}?ll|you) (?:looking for|need|bring|have)|must[- ]haves?|you (?:should )?have|who you are|about you|what you bring|skills|experience|minimum|basic|required|ideal candidate|we{_Q}?re looking for|we are looking for|you are|you have)\b", re.I)
_INLINE_PREF = re.compile(r"\b(nice to have|good to have|is a plus|a plus|bonus|preferred|ideally|not required|optional|is an advantage)\b", re.I)
_RANK = {"req": 3, "pref": 2, "task": 1, "intro": 1, "skip": 0}


def posting_skills(text, found_by=None, lines=None):
    """Return ({skill: 'req'|'pref'|'any'}, aliases found) for one posting.

    If `lines` is a list, the text of every requirement and nice-to-have line is added to it."""
    found_by = found_by or matcher()
    kind, best, aliases = "intro", {}, set()
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        is_item = line.startswith("- ")
        body = line[2:] if is_item else line
        if not is_item and len(body) <= 80:
            head = body.rstrip(":")
            if _HEAD_PREF.search(head):
                kind = "pref"
            elif _HEAD_SKIP.search(head):
                kind = "skip"
            elif _HEAD_TASK.search(head):
                kind = "task"
            elif _HEAD_REQ.search(head):
                kind = "req"
        line_kind = "pref" if kind in ("req", "task", "intro") and _INLINE_PREF.search(body) else kind
        if lines is not None and line_kind in ("req", "pref"):
            lines.append(body)
        found = found_by.find(norm(body))
        if not found:
            continue
        aliases |= found
        rank = _RANK[line_kind]
        for alias in found:
            skill = found_by.alias_skill[alias]
            if rank > best.get(skill, -1):
                best[skill] = rank
    kinds = {skill: ("req" if rank == 3 else "pref" if rank == 2 else "any") for skill, rank in best.items()}
    return kinds, aliases


def need_from_live(stats):
    """Turn live percentages into required / preferred / mentioned."""
    if not stats:
        return None
    req, pref, anywhere = stats.get("req_pct", 0), stats.get("pref_pct", 0), stats.get("any_pct", 0)
    if req >= 25 or anywhere >= 50:
        return "required"
    if pref >= 8 or anywhere >= 15:
        return "preferred"
    return "mentioned" if anywhere >= 5 else None


# ---------------------------------------------------------------- recording a snapshot


def _english():
    from .resume import _english as words

    return words()


def record(jobs, prefs, log=print, label="search"):
    """Count skills per kind of job across all fetched postings and save today's snapshot."""
    found_by = matcher()
    alias_words = {word for alias in found_by.alias_skill for word in alias.split()}
    from .resume import _is_ordinary_word as _ordinary
    seen, agg, companies, sources = set(), {}, set(), Counter()
    emerging = {}
    for job in jobs:
        key = (norm(job.get("company")), norm(job.get("title")))
        if key in seen:
            continue  # the same job from two sources counts once
        seen.add(key)
        sources[job.get("source", "?")] += 1
        companies.add(key[0])
        role = classify(job.get("title", ""))
        r = agg.setdefault(role, {"count": 0, "places": Counter(), "companies": Counter(), "skills": defaultdict(Counter),
                                  "tech": Counter(), "years": Counter(), "entry": 0, "pay": [], "examples": []})
        r["count"] += 1
        place, _ = filters.read_place(job)
        r["places"][place] += 1
        r["companies"][job.get("company", "")] += 1
        if role in BUCKETS:
            continue
        description = job.get("description") or ""
        text = f"{job.get('title', '')}\n{description}"
        asked_lines = []
        kinds, aliases = posting_skills(text, found_by, asked_lines)
        for skill, kind in kinds.items():
            r["skills"][skill][kind] += 1
        for alias in aliases:
            r["tech"][alias] += 1
        low, _high, _words = filters.required_years(text)
        r["years"]["?" if low is None else str(min(low, 10))] += 1
        level = (job.get("level") or "").lower()
        if (low is not None and low <= 1) or any(w in level for w in ("entry", "junior", "graduate", "intern")):
            r["entry"] += 1
        pay_min, pay_max, _label = filters.read_pay(job, prefs)
        if pay_min:
            r["pay"].append([pay_min, pay_max, place])
        r["examples"].append({"title": job.get("title", "")[:120], "company": job.get("company", ""), "url": job.get("url", ""),
                              "place": (job.get("location") or "")[:60], "posted": job.get("posted", ""), "years": low})
        company_words = set(key[0].split())
        for token in set(_TOKEN.findall("\n".join(asked_lines))):
            low_token = token.lower()
            if (low_token in _STOP or low_token in alias_words or low_token in company_words
                    or (len(low_token) < 3 and not any(ch.isdigit() for ch in low_token)) or _ordinary(token)):
                continue
            entry = emerging.setdefault(low_token, {"term": token, "postings": 0, "companies": set()})
            entry["postings"] += 1
            if len(entry["companies"]) < 6:
                entry["companies"].add(key[0])

    roles_out = {}
    for role_id, r in agg.items():
        examples = sorted(r["examples"], key=lambda e: e.get("posted") or "", reverse=True)[:12]
        roles_out[role_id] = {
            "count": r["count"], "places": dict(r["places"]), "companies": dict(r["companies"].most_common(15)),
            "skills": {s: dict(k) for s, k in r["skills"].items()}, "tech": dict(r["tech"].most_common(60)),
            "years": dict(r["years"]), "entry": r["entry"], "pay": r["pay"][:400], "examples": examples,
        }
    terms = [{"term": e["term"], "postings": e["postings"], "companies": len(e["companies"])}
             for e in emerging.values() if len(e["companies"]) >= 4 and e["postings"] >= 6]
    terms.sort(key=lambda e: (-e["companies"], -e["postings"]))
    snapshot = {"date": today(), "label": label, "postings": len(seen), "companies": len(companies),
                "sources": dict(sources), "roles": roles_out, "emerging": terms[:60]}
    path = P.market / f"{today()}.json"
    existing = load_json(path)
    if existing and existing.get("postings", 0) * 0.8 > snapshot["postings"]:
        log(f"Kept today's larger market snapshot ({existing['postings']} postings) instead of this smaller one.")
        return existing
    save_json(path, snapshot)
    tech = sum(v["count"] for k, v in roles_out.items() if k not in BUCKETS)
    log(f"Market numbers saved: {len(seen)} postings, {tech} in the job kinds the app tracks.")
    return snapshot


# ---------------------------------------------------------------- reading snapshots


def snapshot_dates():
    if not P.market.exists():
        return []
    return sorted(p.stem for p in P.market.glob("????-??-??.json"))


def load_snapshot(day):
    return load_json(P.market / f"{day}.json")


def latest():
    dates = snapshot_dates()
    return load_snapshot(dates[-1]) if dates else None


def earlier(snapshot, min_days=6):
    """The newest snapshot at least `min_days` older than this one, for trends."""
    if not snapshot:
        return None
    ref = date.fromisoformat(snapshot["date"])
    older = [d for d in snapshot_dates() if (ref - date.fromisoformat(d)).days >= min_days]
    return load_snapshot(older[-1]) if older else None


def _tech_total(snapshot):
    return sum(v["count"] for k, v in snapshot["roles"].items() if k not in BUCKETS) or 1


def _pct(part, whole):
    return round(100 * part / whole, 1) if whole else 0.0


def _median(values):
    return round(median(values), 1) if values else None


def skill_stats(role_snapshot):
    """{skill: {req_pct, pref_pct, any_pct, postings}} for one role in a snapshot."""
    count = role_snapshot.get("count", 0)
    out = {}
    for skill, kinds in (role_snapshot.get("skills") or {}).items():
        req, pref, other = kinds.get("req", 0), kinds.get("pref", 0), kinds.get("any", 0)
        out[skill] = {"req_pct": _pct(req, count), "pref_pct": _pct(pref, count), "any_pct": _pct(req + pref + other, count),
                      "postings": req + pref + other}
    return out


def _pay_summary(pay, place=None):
    rows = [p for p in pay if place is None or p[2] == place]
    if len(rows) < 5:  # a median of one to four postings would mislead
        return {"median_lpa": None, "n": len(rows), "low": None, "high": None}
    mids = [(p[0] + p[1]) / 2 for p in rows]
    return {"median_lpa": _median(mids), "n": len(rows), "low": _median([p[0] for p in rows]), "high": _median([p[1] for p in rows])}


def _years_median(years):
    values = []
    for k, n in years.items():
        if k != "?":
            values += [int(k)] * n
    return _median(values)


def demand():
    """All job kinds ranked by how many postings ask for them, with trends when there is history."""
    snap = latest()
    if not snap:
        return {"available": False}
    prev = earlier(snap)
    total = _tech_total(snap)
    prev_total = _tech_total(prev) if prev else None
    names = {s["id"]: s["name"] for s in catalog_skills()}
    rows = []
    for role in roles():
        r = snap["roles"].get(role["id"]) or {"count": 0, "places": {}, "skills": {}, "years": {}, "pay": [], "entry": 0}
        share = _pct(r["count"], total)
        trend = None
        if prev:
            old = (prev["roles"].get(role["id"]) or {}).get("count", 0)
            trend = round(share - _pct(old, prev_total), 1)
        stats = skill_stats(r)
        top = sorted(stats.items(), key=lambda kv: -kv[1]["any_pct"])[:6]
        rows.append({
            "id": role["id"], "name": role["name"], "group": role.get("group", ""), "count": r["count"], "share": share,
            "trend": trend, "india": r["places"].get("india", 0), "remote": r["places"].get("remote", 0),
            "entry_pct": _pct(r.get("entry", 0), r["count"]), "years_median": _years_median(r.get("years", {})),
            "pay_india": _pay_summary(r.get("pay", []), "india"), "pay_all": _pay_summary(r.get("pay", [])),
            "top_skills": [{"id": s, "name": names.get(s, s), "pct": v["any_pct"]} for s, v in top],
        })
    rows.sort(key=lambda row: -row["count"])
    buckets = {k: (snap["roles"].get(k) or {}).get("count", 0) for k in BUCKETS}
    return {"available": True, "date": snap["date"], "label": snap.get("label"), "postings": snap["postings"],
            "companies": snap["companies"], "sources": snap.get("sources", {}), "tech_postings": total, "buckets": buckets,
            "roles": rows, "emerging": snap.get("emerging", [])[:40], "previous": prev["date"] if prev else None,
            "history": len(snapshot_dates())}


def role_detail(role_id):
    role = role_by_id().get(role_id)
    if not role:
        return None
    snap = latest() or {"roles": {}, "date": None}
    r = snap["roles"].get(role_id) or {"count": 0, "places": {}, "skills": {}, "tech": {}, "years": {}, "pay": [], "companies": {}, "examples": [], "entry": 0}
    stats = skill_stats(r)
    names = {s["id"]: s["name"] for s in catalog_skills()}
    tech = [{"term": t, "pct": _pct(n, r["count"])} for t, n in sorted((r.get("tech") or {}).items(), key=lambda kv: -kv[1])
            if t not in GENERIC and r["count"]][:30]
    trend = []
    for day in snapshot_dates()[-30:]:
        s = load_snapshot(day)
        if s:
            trend.append({"date": day, "share": _pct((s["roles"].get(role_id) or {}).get("count", 0), _tech_total(s)),
                          "count": (s["roles"].get(role_id) or {}).get("count", 0)})
    return {
        "role": role, "date": snap.get("date"), "count": r["count"], "share": _pct(r["count"], _tech_total(snap)) if snap.get("roles") else 0,
        "places": r.get("places", {}), "entry_pct": _pct(r.get("entry", 0), r["count"]), "years": r.get("years", {}),
        "years_median": _years_median(r.get("years", {})), "pay_india": _pay_summary(r.get("pay", []), "india"),
        "pay_all": _pay_summary(r.get("pay", [])), "skills": {s: {**v, "name": names.get(s, s)} for s, v in stats.items()},
        "tech": tech, "companies": r.get("companies", {}), "examples": r.get("examples", [])[:10], "trend": trend,
    }


def skill_demand(skill_id):
    """How often each kind of job names one skill, in the latest snapshot."""
    snap = latest()
    if not snap:
        return []
    rows = []
    for role in roles():
        r = snap["roles"].get(role["id"])
        if not r or not r.get("count"):
            continue
        st = skill_stats(r).get(skill_id)
        if st and st["any_pct"] >= 3:
            rows.append({"role": role["id"], "name": role["name"], "count": r["count"], **st})
    return sorted(rows, key=lambda row: -row["any_pct"])
