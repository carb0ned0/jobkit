"""Publish your code changes to GitHub in one step. Everyone using the website gets them on their next reload.

Run from your JobKit folder (the one with your private files):

    python3 scripts/release.py "What you changed, in one line"

The first time, tell it where your public copy lives and where it goes on GitHub:

    python3 scripts/release.py "First version" --init https://github.com/<you>/jobkit.git

What it does, and it stops at the first problem:
  1. runs the Python and JavaScript tests;
  2. rebuilds web/data from the catalog;
  3. raises the version number and adds your line to CHANGELOG.md and web/version.json;
  4. copies only the program into the public folder (default ~/jobkit-public), never your files;
  5. checks that copy for your name, email, phone and links;
  6. shows what changed, makes a commit and pushes it (skip the push with --no-push).

GitHub then tests the code again and publishes the website ("Publish the web app" action).
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jobkit.__main__ import PUBLIC_FILES, privacy_scan  # noqa: E402

# Files the weekly GitHub job updates in the public repository. A release keeps GitHub's copy.
OWNED_BY_WEEKLY_JOB = {"web/data/links.json", "web/data/github.json", "web/data/taxonomy.json", "web/data/market.json"}
SKIP_PARTS = {"__pycache__", ".DS_Store", ".git", "node_modules"}


def say(text):
    print(text, flush=True)


def stop(text):
    say(f"\nSTOPPED: {text}")
    sys.exit(1)


def run(command, cwd=ROOT, check=True, quiet=False):
    result = subprocess.run(command, cwd=cwd, text=True, capture_output=True)
    if not quiet and (result.stdout.strip() or result.stderr.strip()):
        say((result.stdout + result.stderr).strip()[-3000:])
    if check and result.returncode != 0:
        stop(f"`{' '.join(command)}` failed.")
    return result


def bump(version, part):
    major, minor, patch = (int(x) for x in version.split("."))
    if part == "major":
        return f"{major + 1}.0.0"
    if part == "minor":
        return f"{major}.{minor + 1}.0"
    return f"{major}.{minor}.{patch + 1}"


def program_files():
    """Every file of the program that goes public, as paths relative to ROOT."""
    out = set()
    for name in PUBLIC_FILES:
        source = ROOT / name
        if source.is_file():
            out.add(Path(name))
        elif source.is_dir():
            out |= {p.relative_to(ROOT) for p in source.rglob("*") if p.is_file() and not SKIP_PARTS & set(p.relative_to(ROOT).parts)}
    return out


def sync(target):
    """Make the public folder hold exactly the program files (plus GitHub's weekly data)."""
    wanted = program_files()
    for rel in wanted:
        dest = target / rel
        if rel.as_posix() in OWNED_BY_WEEKLY_JOB and dest.exists():
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / rel, dest)
    removed = 0
    for name in PUBLIC_FILES:
        base = target / name
        if not base.is_dir():
            continue
        for p in base.rglob("*"):
            rel = p.relative_to(target)
            if p.is_file() and rel not in wanted and rel.as_posix() not in OWNED_BY_WEEKLY_JOB and not SKIP_PARTS & set(rel.parts):
                p.unlink()
                removed += 1
    return len(wanted), removed


def raise_version(target, version_file, args):
    """Raise the version number and add the message to CHANGELOG.md and web/version.json. Returns the new version."""
    say("4. Raising the version")
    last = run(["git", "show", "HEAD:web/version.json"], cwd=target, check=False, quiet=True)
    current = json.loads(last.stdout)["version"] if last.returncode == 0 else json.loads(version_file.read_text())["version"]
    new = bump(current, args.bump)
    today = date.today().isoformat()
    version_file.write_text(json.dumps({"version": new, "date": today, "notes": [args.message]}, indent=2) + "\n")
    changelog = ROOT / "CHANGELOG.md"
    text = changelog.read_text() if changelog.exists() else "# What changed\n\n"
    head, _, rest = text.partition("\n## ")
    changelog.write_text(f"{head.rstrip()}\n\n## {new} ({today})\n\n- {args.message}\n" + (f"\n## {rest}" if rest else ""))
    say(f"   {current} -> {new}")
    return new


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("message", help="what changed, in one plain line (shown to users in “What's new”)")
    parser.add_argument("--repo", default="~/jobkit-public", help="your public copy (a git folder); default ~/jobkit-public")
    parser.add_argument("--init", metavar="GITHUB_URL", help="first time only: make the public folder and connect it to this GitHub address")
    parser.add_argument("--bump", choices=["patch", "minor", "major"], default="patch", help="patch = small fix (default), minor = new feature, major = big change")
    parser.add_argument("--no-push", action="store_true", help="commit, but do not push to GitHub")
    parser.add_argument("--keep-version", action="store_true", help="publish the version already in web/version.json, with its notes (no raise, no new CHANGELOG line)")
    parser.add_argument("--skip-tests", action="store_true", help="not recommended")
    args = parser.parse_args()
    target = Path(args.repo).expanduser().resolve()
    python = sys.executable
    if shutil.which("git") is None:
        stop("git is not installed. On a Mac run: xcode-select --install")

    say("1. Preparing the public folder")
    if args.init:
        target.mkdir(parents=True, exist_ok=True)
        if not (target / ".git").exists():
            run(["git", "init", "-b", "main"], cwd=target)
            run(["git", "remote", "add", "origin", args.init], cwd=target)
            run(["git", "fetch", "origin"], cwd=target, check=False)
            if run(["git", "rev-parse", "--verify", "origin/main"], cwd=target, check=False, quiet=True).returncode == 0:
                run(["git", "checkout", "-B", "main", "origin/main"], cwd=target)
    if not (target / ".git").exists():
        stop(f"{target} is not a git folder yet. Run once with --init https://github.com/<you>/jobkit.git")
    if run(["git", "remote"], cwd=target, quiet=True).stdout.strip():
        run(["git", "pull", "--rebase", "origin", "main"], cwd=target, check=False)  # bring in the weekly data first

    if not args.skip_tests:
        say("2. Running the tests")
        run([python, "-m", "unittest", "discover", "-s", "tests"])
        if shutil.which("node"):
            run(["node", "--test", *[str(p) for p in sorted((ROOT / "tests/js").glob("*.test.js"))]])
        else:
            say("   Node.js is not installed, so the JavaScript tests run only on GitHub.")

    say("3. Rebuilding web/data from the catalog")
    run([python, "scripts/build_data.py"], quiet=True)

    version_file = ROOT / "web" / "version.json"
    if args.keep_version:
        new = json.loads(version_file.read_text())["version"]
        say(f"4. Keeping version {new} and its notes")
    else:
        new = raise_version(target, version_file, args)

    say("5. Copying the program (never your private files)")
    copied, removed = sync(target)
    say(f"   {copied} files copied, {removed} old files removed")

    say("6. Checking the copy for personal details")
    found = privacy_scan(target)
    if found:
        for line in found:
            say(f"   {line}")
        run(["git", "reset", "--hard", "-q"], cwd=target, check=False, quiet=True)  # undo the copy; nothing was committed
        run(["git", "clean", "-fdq"], cwd=target, check=False, quiet=True)
        stop("personal details were found in the public copy. Remove them, then run this again.")
    say("   none found")

    say("7. Saving to git")
    run(["git", "add", "-A"], cwd=target, quiet=True)
    status = run(["git", "status", "--short"], cwd=target, quiet=True).stdout.strip()
    if not status:
        say("   Nothing changed since the last release.")
        return
    say("\n".join("   " + line for line in status.splitlines()[:40]) + ("\n   …" if status.count("\n") > 40 else ""))
    run(["git", "commit", "-m", f"v{new}: {args.message}"], cwd=target, quiet=True)
    if args.no_push:
        say(f"\nCommitted v{new} in {target}. Push it when ready:  cd {target} && git push")
        return
    say("8. Pushing to GitHub")
    run(["git", "push", "-u", "origin", "main"], cwd=target)
    say(f"\nDone: v{new} is on GitHub. The website updates in about 2 minutes (see the Actions tab).")
    say("People using the site get it on their next reload; the app tells them a new version is ready.")


if __name__ == "__main__":
    main()
