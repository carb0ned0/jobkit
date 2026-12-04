"""Build the data files the web app reads (web/data/). Run from the project folder:

    python3 scripts/build_data.py              # catalog, word list, examples, plus any cached checks
    python3 scripts/build_data.py --refresh    # also check every link, read GitHub stats, download
                                               # official skill lists and run a deep market search

The GitHub Action in .github/workflows/weekly-data.yml runs the second form once a week.
Nothing personal is written: only the shared catalog, link checks, public statistics and
market totals (counts and a few example job links from public job boards).
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jobkit import learn, market, taxonomy, trust  # noqa: E402
from jobkit.common import CATALOG, EXAMPLES, P, load_json, load_yaml  # noqa: E402

OUT = ROOT / "web" / "data"
WORDS = [Path("/usr/share/dict/words"), Path("/usr/share/dict/american-english")]


def write(name, data):
    path = OUT / name
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    print(f"  {name}: {len(text) // 1024} KB")


def build_catalog():
    skills = load_yaml(CATALOG / "skills.yaml")["skills"]
    roles = load_yaml(CATALOG / "roles.yaml")["roles"]
    reports = load_yaml(CATALOG / "reports.yaml").get("reports") or []
    mb = load_yaml(CATALOG / "market_boards.yaml")
    boards, seeds = mb.get("boards") or [], mb.get("seeds") or []
    for r in reports:
        if r.get("date") is not None:
            r["date"] = str(r["date"])
    data = {"skills": skills, "roles": roles, "reports": reports, "boards": boards, "seeds": seeds}
    built = datetime.now(timezone.utc).isoformat(timespec="seconds")
    old = load_json(OUT / "catalog.json") or {}
    if old.get("built") and {k: v for k, v in old.items() if k != "built"} == json.loads(json.dumps(data, default=str)):
        built = old["built"]  # nothing changed: keep the date, so the file stays the same
    write("catalog.json", {"built": built, **data})


def build_words():
    target = OUT / "words.txt"
    source = next((p for p in WORDS if p.exists()), None)
    if not source:
        if target.exists():
            print("  words.txt: kept the existing list (no dictionary on this computer)")
            return
        print("  words.txt: no dictionary found; the fact check will not block unknown words")
        return
    words = sorted({w.strip().lower() for w in source.read_text(encoding="utf-8", errors="ignore").splitlines() if 1 <= len(w.strip()) <= 24 and w.strip().isalpha()})
    target.write_text("\n".join(words), encoding="utf-8")
    print(f"  words.txt: {len(words)} words")


def build_file_list():
    """Every app file, so "Update now" can make the browser fetch fresh copies of all of them."""
    web = ROOT / "web"
    keep = lambda p: p.suffix in (".js", ".mjs", ".css", ".html", ".svg") or (p.suffix in (".json", ".txt", ".yaml") and p.parent.name == "data") or p.name == "manifest.json" or (p.parent.name == "icons" and p.suffix in (".png", ".jpg"))  # noqa: E731
    files = sorted(p.relative_to(web).as_posix() for p in web.rglob("*") if p.is_file() and keep(p))
    write("files.json", {"files": files})


def build_checks(cache_root):
    P.set(cache_root)
    urls = learn.all_urls({"custom": []})
    links = trust.link_health()
    write("links.json", {"links": {u: links[u] for u in urls if u in links}})
    gh = trust.github_cache()
    write("github.json", {"repos": gh})
    write("taxonomy.json", taxonomy.cached())


def build_market(market_dir, keep=8):
    files = sorted(Path(market_dir).glob("????-??-??.json"))[-keep:] if Path(market_dir).exists() else []
    snaps = [load_json(f) for f in files]
    write("market.json", {"snapshots": [s for s in snaps if s]})


def refresh(cache_root):
    """Run the slow checks (used by the weekly GitHub Action)."""
    P.set(cache_root)
    urls = learn.all_urls({"custom": []})
    trust.check_links(urls)
    trust.github_stats(urls)
    for step in (taxonomy.refresh_esco, taxonomy.refresh_onet):
        try:
            step()
        except Exception as error:  # one failed source must not stop the others
            print(f"  {step.__name__} failed: {error}")
    try:
        taxonomy.refresh_indeed(["GB", "DE", "CA", "US", "AU", "FR"])
    except Exception as error:
        print(f"  Indeed Hiring Lab failed: {error}")
    from jobkit import search

    shutil.copy(EXAMPLES / "job_preferences.example.yaml", P.preferences)
    try:
        search.run(deep=True)
    except Exception as error:
        print(f"  Market search failed: {error}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--refresh", action="store_true", help="run link checks, GitHub stats, official data and a deep search")
    parser.add_argument("--cache", default=None, help="folder that holds .jobkit/cache and market/ (default: a temporary folder with --refresh, else this project)")
    parser.add_argument("--no-market", action="store_true", help="do not include market snapshots")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    print("Building web/data ...")
    build_catalog()
    build_words()
    build_file_list()
    shutil.copy(EXAMPLES / "master_cv.example.yaml", OUT / "master_cv.example.yaml")
    shutil.copy(EXAMPLES / "job_preferences.example.yaml", OUT / "job_preferences.example.yaml")
    cache_root = Path(args.cache) if args.cache else (ROOT / ".data-cache" if args.refresh else ROOT)
    cache_root.mkdir(parents=True, exist_ok=True)
    if args.refresh:
        refresh(cache_root)
    build_checks(cache_root)
    if args.no_market:
        write("market.json", {"snapshots": []})
    else:
        build_market(cache_root / "market")
    print("Done.")


if __name__ == "__main__":
    main()
