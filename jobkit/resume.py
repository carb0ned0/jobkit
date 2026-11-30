"""Builds a one-page resume PDF from master_cv.yaml and one tailored.yaml file.

The tailored file only CHOOSES and REWORDS things from the master CV. Before building, this
file checks it (see check()). It stops the build when the tailored file:
  - points at something that is not in the master CV,
  - uses a line marked study-first or needs-input,
  - contains a number that is not in the master CV line it rewords,
  - names a tool or term that appears nowhere in the master CV,
  - lists a skill that is not in the master CV skills list.
New ordinary words are allowed but listed, so a person can check that they add no new claim.
This check is a safety net, not a proof. Read every resume before you send it.

The PDF is made by Chrome, which is already on this computer, from a simple HTML page.
"""
from __future__ import annotations

import html
import json
import os
import sys
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from .common import P, JobKitError, has_phrase, load_yaml, norm, slugify

SECTIONS = ["summary", "experience", "projects", "skills", "education", "publications", "certifications"]
PAGE_MM = 297 - 10 - 9  # A4 height minus the top and bottom margins set in the CSS below
BASE_PT = 9.8  # text size at scale 1.0
MIN_SCALE, MAX_SCALE = 0.92, 1.07

# ---------------------------------------------------------------- the master CV, indexed


class Master:
    def __init__(self, data):
        self.data = data
        self.person = data.get("person") or {}
        self.experience = {e["id"]: e for e in data.get("experience") or []}
        self.bullets = {b["id"]: (e, b) for e in data.get("experience") or [] for b in e.get("bullets") or []}
        self.projects = {p["id"]: p for p in data.get("projects") or []}
        self.education = {e["id"]: e for e in data.get("education") or []}
        self.publications = {p["id"]: p for p in data.get("publications") or []}
        self.certifications = {c["id"]: c for c in data.get("certifications") or []}
        self.skills = {}
        for skill in data.get("skills") or []:
            for name in [skill["name"], *(skill.get("aliases") or [])]:
                self.skills[norm(name)] = skill
        everything = " ".join(_strings(data))
        # "speech-recognition" counts as itself and also as "speech" and "recognition"
        self.stems = {_stem(part) for word in _words(everything) for part in [word, *_parts(word)]}
        self.numbers = set(_numbers(everything))


def _strings(node):
    """Every piece of text inside a nested YAML structure."""
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for value in node.values():
            yield from _strings(value)
    elif isinstance(node, (list, tuple)):
        for value in node:
            yield from _strings(value)


def _words(text):
    return re.findall(r"[A-Za-z][A-Za-z0-9+#]*(?:[./-][A-Za-z0-9+#]+)*", text)


def _parts(word):
    """The pieces of a joined word: 'speech-recognition' -> ['speech', 'recognition']."""
    pieces = [p for p in re.split(r"[./-]", word) if p]
    return pieces if len(pieces) > 1 else []


def _numbers(text):
    return [n.replace(",", "").rstrip(".") for n in re.findall(r"\d[\d,]*(?:\.\d+)?", text)]


def _stem(word):
    """A rough word root, so 'tested', 'testing' and 'tests' all count as 'test'."""
    w = word.lower()
    for ending in ("ing", "ed", "es", "s"):
        if w.endswith(ending) and len(w) - len(ending) >= 3:
            w = w[: -len(ending)]
            break
    if len(w) > 3 and w[-1] == w[-2] and w[-1] not in "aeiouls":
        w = w[:-1]  # planned -> plann -> plan
    return w.rstrip("e") if len(w) > 3 else w


# ---------------------------------------------------------------- the checks

_ENGLISH = None
# Technology names that are also ordinary English words. A capital letter marks the technology.
_TECH_IF_CAPITAL = {
    "go", "rust", "swift", "ruby", "dart", "julia", "react", "angular", "spring", "express", "spark", "hive",
    "pig", "storm", "beam", "helm", "windows", "oracle", "snowflake", "tableau", "excel", "unity", "unreal",
    "blender", "raspberry", "torch", "lambda", "sage", "bedrock", "vertex", "gemini", "claude", "cursor",
    "copilot", "llama", "falcon", "mistral", "whisper", "moonshine", "chroma", "elastic", "prometheus", "apache",
    "node", "next", "nest", "tailwind", "bootstrap", "confluence", "slack", "notion", "linear", "agile", "scrum",
    "lean", "gazebo", "isaac", "jetson", "cypress", "jest", "mocha", "postman", "swagger", "flask", "kafka",
}  # fmt: skip
# Technology names that count as technology however they are written.
_TECH_ALWAYS = {
    "python", "java", "docker", "linux", "unix", "kubernetes", "terraform", "django", "pandas", "numpy",
    "pytest", "airflow", "azure", "jenkins", "ansible", "git", "verilog", "android", "kotlin", "flutter",
    "selenium", "arduino", "redis", "mongo", "perl", "scala", "simulink", "junit", "ros", "mujoco",
}  # fmt: skip
_EXTRA_ENGLISH = {
    "app", "apps", "online", "email", "website", "startup", "startups", "workflow", "workflows", "codebase",
    "frontend", "backend", "dataset", "datasets", "onboarding", "realtime", "prototype", "prototypes",
    "internet", "smartphone", "login", "offline", "upload", "uploads", "download", "downloads",
}  # fmt: skip


def _english():
    global _ENGLISH
    if _ENGLISH is None:
        path = Path("/usr/share/dict/words")
        _ENGLISH = {line.strip().lower() for line in path.read_text(encoding="utf-8", errors="ignore").splitlines()} if path.exists() else set()
        _ENGLISH |= _EXTRA_ENGLISH
    return _ENGLISH


def _is_ordinary_word(word):
    """True for a normal English word; False for what looks like a tool, product or made-up term."""
    lower = word.lower()
    if lower in _TECH_ALWAYS or (lower in _TECH_IF_CAPITAL and word[0].isupper()):
        return False
    english = _english()
    if not english:
        return True  # no dictionary on this computer: cannot tell, so do not block
    roots = {lower, _stem(lower), _stem(lower) + "e", lower.rstrip("s"), lower[:-2] if lower.endswith("ed") else lower, lower[:-3] if lower.endswith("ing") else lower}
    return any(root in english for root in roots)


def _check_wording(new_text, allowed_numbers, master, where, problems, new_words):
    """Compare reworded text with the master CV: no new numbers, no new tools or terms."""
    for number in _numbers(new_text):
        if number not in allowed_numbers:
            problems.append(f"{where}: the number {number} is not in the master CV line it comes from")
    for word in _words(new_text):
        if _stem(word) in master.stems:
            continue
        for piece in _parts(word) or [word]:  # a joined word is fine when each of its pieces is
            if _stem(piece) in master.stems:
                continue
            if _is_ordinary_word(piece):
                new_words.setdefault(where, []).append(piece)
            else:
                problems.append(f"{where}: '{piece}' is not in the master CV. Add the fact to master_cv.yaml first, or remove the word")


def check(master, tailored):
    """Return (problems, new_words, reminders). Any problem stops the build."""
    problems, new_words, reminders = [], {}, []
    allow_study = bool(tailored.get("allow_study_first"))

    def confidence_ok(item, where):
        level = item.get("confidence", "ready")
        if level == "needs-input":
            problems.append(f"{where}: this line is waiting for facts from you ({item.get('question', 'see master_cv.yaml')})")
        elif level == "study-first" and not allow_study:
            problems.append(f"{where}: marked study-first. Study it, then change it to 'ready' in master_cv.yaml")
        elif level == "study-first":
            reminders.append(f"{where} is marked study-first. Be ready for: {item.get('prepare', 'detailed questions')}")

    summary = (tailored.get("summary") or "").strip()
    if summary:
        _check_wording(summary, master.numbers, master, "summary", problems, new_words)

    for entry in tailored.get("experience") or []:
        if entry.get("id") not in master.experience:
            problems.append(f"experience '{entry.get('id')}' is not in the master CV")
            continue
        for pick in entry.get("bullets") or []:
            pick = {"id": pick} if isinstance(pick, str) else pick
            found = master.bullets.get(pick.get("id"))
            if not found or found[0]["id"] != entry["id"]:
                problems.append(f"line '{pick.get('id')}' is not under '{entry['id']}' in the master CV")
                continue
            bullet = found[1]
            confidence_ok(bullet, pick["id"])
            if pick.get("text"):
                allowed = set(_numbers(bullet["text"] + " " + bullet.get("label", "")))
                _check_wording(pick["text"], allowed, master, pick["id"], problems, new_words)

    for pick in tailored.get("projects") or []:
        pick = {"id": pick} if isinstance(pick, str) else pick
        project = master.projects.get(pick.get("id"))
        if not project:
            problems.append(f"project '{pick.get('id')}' is not in the master CV")
            continue
        confidence_ok(project, pick["id"])
        if pick.get("text"):
            _check_wording(pick["text"], set(_numbers(project["text"])), master, pick["id"], problems, new_words)

    not_by_hand = []
    for group in tailored.get("skills") or []:
        for item in group.get("items") or []:
            skill = master.skills.get(norm(item))
            if not skill:
                problems.append(f"skill '{item}' is not in the master CV skills list")
            elif skill.get("level") != "used":
                not_by_hand.append(f"{item} ({skill.get('level')})")
    if not_by_hand:
        reminders.append("Listed skills you have not yet used by hand in a project: " + ", ".join(not_by_hand))

    for key, known in (("publications", master.publications), ("certifications", master.certifications)):
        for ref in tailored.get(key) or []:
            if ref not in known:
                problems.append(f"{key[:-1]} '{ref}' is not in the master CV")
    for section in tailored.get("sections") or []:
        if section not in SECTIONS:
            problems.append(f"unknown section '{section}'. Use: {', '.join(SECTIONS)}")
    return problems, new_words, reminders


# ---------------------------------------------------------------- HTML

_CSS = """
@page { size: A4; margin: 10mm 12mm 9mm 12mm; }
* { box-sizing: border-box; }
html { font-size: __SIZE__pt; }
body { margin: 0; color: #111; font-family: "Helvetica Neue", Helvetica, Arial, sans-serif; line-height: 1.3; }
.page { width: 186mm; }
a { color: inherit; text-decoration: none; }
header { display: flex; justify-content: space-between; align-items: flex-end; gap: 1rem; }
.name { font-size: 2.15rem; font-weight: 700; letter-spacing: .01em; line-height: 1.05; }
.contact { text-align: right; font-size: .95rem; line-height: 1.4; }
h2 { font-size: 1.02rem; font-weight: 700; text-transform: uppercase; letter-spacing: .09em; margin: .66rem 0 .3rem; padding-bottom: .1rem; border-bottom: .7pt solid #111; }
p { margin: 0; }
.entry { margin-bottom: .38rem; break-inside: avoid; }
.row { display: flex; justify-content: space-between; gap: 1rem; }
.row .r { white-space: nowrap; }
.row.sub { font-style: italic; }
ul { margin: .14rem 0 0; padding-left: 1.05rem; }
li { margin-bottom: .1rem; }
.tag { font-style: italic; }
.small { font-size: .93rem; }
.skills p { margin-bottom: .08rem; }
.flag { font-size: .85rem; font-weight: 700; color: #a15c00; }
.note { font-size: .88rem; color: #555; margin: .05rem 0 .15rem; }
"""
_MEASURE = '<script>document.documentElement.setAttribute("data-height-mm",(document.querySelector(".page").getBoundingClientRect().height*25.4/96).toFixed(1));</script>'


def _t(text):
    """Escape text for HTML, and turn **bold** into bold."""
    escaped = html.escape(str(text or "").strip(), quote=False)
    return re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", escaped)


def _link(url, shown):
    return f'<a href="{html.escape(url, quote=True)}">{_t(shown)}</a>'


def _review_notes(item):
    """Extra lines shown only in the review copy of the master CV."""
    notes = []
    level = item.get("confidence")
    if level and level != "ready":
        notes.append(f' <span class="flag">[{level}]</span>')
    for key, label in (("question", "Needs from you"), ("check", "Please check"), ("prepare", "Be ready for")):
        if item.get(key):
            notes.append(f'<div class="note"><b>{label}:</b> {_t(item[key])}</div>')
    return "".join(notes)


def render(master, tailored, scale=1.0, review=False):
    """Return the resume as one HTML page."""
    person = master.person
    parts = []
    line_one = [x for x in (person.get("phone"), _link(f"mailto:{person.get('email')}", person.get("email")) if person.get("email") else "", person.get("city")) if x]
    line_two = [_link(link["url"], link.get("show") or link["url"]) for link in person.get("links") or []]
    contact = " &nbsp;·&nbsp; ".join(_t(x) if not x.startswith("<a") else x for x in line_one)
    parts.append(f'<header><div class="name">{_t(person.get("name"))}</div><div class="contact">{contact}<br>{" &nbsp;·&nbsp; ".join(line_two)}</div></header>')

    def section(title, body):
        if body:
            parts.append(f"<h2>{title}</h2>{body}")

    for name in tailored.get("sections") or SECTIONS:
        if name == "summary":
            section("Summary", f"<p>{_t(tailored.get('summary'))}</p>" if tailored.get("summary") else "")
        elif name == "experience":
            body = []
            for entry in tailored.get("experience") or []:
                job = master.experience[entry["id"]]
                items = []
                for pick in entry.get("bullets") or []:
                    pick = {"id": pick} if isinstance(pick, str) else pick
                    bullet = master.bullets[pick["id"]][1]
                    label = f"<b>{_t(bullet['label'])}:</b> " if bullet.get("label") else ""
                    items.append(f"<li>{label}{_t(pick.get('text') or bullet['text'])}{_review_notes(bullet) if review else ''}</li>")
                body.append(
                    f'<div class="entry"><div class="row"><b>{_t(job["company"])}</b><span class="r">{_t(job.get("location"))}</span></div>'
                    f'<div class="row sub"><span>{_t(job["title"])}</span><span class="r">{_t(job.get("dates"))}</span></div>'
                    f'{_review_notes(job) if review else ""}<ul>{"".join(items)}</ul></div>'
                )
            section("Experience", "".join(body))
        elif name == "projects":
            body = []
            for pick in tailored.get("projects") or []:
                pick = {"id": pick} if isinstance(pick, str) else pick
                project = master.projects[pick["id"]]
                links = " · ".join(_link(link["url"], link["label"]) for link in project.get("links") or [])
                tech = f' <span class="tag">Tech: {_t(project["tech"])}.</span>' if project.get("tech") else ""
                body.append(
                    f'<div class="entry"><div class="row"><span><b>{_t(project["name"])}</b>, <span class="tag">{_t(project.get("tagline"))}</span></span>'
                    f'<span class="r small">{links}</span></div><p>{_t(pick.get("text") or project["text"])}{tech}</p>{_review_notes(project) if review else ""}</div>'
                )
            section("Projects", "".join(body))
        elif name == "skills":
            rows = [f"<p><b>{_t(group['group'])}:</b> {_t(', '.join(group.get('items') or []))}</p>" for group in tailored.get("skills") or [] if group.get("items")]
            section("Skills", f'<div class="skills">{"".join(rows)}</div>' if rows else "")
        elif name == "education":
            options = tailored.get("education") or {}
            body = []
            for school in master.education.values():
                courses = f'<p class="small"><b>Courses:</b> {_t(school["courses"])}</p>' if school.get("courses") and options.get("show_courses", True) else ""
                body.append(
                    f'<div class="entry"><div class="row"><b>{_t(school["school"])}</b><span class="r">{_t(school.get("location"))}</span></div>'
                    f'<div class="row sub"><span>{_t(school["degree"])}</span><span class="r">{_t(school.get("dates"))}</span></div>{courses}</div>'
                )
            section("Education", "".join(body))
        elif name == "publications":
            body = []
            for ref in tailored.get("publications") or []:
                paper = master.publications[ref]
                link = f" {_link(paper['link']['url'], paper['link']['label'])}." if paper.get("link") else ""
                body.append(f'<div class="entry"><b>{_t(paper["title"])}.</b> {_t(paper.get("venue"))}, {_t(paper.get("date"))}.{link}</div>')
            section("Publication", "".join(body))
        elif name == "certifications":
            items = []
            for ref in tailored.get("certifications") or []:
                cert = master.certifications[ref]
                text = f"{cert['name']} ({cert['by']})"
                items.append(_link(cert["url"], text) if cert.get("url") else _t(text))
            section("Certificates", f"<p>{' &nbsp;·&nbsp; '.join(items)}</p>" if items else "")

    css = _CSS.replace("__SIZE__", f"{BASE_PT * scale:.2f}")
    if review:  # the review copy runs over several pages, so let long entries split across pages
        css += ".entry { break-inside: auto; }"
    title = f"{person.get('name', 'Resume')} - Resume"
    return f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>{html.escape(title)}</title><style>{css}</style></head><body><div class="page">{"".join(parts)}</div>{_MEASURE}</body></html>'


def plain_text(page_html):
    """The resume as plain text, for pasting into application forms."""
    text = re.sub(r"(?is)<(script|style|title)[^>]*>.*?</\1>", "", page_html)
    text = re.sub(r"(?i)<h2>", "\n\n", text)
    text = re.sub(r"(?i)</(h2|div|p|li|header)>|<br>", "\n", text)
    text = re.sub(r"(?i)<li>", "- ", text)
    text = html.unescape(re.sub(r"<[^>]+>", " ", text)).replace("\xa0", " ")
    text = re.sub(r"[ \t]+", " ", text)
    return re.sub(r"\n\s*\n\s*\n+", "\n\n", re.sub(r" *\n *", "\n", text)).strip() + "\n"


# ---------------------------------------------------------------- Chrome: measure and print


_BROWSER_HELP = (
    "No Chrome-like browser was found to make the PDF. Install Google Chrome (or Microsoft Edge / Brave), "
    "or set JOBKIT_CHROME to the browser's full path, for example "
    "JOBKIT_CHROME=\"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe\"."
)


def _browser_candidates():
    """Every place a Chromium browser (Chrome, Edge, Brave, Chromium, Vivaldi) usually lives, best first."""
    names = ["google-chrome", "google-chrome-stable", "chrome", "chromium", "chromium-browser",
             "microsoft-edge", "microsoft-edge-stable", "msedge", "brave-browser", "brave", "vivaldi"]
    yield os.environ.get("JOBKIT_CHROME")
    if sys.platform == "darwin":
        apps = ["Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium",
                "Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "Brave Browser.app/Contents/MacOS/Brave Browser",
                "Vivaldi.app/Contents/MacOS/Vivaldi", "Arc.app/Contents/MacOS/Arc"]
        for root in ("/Applications", str(Path.home() / "Applications")):
            for app in apps:
                yield f"{root}/{app}"
    elif os.name == "nt":
        roots = [os.environ.get(v) for v in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA", "PROGRAMW6432")]
        exes = [r"Google\Chrome\Application\chrome.exe", r"Microsoft\Edge\Application\msedge.exe",
                r"BraveSoftware\Brave-Browser\Application\brave.exe", r"Chromium\Application\chrome.exe",
                r"Vivaldi\Application\vivaldi.exe"]
        for root in roots:
            for exe in exes:
                if root:
                    yield os.path.join(root, exe)
        yield from _windows_registry_paths()
    else:
        yield from ("/snap/bin/chromium", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/microsoft-edge")
    for name in names:
        yield shutil.which(name)


def _windows_registry_paths():
    """Windows records where chrome.exe / msedge.exe are installed under App Paths."""
    try:
        import winreg
    except ImportError:
        return
    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        for exe in ("chrome.exe", "msedge.exe", "brave.exe"):
            try:
                with winreg.OpenKey(hive, rf"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe}") as key:
                    yield winreg.QueryValue(key, None)
            except OSError:
                continue


def _chrome():
    for choice in _browser_candidates():
        if choice and Path(choice.strip('"')).is_file():
            return choice.strip('"')
    raise JobKitError(_BROWSER_HELP)


def _run_chrome(arguments):
    with tempfile.TemporaryDirectory(prefix="jobkit-chrome-") as profile:
        command = [_chrome(), "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", f"--user-data-dir={profile}", *arguments]
        return subprocess.run(command, capture_output=True, text=True, timeout=120)


def _height_mm(html_path):
    """How tall the resume is, in millimetres. None when it could not be measured."""
    result = _run_chrome(["--window-size=1000,1400", "--dump-dom", html_path.as_uri()])
    match = re.search(r'data-height-mm="([\d.]+)"', result.stdout or "")
    return float(match.group(1)) if match else None


def _print_pdf(html_path, pdf_path):
    _run_chrome(["--no-pdf-header-footer", f"--print-to-pdf={pdf_path}", html_path.as_uri()])
    if not pdf_path.exists():
        raise JobKitError(f"Chrome did not write {pdf_path}. Try the command again.")
    return len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", pdf_path.read_bytes()))


# ---------------------------------------------------------------- build


def _fit(master, tailored, html_path):
    """Choose a text size that fills one page. Returns (scale, fill) where fill 1.0 = exactly one page."""

    def fill_at(scale):
        html_path.write_text(render(master, tailored, scale), encoding="utf-8")
        height = _height_mm(html_path)
        return None if height is None else height / PAGE_MM

    scale, fill = 1.0, fill_at(1.0)
    if fill is None:
        return 1.0, None
    step = -0.02 if fill > 0.99 else 0.02
    while (fill > 0.99 and scale > MIN_SCALE) or (step > 0 and fill < 0.93 and scale < MAX_SCALE):
        candidate = round(scale + step, 2)
        candidate_fill = fill_at(candidate)
        if candidate_fill is None or (step > 0 and candidate_fill > 0.99):
            break
        scale, fill = candidate, candidate_fill
    html_path.write_text(render(master, tailored, scale), encoding="utf-8")
    return scale, fill


def _coverage(keywords, resume_text, master):
    """Which of the job's key terms appear in the resume."""
    text = norm(resume_text)
    stems = {_stem(part) for word in _words(resume_text) for part in [word, *_parts(word)]}
    present, missing = [], []
    for keyword in keywords or []:
        names = {norm(keyword)}
        skill = master.skills.get(norm(keyword))
        if skill:
            names |= {norm(skill["name"]), *(norm(a) for a in skill.get("aliases") or [])}
        exact = any(has_phrase(text, n) for n in names)
        # "deploy" also counts when the resume says "deployed" or "deployment"
        same_roots = all(_stem(word) in stems for word in _words(str(keyword))) if _words(str(keyword)) else False
        (present if exact or same_roots else missing).append(keyword)
    return present, missing


def check_report(tailored, master=None):
    """The fact check and keyword coverage, without making a PDF. Fast enough to run on every change."""
    master = master or Master(load_yaml(P.master_cv))
    problems, new_words, reminders = check(master, tailored)
    report = {"ok": not problems, "problems": problems, "new_words": {k: list(dict.fromkeys(v)) for k, v in new_words.items()}, "reminders": reminders}
    if not problems:
        present, missing = _coverage((tailored.get("job") or {}).get("keywords"), plain_text(render(master, tailored)), master)
        report.update(present=present, missing=missing)
    return report


def build(tailored_path, allow_long=False, log=print):
    """Check and build one resume. Always returns a dict; "ok" says whether the PDF was made."""
    tailored_path = Path(tailored_path).resolve()
    master = Master(load_yaml(P.master_cv))
    tailored = load_yaml(tailored_path)
    report = check_report(tailored, master)
    if report["problems"]:
        log(f"NOT BUILT. {len(report['problems'])} problem(s) in {tailored_path.name}:")
        for line in report["problems"]:
            log(f"  x {line}")
        return report

    folder = tailored_path.parent
    job = tailored.get("job") or {}
    name = re.sub(r"\s+", "_", master.person.get("name", "Resume").strip())
    company = re.sub(r"[^A-Za-z0-9]+", "_", str(job.get("company") or "")).strip("_")
    pdf_path = folder / (f"{name}_Resume_{company}.pdf" if company else f"{name}_Resume.pdf")
    html_path = folder / "resume.html"

    scale, fill = _fit(master, tailored, html_path)
    pages = _print_pdf(html_path, pdf_path)
    while pages > 1 and scale > MIN_SCALE and not allow_long:  # the measurement was a little off: shrink and retry
        scale = round(scale - 0.02, 2)
        html_path.write_text(render(master, tailored, scale), encoding="utf-8")
        pages = _print_pdf(html_path, pdf_path)
    page_html = html_path.read_text(encoding="utf-8")
    (folder / "resume.txt").write_text(plain_text(page_html), encoding="utf-8")
    report.update(pages=pages, fill=fill, scale=scale, size_pt=round(BASE_PT * scale, 1))

    if pages > 1 and not allow_long:
        over = f" It is about {round((fill - 1) * 100)}% too long." if fill and fill > 1 else ""
        message = f"The resume needs {pages} pages even at the smallest text size.{over} Remove some lines and build again."
        log(f"NOT BUILT. {message}")
        pdf_path.unlink(missing_ok=True)
        report.update(ok=False, too_long=True, problems=[message])
        return report

    report["pdf"] = P.rel(pdf_path)
    log(f"BUILT  {report['pdf']}")
    filled = f"{round(fill * 100)}% of the page used" if fill else "page fill not measured"
    log(f"  {pages} page, {filled}, text size {BASE_PT * scale:.1f} pt")
    if fill and fill < 0.88:
        log("  The page has empty space at the bottom. Add a few more lines that fit this job.")
    present, missing = report.get("present", []), report.get("missing", [])
    if present or missing:
        log(f"  Job keywords in the resume: {len(present)} of {len(present) + len(missing)}")
        if missing:
            log(f"  Not in the resume: {', '.join(missing)}  (add one only if it is true and in the master CV)")
    for where, words in report["new_words"].items():
        log(f"  New words in {where}: {', '.join(words)}  (check that they add no new claim)")
    for line in report["reminders"]:
        log(f"  Reminder: {line}")
    return report


def master_view(master=None):
    """The parts of the master CV the resume editor needs, in a simple shape."""
    master = master or Master(load_yaml(P.master_cv))
    data = master.data
    keep = ("id", "label", "text", "confidence", "question", "prepare", "check", "tags")
    groups = {}
    for skill in data.get("skills") or []:
        groups.setdefault(skill.get("group") or "Other", []).append({"name": skill["name"], "level": skill.get("level", "used")})
    return {
        "person": master.person,
        "summaries": data.get("summaries") or {},
        "experience": [
            {"id": e["id"], "company": e.get("company"), "title": e.get("title"), "dates": e.get("dates"),
             "bullets": [{k: b.get(k) for k in keep} for b in e.get("bullets") or []]}
            for e in data.get("experience") or []
        ],
        "projects": [{k: p.get(k) for k in ("id", "name", "tagline", "text", "confidence", "tech")} for p in data.get("projects") or []],
        "skills": [{"group": g, "items": items} for g, items in groups.items()],
        "publications": [{"id": p["id"], "title": p.get("title")} for p in data.get("publications") or []],
        "certifications": [{"id": c["id"], "name": c.get("name"), "by": c.get("by")} for c in data.get("certifications") or []],
        "sections": SECTIONS,
    }


# ---------------------------------------------------------------- start an application


def folder_of(record):
    return P.applications / f"{record['number']:03d}-{slugify(record['company'], 24)}-{slugify(record['title'], 36)}"


def _q(text):
    return json.dumps(str(text or ""), ensure_ascii=False)  # a JSON string is also a valid YAML string


def start(record, overwrite=False):
    """Make the application folder: job.md with the posting, and a tailored.yaml to fill in."""
    master = Master(load_yaml(P.master_cv))
    folder = folder_of(record)
    folder.mkdir(parents=True, exist_ok=True)
    facts = [
        f"# {record.get('title', '')} at {record.get('company', '')}",
        "",
        f"- Job number: {record['number']}",
        f"- Link: {record.get('url', '')}",
        f"- Place: {record.get('location') or record.get('place_note') or 'not stated'}",
        f"- Experience asked: {record.get('years_label', 'not stated')}",
        f"- Pay: {record.get('pay_label') or 'not printed'}",
        f"- Posted: {record.get('posted') or 'unknown'}",
        "",
        "## Posting",
        "",
        record.get("description") or "(no text saved)",
        "",
    ]
    (folder / "job.md").write_text("\n".join(facts), encoding="utf-8")
    record["app_dir"] = P.rel(folder)

    target = folder / "tailored.yaml"
    if target.exists() and not overwrite:
        return folder
    lines = [
        f"# Resume for job #{record['number']}: {record.get('title', '')} at {record.get('company', '')}",
        f"# Build it with:  python3 -m jobkit resume {record['number']}",
        "# Only choose and reword what is in master_cv.yaml. Never add a tool, a number or a duty.",
        "# This starts with every 'ready' line. Delete what does not fit this job and put the best lines first.",
        "",
        "job:",
        f"  number: {record['number']}",
        f"  company: {_q(record.get('company'))}",
        f"  title: {_q(record.get('title'))}",
        f"  url: {_q(record.get('url'))}",
        "  keywords: []        # the 8 to 15 skills and terms this posting cares about most",
        "",
        'summary: ""          # 2 or 3 lines written for this job, from master CV facts only',
        "",
        f"sections: [{', '.join(SECTIONS)}]",
        "",
        "experience:",
    ]
    held_back = []
    for entry in master.data.get("experience") or []:
        lines += [f"  - id: {entry['id']}", "    bullets:"]
        for bullet in entry.get("bullets") or []:
            if bullet.get("confidence", "ready") == "ready":
                lines.append(f"      - id: {bullet['id']:<24}# {bullet.get('label', '')}")
            else:
                held_back.append(f"#   {bullet['id']} ({bullet.get('confidence')}): {bullet.get('label', '')}")
    lines += ["", "projects:"]
    for project in master.data.get("projects") or []:
        if project.get("confidence", "ready") == "ready":
            lines.append(f"  - id: {project['id']:<26}# {project.get('tagline', '')}")
    lines += ["", "skills:"]
    groups = {}
    for skill in master.data.get("skills") or []:
        groups.setdefault(skill["group"], []).append(skill["name"])
    for group, names in groups.items():
        lines.append(f"  - group: {_q(group)}")
        lines.append(f"    items: [{', '.join(_q(n) for n in names)}]")
    lines += [
        "",
        "education:",
        "  show_courses: true",
        "",
        f"publications: [{', '.join(master.publications)}]",
        f"certifications: [{', '.join(master.certifications)}]",
        "",
    ]
    if held_back:
        lines += ["# Not usable yet (see master_cv.yaml):", *held_back, ""]
    target.write_text("\n".join(lines), encoding="utf-8")
    return folder


def build_master_review():
    """A PDF of the whole master CV with every flag and note, for you to read and correct."""
    data = load_yaml(P.master_cv)
    master = Master(data)
    everything = {
        "summary": " / ".join(f"[{key}] {text}" for key, text in (data.get("summaries") or {}).items()),
        "sections": SECTIONS,
        "experience": [{"id": e["id"], "bullets": [b["id"] for b in e.get("bullets") or []]} for e in data.get("experience") or []],
        "projects": [p["id"] for p in data.get("projects") or []],
        "skills": [],
        "publications": list(master.publications),
        "certifications": list(master.certifications),
    }
    groups = {}
    for skill in data.get("skills") or []:
        level = "" if skill.get("level") == "used" else f" ({skill.get('level')})"
        groups.setdefault(skill["group"], []).append(skill["name"] + level)
    everything["skills"] = [{"group": group, "items": names} for group, names in groups.items()]
    html_path = P.root / "master_cv_review.html"
    pdf_path = P.review_pdf
    html_path.write_text(render(master, everything, 1.0, review=True), encoding="utf-8")
    _print_pdf(html_path, pdf_path)
    html_path.unlink(missing_ok=True)
    return pdf_path
