"""Background work for the web app (searches, resume builds, link checks), and the timer that
runs the job search on a schedule while the app is open."""
from __future__ import annotations

import secrets
import threading
import time
import traceback
from datetime import datetime, timedelta

from . import store
from .common import JobKitError, P, load_yaml, now_iso


class Tasks:
    def __init__(self):
        self._items = {}
        self._lock = threading.Lock()

    def start(self, kind, label, work):
        """Run work(log) in the background. One task of each kind at a time: a second start returns the running one."""
        with self._lock:
            running = next((t for t in self._items.values() if t["kind"] == kind and t["status"] == "running"), None)
            if running:
                return running
            task = {"id": secrets.token_hex(5), "kind": kind, "label": label, "status": "running", "log": [], "result": None,
                    "error": None, "started": now_iso(), "finished": None}
            self._items[task["id"]] = task
            finished = sorted((t for t in self._items.values() if t["status"] != "running"), key=lambda t: t["started"])
            for old in finished[:-40]:
                self._items.pop(old["id"], None)

        def log(*parts):
            task["log"].append(" ".join(str(p) for p in parts))
            del task["log"][:-400]

        def run():
            try:
                task["result"] = work(log)
                task["status"] = "done"
            except JobKitError as error:
                task["error"], task["status"] = str(error), "failed"
            except BaseException as error:  # also catches SystemExit raised by older command-line code
                task["error"], task["status"] = f"{type(error).__name__}: {error}", "failed"
                traceback.print_exc()
            finally:
                task["finished"] = now_iso()

        threading.Thread(target=run, name=f"jobkit-{kind}", daemon=True).start()
        return task

    def get(self, task_id):
        return self._items.get(task_id)

    def recent(self):
        return sorted(self._items.values(), key=lambda t: t["started"], reverse=True)[:20]


def public(task, full=False):
    if not task:
        return None
    out = {k: task[k] for k in ("id", "kind", "label", "status", "error", "started", "finished")}
    out["log"] = task["log"] if full else task["log"][-6:]
    out["result"] = task["result"] if full else None
    return out


class Scheduler(threading.Thread):
    """Runs the job search every N hours while the app is open (Settings > Automation)."""

    def __init__(self, start_search):
        super().__init__(name="jobkit-scheduler", daemon=True)
        self.start_search = start_search
        self.next_run = None

    def run(self):
        time.sleep(5)
        while True:
            try:
                self.tick()
            except Exception:
                traceback.print_exc()
            time.sleep(60)

    def tick(self):
        prefs = load_yaml(P.preferences, default={}) or {}
        hours = float((prefs.get("automation") or {}).get("search_every_hours") or 0)
        if hours <= 0:
            self.next_run = None
            return
        last = (store.load().get("last_run") or {}).get("at")
        due = datetime.fromisoformat(last) + timedelta(hours=hours) if last else datetime.now()
        self.next_run = due.isoformat(timespec="minutes")
        if datetime.now() >= due:
            self.start_search()
