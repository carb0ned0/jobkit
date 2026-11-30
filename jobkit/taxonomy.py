"""Official, independent data about jobs, kept in a local cache and refreshed on request.

  ESCO      the European Commission's list of occupations and skills. For each occupation it marks
            skills as "essential" or "optional", which matches "required" and "preferred".
  O*NET     the US Department of Labor's occupation database (version found automatically). It lists
            the software each occupation uses and flags "hot technologies" and "in demand" ones,
            taken from job postings. Used under CC BY 4.0.
  Indeed    Indeed Hiring Lab's job postings index by sector for six countries (CC BY 4.0). It shows
            which kinds of jobs are growing or shrinking abroad.
"""
from __future__ import annotations

import csv
import io
import re
import urllib.parse
from collections import Counter, defaultdict
from datetime import date, timedelta

from . import market
from .common import P, fetch, fetch_json, load_json, now_iso, save_json

# Countries for which Indeed Hiring Lab publishes postings by kind of work (others publish totals only).
INDEED_COUNTRIES = {"AU": "Australia", "CA": "Canada", "DE": "Germany", "FR": "France", "GB": "United Kingdom", "US": "United States"}
TECH_SECTORS = {"Software Development", "Data & Analytics", "Mathematics", "Scientific Research & Development",
                "Electrical Engineering", "IT Systems & Solutions", "Information Design & Documentation", "Mechanical Engineering",
                "Industrial Engineering", "Media & Communications", "Banking & Finance"}


def cached():
    return {"esco": load_json(P.cache / "esco.json"), "onet": load_json(P.cache / "onet.json"), "indeed": load_json(P.cache / "indeed.json")}


def refresh_esco(log=print):
    found = {}
    for role in market.roles():
        title = role.get("esco")
        if not title:
            continue
        try:
            search = fetch_json("https://ec.europa.eu/esco/api/search?" + urllib.parse.urlencode(
                {"text": title, "type": "occupation", "language": "en", "limit": 10}), retries=1)
            hits = (search.get("_embedded") or {}).get("results") or []
            hit = next((h for h in hits if (h.get("title") or "").lower() == title.lower()), None)
            if not hit:
                log(f"  ESCO has no occupation called '{title}'.")
                continue
            occupation = fetch_json("https://ec.europa.eu/esco/api/resource/occupation?" + urllib.parse.urlencode(
                {"uri": hit["uri"], "language": "en"}), retries=1)
            links = occupation.get("_links") or {}
            found[role["id"]] = {"occupation": hit["title"], "uri": hit["uri"],
                                 "essential": [s.get("title") for s in links.get("hasEssentialSkill") or []],
                                 "optional": [s.get("title") for s in links.get("hasOptionalSkill") or []]}
        except Exception as error:
            log(f"  ESCO did not answer for '{title}' ({type(error).__name__}).")
    save_json(P.cache / "esco.json", {"when": now_iso(), "roles": found})
    log(f"ESCO: skill lists saved for {len(found)} job kinds.")
    return len(found)


def refresh_onet(log=print):
    page = fetch("https://www.onetcenter.org/database.html", timeout=40).decode("utf-8", "replace")
    versions = sorted({(int(a), int(b)) for a, b in re.findall(r"db_(\d+)_(\d+)_csv", page)})
    if not versions:
        raise RuntimeError("could not find the O*NET download files")
    major, minor = versions[-1]
    raw = fetch(f"https://www.onetcenter.org/dl_files/database/db_{major}_{minor}_csv/software_skills.csv", timeout=180)
    wanted = defaultdict(list)
    for role in market.roles():
        for code in role.get("onet") or []:
            wanted[code].append(role["id"])
    per_code = {}
    for row in csv.DictReader(io.StringIO(raw.decode("utf-8", "replace"))):
        code = row.get("O*NET-SOC Code")
        if code not in wanted:
            continue
        entry = per_code.setdefault(code, {"code": code, "occupation": row.get("Title"), "hot": [], "in_demand": [], "count": 0})
        entry["count"] += 1
        name = (row.get("Workplace Example") or "").strip()
        if row.get("Hot Technology") == "Y" and name not in entry["hot"]:
            entry["hot"].append(name)
        if row.get("In Demand") == "Y" and name not in entry["in_demand"]:
            entry["in_demand"].append(name)
    found = {role_id: per_code[code] for code, role_ids in wanted.items() if code in per_code for role_id in role_ids}
    save_json(P.cache / "onet.json", {"when": now_iso(), "version": f"{major}.{minor}", "roles": found})
    log(f"O*NET {major}.{minor}: technology lists saved for {len(found)} job kinds.")
    return len(found)


def refresh_indeed(countries, log=print):
    out = {}
    for code in countries:
        code = str(code).upper()
        if code not in INDEED_COUNTRIES:
            continue
        try:
            raw = fetch(f"https://raw.githubusercontent.com/hiring-lab/job_postings_tracker/master/{code}/job_postings_by_sector_{code}.csv", timeout=180)
        except Exception as error:
            log(f"  Indeed Hiring Lab: {INDEED_COUNTRIES[code]} did not download ({type(error).__name__}).")
            continue
        rows = list(csv.DictReader(io.StringIO(raw.decode("utf-8", "replace"))))
        variables = Counter(r.get("variable") for r in rows)
        variable = next((v for v in variables if v and "total" in v.lower()), None) or variables.most_common(1)[0][0]
        series = defaultdict(dict)
        for r in rows:
            if r.get("variable") == variable:
                try:
                    series[r["display_name"]][r["date"]] = float(r["indeed_job_postings_index"])
                except (KeyError, ValueError):
                    continue
        last_day = max((max(s) for s in series.values() if s), default=None)
        if not last_day:
            continue
        back = (date.fromisoformat(last_day) - timedelta(days=90)).isoformat()
        sectors = []
        for name, points in series.items():
            days = sorted(points)
            now_value = points[days[-1]]
            older = [d for d in days if d <= back]
            then_value = points[older[-1]] if older else None
            change = round(100 * (now_value - then_value) / then_value, 1) if then_value else None
            sectors.append({"sector": name, "index": round(now_value, 1), "change_90d": change, "tech": name in TECH_SECTORS})
        sectors.sort(key=lambda s: -s["index"])
        out[code] = {"country": INDEED_COUNTRIES[code], "date": last_day, "variable": variable, "sectors": sectors}
        log(f"  Indeed Hiring Lab: {INDEED_COUNTRIES[code]} up to {last_day}.")
    save_json(P.cache / "indeed.json", {"when": now_iso(), "countries": out})
    return len(out)
