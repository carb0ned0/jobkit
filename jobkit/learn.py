"""Learning paths: what to learn for the jobs you want, in what order, with the best resources.

Levels count finished stages: 0 = not started, 1 = finished "Start from zero", 2 = finished
"Foundations", 3 = finished "Build things", 4 = finished "Job-ready", 5 = finished "Advanced".
A skill a job requires should reach 4; a skill it prefers should reach 3.
"""
from __future__ import annotations

import copy
import hashlib
from datetime import date, timedelta

from . import market, taxonomy, trust
from .common import CATALOG, P, JobKitError, dump_yaml, load_yaml, norm, save_text

STAGES = ["Start from zero", "Foundations", "Build things", "Job-ready", "Advanced"]
TARGET_DONE = {"required": 4, "preferred": 3}
CV_DONE = {"used": 3, "ai-built": 2, "course": 2}
HEADER = ("# Your learning data: target jobs, your level in each skill, progress, ratings and resources you added.\n"
          "# The app writes this file. You can edit it by hand too; keep the same keys.")
DEFAULTS = {"targets": [], "hours_per_week": 10, "levels": {}, "progress": {}, "proofs": {}, "custom": [], "hidden": [],
            "dismissed": [], "countries": ["GB", "DE", "CA"], "reports": []}
KINDS = ["course", "book", "docs", "video", "practice", "article", "project", "paper", "tool"]
COSTS = ["free", "free-audit", "freemium", "paid"]


def rid(url):
    return hashlib.sha1(trust.clean_url(url).encode("utf-8")).hexdigest()[:10]


# ---------------------------------------------------------------- catalog and your data


def catalog():
    skills = copy.deepcopy(market.catalog_skills())
    for skill in skills:
        for stage in skill.get("levels") or []:
            n = stage["level"]
            stage["name"] = STAGES[n] if n < len(STAGES) else f"Stage {n}"
            for r in stage.get("resources") or []:
                r.update(id=rid(r["url"]), skill=skill["id"], level=n, source="catalog")
    return skills


def skill_index():
    return {s["id"]: s for s in catalog()}


def user():
    data = load_yaml(P.learning, default={}) or {}
    out = {key: (data[key] if data.get(key) is not None else copy.deepcopy(value)) for key, value in DEFAULTS.items()}
    if not out["targets"]:
        out["targets"] = ["ai-engineer"]
    return out


def save_user(data):
    save_text(P.learning, dump_yaml({k: data.get(k, copy.deepcopy(v)) for k, v in DEFAULTS.items()}, header=HEADER))


def max_done(skill):
    return max(stage["level"] for stage in skill["levels"]) + 1


def cv_levels():
    """Your level in each catalog skill, read from the skills list in your master CV (exact names only)."""
    master = load_yaml(P.master_cv, default={}) or {}
    mine = []
    for s in master.get("skills") or []:
        names = {norm(n) for n in [s.get("name", ""), *(s.get("aliases") or [])] if n}
        mine.append((names, CV_DONE.get(s.get("level", "used"), 2)))
    levels = {}
    for skill in market.catalog_skills():
        names = {norm(skill["name"])} | {norm(a) for a in skill.get("detect") or []}
        best = max((level for keys, level in mine if keys & names), default=0)
        if best:
            levels[skill["id"]] = best
    return levels


def my_levels(u=None):
    levels = cv_levels()
    for skill, value in ((u or user()).get("levels") or {}).items():
        levels[skill] = int(value)  # what you set yourself wins
    return levels


# ---------------------------------------------------------------- what a job needs


def role_needs(role_id):
    """Skills a kind of job needs: the hand-made list, raised by what live postings ask for."""
    role = market.role_by_id().get(role_id)
    if not role:
        return {}
    detail = market.role_detail(role_id) or {}
    enough = detail.get("count", 0) >= 15  # with fewer postings the percentages mean little
    needs = {s: {"need": "required", "curated": "required"} for s in role.get("required") or []}
    for s in role.get("preferred") or []:
        needs.setdefault(s, {"need": "preferred", "curated": "preferred"})
    for s, stats in (detail.get("skills") or {}).items():
        entry = needs.setdefault(s, {"need": None, "curated": None})
        live = market.need_from_live(stats) if enough else None
        entry.update(live=live, req_pct=stats["req_pct"], pref_pct=stats["pref_pct"], any_pct=stats["any_pct"])
        if live == "required":
            entry["need"] = "required"
        elif live == "preferred" and not entry["need"]:
            entry["need"] = "preferred"
    return {s: e for s, e in needs.items() if e["need"]}


def readiness(role_id, levels=None, index=None):
    """How ready you are for a kind of job, 0 to 100, weighting required skills double."""
    levels, index = levels if levels is not None else my_levels(), index or skill_index()
    total = got = 0.0
    for s, e in role_needs(role_id).items():
        if s not in index:
            continue
        target = min(TARGET_DONE[e["need"]], max_done(index[s]))
        weight = 2 if e["need"] == "required" else 1
        total += weight
        got += weight * min(levels.get(s, 0), target) / target
    return round(100 * got / total) if total else 0


# ---------------------------------------------------------------- resources


def _annotate(items, u, health, github):
    out = []
    for r in items:
        r = dict(r)
        r.setdefault("id", rid(r["url"]))
        if r["id"] in u["hidden"]:
            continue
        progress = (u["progress"] or {}).get(r["id"]) or {}
        h = health.get(r["url"])
        g = github.get(trust.repo_of(r["url"]) or "")
        g = g if g and not g.get("missing") else None
        r.update(progress=progress.get("status"), rating=progress.get("rating"), note=progress.get("note"), health=h, github=g)
        r["score"] = trust.score(r, h, g, progress.get("rating"))
        out.append(r)
    return sorted(out, key=lambda r: -r["score"])


def stage_resources(skill, stage, u=None, health=None, github=None):
    u = u or user()
    items = [r for lv in skill["levels"] if lv["level"] == stage for r in lv.get("resources") or []]
    items += [dict(c, source="yours") for c in u["custom"] if c.get("skill") == skill["id"] and int(c.get("level", 0)) == stage]
    return _annotate(items, u, health if health is not None else trust.link_health(), github if github is not None else trust.github_cache())


def all_urls(u=None):
    u = u or user()
    urls = [r["url"] for s in catalog() for lv in s["levels"] for r in lv.get("resources") or []]
    return urls + [c["url"] for c in u["custom"] if c.get("url")]


def _slim(r):
    return {k: r.get(k) for k in ("id", "title", "url", "by", "kind", "cost", "trust", "hours", "progress", "health", "source")}


# ---------------------------------------------------------------- the plan


def plan(u=None):
    u = u or user()
    index, roles = skill_index(), market.role_by_id()
    levels = my_levels(u)
    per_week = max(1.0, float(u.get("hours_per_week") or 10))
    health, github = trust.link_health(), trust.github_cache()
    wanted = {}
    for role_id in u["targets"]:
        if role_id not in roles:
            continue
        for s, e in role_needs(role_id).items():
            if s not in index:
                continue
            target = min(TARGET_DONE[e["need"]], max_done(index[s]))
            weight = (2.0 if e["need"] == "required" else 1.0) * (1 + (e.get("any_pct") or 40) / 100)
            w = wanted.setdefault(s, {"target": 0, "priority": 0.0, "roles": [], "need": e["need"], "for": []})
            w["target"], w["priority"] = max(w["target"], target), max(w["priority"], weight)
            if role_id not in w["roles"]:
                w["roles"].append(role_id)
            if e["need"] == "required":
                w["need"] = "required"
    stack = list(wanted)
    while stack:  # learn what a skill builds on first: finish "Build things" in each prerequisite
        s = stack.pop()
        for pre in index[s].get("needs") or []:
            if pre not in index:
                continue
            target = min(3, max_done(index[pre]))
            w = wanted.get(pre)
            if not w:
                wanted[pre] = {"target": target, "priority": wanted[s]["priority"] + 0.05, "roles": [], "need": "foundation", "for": [s]}
                stack.append(pre)
            else:
                w["target"] = max(w["target"], target)
                w["priority"] = max(w["priority"], wanted[s]["priority"] + 0.05)
                if s not in w["for"]:
                    w["for"].append(s)
    remaining = {s for s, w in wanted.items() if levels.get(s, 0) < w["target"]}
    order = []
    while remaining:
        ready = [s for s in remaining if not any(p in remaining for p in index[s].get("needs") or [])] or list(remaining)
        pick = max(ready, key=lambda k: wanted[k]["priority"])
        order.append(pick)
        remaining.discard(pick)
    steps, week, start = [], 0.0, date.today()
    for s in order:
        skill, w, done = index[s], wanted[s], levels.get(s, 0)
        for stage in sorted(skill["levels"], key=lambda lv: lv["level"]):
            if stage["level"] < done or stage["level"] >= w["target"]:
                continue
            hours = float(stage.get("hours") or 10)
            begin, week = week, week + hours / per_week
            steps.append({
                "skill": s, "name": skill["name"], "area": skill["area"], "stage": stage["level"], "stage_name": stage["name"],
                "goal": stage["goal"], "proof": stage.get("proof"), "hours": hours, "need": w["need"],
                "roles": [roles[r]["name"] for r in w["roles"]], "for": [index[f]["name"] for f in w["for"] if f in index],
                "start": (start + timedelta(weeks=begin)).isoformat(), "end": (start + timedelta(weeks=week)).isoformat(),
                "resources": [_slim(r) for r in stage_resources(skill, stage["level"], u, health, github)[:2]],
            })
    ready = [{"skill": s, "name": index[s]["name"], "level": levels.get(s, 0), "target": w["target"]}
             for s, w in wanted.items() if levels.get(s, 0) >= w["target"]]
    return {
        "targets": [{"id": r, "name": roles[r]["name"], "readiness": readiness(r, levels, index)} for r in u["targets"] if r in roles],
        "hours_per_week": per_week, "steps": steps, "weeks": round(week, 1), "total_hours": round(sum(s["hours"] for s in steps)),
        "finish": (start + timedelta(weeks=week)).isoformat() if steps else None, "ready": ready,
    }


# ---------------------------------------------------------------- pages


def skills_overview():
    u = user()
    levels, index = my_levels(u), skill_index()
    need, demand = {}, {}
    for role_id in u["targets"]:
        for s, e in role_needs(role_id).items():
            if need.get(s) != "required":
                need[s] = e["need"]
            demand[s] = max(demand.get(s, 0), e.get("any_pct") or 0)
    rows = []
    for s in index.values():
        ids = [r["id"] for lv in s["levels"] for r in lv.get("resources") or []]
        done = sum(1 for i in ids if ((u["progress"] or {}).get(i) or {}).get("status") == "done")
        rows.append({"id": s["id"], "name": s["name"], "area": s["area"], "why": s["why"], "level": levels.get(s["id"], 0),
                     "max": max_done(s), "need": need.get(s["id"]), "demand": demand.get(s["id"]), "done": done, "total": len(ids)})
    return {"skills": rows, "targets": u["targets"]}


def skill_page(skill_id):
    index = skill_index()
    skill = index.get(skill_id)
    if not skill:
        raise JobKitError("There is no skill with that name in the catalog.")
    u = user()
    levels, health, github = my_levels(u), trust.link_health(), trust.github_cache()
    dismissed = {trust.clean_url(x) for x in u["dismissed"]}
    proofs = (u["proofs"] or {}).get(skill_id) or {}
    stages = [{
        "level": lv["level"], "name": lv["name"], "goal": lv.get("goal"), "topics": lv.get("topics") or [], "proof": lv.get("proof"),
        "hours": lv.get("hours"), "proof_state": proofs.get(str(lv["level"])) or proofs.get(lv["level"]),
        "resources": stage_resources(skill, lv["level"], u, health, github),
    } for lv in sorted(skill["levels"], key=lambda lv: lv["level"])]
    found = trust.discover_cache(skill_id) or {}
    items = [i for i in found.get("items") or [] if trust.clean_url(i["url"]) not in dismissed]
    return {
        "skill": {k: skill.get(k) for k in ("id", "name", "area", "why", "detect")}, "level": levels.get(skill_id, 0),
        "cv_level": cv_levels().get(skill_id, 0), "max": max_done(skill), "stages": stages,
        "frontier": [i for i in items if i["source"] == "OpenAlex"][:6], "candidates": [i for i in items if i["source"] != "OpenAlex"][:16],
        "discovered": found.get("when"), "discover_errors": found.get("errors") or [], "demand": market.skill_demand(skill_id),
        "needs": [{"id": p, "name": index[p]["name"], "level": levels.get(p, 0)} for p in skill.get("needs") or [] if p in index],
        "unlocks": [{"id": s["id"], "name": s["name"]} for s in index.values() if skill_id in (s.get("needs") or [])],
        "kinds": KINDS, "costs": COSTS,
    }


def library():
    u = user()
    health, github = trust.link_health(), trust.github_cache()
    rows = []
    for skill in catalog():
        for lv in skill["levels"]:
            for r in stage_resources(skill, lv["level"], u, health, github):
                rows.append({**_slim(r), "skill": skill["id"], "skill_name": skill["name"], "stage": lv["level"], "stage_name": lv["name"],
                             "score": r["score"], "rating": r.get("rating"), "github": r.get("github")})
    counts = {}
    for row in rows:
        status = (row.get("health") or {}).get("status", "unchecked")
        counts[status] = counts.get(status, 0) + 1
    return {"resources": rows, "health": counts, "checked": max(((r.get("health") or {}).get("checked") or "" for r in rows), default="")}


def role_page(role_id):
    detail = market.role_detail(role_id)
    if not detail:
        raise JobKitError("There is no job kind with that name.")
    u = user()
    levels, index = my_levels(u), skill_index()
    rows = []
    for s, e in role_needs(role_id).items():
        if s not in index:
            continue
        target = min(TARGET_DONE[e["need"]], max_done(index[s]))
        rows.append({"id": s, "name": index[s]["name"], "area": index[s]["area"], **e, "level": levels.get(s, 0), "target": target,
                     "gap": max(0, target - levels.get(s, 0))})
    rows.sort(key=lambda r: (r["need"] != "required", -(r.get("any_pct") or 0)))
    tax = taxonomy.cached()
    return {**detail, "needs": rows, "is_target": role_id in u["targets"], "readiness": readiness(role_id, levels, index),
            "esco": ((tax["esco"] or {}).get("roles") or {}).get(role_id), "onet": ((tax["onet"] or {}).get("roles") or {}).get(role_id),
            "onet_version": (tax["onet"] or {}).get("version")}


def market_page():
    u = user()
    reports = list(load_yaml(CATALOG / "reports.yaml").get("reports") or []) + list(u.get("reports") or [])
    today_ = date.today()
    for r in reports:
        stamp = str(r.get("date") or "")
        try:
            year, month = int(stamp[:4]), int(stamp[5:7] or 1)
            r["age_months"] = (today_.year - year) * 12 + today_.month - month
        except ValueError:
            r["age_months"] = None
    reports.sort(key=lambda r: str(r.get("date") or ""), reverse=True)
    tax = taxonomy.cached()
    return {"demand": market.demand(), "reports": reports, "indeed": tax["indeed"], "targets": u["targets"], "countries": u["countries"],
            "taxonomy": {k: (v or {}).get("when") for k, v in tax.items()}, "roles": [{"id": r["id"], "name": r["name"]} for r in market.roles()]}


def summary():
    """A small view for the overview page."""
    try:
        p = plan()
    except Exception:
        return None
    return {"targets": p["targets"], "next": p["steps"][0] if p["steps"] else None, "steps": len(p["steps"]), "weeks": p["weeks"]}


# ---------------------------------------------------------------- changes


def set_settings(targets=None, hours_per_week=None, countries=None):
    u = user()
    if targets is not None:
        known = market.role_by_id()
        bad = [t for t in targets if t not in known]
        if bad:
            raise JobKitError(f"Unknown job kind: {', '.join(bad)}")
        u["targets"] = list(dict.fromkeys(targets))
    if hours_per_week is not None:
        hours = float(hours_per_week)
        if not 1 <= hours <= 80:
            raise JobKitError("Hours per week must be between 1 and 80.")
        u["hours_per_week"] = hours
    if countries is not None:
        u["countries"] = [c.upper() for c in countries if c.upper() in taxonomy.INDEED_COUNTRIES]
    save_user(u)
    return u


def set_level(skill_id, level):
    index = skill_index()
    if skill_id not in index:
        raise JobKitError("Unknown skill.")
    level = int(level)
    if not 0 <= level <= max_done(index[skill_id]):
        raise JobKitError("That level is out of range.")
    u = user()
    u["levels"][skill_id] = level
    save_user(u)


def clear_level(skill_id):
    u = user()
    u["levels"].pop(skill_id, None)
    save_user(u)


def set_progress(resource_id, status=None, rating=None, note=None):
    u = user()
    entry = dict((u["progress"] or {}).get(resource_id) or {})
    if status is not None:
        if status not in ("", "todo", "doing", "done"):
            raise JobKitError("Unknown status.")
        entry["status"] = status or None
        if status == "done":
            entry["done_on"] = date.today().isoformat()
    if rating is not None:
        rating = int(rating)
        if not 0 <= rating <= 5:
            raise JobKitError("Rating must be 1 to 5 (0 clears it).")
        entry["rating"] = rating or None
    if note is not None:
        entry["note"] = str(note)[:1000] or None
    entry = {k: v for k, v in entry.items() if v}
    if entry:
        u["progress"][resource_id] = entry
    else:
        u["progress"].pop(resource_id, None)
    save_user(u)
    return entry


def set_proof(skill_id, stage, done, link=""):
    index = skill_index()
    skill = index.get(skill_id)
    if not skill or int(stage) not in {lv["level"] for lv in skill["levels"]}:
        raise JobKitError("Unknown skill or stage.")
    if link and not str(link).startswith(("http://", "https://")):
        raise JobKitError("The proof link must start with http:// or https://")
    u = user()
    proofs = u["proofs"].setdefault(skill_id, {})
    if done:
        proofs[str(stage)] = {"done": True, "link": link or None, "date": date.today().isoformat()}
        current = my_levels(u).get(skill_id, 0)
        if current < int(stage) + 1:
            u["levels"][skill_id] = int(stage) + 1
    else:
        proofs.pop(str(stage), None)
    save_user(u)


def add_resource(skill_id, level, url, title="", kind="article", cost="free", by="", note=""):
    index = skill_index()
    skill = index.get(skill_id)
    if not skill:
        raise JobKitError("Unknown skill.")
    url = str(url or "").strip()
    if not url.startswith(("http://", "https://")) or len(url) > 1000:
        raise JobKitError("Give a full link that starts with https://")
    level = int(level)
    if level not in {lv["level"] for lv in skill["levels"]}:
        raise JobKitError("That stage does not exist for this skill.")
    u = user()
    new_id = rid(url)
    if any(c.get("id") == new_id for c in u["custom"]) or new_id in {r["id"] for lv in skill["levels"] for r in lv.get("resources") or []}:
        raise JobKitError("That link is already in the list.")
    title = str(title or "").strip() or trust.page_title(url) or url
    entry = {"id": new_id, "skill": skill_id, "level": level, "title": title[:200], "url": url, "by": str(by or "")[:120],
             "kind": kind if kind in KINDS else "article", "cost": cost if cost in COSTS else "free", "trust": "unknown",
             "note": str(note or "")[:300], "added": date.today().isoformat()}
    u["custom"].append(entry)
    u["hidden"] = [h for h in u["hidden"] if h != new_id]
    save_user(u)
    return entry


def remove_resource(resource_id):
    u = user()
    before = len(u["custom"])
    u["custom"] = [c for c in u["custom"] if c.get("id") != resource_id]
    if len(u["custom"]) == before and resource_id not in u["hidden"]:
        u["hidden"].append(resource_id)  # a catalog resource is hidden, not deleted
    save_user(u)


def restore_hidden():
    u = user()
    count = len(u["hidden"])
    u["hidden"] = []
    save_user(u)
    return count


def discover(skill_id, log=print):
    index = skill_index()
    skill = index.get(skill_id)
    if not skill:
        raise JobKitError("Unknown skill.")
    u = user()
    known = [r["url"] for lv in skill["levels"] for r in lv.get("resources") or []] + [c["url"] for c in u["custom"]] + list(u["dismissed"])
    return trust.discover(skill, known, log)


def accept_candidate(skill_id, url, level):
    found = trust.discover_cache(skill_id) or {}
    item = next((i for i in found.get("items") or [] if trust.clean_url(i["url"]) == trust.clean_url(url)), None)
    if not item:
        raise JobKitError("That suggestion is no longer in the list. Search again.")
    kind = item.get("kind") if item.get("kind") in KINDS else "article"
    return add_resource(skill_id, level, item["url"], title=item["title"], kind=kind, cost="free", by=item.get("site", ""),
                        note=f"Found on {item['source']}: {item['signal']}")


def dismiss_candidate(url):
    u = user()
    clean = trust.clean_url(url)
    if clean not in u["dismissed"]:
        u["dismissed"].append(clean)
    save_user(u)


def refresh(parts, log=print):
    """Refresh data in the background: market (a deep job search), official data, link checks."""
    from . import search

    done = {}
    if "market" in parts:
        done["market"] = search.run(deep=True, log=log)
    if "taxonomy" in parts:
        for name, step in (("ESCO", taxonomy.refresh_esco), ("O*NET", taxonomy.refresh_onet)):
            try:
                step(log)
            except Exception as error:
                log(f"{name} failed: {type(error).__name__}: {error}")
        try:
            taxonomy.refresh_indeed(user()["countries"], log)
        except Exception as error:
            log(f"Indeed Hiring Lab failed: {type(error).__name__}: {error}")
    if "links" in parts:
        urls = all_urls()
        done["links"] = trust.check_links(urls, log, force="force" in parts)
        trust.github_stats(urls, log)
    log("Done.")
    return done
