"""JobKit commands. Run from your data folder:  python3 -m jobkit <command>

    serve                start the web app (the easiest way to use everything)
    find [--deep]        look for new jobs and update the list (--deep reads about 140 company boards)
    board                rebuild jobs/board.html and open it
    list                 print jobs as text (use --status and --top)
    show 12              print everything known about job 12, with the full posting
    add --url ...        add a job you found yourself
    mark applied 12 15   change the status of one or more jobs
    start 12             make the application folder for job 12 and a resume file to fill in
    draft 12             fill that resume file with a first draft chosen from your master CV
    resume 12            check and build the resume PDF for job 12
    master               build a PDF of your whole master CV, to review it
    boards "Name" ...    find out which job-board service a company uses
    learn refresh        refresh market data, official skill lists and link checks
    plan                 print your learning plan
    init                 create starter files in an empty data folder
    export-public DIR    copy only the program (no personal data) into DIR, ready to share

Your data folder is the current folder, or the one in JOBKIT_DATA, or the one given with --data.
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

from .common import EXAMPLES, PACKAGE, P, JobKitError, dump_yaml, load_yaml, save_text


def cmd_data(args):
    """The web app's data folder: plain JSON files. An AI in the terminal can read it through this command,
    which follows "What the AI may see" (data/ai-access.json) unless you add --all yourself."""
    import json as _json

    from . import datastore

    if args.action == "path":
        print(datastore.folders())
    elif args.action == "list":
        for item in datastore.listing():
            ok = "secret" if item.get("secret") else ("readable" if datastore.readable(item["key"]) else "hidden from AI")
            print(f"{item['key']:<16} {item['bytes']:>9} bytes   {ok}")
    elif args.action == "get":
        key = args.target or ""
        if not args.all and not datastore.readable(key):
            raise JobKitError(f"'{key}' is not shared with AI (see What the AI may see in the app). Use --all only if you, not an AI, are reading it.")
        rec = datastore.get(key) or {}
        value = rec.get("value")
        if key == "profile" and not args.all and not datastore.access().get("contact"):
            value = datastore.strip_contact(value)
        print(_json.dumps(value, ensure_ascii=False, indent=2))
    elif args.action == "export":
        data = {"app": "jobkit", "version": 1, "data": datastore.all_values()}
        print(datastore.export(data, args.target)["path"])
    elif args.action == "import":
        if not args.target:
            raise JobKitError("Give the backup file:  python3 -m jobkit data import backup.json")
        pack = _json.loads(open(args.target, encoding="utf-8").read())
        for key, value in (pack.get("data") or {}).items():
            if datastore.KEY.match(key) and key not in datastore.SECRET_KEYS:
                datastore.put(key, value)
        print(f"Imported {len(pack.get('data') or {})} kinds of data into {datastore.folders()}")


def cmd_mcp(args):
    """JobKit for your AI tools (Claude Code, Gemini CLI, Codex, Claude Desktop): an MCP server on stdin/stdout."""
    from . import mcp

    mcp.serve()


def cmd_serve(args):
    from . import server

    password = os.environ.get("JOBKIT_PASSWORD") or None
    server.serve(args.host, args.port, open_browser=not args.no_open, password=password, share=args.share)


def cmd_find(args):
    from . import board, search, store

    summary = search.run(only=args.only, deep=args.deep, log=print if args.verbose else (lambda *_: None))
    print(f"\nRead {summary['fetched']} postings from {summary['boards']} company boards and the job feeds.")
    print(f"{summary['kept']} match your settings. {len(summary['new'])} are new since the last search.")
    if summary["near_misses"]:
        print("Hidden although the title was right:")
        for group, count in summary["near_misses"].items():
            print(f"  {count:>4}  {group}")
        print(f"  (the full list with reasons is in {P.rel(P.hidden_csv)})")
    if summary["errors"]:
        print(f"{len(summary['errors'])} sources did not answer:")
        for line in summary["errors"]:
            print(f"  {line}")
    db = store.load()
    if summary["new"]:
        print("\nNew jobs, best match first:")
        for number in summary["new"][: args.top]:
            print("  " + board.one_line(store.find(db, number)))
    print(f"\nBoard: {P.board_html}   (or run:  python3 -m jobkit serve)")
    if args.open:
        _open(P.board_html)


def cmd_board(args):
    from . import board, store

    path = board.write(store.load(), load_yaml(P.preferences, default={}))
    print(f"Board written: {path}")
    if not args.no_open:
        _open(path)


def cmd_list(args):
    from . import board, store

    records = list(store.load()["jobs"].values())
    if args.status != "all":
        records = [r for r in records if r["status"] == args.status and not (args.status == "new" and r.get("closed"))]
    records.sort(key=lambda r: -r.get("score", 0))
    for record in records[: args.top]:
        print(board.one_line(record))
    print(f"({len(records)} jobs with status '{args.status}'; showing {min(len(records), args.top)})")


def _need(db, ref):
    from . import store

    record = store.find(db, ref)
    if record is None:
        raise JobKitError(f"There is no job number {ref}. Run 'python3 -m jobkit list' to see the numbers.")
    return record


def cmd_show(args):
    from . import board, store

    record = _need(store.load(), args.job)
    print(board.one_line(record))
    print(f"Link: {record.get('url', '')}")
    if record.get("resume"):
        print(f"Resume: {record['resume']}")
    for line in record.get("why", []):
        print(f"  - {line}")
    for step in record.get("history", []):
        print(f"  {step['date']}: {step.get('from')} -> {step['to']}  {step.get('note', '')}")
    print("\n----- posting -----\n")
    print(record.get("description") or "(no text saved for this posting)")


def cmd_add(args):
    from . import board, filters, sources, store

    prefs = load_yaml(P.preferences)
    job = sources.from_board_url(args.url, args.company) if args.url else None
    if job is None:
        text = Path(args.file).read_text(encoding="utf-8") if args.file else ("" if sys.stdin.isatty() else sys.stdin.read())
        if not (args.company and args.title and text.strip()):
            raise JobKitError("This link cannot be read directly. Give --company, --title and the posting text (--file FILE, or pipe it in).")
        job = sources.new_job(source="manual", company=args.company, ext_id=args.url or f"{args.company}|{args.title}", title=args.title,
                              location=args.location or "", url=args.url or "", description=text.strip())
    if args.location and not job.get("location"):
        job["location"] = args.location
    db = store.load()
    record, created = store.add_manual(db, job, filters.judge(job, prefs, force=True))
    store.save(db)
    board.write(db, prefs)
    print(("Added as " if created else "Already in the list as ") + board.one_line(record))


def cmd_mark(args):
    from . import board, store

    db = store.load()
    for ref in args.jobs:
        record = _need(db, ref)
        store.set_status(record, args.status, args.note or "")
        print("  " + board.one_line(record))
    store.save(db)
    board.write(db, load_yaml(P.preferences, default={}))


def cmd_start(args):
    from . import resume, store

    db = store.load()
    record = _need(db, args.job)
    folder = resume.start(record, overwrite=args.overwrite)
    store.save(db)
    print(f"Folder: {folder}")
    print(f"Fill in: {folder / 'tailored.yaml'}   then run:  python3 -m jobkit resume {record['number']}")


def cmd_draft(args):
    from . import api, resume, store, tailor

    db = store.load()
    record = _need(db, args.job)
    folder = resume.start(record)
    drafted = tailor.draft(record)
    save_text(folder / "tailored.yaml", dump_yaml(drafted, header=api.TAILORED_HEADER))
    store.save(db)
    report = resume.check_report(drafted)
    print(f"Draft written: {folder / 'tailored.yaml'}  (fact check: {'passed' if report['ok'] else 'problems: ' + '; '.join(report['problems'])})")
    print(f"Fit with the posting: {tailor.fit(record)['score']}%. Review the draft, then run:  python3 -m jobkit resume {record['number']}")


def cmd_resume(args):
    from . import board, resume, store

    db = store.load()
    record = store.find(db, args.job)
    path = resume.folder_of(record) / "tailored.yaml" if record else Path(args.job)
    if not path.exists():
        raise JobKitError(f"No resume file at {path}. Run 'python3 -m jobkit start {args.job}' first.")
    result = resume.build(path, allow_long=args.allow_long)
    if result.get("ok") and record:
        record["resume"] = result["pdf"]
        if (resume.folder_of(record) / "notes.md").exists():
            record["notes_file"] = P.rel(resume.folder_of(record) / "notes.md")
        if record["status"] in ("new", "shortlisted", "hidden"):
            store.set_status(record, "tailored", "resume built")
        store.save(db)
        board.write(db, load_yaml(P.preferences, default={}))
    if not result.get("ok"):
        sys.exit(1)
    if args.open:
        _open(P.root / result["pdf"])


def cmd_master(args):
    from . import resume

    path = resume.build_master_review()
    print(f"Review copy of your master CV: {path}")
    if args.open:
        _open(path)


def cmd_boards(args):
    from . import discover

    discover.run(args.names)


def cmd_learn(args):
    from . import learn

    parts = {"refresh": ["market", "taxonomy", "links"], "market": ["market"], "official": ["taxonomy"], "links": ["links"]}[args.what]
    if args.force:
        parts.append("force")
    learn.refresh(parts, log=print)


def cmd_plan(args):
    from . import learn

    plan = learn.plan()
    for target in plan["targets"]:
        print(f"{target['name']}: {target['readiness']}% ready")
    print(f"\n{len(plan['steps'])} steps, about {plan['total_hours']} hours = {plan['weeks']} weeks at {plan['hours_per_week']:g} hours a week.\n")
    for step in plan["steps"][: args.top]:
        best = step["resources"][0]["title"] if step["resources"] else "-"
        print(f"  {step['start']}  {step['name']}: {step['stage_name']} ({step['hours']:g} h, {step['need']})  -> {best}")


def cmd_init(args):
    created = []
    for source, target in ((EXAMPLES / "job_preferences.example.yaml", P.preferences), (EXAMPLES / "master_cv.example.yaml", P.master_cv)):
        if not target.exists():
            shutil.copy(source, target)
            created.append(target.name)
    print(f"Data folder: {P.root}\n" + (f"Created: {', '.join(created)}" if created else "Your files already exist; nothing was changed."))
    print("Next: python3 -m jobkit serve")


PUBLIC_FILES = ["jobkit", "web", "scripts", ".github", "docs", "tests", "README.md", "CHANGELOG.md", "LICENSE", "requirements.txt", ".gitignore", "package.json"]


def privacy_scan(target):
    """Lines saying which files in `target` contain your name, email, phone or personal links."""
    person = (load_yaml(P.master_cv, default={}) or {}).get("person") or {}
    needles = [str(v) for v in (person.get("name"), person.get("email"), person.get("phone")) if v]
    needles += [link.get("url") for link in person.get("links") or [] if link.get("url")]
    needles += [n.replace("+", "").replace("-", "") for n in needles if n.startswith("+")]
    found = []
    for file in Path(target).rglob("*"):
        if file.is_file() and ".git" not in file.relative_to(target).parts:
            text = file.read_text(encoding="utf-8", errors="ignore")
            found += [f"{file.relative_to(target)}: contains '{n}'" for n in needles if n and n in text]
    return found


def cmd_export_public(args):
    """Copy only the program into a new folder and check it for personal details before you share it."""
    root, target = PACKAGE.parent, Path(args.dir).expanduser().resolve()
    if target.exists() and any(target.iterdir()):
        raise JobKitError(f"{target} is not empty. Choose a new or empty folder.")
    target.mkdir(parents=True, exist_ok=True)
    ignore = shutil.ignore_patterns("__pycache__", "*.pyc", ".DS_Store")
    for name in PUBLIC_FILES:
        source = root / name
        if source.is_dir():
            shutil.copytree(source, target / name, ignore=ignore)
        elif source.exists():
            shutil.copy2(source, target / name)
    found = privacy_scan(target)
    if found:
        print("STOP: personal details found in the copy. Remove them before sharing:")
        for line in found:
            print(f"  {line}")
        sys.exit(1)
    print(f"Public copy written to {target}. It holds only the program; no personal details were found.")
    print("Before you publish it, read README.md and LICENSE in that folder.")


def _open(path):
    try:
        subprocess.run(["open", str(path)], check=False)
    except FileNotFoundError:
        pass


def main(argv=None):
    parser = argparse.ArgumentParser(prog="python3 -m jobkit", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", help="your data folder (default: this folder, or JOBKIT_DATA)")
    commands = parser.add_subparsers(dest="command", required=True)

    p = commands.add_parser("serve", help="start the web app")
    p.add_argument("--host", default="127.0.0.1", help="127.0.0.1 = only this computer (default)")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-open", action="store_true", help="do not open the browser")
    p.add_argument("--share", action="store_true", help="let your other devices (phone, laptop) open JobKit after pairing with a code")
    p.set_defaults(run=cmd_serve)

    p = commands.add_parser("data", help="read or export the web app's data folder (for you or an AI in the terminal)")
    p.add_argument("action", choices=["path", "list", "get", "export", "import"], help="path, list, get KEY, export [FILE], import FILE")
    p.add_argument("target", nargs="?", default=None)
    p.add_argument("--all", action="store_true", help="get: ignore 'What the AI may see' (only for you, not for an AI)")
    p.set_defaults(run=cmd_data)

    p = commands.add_parser("mcp", help="let AI tools (Claude Code, Gemini CLI, Codex …) use JobKit: an MCP server on stdin/stdout")
    p.set_defaults(run=cmd_mcp)

    p = commands.add_parser("find", help="look for new jobs and update the list")
    p.add_argument("--only", help="read one source only, e.g. ashby, remotive, hn, feeds, boards, or a company name")
    p.add_argument("--deep", action="store_true", help="also read about 60 extra company boards (slower, better market data)")
    p.add_argument("--top", type=int, default=15)
    p.add_argument("--open", action="store_true")
    p.add_argument("--verbose", action="store_true")
    p.set_defaults(run=cmd_find)

    p = commands.add_parser("board", help="rebuild jobs/board.html and open it")
    p.add_argument("--no-open", action="store_true")
    p.set_defaults(run=cmd_board)

    from .store import STATUSES

    p = commands.add_parser("list", help="print jobs as text")
    p.add_argument("--status", default="new", choices=STATUSES + ["all"])
    p.add_argument("--top", type=int, default=25)
    p.set_defaults(run=cmd_list)

    p = commands.add_parser("show", help="print one job with its full posting")
    p.add_argument("job")
    p.set_defaults(run=cmd_show)

    p = commands.add_parser("add", help="add a job you found yourself")
    for flag in ("--url", "--company", "--title", "--location"):
        p.add_argument(flag)
    p.add_argument("--file", help="a text file with the posting")
    p.set_defaults(run=cmd_add)

    p = commands.add_parser("mark", help="change the status of jobs")
    p.add_argument("status", choices=STATUSES)
    p.add_argument("jobs", nargs="+")
    p.add_argument("--note")
    p.set_defaults(run=cmd_mark)

    p = commands.add_parser("start", help="make the application folder for a job")
    p.add_argument("job")
    p.add_argument("--overwrite", action="store_true")
    p.set_defaults(run=cmd_start)

    p = commands.add_parser("draft", help="write a first resume draft for a job from your master CV")
    p.add_argument("job")
    p.set_defaults(run=cmd_draft)

    p = commands.add_parser("resume", help="check and build the resume PDF for a job")
    p.add_argument("job")
    p.add_argument("--allow-long", action="store_true")
    p.add_argument("--open", action="store_true")
    p.set_defaults(run=cmd_resume)

    p = commands.add_parser("master", help="build a review PDF of the whole master CV")
    p.add_argument("--open", action="store_true")
    p.set_defaults(run=cmd_master)

    p = commands.add_parser("boards", help="find which job-board service a company uses")
    p.add_argument("names", nargs="+")
    p.set_defaults(run=cmd_boards)

    p = commands.add_parser("learn", help="refresh learning data: market, official skill lists, link checks")
    p.add_argument("what", choices=["refresh", "market", "official", "links"])
    p.add_argument("--force", action="store_true", help="check every link again, even recent ones")
    p.set_defaults(run=cmd_learn)

    p = commands.add_parser("plan", help="print your learning plan")
    p.add_argument("--top", type=int, default=20)
    p.set_defaults(run=cmd_plan)

    p = commands.add_parser("init", help="create starter files in an empty data folder")
    p.set_defaults(run=cmd_init)

    p = commands.add_parser("export-public", help="copy only the program into a folder, ready to share")
    p.add_argument("dir")
    p.set_defaults(run=cmd_export_public)

    args = parser.parse_args(argv)
    if args.data:
        P.set(args.data)
    try:
        args.run(args)
    except JobKitError as error:
        sys.exit(str(error))


if __name__ == "__main__":
    main()
