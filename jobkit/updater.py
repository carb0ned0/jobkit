"""One-click updates for a copy of JobKit cloned from GitHub.

How it works (no GitHub account or token needed):
  - check(): `git fetch` from the clone's own `origin`, then compare this copy with the branch it follows,
    and read the new version number and notes from that branch's web/version.json.
  - apply(): move this copy forward to that branch (`git merge --ff-only`). It refuses when you changed program
    files yourself, so nothing of yours is lost. Your data is never in git (see .gitignore), so it is untouched.
  - restart_soon(): start the server again with the same settings, so the new code runs.

It never runs pip or any other installer. If requirements.txt changed, it says so.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

from .common import JobKitError

ROOT = Path(__file__).resolve().parent.parent
CHECK_EVERY = 30 * 60  # seconds between real checks (git fetch); "Check now" skips the wait
_cache = {"at": 0.0, "root": None, "result": None}
_lock = threading.Lock()


def _git(root, *args, timeout=30):
    try:
        return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, timeout=timeout,
                              env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "LC_ALL": "C"})
    except subprocess.TimeoutExpired:
        return subprocess.CompletedProcess(args, 124, "", "git took too long (no answer from GitHub?)")


def _version(text):
    try:
        data = json.loads(text)
        return {"version": str(data.get("version") or ""), "date": str(data.get("date") or ""), "notes": [str(n) for n in data.get("notes") or []][:8]}
    except (ValueError, AttributeError):
        return {"version": "", "date": "", "notes": []}


def local_version(root=ROOT):
    try:
        return _version((Path(root) / "web" / "version.json").read_text(encoding="utf-8"))
    except OSError:
        return {"version": "", "date": "", "notes": []}


def is_clone(root=ROOT):
    return bool(shutil.which("git")) and (Path(root) / ".git").exists()


def _upstream(root):
    r = _git(root, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
    if r.returncode == 0 and r.stdout.strip():
        return r.stdout.strip()
    branch = _git(root, "rev-parse", "--abbrev-ref", "HEAD").stdout.strip() or "main"
    return f"origin/{branch}"


def _changed(root):
    """Program files you changed yourself (tracked files only; your data folders are not tracked)."""
    r = _git(root, "status", "--porcelain", "--untracked-files=no")
    return [line[3:].strip() for line in r.stdout.splitlines() if line.strip()]


def _count(root, spec):
    r = _git(root, "rev-list", "--count", spec)
    try:
        return int(r.stdout.strip())
    except ValueError:
        return 0


def check(force=False, root=ROOT):
    """Is a newer version on GitHub? Returns a dict for the app (never raises)."""
    current = local_version(root)
    if not is_clone(root):
        return {"git": False, "current": current["version"],
                "how": "This copy was not made with git clone, so it cannot update itself. Download the new version from the project's GitHub page, or install it again with: git clone <address>"}
    with _lock:
        if not force and _cache["result"] and _cache["root"] == str(root) and time.time() - _cache["at"] < CHECK_EVERY:
            return {**_cache["result"], "cached": True}
        fetch = _git(root, "fetch", "--quiet", "origin", timeout=40)
        up = _upstream(root)
        result = {"git": True, "current": current["version"], "branch": up, "checked": time.time()}
        if fetch.returncode != 0:
            result.update(available=False, error=f"Could not reach GitHub to check: {(fetch.stderr or fetch.stdout).strip()[:300]}")
            return result
        behind, ahead = _count(root, f"HEAD..{up}"), _count(root, f"{up}..HEAD")
        latest = _version(_git(root, "show", f"{up}:web/version.json").stdout)
        changed = _changed(root)
        blocked = ""
        if behind and ahead:
            blocked = f"This copy has {ahead} change(s) of its own that are not on GitHub, so it cannot update by itself. In Terminal, in the JobKit folder, run: git pull"
        elif behind and changed:
            shown = ", ".join(changed[:5]) + (" and more" if len(changed) > 5 else "")
            blocked = f"You changed {len(changed)} program file(s) ({shown}). To update, undo those changes, or keep them aside with: git stash"
        result.update(available=behind > 0, behind=behind, latest=latest["version"] or current["version"], date=latest["date"],
                      notes=latest["notes"], blocked=blocked, changed=changed[:20])
        _cache.update(at=time.time(), root=str(root), result=result)
        return result


def _digest(path):
    try:
        return hashlib.sha256(Path(path).read_bytes()).hexdigest()
    except OSError:
        return ""


def apply(root=ROOT):
    """Install the newer version. Raises JobKitError with a plain reason when it cannot."""
    info = check(force=True, root=root)
    if not info.get("git"):
        raise JobKitError(info["how"])
    if info.get("error"):
        raise JobKitError(info["error"])
    if not info.get("available"):
        return {"ok": True, "updated": False, "version": info["current"], "message": "You already have the newest version."}
    if info.get("blocked"):
        raise JobKitError(info["blocked"])
    before = _digest(Path(root) / "requirements.txt")
    merge = _git(root, "merge", "--ff-only", "--quiet", info["branch"], timeout=120)
    if merge.returncode != 0:
        raise JobKitError(f"The update could not be installed, and nothing was changed. Git said: {(merge.stderr or merge.stdout).strip()[:400]}")
    _cache["result"] = None
    new = local_version(root)
    return {"ok": True, "updated": True, "version": new["version"], "notes": new["notes"], "date": new["date"],
            "requirements_changed": before != _digest(Path(root) / "requirements.txt"),
            "pip": f"{Path(sys.executable).name} -m pip install -r requirements.txt"}


def restart_command(argv=None, port=None):
    """The command that starts this server again: same settings, no new browser tab, the same port."""
    args = list(sys.argv[1:] if argv is None else argv)
    if port:
        if "--port" in args:
            i = args.index("--port")
            args[i + 1:i + 2] = [str(port)]
        else:
            args += ["--port", str(port)]
    if "--no-open" not in args:
        args.append("--no-open")
    return [sys.executable, "-m", "jobkit", *args]


def restart_soon(port=None, delay=0.8, root=ROOT):
    """Replace this process with a fresh one running the new code (after the answer is sent)."""
    command = restart_command(port=port)

    def go():
        os.chdir(root)
        sys.stdout.flush()
        os.execv(command[0], command)

    threading.Timer(delay, go).start()
    return command
