"""One job search: read every source, keep what matches your settings, merge it into your list,
and record market numbers from everything that was read."""
from __future__ import annotations

import csv
from collections import Counter
from datetime import datetime

from . import board, filters, market, sources, store
from .common import CATALOG, P, WRITE_LOCK, load_yaml, now_iso

_GROUPS = (
    ("title has", "title has a word you avoid"),
    ("asks for", "asks for more years than your limit"),
    ("pay tops out", "pay below your floor"),
    ("pay starts at", "pay so high that it is a senior job"),
    ("remote, but", "remote, but closed to your country"),
    ("abroad", "abroad without visa help"),
    ("posted", "too old"),
    ("level is", "senior level"),
    ("posting says", "posting has a phrase on your never list"),
    ("place is on", "place on your skip list"),
)


def reason_group(reason):
    """Shorten a hide reason to its kind, so the summary can count them."""
    return next((group for start, group in _GROUPS if reason.startswith(start)), reason)


def run(only=None, deep=False, log=print):
    from . import fx

    fx.refresh(log=log)  # live exchange rates for pay in other currencies (cached 12 hours; never stops the search)
    prefs = load_yaml(P.preferences)
    extra = (load_yaml(CATALOG / "market_boards.yaml").get("boards") or []) if deep else None
    log("Deep search: reading about 140 company boards and every job feed. This takes 2 to 4 minutes ..." if deep
        else "Looking for jobs. This takes about a minute ...")
    scope = (prefs.get("titles") or {}).get("scope") or "engineering"
    if deep:
        wanted = lambda title: filters.title_is_wanted(title, prefs)  # noqa: E731  (every posting is read; extra text requests only for these)
    elif scope == "everything":
        wanted = None
    else:
        wanted = lambda title: filters.title_is_wanted(title, prefs) or (scope == "engineering" and market.is_tech_title(title))  # noqa: E731
    jobs, boards_ok, errors = sources.collect(prefs, only=only, wanted=wanted, log=log, extra_boards=extra, everything=deep)
    log(f"Read {len(jobs)} postings. Checking them against your settings ...")

    kept, hidden, hidden_rows, near = [], {}, [], Counter()
    for job in jobs:
        verdict = filters.judge(job, prefs)
        if verdict["keep"]:
            kept.append((job, verdict))
            continue
        hidden[store.key_of(job)] = verdict["reason"]
        right_title = filters.title_is_wanted(job["title"], prefs)
        if right_title:
            near[reason_group(verdict["reason"])] += 1
        hidden_rows.append(("yes" if right_title else "", verdict["reason"], job["title"], job["company"], job["location"], job["source"], job["url"]))

    with WRITE_LOCK:
        db = store.load()
        new = store.merge(db, kept, hidden, boards_ok)
        db["last_run"] = {"when": datetime.now().strftime("%d %b %Y, %H:%M"), "at": now_iso(), "fetched": len(jobs), "kept": len(kept),
                          "new": len(new), "errors": errors, "boards": len(boards_ok), "deep": bool(deep)}
        store.save(db)
        P.jobs_dir.mkdir(parents=True, exist_ok=True)
        with open(P.hidden_csv, "w", newline="", encoding="utf-8") as handle:
            writer = csv.writer(handle)
            writer.writerow(["right_title", "why_hidden", "title", "company", "location", "source", "url"])
            writer.writerows(sorted(hidden_rows, key=lambda row: (row[0] != "yes", row[1], row[3])))
        board.write(db, prefs)

    if not only:
        try:
            market.record(jobs, prefs, log=log, label="deep" if deep else "search")
        except Exception as error:  # the job list matters more than the market numbers
            log(f"Market numbers were not saved: {type(error).__name__}: {error}")
    new.sort(key=lambda r: -r.get("score", 0))
    log(f"{len(kept)} jobs match your settings. {len(new)} are new since the last search.")
    if errors:
        log(f"{len(errors)} sources did not answer: " + "; ".join(errors))
    return {"fetched": len(jobs), "kept": len(kept), "new": [r["number"] for r in new], "near_misses": dict(near.most_common()),
            "errors": errors, "boards": len(boards_ok), "deep": bool(deep)}
