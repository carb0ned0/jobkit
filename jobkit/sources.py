"""Where jobs come from. Every function returns a list of jobs in one common shape (see new_job).

Two kinds of source:
  1. Company job boards. Many companies host their careers page on Greenhouse, Lever, Ashby,
     Workable or SmartRecruiters. Those services publish each board as open data.
  2. Remote-job feeds (Remotive, Remote OK, Jobicy, Himalayas, Working Nomads) and Arbeitnow,
     a feed of jobs in Germany that offer visa sponsorship.

All of these are public feeds made for programs to read. Remotive, Remote OK and Jobicy ask
for a credit and a link back to their page; the board shows both ("via Remotive").
LinkedIn, Naukri and Wellfound are NOT here on purpose: they do not allow scripts.
"""
from __future__ import annotations

import re
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed

from .common import fetch_json, html_to_text, iso_date


def new_job(**fields):
    job = {
        "source": "",  # which feed it came from: greenhouse, lever, remotive ...
        "company": "",
        "ext_id": "",  # the feed's own id for this job
        "title": "",
        "location": "",  # as printed by the employer
        "remote": None,  # True, False, or None when the feed does not say
        "country": "",
        "regions": None,  # remote feeds only: where applicants may live ([] = not stated)
        "visa": False,  # True when the feed itself says the job offers visa sponsorship
        "url": "",
        "posted": "",  # YYYY-MM-DD
        "description": "",
        "level": "",  # the feed's own seniority label, if it has one
        "kind": "",  # full time, contract, internship ... if the feed says
        "pay": None,  # {"min":, "max":, "currency":, "period":} when the feed gives numbers
        "pay_text": "",
    }
    job.update(fields)
    return job


def _regions(text):
    """'USA, Canada and UK' -> ['USA', 'Canada', 'UK']"""
    if isinstance(text, (list, tuple)):
        return [str(x).strip() for x in text if str(x).strip()]
    parts = re.split(r",|;|/|\band\b|\bor\b", str(text or ""))
    return [p.strip() for p in parts if p.strip()]


# ---------------------------------------------------------------- company job boards


def greenhouse(company, slug, wanted=None):
    data = fetch_json(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true")
    return [
        new_job(
            source="greenhouse",
            company=company,
            ext_id=str(j.get("id")),
            title=j.get("title", ""),
            location=(j.get("location") or {}).get("name", ""),
            url=j.get("absolute_url", ""),
            posted=iso_date(j.get("first_published") or j.get("updated_at")),
            description=html_to_text(j.get("content", "")),
        )
        for j in data.get("jobs", [])
    ]


def lever(company, slug, wanted=None):
    data = fetch_json(f"https://api.lever.co/v0/postings/{slug}?mode=json")
    jobs = []
    for j in data if isinstance(data, list) else []:
        cats = j.get("categories") or {}
        places = cats.get("allLocations") or ([cats["location"]] if cats.get("location") else [])
        parts = [j.get("descriptionPlain") or html_to_text(j.get("description"))]
        for block in j.get("lists") or []:
            parts.append(f"{block.get('text', '')}\n{html_to_text(block.get('content', ''))}")
        parts.append(j.get("additionalPlain") or html_to_text(j.get("additional")))
        salary = j.get("salaryRange") or {}
        pay = None
        if salary.get("min") or salary.get("max"):
            pay = {
                "min": salary.get("min"),
                "max": salary.get("max"),
                "currency": salary.get("currency") or "",
                "period": salary.get("interval") or "",
            }
        workplace = (j.get("workplaceType") or "").lower()
        jobs.append(
            new_job(
                source="lever",
                company=company,
                ext_id=str(j.get("id")),
                title=j.get("text", ""),
                location=", ".join(places),
                remote=True if workplace == "remote" else (False if workplace in ("onsite", "hybrid") else None),
                country=j.get("country") or "",
                url=j.get("hostedUrl", ""),
                posted=iso_date(j.get("createdAt")),
                description="\n\n".join(p.strip() for p in parts if p and p.strip()),
                kind=cats.get("commitment") or "",
                pay=pay,
                pay_text=j.get("salaryDescriptionPlain") or "",
            )
        )
    return jobs


def ashby(company, slug, wanted=None):
    data = fetch_json(f"https://api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true")
    jobs = []
    for j in data.get("jobs", []):
        if j.get("isListed") is False:
            continue
        places = [j.get("location") or ""] + [s.get("location", "") for s in j.get("secondaryLocations") or []]
        comp = j.get("compensation") or {}
        pay = None
        for part in comp.get("summaryComponents") or []:
            is_salary = (part.get("compensationType") or "").lower() == "salary"
            if is_salary and (part.get("minValue") or part.get("maxValue")):
                pay = {
                    "min": part.get("minValue"),
                    "max": part.get("maxValue"),
                    "currency": part.get("currencyCode") or "",
                    "period": part.get("interval") or "",
                }
                break
        address = ((j.get("address") or {}).get("postalAddress")) or {}
        jobs.append(
            new_job(
                source="ashby",
                company=company,
                ext_id=str(j.get("id")),
                title=j.get("title", ""),
                location="; ".join(p for p in places if p),
                remote=j.get("isRemote"),
                country=address.get("addressCountry") or "",
                url=j.get("jobUrl", ""),
                posted=iso_date(j.get("publishedAt")),
                description=j.get("descriptionPlain") or html_to_text(j.get("descriptionHtml")),
                kind=j.get("employmentType") or "",
                pay=pay,
                pay_text=comp.get("compensationTierSummary") or comp.get("scrapeableCompensationSalarySummary") or "",
            )
        )
    return jobs


def workable(company, slug, wanted=None):
    data = fetch_json(f"https://apply.workable.com/api/v1/widget/accounts/{slug}?details=true")
    jobs = []
    for j in data.get("jobs", []):
        place = ", ".join(x for x in (j.get("city"), j.get("state"), j.get("country")) if x)
        jobs.append(
            new_job(
                source="workable",
                company=company,
                ext_id=str(j.get("shortcode") or j.get("code") or j.get("url")),
                title=j.get("title", ""),
                location=place,
                remote=True if j.get("telecommuting") else None,
                country=j.get("country") or "",
                url=j.get("url") or j.get("shortlink") or "",
                posted=iso_date(j.get("published_on") or j.get("created_at")),
                description=html_to_text(j.get("description")),
                level=j.get("experience") or "",
                kind=j.get("employment_type") or "",
            )
        )
    return jobs


def smartrecruiters(company, slug, wanted=None):
    """SmartRecruiters lists jobs without their text, so the text is fetched only for wanted titles."""
    jobs, offset = [], 0
    while offset < 1000:
        page = fetch_json(f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100&offset={offset}")
        rows = page.get("content") or []
        for j in rows:
            title = j.get("name", "")
            place = j.get("location") or {}
            url = f"https://jobs.smartrecruiters.com/{slug}/{j.get('id')}"
            description = ""
            if wanted is None or wanted(title):
                try:
                    detail = fetch_json(f"https://api.smartrecruiters.com/v1/companies/{slug}/postings/{j.get('id')}")
                    sections = (detail.get("jobAd") or {}).get("sections") or {}
                    description = "\n\n".join(
                        html_to_text((sections.get(key) or {}).get("text"))
                        for key in ("jobDescription", "qualifications", "additionalInformation")
                        if sections.get(key)
                    )
                    url = detail.get("postingUrl") or url
                except Exception:
                    pass  # keep the job with an empty description; the title and place are still useful
            location = re.sub(r"(,\s*)+", ", ", place.get("fullLocation") or place.get("city") or "").strip(", ")
            jobs.append(
                new_job(
                    source="smartrecruiters",
                    company=company,
                    ext_id=str(j.get("id")),
                    title=title,
                    location=location,
                    remote=True if place.get("remote") else None,
                    country=(place.get("country") or "").upper(),
                    url=url,
                    posted=iso_date(j.get("releasedDate")),
                    description=description,
                    level=(j.get("experienceLevel") or {}).get("label") or "",
                    kind=(j.get("typeOfEmployment") or {}).get("label") or "",
                )
            )
        offset += 100
        if not rows or offset >= (page.get("totalFound") or 0):
            break
    return jobs


BOARD_FETCHERS = {
    "greenhouse": greenhouse,
    "lever": lever,
    "ashby": ashby,
    "workable": workable,
    "smartrecruiters": smartrecruiters,
}

# ---------------------------------------------------------------- remote-job feeds


def remotive(prefs):
    data = fetch_json("https://remotive.com/api/remote-jobs")
    return [
        new_job(
            source="remotive",
            company=j.get("company_name", ""),
            ext_id=str(j.get("id")),
            title=j.get("title", ""),
            location="Remote",
            remote=True,
            regions=_regions(j.get("candidate_required_location")),
            url=j.get("url", ""),
            posted=iso_date(j.get("publication_date")),
            description=html_to_text(j.get("description")),
            kind=j.get("job_type") or "",
            pay_text=j.get("salary") or "",
        )
        for j in data.get("jobs", [])
    ]


def remoteok(prefs):
    data = fetch_json("https://remoteok.com/api")
    jobs = []
    for j in data if isinstance(data, list) else []:
        if not j.get("position"):
            continue  # the first row is the feed's legal notice, not a job
        pay = None
        if j.get("salary_max"):
            pay = {"min": j.get("salary_min"), "max": j.get("salary_max"), "currency": "USD", "period": "year"}
        tags = ", ".join(j.get("tags") or [])
        jobs.append(
            new_job(
                source="remoteok",
                company=j.get("company", ""),
                ext_id=str(j.get("id")),
                title=j.get("position", ""),
                location="Remote",
                remote=True,
                regions=_regions(j.get("location")),
                url=j.get("url", ""),
                posted=iso_date(j.get("date")),
                description=html_to_text(j.get("description")) + (f"\n\nTags: {tags}" if tags else ""),
                pay=pay,
            )
        )
    return jobs


def jobicy(prefs, everything=False):
    jobs, seen = [], set()
    for words in [""] if everything else prefs.get("search_words") or []:
        if not everything and not 3 <= len(words) <= 20:
            continue  # Jobicy only accepts search words of 3 to 20 letters
        query = urllib.parse.quote(words)
        try:
            # "everything": the newest 100 remote jobs of every industry
            data = fetch_json("https://jobicy.com/api/v2/remote-jobs?count=100" + (f"&tag={query}" if words else ""))
        except Exception:
            continue  # one failed search must not lose the others
        for j in data.get("jobs", []):
            if j.get("id") in seen:
                continue
            seen.add(j.get("id"))
            pay = None
            if j.get("salaryMax"):
                pay = {
                    "min": j.get("salaryMin"),
                    "max": j.get("salaryMax"),
                    "currency": j.get("salaryCurrency") or "",
                    "period": j.get("salaryPeriod") or "",
                }
            jobs.append(
                new_job(
                    source="jobicy",
                    company=html_to_text(j.get("companyName")),
                    ext_id=str(j.get("id")),
                    title=html_to_text(j.get("jobTitle")),
                    location="Remote",
                    remote=True,
                    regions=_regions(j.get("jobGeo")),
                    url=j.get("url", ""),
                    posted=iso_date(j.get("pubDate")),
                    description=html_to_text(j.get("jobDescription")),
                    level=j.get("jobLevel") or "",
                    kind=", ".join(j.get("jobType") or []),
                    pay=pay,
                )
            )
    return jobs


def himalayas(prefs):
    """Searches Himalayas for each of your search words, limited to jobs open to people in India."""
    jobs, seen = [], set()
    for words in prefs.get("search_words") or []:
        query = urllib.parse.quote(words)
        try:
            data = fetch_json(f"https://himalayas.app/jobs/api/search?q={query}&country=IN")
        except Exception:
            continue  # one failed search must not lose the others
        for j in data.get("jobs", []):
            key = j.get("guid") or j.get("applicationLink")
            if key in seen:
                continue
            seen.add(key)
            pay = None
            if j.get("maxSalary"):
                pay = {
                    "min": j.get("minSalary"),
                    "max": j.get("maxSalary"),
                    "currency": j.get("currency") or "",
                    "period": j.get("salaryPeriod") or "",
                }
            jobs.append(
                new_job(
                    source="himalayas",
                    company=j.get("companyName", ""),
                    ext_id=str(key),
                    title=j.get("title", ""),
                    location="Remote",
                    remote=True,
                    regions=_regions(j.get("locationRestrictions") or []),
                    url=j.get("guid") or j.get("applicationLink") or "",
                    posted=iso_date(j.get("pubDate")),
                    description=html_to_text(j.get("description")),
                    level=", ".join(j.get("seniority") or []),
                    kind=j.get("employmentType") or "",
                    pay=pay,
                )
            )
    return jobs


def workingnomads(prefs):
    data = fetch_json("https://www.workingnomads.com/api/exposed_jobs/")
    return [
        new_job(
            source="workingnomads",
            company=j.get("company_name", ""),
            ext_id=str(j.get("url")),
            title=j.get("title", ""),
            location="Remote",
            remote=True,
            regions=_regions(j.get("location")),
            url=j.get("url", ""),
            posted=iso_date(j.get("pub_date")),
            description=html_to_text(j.get("description")),
        )
        for j in data
        if isinstance(j, dict)
    ]


def arbeitnow(prefs, everything=False):
    """Jobs, mostly in Germany and Europe. Normally only those with visa help (two pages); "everything" reads all."""
    jobs = []
    for page in (1, 2, 3, 4) if everything else (1, 2):
        data = fetch_json("https://www.arbeitnow.com/api/job-board-api?" + ("" if everything else "visa_sponsorship=true&") + f"page={page}")
        for j in data.get("data", []):
            jobs.append(
                new_job(
                    source="arbeitnow",
                    company=j.get("company_name", ""),
                    ext_id=str(j.get("slug")),
                    title=j.get("title", ""),
                    location=j.get("location", ""),
                    remote=True if j.get("remote") else None,
                    visa=True,
                    url=j.get("url", ""),
                    posted=iso_date(j.get("created_at")),
                    description=html_to_text(j.get("description")),
                    kind=", ".join(j.get("job_types") or []),
                )
            )
        if not (data.get("links") or {}).get("next"):
            break
    return jobs


_ROLE_WORD = re.compile(r"\b(engineers?|engineering|developers?|scientists?|architects?|sre|devops|programmers?|researchers?)\b", re.I)
_PLACE_HINT = re.compile(
    r"\b(remote|onsite|on-site|hybrid|in office|anywhere|worldwide|usa|us|uk|eu|europe|emea|india|bangalore|bengaluru|london|berlin|"
    r"amsterdam|paris|nyc|new york|sf|san francisco|bay area|seattle|boston|toronto|vancouver|singapore|sydney|tokyo|munich|dublin)\b",
    re.I,
)


def hn_whos_hiring(prefs):
    """Hacker News "Who is hiring?": companies post their own jobs in one thread each month (public API)."""
    stories = fetch_json("https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=8")
    story = next((s for s in stories.get("hits", []) if "who is hiring" in (s.get("title") or "").lower()), None)
    if not story:
        return []
    thread = fetch_json(f"https://hn.algolia.com/api/v1/items/{story['objectID']}", timeout=60)
    jobs = []
    for comment in thread.get("children") or []:
        text = html_to_text(comment.get("text") or "")
        first = text.split("\n", 1)[0]
        parts = [p.strip() for p in first.split("|") if p.strip()]
        if len(parts) < 2 or len(parts[0]) > 80:
            continue  # not written in the usual "Company | Role | Place" form
        role = next((p for p in parts[1:] if _ROLE_WORD.search(p)), "")
        if not role:
            continue
        place = next((p for p in parts[1:] if p != role and _PLACE_HINT.search(p)), "")
        remote = bool(re.search(r"\bremote\b", first, re.I))
        visa = bool(re.search(r"\bvisa\b", first, re.I)) and not re.search(r"\bno visa|visa sponsorship (?:is )?not", first, re.I)
        jobs.append(
            new_job(
                source="hn",
                company=parts[0],
                ext_id=str(comment.get("id")),
                title=role[:140],
                location=place[:120] or ("Remote" if remote else ""),
                remote=True if remote else None,
                visa=visa,
                url=f"https://news.ycombinator.com/item?id={comment.get('id')}",
                posted=iso_date(comment.get("created_at")),
                description=text,
            )
        )
    return jobs


REMOTE_FEEDS = {
    "remotive": remotive,
    "remoteok": remoteok,
    "jobicy": jobicy,
    "himalayas": himalayas,
    "workingnomads": workingnomads,
}

# Shown on the board next to jobs from these feeds, as their terms ask.
CREDIT = {
    "remotive": "Remotive",
    "remoteok": "Remote OK",
    "jobicy": "Jobicy",
    "himalayas": "Himalayas",
    "workingnomads": "Working Nomads",
    "arbeitnow": "Arbeitnow",
    "hn": "Hacker News",
}

# ---------------------------------------------------------------- run everything


# ---------------------------------------------------------------- optional sources with your own free key
# Keys come from .jobkit/source_keys.json ({"adzuna": {"app_id", "app_key", "countries"}, "jooble": {"key", "location"}})
# or the environment (JOBKIT_ADZUNA_ID, JOBKIT_ADZUNA_KEY, JOBKIT_JOOBLE_KEY). They never go into a backup.
ADZUNA_CURRENCY = {"in": "INR", "gb": "GBP", "us": "USD", "de": "EUR", "ca": "CAD", "au": "AUD", "sg": "SGD"}


def source_keys():
    import json
    import os

    from .common import P

    keys = {}
    path = P.root / ".jobkit" / "source_keys.json"
    if path.exists():
        try:
            keys = json.loads(path.read_text(encoding="utf-8")) or {}
        except ValueError:
            keys = {}
    if os.environ.get("JOBKIT_ADZUNA_ID") and os.environ.get("JOBKIT_ADZUNA_KEY"):
        keys["adzuna"] = {**keys.get("adzuna", {}), "app_id": os.environ["JOBKIT_ADZUNA_ID"], "app_key": os.environ["JOBKIT_ADZUNA_KEY"]}
    if os.environ.get("JOBKIT_JOOBLE_KEY"):
        keys["jooble"] = {**keys.get("jooble", {}), "key": os.environ["JOBKIT_JOOBLE_KEY"]}
    return keys


def adzuna(prefs, keys, everything=False):
    k = keys.get("adzuna") or {}
    if not k.get("app_id") or not k.get("app_key"):
        return []
    jobs, seen = [], set()
    for country in k.get("countries") or ["in"]:
        for what in [""] if everything else (prefs.get("search_words") or [])[:6]:
            for page in (1, 2, 3) if everything else (1,):
                query = urllib.parse.urlencode({"app_id": k["app_id"], "app_key": k["app_key"], "results_per_page": 50, "max_days_old": 30, **({"what": what} if what else {})})
                data = fetch_json(f"https://api.adzuna.com/v1/api/jobs/{country}/search/{page}?{query}")
                for j in data.get("results", []):
                    if j.get("id") in seen:
                        continue
                    seen.add(j.get("id"))
                    low, high = j.get("salary_min"), j.get("salary_max")
                    jobs.append(new_job(source="adzuna", company=(j.get("company") or {}).get("display_name", ""), ext_id=str(j.get("id")), title=html_to_text(j.get("title", "")),
                                        location=(j.get("location") or {}).get("display_name", ""), country=country.upper(), url=j.get("redirect_url", ""), posted=iso_date(j.get("created")),
                                        description=html_to_text(j.get("description", "")), kind=j.get("contract_time") or "",
                                        pay={"min": low, "max": high, "currency": ADZUNA_CURRENCY.get(country, ""), "period": "year"} if low or high else None))
    return jobs


def jooble(prefs, keys, everything=False):
    import json
    import urllib.request

    from .common import SSL_CONTEXT, USER_AGENT

    k = keys.get("jooble") or {}
    if not k.get("key"):
        return []
    jobs, seen = [], set()
    for words in [""] if everything else (prefs.get("search_words") or [])[:6]:
        for page in (1, 2, 3) if everything else (1,):
            body = json.dumps({"keywords": words, "location": k.get("location") or "India", "page": str(page)}).encode()
            request = urllib.request.Request(f"https://jooble.org/api/{urllib.parse.quote(k['key'])}", data=body, headers={"Content-Type": "application/json", "User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=25, context=SSL_CONTEXT) as response:
                data = json.loads(response.read().decode("utf-8", "replace"))
            for j in data.get("jobs", []):
                key = str(j.get("id") or j.get("link"))
                if key in seen:
                    continue
                seen.add(key)
                jobs.append(new_job(source="jooble", company=j.get("company", ""), ext_id=key, title=html_to_text(j.get("title", "")), location=j.get("location", ""),
                                    url=j.get("link", ""), posted=iso_date(j.get("updated")), description=html_to_text(j.get("snippet", "")), kind=j.get("type") or "", pay_text=j.get("salary") or ""))
    return jobs


def collect(prefs, only=None, wanted=None, log=print, extra_boards=None, everything=False, keys=None):
    """Fetch every source that is switched on, several at a time.

    Returns (jobs, boards_ok, errors):
      jobs       every job found, before any filtering
      boards_ok  the company boards that answered, as (source, company) pairs
      errors     one line for each source that failed
    """
    tasks, seen_boards = [], set()
    for board in (prefs.get("company_boards") or []) + list(extra_boards or []):
        if not isinstance(board, dict) or not board.get("slug") or (board.get("ats"), str(board["slug"]).lower()) in seen_boards:
            continue
        seen_boards.add((board.get("ats"), str(board["slug"]).lower()))
        ats = board.get("ats")
        if ats not in BOARD_FETCHERS or (only and only not in (ats, "boards", board.get("name"))):
            continue
        label = f"{board['name']} ({ats})"
        tasks.append((label, ats, board["name"], lambda b=board, a=ats: BOARD_FETCHERS[a](b["name"], b["slug"], wanted)))
    switches = prefs.get("sources") or {}
    if switches.get("remote_feeds", True):
        for name, fetcher in REMOTE_FEEDS.items():
            if not only or only in (name, "feeds"):
                tasks.append((name, name, None, (lambda f=fetcher: f(prefs, everything)) if name == "jobicy" else (lambda f=fetcher: f(prefs))))
    if (switches.get("germany_visa_feed", True) or everything) and (not only or only in ("arbeitnow", "feeds")):
        tasks.append(("arbeitnow", "arbeitnow", None, lambda: arbeitnow(prefs, everything)))
    keys = source_keys() if keys is None else keys
    for name, fetcher in (("adzuna", adzuna), ("jooble", jooble)):
        if keys.get(name) and switches.get(name, True) and (not only or only in (name, "feeds")):
            tasks.append((name.title(), name, None, lambda f=fetcher: f(prefs, keys, everything)))
    if switches.get("hn_whos_hiring", True) and (not only or only in ("hn", "feeds")):
        tasks.append(("Hacker News: Who is hiring", "hn", None, lambda: hn_whos_hiring(prefs)))

    jobs, boards_ok, errors = [], set(), []
    with ThreadPoolExecutor(max_workers=10) as pool:
        futures = {pool.submit(task[3]): task for task in tasks}
        for future in as_completed(futures):
            label, source, company, _ = futures[future]
            try:
                found = future.result()
            except Exception as error:  # one broken source must not stop the others
                errors.append(f"{label}: {type(error).__name__}: {str(error)[:120]}")
                continue
            jobs.extend(found)
            if company:
                boards_ok.add((source, company))
            log(f"  {label}: {len(found)} jobs")
    return jobs, boards_ok, errors


# ---------------------------------------------------------------- one job from a link

_BOARD_URLS = [
    ("greenhouse", re.compile(r"greenhouse\.io/(?:embed/job_app\?for=)?([\w-]+)/jobs/(\d+)")),
    ("lever", re.compile(r"jobs\.(?:eu\.)?lever\.co/([\w-]+)/([0-9a-f-]{36})")),
    ("ashby", re.compile(r"jobs\.ashbyhq\.com/([\w.%-]+)/([0-9a-f-]{36})")),
    ("workable", re.compile(r"apply\.workable\.com/([\w-]+)/j/([A-Z0-9]+)")),
    ("smartrecruiters", re.compile(r"jobs\.smartrecruiters\.com/([\w-]+)/(\d+)")),
]


def from_board_url(url, company=None):
    """If a link is on a job-board service this program can read, fetch that one posting. Else None."""
    for ats, pattern in _BOARD_URLS:
        match = pattern.search(url or "")
        if not match:
            continue
        slug, ext_id = match.group(1), match.group(2)
        for job in BOARD_FETCHERS[ats](company or slug.replace("-", " ").title(), slug, None):
            if job["ext_id"] == ext_id:
                return job
    return None
