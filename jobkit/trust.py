"""Keeping learning resources trustworthy, and finding new good ones.

Good resources are getting harder to find because search results fill up with copied and
machine-written pages. So this file does not trust search engines. It uses:
  - a hand-picked catalog (catalog/skills.yaml), every link checked on a schedule;
  - GitHub's own numbers (stars, last update, archived) for resources that live on GitHub;
  - three high-signal places to discover more, each with its evidence shown:
      Hacker News  stories that many engineers voted for (points)
      GitHub       learning repositories with many stars that are still maintained
      OpenAlex     the most-cited survey papers on a topic (free index of research)
New finds are only suggestions. Nothing joins your list until you accept it.
"""
from __future__ import annotations

import math
import os
import re
import ssl
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta

from .common import P, SSL_CONTEXT, USER_AGENT, fetch_json, load_json, now_iso, save_json

TRUST_POINTS = {"official": 30, "university": 30, "expert": 26, "platform": 18, "community": 15, "unknown": 5}
COST_POINTS = {"free": 10, "free-audit": 7, "freemium": 5, "paid": 0}
FRONTIER_AREAS = {"AI and machine learning", "Voice and audio", "Robotics and hardware", "Data"}

_REPO = re.compile(r"^https?://github\.com/([\w.-]+)/([\w.-]+?)/?$")
_LEARN = re.compile(
    r"\b(learn|learning|tutorials?|courses?|guide|handbook|book|introduction|intro to|from scratch|zero to|beginners?|explained|"
    r"crash course|lectures?|notes|roadmap|curriculum|exercises|primer|illustrated|visual|workshop|cookbook|deep dive|"
    r"build your own|how to build|101|interactive|textbook|lessons?|bootcamp|awesome)\b",
    re.I,
)
_SPAM = re.compile(r"\b(top \d+|\d+ best|best \d+|you won'?t believe|ultimate (?:list|guide to .* in 20\d\d)|make money|hacks?)\b", re.I)
_TRUSTED_HOST = re.compile(r"(\.edu$|\.ac\.[a-z]{2}$|^ocw\.mit\.edu$|^arxiv\.org$|^github\.com$|^docs\.|^developer\.|\.github\.io$|"
                           r"^huggingface\.co$|^pytorch\.org$|python\.org$|^course\.|^learn\.|\.readthedocs\.io$)")
_MIXED_HOST = {"medium.com", "towardsdatascience.com", "dev.to", "hashnode.dev", "substack.com", "linkedin.com", "quora.com"}


def clean_url(url):
    url = str(url or "").strip()
    url = re.sub(r"^http://", "https://", url)
    url = re.sub(r"^https://www\.", "https://", url)
    return url.rstrip("/")


def host(url):
    return urllib.parse.urlsplit(str(url)).netloc.lower().removeprefix("www.")


def _older_than(stamp, days):
    if not stamp:
        return True
    try:
        return datetime.now() - datetime.fromisoformat(stamp) > timedelta(days=days)
    except ValueError:
        return True


# ---------------------------------------------------------------- link health


def probe(url, timeout=15):
    """Open a link and say whether it still works: ok, moved (to another site), dead, blocked or error."""
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8"})
    try:
        with urllib.request.urlopen(request, timeout=timeout, context=SSL_CONTEXT) as response:
            response.read(2048)
            final, code = response.geturl(), response.status
        status = "moved" if host(final) != host(url) else "ok"
        return {"status": status, "code": code, "final": final if clean_url(final) != clean_url(url) else None, "checked": now_iso()}
    except urllib.error.HTTPError as error:
        code = error.code
        status = "dead" if code in (404, 410) else "blocked" if code in (401, 403, 405, 406, 429, 451, 999) else "error"
        return {"status": status, "code": code, "checked": now_iso()}
    except (urllib.error.URLError, TimeoutError, ConnectionError, ssl.SSLError, ValueError, OSError) as error:
        reason = str(getattr(error, "reason", error))
        dead = any(s in reason for s in ("Name or service not known", "nodename nor servname", "No address associated"))
        return {"status": "dead" if dead else "error", "code": None, "error": reason[:100], "checked": now_iso()}


def link_health():
    return load_json(P.cache / "links.json", {}) or {}


def check_links(urls, log=print, max_age_days=14, force=False):
    """Check links that were not checked recently. Returns a count of each status."""
    cache = link_health()
    todo = sorted({u for u in urls if force or _older_than((cache.get(u) or {}).get("checked"), max_age_days)})
    log(f"Checking {len(todo)} links ({len(set(urls)) - len(todo)} were checked recently) ...")
    with ThreadPoolExecutor(max_workers=8) as pool:
        for url, result in zip(todo, pool.map(probe, todo)):
            cache[url] = result
            if result["status"] in ("dead", "moved"):
                log(f"  {result['status']}: {url}" + (f" -> {result.get('final')}" if result.get("final") else ""))
    save_json(P.cache / "links.json", cache)
    counts = {}
    for url in set(urls):
        status = (cache.get(url) or {}).get("status", "unchecked")
        counts[status] = counts.get(status, 0) + 1
    return counts


# ---------------------------------------------------------------- GitHub activity


def github_cache():
    return load_json(P.cache / "github.json", {}) or {}


def repo_of(url):
    match = _REPO.match(str(url))
    return f"{match.group(1)}/{match.group(2)}" if match else None


def github_stats(urls, log=print, max_age_days=7):
    cache = github_cache()
    headers = {"Accept": "application/vnd.github+json"}
    if os.environ.get("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {os.environ['GITHUB_TOKEN']}"
    repos = sorted({r for r in (repo_of(u) for u in urls) if r})
    todo = [r for r in repos if _older_than((cache.get(r) or {}).get("checked"), max_age_days)]
    log(f"Reading GitHub activity for {len(todo)} repositories ...")
    for repo in todo:
        try:
            data = fetch_json(f"https://api.github.com/repos/{repo}", headers=headers, retries=0, timeout=20)
        except urllib.error.HTTPError as error:
            if error.code in (403, 429):
                log("  GitHub's hourly limit for scripts was reached. The rest will be read next time.")
                break
            cache[repo] = {"missing": True, "checked": now_iso()}
            continue
        except Exception:
            continue
        cache[repo] = {"stars": data.get("stargazers_count", 0), "pushed": (data.get("pushed_at") or "")[:10],
                       "archived": bool(data.get("archived")), "checked": now_iso()}
    save_json(P.cache / "github.json", cache)
    return len(todo)


# ---------------------------------------------------------------- ranking


def score(resource, health=None, github=None, rating=None):
    """Higher is better: who made it, what it costs, whether it still works, what learners said."""
    points = TRUST_POINTS.get(resource.get("trust"), 5) + COST_POINTS.get(resource.get("cost"), 0)
    if health:
        points -= {"dead": 100, "error": 4, "moved": 2}.get(health.get("status"), 0)
    if github and not github.get("missing"):
        points += min(10, 2 * math.log10((github.get("stars") or 0) + 1))
        if github.get("archived"):
            points -= 10
        pushed = github.get("pushed")
        if pushed and (date.today() - date.fromisoformat(pushed)).days > 3 * 365:
            points -= 6
    if rating:
        points += (int(rating) - 3) * 6
    return round(points, 1)


# ---------------------------------------------------------------- discovery


def _hacker_news(query):
    url = "https://hn.algolia.com/api/v1/search?" + urllib.parse.urlencode(
        {"query": query, "tags": "story", "numericFilters": "points>40", "hitsPerPage": 80})
    found = []
    for hit in fetch_json(url, retries=1).get("hits", []):
        title, link = hit.get("title") or "", hit.get("url")
        if not link or not _LEARN.search(title) or _SPAM.search(title):
            continue
        points, year = hit.get("points") or 0, (hit.get("created_at") or "")[:4]
        found.append({"title": title, "url": link, "source": "Hacker News", "kind": "article",
                      "signal": f"{points:,} points on Hacker News ({year})", "score": 20 * math.log10(points + 1),
                      "evidence": f"https://news.ycombinator.com/item?id={hit.get('objectID')}", "level": None})
    return found


def _github(query):
    since = (date.today() - timedelta(days=730)).isoformat()
    headers = {"Accept": "application/vnd.github+json"}
    if os.environ.get("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {os.environ['GITHUB_TOKEN']}"
    url = "https://api.github.com/search/repositories?" + urllib.parse.urlencode(
        {"q": f"{query} in:name,description,topics stars:>200 pushed:>{since}", "sort": "stars", "order": "desc", "per_page": 40})
    found = []
    for repo in fetch_json(url, headers=headers, retries=0).get("items", []):
        text = f"{repo.get('name', '')} {repo.get('description') or ''}"
        if repo.get("archived") or repo.get("fork") or not _LEARN.search(text):
            continue
        stars = repo.get("stargazers_count", 0)
        found.append({"title": f"{repo['full_name']}: {(repo.get('description') or '').strip()[:110]}", "url": repo["html_url"],
                      "source": "GitHub", "kind": "project", "signal": f"{stars:,} stars, updated {(repo.get('pushed_at') or '')[:10]}",
                      "score": 18 * math.log10(stars + 1), "evidence": repo["html_url"], "level": None})
    return found


_QUERY_STOP = {"and", "for", "with", "the", "learn", "course", "tutorial", "search", "systems", "using", "models", "model", "how"}


def _openalex(query):
    since = date.today().year - 6
    topic = re.sub(r"[,|:]", " ", query).strip()
    url = "https://api.openalex.org/works?" + urllib.parse.urlencode({
        "filter": f"title.search:{topic},title.search:survey|review,from_publication_date:{since}-01-01",
        "sort": "cited_by_count:desc", "per-page": 15, "select": "id,title,publication_year,cited_by_count,doi,open_access"})
    keywords = [w for w in re.findall(r"[a-z0-9+]+", query.lower()) if len(w) > 2 and w not in _QUERY_STOP]
    need = min(2, len(keywords))
    found = []
    for work in fetch_json(url, retries=1).get("results", []):
        cites = work.get("cited_by_count") or 0
        title = (work.get("title") or "").lower()
        if cites < 20 or not title or sum(1 for k in keywords if re.search(rf"\b{re.escape(k)}s?\b", title)) < need:
            continue  # cited a lot, but not about this skill
        link = (work.get("open_access") or {}).get("oa_url") or work.get("doi") or work.get("id")
        found.append({"title": work["title"], "url": link, "source": "OpenAlex", "kind": "paper",
                      "signal": f"cited {cites:,} times (published {work.get('publication_year')})",
                      "score": 15 * math.log10(cites + 1), "evidence": work.get("id"), "level": 4})
    return found


def discover_cache(skill_id):
    return load_json(P.cache / "discover" / f"{skill_id}.json")


def discover(skill, known_urls, log=print):
    """Look for new resources for one skill. Returns and saves a ranked list of suggestions."""
    query = skill.get("discover") or skill["name"]
    research = skill.get("frontier") or re.sub(r"\(.*?\)|\b(learn|course|tutorial)\b", " ", skill["name"], flags=re.I).strip()
    searches = [("Hacker News", _hacker_news, query), ("GitHub", _github, query)]
    if skill.get("area") in FRONTIER_AREAS:
        searches.append(("OpenAlex", _openalex, research))
    found, errors = [], []
    for name, function, text in searches:
        try:
            items = function(text)
            found += items
            log(f"  {name}: {len(items)} possible resources")
        except Exception as error:
            errors.append(f"{name}: {type(error).__name__}")
            log(f"  {name} did not answer ({type(error).__name__}).")
    known = {clean_url(u) for u in known_urls}
    seen, ranked = set(), []
    for item in sorted(found, key=lambda i: -i["score"]):
        key = clean_url(item["url"])
        if key in known or key in seen:
            continue
        seen.add(key)
        site = host(item["url"])
        if _TRUSTED_HOST.search(site):
            item["score"] += 10
            item["note"] = "from a kind of site that is usually reliable"
        elif site in _MIXED_HOST:
            item["score"] -= 10
            item["note"] = "blog platform: quality varies, read before trusting"
        item["score"] = round(item["score"], 1)
        item["site"] = site
        ranked.append(item)
    ranked.sort(key=lambda i: -i["score"])
    result = {"skill": skill["id"], "when": now_iso(), "items": ranked[:24], "errors": errors}
    save_json(P.cache / "discover" / f"{skill['id']}.json", result)
    return result


def page_title(url, timeout=10):
    """The <title> of a page, to fill in a resource someone adds. '' when it cannot be read."""
    try:
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=timeout, context=SSL_CONTEXT) as response:
            head = response.read(200_000).decode("utf-8", "replace")
    except Exception:
        return ""
    match = re.search(r"<title[^>]*>(.*?)</title>", head, re.I | re.S)
    import html as _html

    return re.sub(r"\s+", " ", _html.unescape(match.group(1))).strip()[:160] if match else ""
