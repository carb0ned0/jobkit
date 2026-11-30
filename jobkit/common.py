"""Shared helpers: where your files live, reading and writing them safely, fetching web pages, cleaning text."""
from __future__ import annotations

import html
import json
import os
import re
import shutil
import ssl
import threading
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent
CATALOG = PACKAGE / "catalog"  # the learning catalog, job kinds and reports that ship with the program
EXAMPLES = PACKAGE / "examples"  # starter files for a new user
WEB = PACKAGE / "web"  # the web app's page, script and styles

# Sent with every request so a site can see what is calling it. No personal details.
USER_AGENT = "jobkit/0.2 (personal job search tool)"

# One writer at a time. The web app runs background tasks, so two writes could otherwise clash.
WRITE_LOCK = threading.RLock()


class JobKitError(Exception):
    """A problem the user can fix. The message is shown as it is, so it must be plain English."""


class Paths:
    """Where one person's data lives. The program and the data are kept apart, so the program can be shared."""

    def __init__(self):
        self.set(self.default())

    @staticmethod
    def default():
        if os.environ.get("JOBKIT_DATA"):
            return os.environ["JOBKIT_DATA"]
        for folder in (Path.cwd(), PACKAGE.parent):
            if (folder / "master_cv.yaml").exists() or (folder / "job_preferences.yaml").exists():
                return folder
        return Path.cwd()

    def set(self, root):
        self.root = Path(root).expanduser().resolve()
        self.master_cv = self.root / "master_cv.yaml"
        self.preferences = self.root / "job_preferences.yaml"
        self.learning = self.root / "learning.yaml"
        self.jobs_dir = self.root / "jobs"
        self.jobs_db = self.jobs_dir / "jobs.json"
        self.board_html = self.jobs_dir / "board.html"
        self.hidden_csv = self.jobs_dir / "hidden_last_run.csv"
        self.applications = self.root / "applications"
        self.market = self.root / "market"
        self.review_pdf = self.root / "master_cv_review.pdf"
        self.cache = self.root / ".jobkit" / "cache"
        self.history = self.root / ".jobkit" / "history"
        return self

    def rel(self, path):
        """A path shown relative to the data folder, for messages and links."""
        try:
            return str(Path(path).resolve().relative_to(self.root))
        except ValueError:
            return str(path)


P = Paths()


# ---------------------------------------------------------------- YAML and files


def _yaml():
    try:
        import yaml
    except ImportError as error:
        raise JobKitError("The PyYAML package is missing. Install it with:  python3 -m pip install pyyaml") from error
    return yaml


def load_yaml(path, default=None):
    """Read a YAML file. With a default, a missing file returns the default instead of failing."""
    path = Path(path)
    if not path.exists():
        if default is not None:
            return default
        raise JobKitError(f"File not found: {P.rel(path)}")
    return parse_yaml(path.read_text(encoding="utf-8"), P.rel(path))


def parse_yaml(text, where="the text"):
    yaml = _yaml()
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError as error:
        mark = getattr(error, "problem_mark", None)
        line = f" near line {mark.line + 1}" if mark else ""
        raise JobKitError(f"{where} is not valid YAML{line}: {getattr(error, 'problem', error)}") from error
    return data if data is not None else {}


def dump_yaml(data, header=""):
    text = _yaml().safe_dump(data, sort_keys=False, allow_unicode=True, width=100, default_flow_style=False)
    return (header.rstrip() + "\n\n" if header else "") + text


def save_text(path, text, keep_history=True):
    """Write a file in one step (a crash cannot leave half a file), keeping the old copy for undo."""
    path = Path(path)
    with WRITE_LOCK:
        if keep_history and path.exists():
            P.history.mkdir(parents=True, exist_ok=True)
            stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
            target = P.history / f"{path.name}.{stamp}"
            counter = 2
            while target.exists():
                target = P.history / f"{path.name}.{stamp}-{counter}"
                counter += 1
            shutil.copy2(path, target)
            for old in versions(path.name)[30:]:  # keep the newest 30 copies of each file
                (P.history / f"{path.name}.{old['id']}").unlink(missing_ok=True)
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_name(path.name + ".tmp")
        temp.write_text(text, encoding="utf-8")
        temp.replace(path)


def save_json(path, data):
    save_text(path, json.dumps(data, ensure_ascii=False, indent=1), keep_history=False)


def load_json(path, default=None):
    path = Path(path)
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return default


def versions(name):
    """Earlier copies of a file kept by save_text, newest first."""
    if not P.history.exists():
        return []
    found = []
    for copy in P.history.glob(f"{name}.*"):
        stamp = copy.name[len(name) + 1 :]
        if not re.fullmatch(r"\d{8}-\d{6}(-\d+)?", stamp):
            continue
        when = datetime.strptime(stamp[:15], "%Y%m%d-%H%M%S")
        found.append({"id": stamp, "when": when.strftime("%d %b %Y, %H:%M:%S"), "size": copy.stat().st_size})
    return sorted(found, key=lambda v: v["id"], reverse=True)


def version_text(name, version_id):
    if not re.fullmatch(r"\d{8}-\d{6}(-\d+)?", str(version_id)):
        raise JobKitError("Unknown version.")
    copy = P.history / f"{name}.{version_id}"
    if not copy.exists():
        raise JobKitError("That version no longer exists.")
    return copy.read_text(encoding="utf-8")


# ---------------------------------------------------------------- the web


def _ssl_context():
    try:
        import certifi

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


SSL_CONTEXT = _ssl_context()


def fetch(url, *, timeout=25, retries=2, headers=None):
    """Download a URL and return the raw bytes. Tries again when the error looks temporary."""
    all_headers = {"User-Agent": USER_AGENT, "Accept": "application/json, text/html;q=0.8, */*;q=0.5"}
    all_headers.update(headers or {})
    for attempt in range(retries + 1):
        try:
            request = urllib.request.Request(url, headers=all_headers)
            with urllib.request.urlopen(request, timeout=timeout, context=SSL_CONTEXT) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(2 * (attempt + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError, ssl.SSLError):
            if attempt < retries:
                time.sleep(2 * (attempt + 1))
                continue
            raise


def fetch_json(url, **options):
    return json.loads(fetch(url, **options).decode("utf-8", "replace"))


# ---------------------------------------------------------------- text

_BLOCK_END = re.compile(r"</(p|div|h[1-6]|ul|ol|tr|section|li)>|<br\s*/?>", re.I)
_LIST_ITEM = re.compile(r"<li[^>]*>", re.I)
_HEADING = re.compile(r"<h[1-6][^>]*>", re.I)
_TAG = re.compile(r"<[^>]+>")


def html_to_text(raw):
    """Turn HTML into plain text that is easy to read and to search."""
    if not raw:
        return ""
    text = str(raw)
    if "&lt;" in text and "<" not in text:  # Greenhouse sends its HTML with the tags escaped
        text = html.unescape(text)
    text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", text)
    text = _HEADING.sub("\n\n", text)
    text = _LIST_ITEM.sub("\n- ", text)
    text = _BLOCK_END.sub("\n", text)
    text = re.sub(r"(?i)<p[^>]*>", "\n", text)
    text = _TAG.sub(" ", text)
    text = html.unescape(text).replace("\xa0", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def iso_date(value):
    """Turn a date in many shapes (ISO text, seconds, milliseconds) into YYYY-MM-DD. '' if unknown."""
    if value in (None, "", 0):
        return ""
    try:
        if isinstance(value, (int, float)):
            seconds = value / 1000 if value > 1e11 else value
            return datetime.fromtimestamp(seconds, tz=timezone.utc).date().isoformat()
        text = str(value).strip()
        if re.fullmatch(r"\d{10,13}", text):
            return iso_date(int(text))
        match = re.match(r"\d{4}-\d{2}-\d{2}", text)
        if match:
            return match.group(0)
    except (ValueError, OverflowError, OSError):
        pass
    return ""


def days_ago(iso):
    """How many days ago a YYYY-MM-DD date was. None if the date is unknown."""
    if not iso:
        return None
    try:
        return (date.today() - date.fromisoformat(str(iso)[:10])).days
    except ValueError:
        return None


def today():
    return date.today().isoformat()


def now_iso():
    return datetime.now().isoformat(timespec="seconds")


def slugify(text, limit=40):
    """'Sarvam AI — AI Engineer' -> 'sarvam-ai-ai-engineer' (safe for file and folder names)."""
    slug = re.sub(r"[^a-z0-9]+", "-", str(text).lower()).strip("-")
    return slug[:limit].strip("-") or "x"


def norm(text):
    """Lower case, with every run of punctuation or spaces turned into one space."""
    return re.sub(r"[^a-z0-9+#]+", " ", str(text).lower()).strip()


def has_phrase(haystack_norm, phrase):
    """True when `phrase` appears as whole words inside text that went through norm()."""
    return f" {norm(phrase)} " in f" {haystack_norm} "


def phrase_regex(phrases):
    """One compiled pattern that finds any of the phrases as whole words in norm() text. Longest first."""
    cleaned = sorted({norm(p) for p in phrases if norm(p)}, key=len, reverse=True)
    if not cleaned:
        return re.compile(r"(?!x)x")
    body = "|".join(re.escape(p) for p in cleaned)
    return re.compile(rf"(?<![a-z0-9+#])(?:{body})(?![a-z0-9+#])")
