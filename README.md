# JobKit

A job search workspace for any field (engineering first, but sales, support, healthcare, teaching and more work too). It finds jobs, keeps one list of your applications, makes a
one-page resume for each job from your own facts, and builds a learning plan and courses from
what employers actually ask for.

It runs two ways, from the same code:

- **In your browser** (`web/`): a free website on GitHub Pages. Your data stays in your own
  browser. Works with any AI model, or with no API key at all.
- **On your computer** (`jobkit/`, Python): the same features with your files in a folder, PDFs
  printed by Chrome, and command-line tools.

## What it does

- **Find jobs.** Reads about 80 company job boards (Greenhouse, Lever, Ashby, Workable,
  SmartRecruiters), public job feeds and Hacker News "Who is hiring", then filters them by your
  rules (titles, years of experience, pay floor, places, visa help). A deep search reads about
  140 boards.
- **One-click workflow.** Find jobs → pick the best → draft each resume → reword with AI → build
  the one-page resume → notes and cover note → ready to apply. Each step can be **Auto**,
  **Wait for me** (you check or choose first) or **Off**. It can run on a timer while the page is
  open.
- **Resume studio.** Keeps every true fact about you in one master CV. For each job it drafts a
  one-page resume by choosing and ordering your own lines. A fact check refuses any tool, number
  or skill that is not in your master CV, also in text written by AI.
- **AI, your way.** Claude, Gemini, OpenAI, OpenRouter, Groq, Mistral, DeepSeek, xAI, Ollama, LM Studio, a terminal AI tool on your
  own computer (Claude Code, Gemini CLI or Codex CLI, with your own plan), or **copy and paste**
  with the chat app you already use (no key needed). The top bar shows the AI's real state and the
  provider's exact error message. AI rewords lines, reads job text from any site,
  writes cover notes and form answers, prepares you for interviews, builds courses and sorts the
  resources you add.
- **Learning.** Measures which skills each kind of job requires or prefers, compares that with
  your level, and gives you an ordered plan. Each skill can become a **course** of modules with
  **Theory**, **Practice** and **Next** parts. The **course builder** makes a whole course in one go,
  or several courses one after another: the outline, every lesson, practice sets, pre-checks, unit
  tests, a placement test, a final exam, project guides, a cheat sheet with glossary and interview
  questions, or only the parts you choose, with options for level, length, practice, tests, sources,
  language and pace. A dashboard shows your progress, study time and next lesson.
- **An app on every screen.** Phones get a bottom bar, large titles, back buttons and bottom sheets you
  pull down to close; tablets a rail; computers the full menu and keyboard shortcuts (Ctrl/⌘+K searches
  everything). Install it from the browser on Android, iPhone, iPad, Windows, macOS, Linux and ChromeOS:
  its own icon, full screen, offline, and a share target for links and posts from other apps. Built to
  WCAG 2.2 AA and checked with axe-core, at 320 to 1440 px and on phones held sideways.
- **Works with your AI tools.** Copy-and-paste steps open ChatGPT, Claude, Gemini or Perplexity with
  the prompt ready. Claude Code, Gemini CLI, Codex, Claude Desktop and other MCP apps can use JobKit
  through `python3 -m jobkit mcp` (search and add jobs, read your CV and courses, write lessons),
  following what you let the AI see.
- **Job market research.** Keeps every posting it reads for 30 days, with filters, presets,
  trends and AI insights. Each run suggests more company boards, checked live before they are added.
- **Skills, tests and a plan.** AI research on the skills your target jobs need, placement tests,
  spaced review, and a week-by-week plan with a job-ready date for each target.
- **Your data, your devices.** Under `python3 -m jobkit serve` your data is plain files in a `data/` folder (with inbox and exports). Pair your phone with a code (`serve --share`), install it to the home screen, and study offline.
- **Demo.** A sample person with jobs, applications and a course, to try every button without
  touching your own data.
- **Trustworthy resources.** About 260 hand-picked resources across 33 skills, most of them free.
  Links and GitHub activity are checked every week. "Find more resources" searches Hacker News,
  GitHub and OpenAlex and shows the evidence for each find. Nothing joins your list until you
  accept it.

JobKit never sends applications for you. Forms ask things only you can answer, many have robot
checks, and you should read every resume before it goes out.

## Use it in the browser

Open the website (for example `https://<your-user>.github.io/jobkit/`), choose **Start with
examples**, and replace the example person with your own facts on the **Master CV** page. Or load
your files from the desktop version on the first screen.

- Your data is saved in your browser only (IndexedDB). Use **Your data → Download backup** now and
  then, and to move to another computer.
- **AI model** page: choose a provider and paste your key, or choose **copy and paste**. A Claude
  Pro or ChatGPT Plus plan does not include an API key; Google AI Studio gives a free Gemini key
  with daily limits.
- Two job feeds (Himalayas and Working Nomads) do not allow reading from a web page, so only the
  desktop version reads them.

## Guides

- **[docs/USER-GUIDE.md](docs/USER-GUIDE.md)**: for everyone who uses the site. Setting up your
  profile, AI and search, everyday use, backups, updates, your own copy, and fixing problems.
- **[docs/DEPLOY.md](docs/DEPLOY.md)**: for the site owner. First deploy on GitHub Pages, and
  publishing every change with one command:
  `python3 scripts/release.py "what changed"`.
- **[CHANGELOG.md](CHANGELOG.md)**: what changed in each version.

Users get each new version the next time they open the site, and the app tells them when one is
ready. People with their own fork get updates daily from the "Get updates from the original
project" action. Inside the app, **App settings and tests** checks every part of the tool and
says how to fix what does not work.

## Use it on your computer

You need Python 3.10 or newer, and Google Chrome (or Chromium, Edge or Brave) for PDFs.

Install it with git, so it can update itself. On this repository's GitHub page, press the green
**Code** button and copy the address, then:

```bash
git clone <the address you copied>
cd jobkit
python3 -m pip install -r requirements.txt
python3 -m jobkit serve
```

The app opens at `http://127.0.0.1:8765/web/` (if that port is busy, JobKit uses the next free one
and prints the address). Your data stays in the `data/` folder next to the app, which git never
touches.

**Updates are one click.** When a new version is on GitHub, the app shows **Version x.y.z is ready**.
Press **Update now**: JobKit downloads the new files, restarts and shows what is new. You can also
check in **Settings and tests → App version and updates**. If you changed program files yourself,
JobKit tells you instead of overwriting them. A copy downloaded as a ZIP cannot update itself; install
it again with `git clone`.

The classic app (it works with the YAML files in the folder) is still at
`http://127.0.0.1:8765/classic/`.

Your files: `master_cv.yaml`, `job_preferences.yaml`, `learning.yaml`, `jobs/`, `applications/`,
`market/` and `.jobkit/` (caches and earlier versions of your files). Each time you save, a copy
of the old file is kept, and you can restore it from the app.

## Safety

- The browser version keeps your data and your AI key in your browser. The key is sent only to
  the AI company you chose and is never put in backups. On a shared computer, remove both when you
  finish.
- The desktop app listens only on your computer (127.0.0.1) by default. Every API request needs a
  secret token that only the app's page knows; requests with another Host header, or from another
  website, are refused.
- To reach the desktop app from other devices, set a password and put it behind HTTPS:
  `JOBKIT_PASSWORD='a long secret' python3 -m jobkit serve --host 0.0.0.0`. JobKit is built for
  one person per copy.
- Searches send only search words to job sites, never your name or details.

## Commands

```text
python3 -m jobkit serve               the desktop app (and the browser version at /web/)
python3 -m jobkit find [--deep]       search from the terminal
python3 -m jobkit draft 12            draft a resume for job 12
python3 -m jobkit resume 12           check and build its PDF
python3 -m jobkit plan                print your learning plan
python3 -m jobkit learn refresh       market data, official skill lists, link checks
python3 -m jobkit mcp                 let AI tools (Claude Code, Gemini CLI, Codex …) use JobKit (MCP over stdio)
python3 -m jobkit export-public DIR   copy only the program into DIR and check it for personal details
python3 scripts/build_data.py         rebuild web/data from the catalog (add --refresh for link checks)
python3 -m unittest discover -s tests  Python tests
node --test tests/js/*.test.js        JavaScript tests
```

## Sources and credits

- Job postings: the employers' own boards, and the public feeds of Remotive, Remote OK, Jobicy,
  Himalayas, Working Nomads and Arbeitnow. Each job links back to its source, as their terms ask.
  Hacker News "Who is hiring" is read through the HN Algolia API.
- This product includes information from O*NET OnLine by the U.S. Department of Labor,
  Employment and Training Administration (USDOL/ETA), used under the CC BY 4.0 license.
  USDOL/ETA has not approved, endorsed, or tested these modifications.
- ESCO classification © European Union, used under the European Commission's reuse policy.
- Indeed Hiring Lab job postings tracker, CC BY 4.0.
- Research data from OpenAlex (CC0). Community signals from Hacker News and GitHub.
- The word list used by the fact check is the public-domain Webster's Second International list
  shipped with macOS and BSD.
- `web/vendor/js-yaml.mjs` is js-yaml 4.1.0 (MIT). The Claude library is loaded from jsDelivr
  only when you choose Claude.

LinkedIn, Naukri, Wellfound, Indeed and similar sites are not read, because their terms forbid
scripts. The app links to them so you can check them yourself, and the AI can read a posting you
paste.

## Limits

- Years, pay and places are read from free text with patterns. They are usually right and
  sometimes wrong. The app shows every hidden job and the reason it was hidden.
- The pay and place rules were written for job seekers in India, with dollar pay converted to
  lakh rupees a year. Change the rules in Search settings for other countries.
- Market numbers come from the boards and feeds JobKit reads. That sample leans toward tech
  companies that publish open job boards.
- AI text can be wrong. The fact check catches new tools, numbers and skills, not every change in
  meaning: read every line before you send it.

## Adding to the catalog

Skills, kinds of job and reports are plain YAML files in `jobkit/catalog/`. For each resource,
prefer the primary source, prefer free over paid, and add one or two strong picks for each stage
rather than a long list. Then run `python3 scripts/build_data.py` so the browser version sees it.

## License

MIT. See `LICENSE`.
