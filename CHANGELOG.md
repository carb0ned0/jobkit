# What changed

Newest first. Each version also shows inside the app ("What's new") after it updates.

## 5.5.0 (2026-12-05)

- The course builder in three short steps: **What to build**, **Your level**, **Check and build**. On a phone one step at a time with **Back** and **Next**, on a tablet stacked, on a computer two columns with the plan and **Build** always in view. The many options moved into **Fine-tune** (each heading says what you changed) and **Choose parts…**, both sheets you pull down to close.
- A check before Build: with no AI connected it says how many prompts a course needs and offers free Gemini in two minutes, copy and paste anyway, just the outline, or the demo AI. A connection that cannot answer now (limit used up, key refused, offline) is named before the build starts, with your other connections.
- When a build stops, it says why: one card with the reason in plain words, what the AI service said, what to do, and **Continue**. It is saved with the course, so it is still there after a reload and on the course page, and the message at the end names every course that stopped.
- Copy and paste: closing a step now pauses the build (and Continue goes on from there) instead of opening the next prompt and ending with “3 parts in a row could not be written”.
- No more silent waits: an AI request with no answer after 5 minutes stops and is tried again at the end. A busy AI tool on your computer no longer stops the whole build. Gemini's daily limit is recognised more reliably.
- The website updates itself when you open it (if nothing would be lost) and shows what is new; the version is at the bottom of More.

## 5.4.0 (2026-12-04)

- An app on every screen: on phones a bottom bar with labels, large page titles that move into the top bar as you scroll, a back button on inner pages, and dialogs as bottom sheets you pull down to close. **More** shows every page as a grid. Tablets and small windows get a rail, computers the full menu. The layout follows the window size, so a tablet on its side or a narrow window gets what fits.
- Install JobKit as an app on Android, iPhone, iPad, Windows, macOS, Linux and ChromeOS: an **Install the app** button where the browser offers it, and the exact steps where it does not (Safari, Firefox, Samsung Internet). Installed, it opens full screen from its own icon, with shortcuts and offline use.
- Search everything: the magnifier (or Ctrl/⌘+K) finds pages, actions, courses, lessons and saved jobs. Keyboard keys: g then h, j, l, c, a or w.
- Share into JobKit from any app (installed app on Android and computers): add a job link as a job or to your library, or send a chat app's answer straight into a waiting AI step. Share buttons on jobs and cheat sheets.
- Copy and paste with your own chat app in one tap: buttons open ChatGPT, Claude, Gemini, Perplexity or Copilot with the prompt copied (and already typed in ChatGPT, Claude and Perplexity), and **Paste the answer** brings it back.
- AI tools can use JobKit: `python3 -m jobkit mcp` is an MCP server for Claude Code, Gemini CLI, Codex, Claude Desktop and others (search and add jobs, change a status, read your CV, plan and courses, write lessons). The AI page shows each app's settings with a Copy button. It follows What the AI may see and keeps the version before every change; the open app shows changes when you come back to it.
- More AI services under OpenAI-style: Mistral, DeepSeek, xAI, Together, Fireworks and llama.cpp.
- Accessibility (WCAG 2.2 AA): every theme colour now keeps text readable (teal, green and orange were too light), toggles and choices tell screen readers whether they are on, each new page is announced, focus stays in dialogs, links in text are underlined, and fields ask for the right phone keyboard and autofill. Checked with axe-core on every page: no issues left.

## 5.3.0 (2026-12-04)

- Course builder: build a whole course in one go, or several courses one after another. Everything from start to end (the outline, every lesson, practice sets, pre-checks, unit tests, the placement test, a final exam, project guides, a cheat sheet with glossary and interview questions), or only the parts you choose: just the outline, the modules, the practice or the test sets.
- Options for every part of a course: where it starts and ends, lessons per unit, lesson length and depth, exercises and their difficulty, test sizes and the pass mark, sources, the course language and examples, and how to build (unit by unit, parts at the same time, what to do when one fails). Your choices are kept.
- While a course builds you can study: each part is saved as soon as it is written and shows up on the course page. Stop, Skip and Continue never lose what was already written, and a part you write yourself meanwhile is kept.
- Courses: a final exam that shows which units to review, step-by-step project guides, a new Notes tab (cheat sheet, glossary, interview questions with model answers), and a placement test that starts at once from its saved questions.
- Phones: no page can get wider than the screen any more. Long words, links, titles and code wrap or scroll inside their own box, typing no longer makes the phone zoom in, and dialogs and the menu fit the visible screen.
- Fixed: a long AI answer on one line could freeze the page for seconds (now it takes milliseconds); Rebuild deleted the course before the new one was ready; an AI answer with code in it could come back empty; parts written at the same time each opened their own error dialog.

## 5.2.0 (2026-11-30)

- AI activity: running tasks come first, each task shows the connection and model that answers, finished tasks fold to one line, and filters for running and failed tasks. Click outside the panel or press Escape to close it.
- A new Workflow page: one clear list of steps with Auto / Wait for me / Off on each card, a progress bar, the AI that answers, your turn shown right under the step, and a timeline of what happened.
- Kinds of job for everyone: add any job of your own, its title words and AI suggestions, from Settings, Job market, Jobs or Welcome. The search follows them.
- One-click updates for copies made with git clone: JobKit checks GitHub, shows a box when a new version is ready, downloads it, restarts and shows what is new. Your data is never touched.
- Thinking effort really works now: Claude gets an effort level, Gemini 3 a thinking level, Codex its effort. Check thinking works shows the difference.
- Buttons: larger tap targets on small × and ? buttons, busy buttons keep their size, and every page was checked for buttons that do nothing.
- Fixed: a Gemini model that has no "minimal" thinking failed on the Lowest setting; the Workflow page could still say "Running" after a run finished; Escape closed a dialog and the panel behind it together.

## 5.1.0 (2026-11-30)

- Connecting the AI tool on your computer now works: serve opens the app at /web/, uses the next free port when one is busy and prints the real address, and the AI page finds JobKit on your computer and brings your data there (after you say yes). The sign-in is checked by itself, with the command to copy.
- Courses show code correctly: code blocks with the language named, inline code, tables and quotes, and no stray backticks.
- A cleaner menu: grouped pages, a slim journey line, a foldable You group, and a narrow mode with 6 main pages plus More.
- A new logo and a compact Home: the journey as a small row of steps, and cards in two columns.
- Job market: search any job title and see its trend, track it as your own kind of job, edit your kinds of job with AI title-word suggestions. Pay is converted with live exchange rates.
- Skills you need: Find resources for these skills, which searches further each run. Library: collections by skill, More like this, link checks and duplicates.
- Lessons: Why this matters, Check yourself and a Real-world task. Missed quiz questions come back in review. Each lesson shows a progress ring and where to continue.
- Fixed: the model list in the connect steps kept saying "Reading…"; an old dialog could stay open behind a new one.

## 5.0.0 (2026-11-29)

- Your data where you choose: a data folder next to the app (plain files, an inbox and exports), or the browser. Use it from your phone after pairing with a code (serve --share), and offline (install it to your home screen).
- AI connections: choose the model for heavy and light work, how much it thinks, and a daily budget. JobKit counts what each connection used and warns before big jobs.
- Job market: every source in one editable table (on/off, edit, add one or many, export). Research once a day, from a quiet bar you can skip.
- Learning path you can follow: Skills you need → Learning plan → Courses. The plan shows This week with one clear button per item, a timeline and a By skill view.
- Lessons in focus mode, real quiz cards, New quiz / New set / Try a different one, and Build it all so a course works offline.
- Library as cards with a coverage map, and its sources with their keep rate.
- Applications: I withdrew, with a reason, apart from Closed. Home: drag widgets into your order.
- A new design: richer colour, smoother motion, layouts that fit any width and the collapsed sidebar, and no overlapping text.
- Fixed: backups could carry API keys saved in AI connections; library finds were lost on reload.

## 4.0.0 (2026-11-29)

- Connect an AI with guided steps: Gemini key, Claude Code / Gemini CLI / Codex on your computer, API keys, or copy and paste. Save several; the next one steps in when one is out of its limit.
- When an AI task fails, a dialog shows the real reason and lets you run it again with another connection.
- Choose what the AI may see. Your name, email and phone are hidden by default.
- Every kind of job, not only engineering: 15 job families, your own kinds of job, and a search scope. Optional free Adzuna and Jooble keys for India and more countries.
- Job market coverage grows each run: JobKit finds more company job boards by itself.
- Course builder: questions first, unit goals, a pre-check, lessons built from their resources, recall quizzes, unit tests that open the next unit, and projects. One page per skill with Lessons, Resources, Tests and Projects.
- A library that grows where you need it, with a coverage map and new finds to review. The menu follows the journey, and Workflow and Home show it as a map.

## 3.0.0 (2026-11-28)

- New Material look: colours that mean something, icons everywhere, a sidebar that folds to icons, and an Appearance page (theme colour, dark mode, density, text size, start page).
- The AI chip in the top bar shows the real state (connected, busy, limit reached, key refused, offline) with the provider's exact message and a Reconnect button.
- Run the AI with Claude Code, Gemini CLI or Codex CLI on your own computer, using your own plan.
- Guided setup led by AI, and a demo with sample data to try every button.
- Presets for the jobs you want. Job market is now a research page over every posting, with filters, trends and AI insights that get better each run.
- The learning path: skills your jobs need (AI research), skill tests, courses, spaced review, and a week-by-week plan with a job-ready date.
- Home is a coach: what to do today, your funnel, pace and a weekly AI review. Applications is a drag-and-drop board.
- Activity is smooth (no more flicker), and dialogs can be closed while their work goes on.
- Every AI research run keeps notes on how to do better next time.

## 2.0.0 (2026-11-28)

- New calm design with light and dark mode, a phone menu, and smooth small animations.
- Connect a free Gemini key and the AI does the work itself; watch every step in the new Activity panel.
- The AI keeps short notes of what worked, so Retry and Refresh get better each time.
- Master CV: give the facts, press "Write it for me"; summaries are written for you. A Review tab shows exactly what is missing, with Fix-it buttons.
- Job search: pick kinds of job, tags, level switches, importance levels and a live preview of how many jobs would show.
- Real courses: units, lessons, practice code that runs in your browser, quizzes, and a Prove-it project the AI reviews.
- Settings and tests: every problem has a Fix-it link.

## 1.0.0 (2026-11-27)

- First web version: runs in your browser, data stays in your browser.
- One-click workflow with Auto / Wait for me / Off steps.
- Any AI model, or copy and paste with no key.
- Courses, learning dashboard, and AI sorting for resources you add.
- App settings and tests page that checks every part of the app.
