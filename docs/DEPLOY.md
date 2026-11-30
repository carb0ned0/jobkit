# Deploy JobKit on GitHub and publish updates

This guide is for the owner of the site. It takes about 15 minutes the first time. After that,
one command publishes every change.

How it fits together:

```text
Your JobKit folder (private files + program)
        │  python3 scripts/release.py "what changed"
        ▼  (tests → privacy check → copy of the program only)
~/jobkit-public  (a git folder with the program, no personal files)
        │  git push
        ▼
GitHub repository  ──►  "Publish the web app" action: tests again, then publishes web/
        │                        ▼
        │               https://<you>.github.io/jobkit/   ← everyone uses this
        │
        └──►  "Weekly data refresh" action (Mondays): link checks, official skill lists,
              market numbers → saved into web/data → site published again
```

Your private files (master CV, jobs, applications, Amazon material) never leave your computer.
The release script copies only the program, and checks the copy for your name, email, phone and
links before anything is pushed.

## What you need (once)

1. **A GitHub account.** Free.
2. **git** on your Mac. Open Terminal and type `git --version`. If it asks to install the
   developer tools, say yes.
3. **Sign in to GitHub from Terminal**, so `git push` works. The easiest way is the GitHub
   command-line tool:
   ```bash
   brew install gh
   ```
   ```bash
   gh auth login
   ```
   Choose GitHub.com, HTTPS, and sign in with your browser.
4. **Node.js** (optional). It runs the JavaScript tests on your Mac before you publish. Without
   it, they still run on GitHub. Install with `brew install node`.

## First deploy

1. **Make an empty repository on GitHub.** On github.com press **New repository**. Name it
   `jobkit`. Choose **Public** (GitHub Pages is free for public repositories). Do not add a
   README, licence or .gitignore. Press **Create repository** and copy its address, for example
   `https://github.com/<you>/jobkit.git`.
2. **Publish the first version.** In Terminal, in your JobKit folder:
   ```bash
   python3 scripts/release.py "First version" --init https://github.com/<you>/jobkit.git
   ```
   It runs the tests, makes `~/jobkit-public`, checks it for personal details, commits and
   pushes. (If `python3` says PyYAML is missing, use the Python that has it, for example
   `/opt/anaconda3/bin/python3`.)
3. **Turn on GitHub Pages.** On GitHub open your repository → **Settings** → **Pages**. Under
   **Source** choose **GitHub Actions**.
4. **Start the first publish.** Open the **Actions** tab → **Publish the web app** → **Run
   workflow**. It takes about 2 minutes. A green tick means it worked.
5. **Open your site:** `https://<you>.github.io/jobkit/`. Share this link with anyone.
6. **Fill the weekly data now** (optional): **Actions** → **Weekly data refresh** → **Run
   workflow**. It takes 10 to 30 minutes and then publishes again.

## Publishing a change (every time)

Change the code in your JobKit folder (or ask Claude to). Then:

```bash
python3 scripts/release.py "Fixed the pay filter for monthly salaries"
```

That is all. Write the line for your users: it appears in the app under "What's new".

- Small fix: nothing extra. New feature: add `--bump minor`. Big change: `--bump major`.
- To look before pushing: add `--no-push`, check `~/jobkit-public`, then `cd ~/jobkit-public && git push`.
- If a test fails or personal details are found, it stops and pushes nothing. Fix it and run again.

What your users see: the next time they open or reload the site, they have the new version.
If the site is already open, a box says "Version x.y.z is ready" with an **Update now** button.
Their data is never touched by an update.

## Changing the learning catalog

Edit `jobkit/catalog/skills.yaml`, `roles.yaml` or `reports.yaml`, then run
`python3 -m jobkit learn links` to check new links, then release as above. The release rebuilds
`web/data/catalog.json` for you.

## People who want their own copy

Anyone can use your site directly. Someone who wants their own site presses **Fork** on your
repository, then turns on Pages in their fork (Settings → Pages → Source: GitHub Actions). Their
fork has the action "Get updates from the original project", which brings in your releases every
day and publishes their site again. They can also press **Sync fork** on GitHub at any time.
The details are in [USER-GUIDE.md](USER-GUIDE.md).

## The actions, in short

| Action | When | What it does |
|---|---|---|
| Publish the web app | every push to `main`, or by hand | runs the Python and JavaScript tests, then publishes `web/` |
| Weekly data refresh | Mondays 03:17 UTC, or by hand | checks links, GitHub stats, O*NET, ESCO, Indeed; runs a deep job search with the example settings; saves `web/data`; publishes again |
| Get updates from the original project | daily, forks only | syncs a fork with your repository and republishes it |

## When something goes wrong

| What you see | What to do |
|---|---|
| `release.py` stops at the tests | Read the last lines; fix the code; run again. Nothing was pushed. |
| `release.py` finds personal details | It names the file. Remove the detail from that file in your JobKit folder, then run again. |
| `git push` asks for a password or is refused | Run `gh auth login` again. |
| `git push` says "rejected" | The weekly job saved new data. Run `cd ~/jobkit-public && git pull --rebase`, then the release again. |
| Red cross in the Actions tab | Open it and read the red step. A failed test blocks publishing, so the site keeps the last good version. |
| The site shows an old version | Wait 10 minutes (GitHub caches files), then reload. |
| The site shows a 404 page | Settings → Pages: the source must be **GitHub Actions**, and the publish action must have run once. |
| A user's app looks broken after an update | Ask them to open **App settings and tests** → **Run all tests**, press **Copy the test results**, and send you the text. It contains no personal data. |
