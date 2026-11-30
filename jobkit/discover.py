"""Find out which job-board service a company uses, so it can be added to job_preferences.yaml.

    python3 -m jobkit boards "Sarvam AI" "Ati Motors"

For each name it tries a few likely board addresses on each service and prints the ones that
exist, with a sample of the jobs there so you can see it is the right company.
"""
from __future__ import annotations

import re
import urllib.error
from concurrent.futures import ThreadPoolExecutor

from .common import fetch_json, norm
from .filters import INDIA_WORDS, _any_phrase

_FILLER = {"ai", "labs", "lab", "technologies", "technology", "tech", "robotics", "systems", "inc", "pvt", "ltd", "private", "limited", "india", "the", "hq", "io", "co"}

_URLS = {
    "greenhouse": "https://boards-api.greenhouse.io/v1/boards/{slug}/jobs",
    "lever": "https://api.lever.co/v0/postings/{slug}?mode=json",
    "ashby": "https://api.ashbyhq.com/posting-api/job-board/{slug}",
    "workable": "https://apply.workable.com/api/v1/widget/accounts/{slug}",
    "smartrecruiters": "https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100",
}


def slug_guesses(name):
    """'Sarvam AI' -> ['sarvamai', 'sarvam-ai', 'sarvam', ...] in the order most worth trying."""
    words = re.findall(r"[a-z0-9]+", name.lower())
    core = [w for w in words if w not in _FILLER] or words
    guesses = ["".join(words), "-".join(words), "".join(core), "-".join(core), core[0]]
    seen, ordered = set(), []
    for guess in guesses:
        if guess and guess not in seen:
            seen.add(guess)
            ordered.append(guess)
    return ordered


def _titles_and_places(ats, data):
    if ats == "greenhouse":
        return [(j.get("title", ""), (j.get("location") or {}).get("name", "")) for j in data.get("jobs", [])]
    if ats == "lever":
        return [(j.get("text", ""), (j.get("categories") or {}).get("location", "")) for j in data if isinstance(j, dict)]
    if ats == "ashby":
        return [(j.get("title", ""), j.get("location", "")) for j in data.get("jobs", [])]
    if ats == "workable":
        return [(j.get("title", ""), f"{j.get('city', '')}, {j.get('country', '')}") for j in data.get("jobs", [])]
    return [(j.get("name", ""), (j.get("location") or {}).get("fullLocation", "")) for j in data.get("content", [])]


def probe(name):
    """Return every board found for one company name."""
    hits = []
    for ats, pattern in _URLS.items():
        for slug in slug_guesses(name):
            if ats == "smartrecruiters":
                slug = slug.replace("-", "")
            try:
                data = fetch_json(pattern.format(slug=slug), timeout=15, retries=0)
            except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, ValueError, OSError):
                continue
            rows = _titles_and_places(ats, data)
            if not rows:
                continue  # an empty board (SmartRecruiters answers for any name)
            in_india = sum(1 for _, place in rows if _any_phrase(norm(place), INDIA_WORDS))
            hits.append({"name": name, "ats": ats, "slug": slug, "jobs": len(rows), "in_india": in_india, "sample": rows[:4]})
            break  # first address that works on this service is enough
    return hits


def run(names):
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(probe, names))
    found_any = False
    for name, hits in zip(names, results):
        if not hits:
            print(f"- {name}: no open board found (it may use another service, or its own careers page)")
            continue
        found_any = True
        for hit in hits:
            sample = "; ".join(f"{title} [{place}]" for title, place in hit["sample"])
            print(f"+ {name}: {hit['ats']} '{hit['slug']}' has {hit['jobs']} jobs, {hit['in_india']} in India. e.g. {sample[:230]}")
    if found_any:
        print("\nLines to paste under company_boards in job_preferences.yaml (check the sample jobs first):")
        for hits in results:
            for hit in hits:
                print(f"  - {{name: \"{hit['name']}\", ats: {hit['ats']}, slug: \"{hit['slug']}\"}}")
    return results
