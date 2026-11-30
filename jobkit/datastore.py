"""The data folder for the web app when it runs on your computer (python3 -m jobkit serve).

    data/
      app/<key>.json      one file per kind of data (profile, jobs, learning, courses …), plain JSON
      app/.history/       the last 20 versions of each file
      secrets.json        AI keys and job-source keys (never exported, readable only by you)
      inbox/              drop a backup or files here, then press Import in the app
      exports/            backups made with Export
      ai-access.json      what an AI may read from this folder (mirrors "What the AI may see")
      devices.json        phones and other computers you paired (only with  serve --share)

Writes are atomic (a temporary file, then a rename), so a crash never leaves half a file.
"""
from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path

from .common import P, JobKitError

KEY = re.compile(r"^[a-z0-9_]{1,40}$")
SECRET_KEYS = {"ai", "source_keys"}
HISTORY = 20
# Which data keys hold which kind of data, for "What the AI may see" (contact details live in the profile).
KIND_OF_KEY = {"profile": "cv", "apps": "cv", "jobs": "jobs", "postings": "jobs", "lastfetch": "jobs", "hidden": "jobs", "snaps": "jobs", "research_log": "jobs", "insights": "jobs",
               "learning": "learning", "courses": "learning", "reviews": "learning", "tests": "learning", "plan2": "learning", "analysis": "learning", "library_finds": "learning",
               "memory": "notes", "meta": "notes", "workflow": "notes", "prefs": "jobs"}


def root():
    return Path(os.environ.get("JOBKIT_DATA_DIR") or (P.root / "data")).resolve()


def folders():
    r = root()
    for sub in ("app", "app/.history", "inbox", "exports"):
        (r / sub).mkdir(parents=True, exist_ok=True)
    return r


def _check(key):
    if not KEY.match(str(key or "")):
        raise JobKitError("That is not a known kind of data.")


def _atomic(path, data, private=False):
    tmp = path.with_suffix(path.suffix + f".tmp{os.getpid()}")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    if private:
        os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def get(key):
    """Return {"value", "at"} or None."""
    _check(key)
    r = folders()
    if key in SECRET_KEYS:
        return (read_json(r / "secrets.json") or {}).get(key)
    path = r / "app" / f"{key}.json"
    return read_json(path)


def put(key, value, at=None):
    _check(key)
    r = folders()
    rec = {"at": float(at or time.time() * 1000), "value": value}
    if key in SECRET_KEYS:
        secrets = read_json(r / "secrets.json") or {}
        secrets[key] = rec
        _atomic(r / "secrets.json", secrets, private=True)
        return {"at": rec["at"]}
    path = r / "app" / f"{key}.json"
    if path.exists():  # keep the version before this one
        hist = r / "app" / ".history"
        os.replace(path, hist / f"{key}.{time.time_ns()}.json")
        old = sorted(hist.glob(f"{key}.*.json"))
        for extra in old[:-HISTORY]:
            extra.unlink(missing_ok=True)
    _atomic(path, rec)
    return {"at": rec["at"]}


def listing():
    r = folders()
    out = []
    for path in sorted((r / "app").glob("*.json")):
        rec = read_json(path) or {}
        out.append({"key": path.stem, "at": rec.get("at"), "bytes": path.stat().st_size})
    for key, rec in (read_json(r / "secrets.json") or {}).items():
        out.append({"key": key, "at": rec.get("at"), "bytes": 0, "secret": True})
    return out


def all_values():
    """Every key and its value (no secrets), for a backup or a first sync."""
    r = folders()
    return {path.stem: (read_json(path) or {}).get("value") for path in sorted((r / "app").glob("*.json"))}


def read_json(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


# ---------------------------------------------------------------- inbox and exports

def inbox():
    r = folders()
    return [{"name": p.name, "bytes": p.stat().st_size, "modified": p.stat().st_mtime} for p in sorted((r / "inbox").iterdir()) if p.is_file() and not p.name.startswith(".")]


def read_inbox(name):
    r = folders()
    path = (r / "inbox" / str(name)).resolve()
    if not path.is_file() or path.parent != (r / "inbox").resolve():
        raise JobKitError("That file is not in the inbox folder.")
    if path.stat().st_size > 30_000_000:
        raise JobKitError("That file is too large (over 30 MB).")
    return {"name": path.name, "text": path.read_text(encoding="utf-8", errors="replace")}


def export(data, name=None):
    r = folders()
    stamp = time.strftime("%Y-%m-%d-%H%M")
    safe = re.sub(r"[^\w.-]+", "-", str(name or f"jobkit-backup-{stamp}.json"))[:80] or f"jobkit-backup-{stamp}.json"
    if not safe.endswith(".json"):
        safe += ".json"
    path = r / "exports" / safe
    _atomic(path, data)
    return {"path": str(path), "name": safe}


# ---------------------------------------------------------------- what an AI may read

def set_access(share):
    r = folders()
    allowed = {k: bool(v) for k, v in (share or {}).items()}
    _atomic(r / "ai-access.json", {"share": allowed, "updated": time.strftime("%Y-%m-%d %H:%M"),
                                   "note": "Written by JobKit from 'What the AI may see'. The `jobkit data` command follows it."})
    return allowed


def access():
    return (read_json(root() / "ai-access.json") or {}).get("share") or {"contact": False, "cv": True, "jobs": True, "learning": True, "notes": True}


def readable(key):
    """May an AI read this key (through `jobkit data`)? Secrets never."""
    if key in SECRET_KEYS:
        return False
    kind = KIND_OF_KEY.get(key, "notes")
    return access().get(kind, True) is not False


def strip_contact(value):
    """Remove name, email, phone and links from a profile, when contact details are not shared."""
    if not isinstance(value, dict):
        return value
    v = json.loads(json.dumps(value))
    person = (v.get("data") or v).get("person") if isinstance(v.get("data") or v, dict) else None
    if isinstance(person, dict):
        for k in ("name", "email", "phone", "links", "linkedin", "github", "website"):
            if k in person:
                person[k] = "[hidden]"
    if isinstance(v.get("raw"), str):
        v["raw"] = "[hidden: contact details are not shared with AI]"
    return v
