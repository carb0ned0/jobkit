# JobKit design rules

Short rules every page follows. They come from well-known guides (Google's Material 3, Apple's Human
Interface Guidelines, the book *Refactoring UI*, Nielsen Norman Group usability research and the WCAG
accessibility standard), written here in our own words. The code is in `web/app.css`.

## Layout
- **Respond to the space you have.** Layouts use container queries on the content area (`main`) and
  on cards, not the window width. Collapsing the sidebar or opening a drawer never breaks a page.
- **One page width** (about 1240 px), centred. Reading text stays near 70 characters a line (`.prose`,
  lesson pages).
- **Spacing scale of 4 and 8 px** (`--s-1` … `--s-7`). Related things sit close; groups are separated by
  more space than their insides.
- **Nothing is wider than the screen, nothing overlaps.** The base styles are a safety net: the page
  never scrolls sideways (`overflow-x: clip` on the root, so sticky bars still work); long words, links
  and code names wrap anywhere (`overflow-wrap: anywhere`); pictures fit their box and code blocks
  scroll inside it; every flex child that holds text has `min-width: 0`; buttons may wrap at phone
  widths; tables sit in a `.table-wrap` that scrolls sideways on its own; a help tip opens as a strip
  above the bottom bar on phones. On touch screens inputs use 16 px text, so phones do not zoom in when
  you type, and dialogs and the phone menu use the real visible height (`dvh`).
- **Long text never freezes a page.** Markdown is read in linear time (no pattern that backtracks on a
  long line): a 50,000-letter AI answer renders in milliseconds, on one line or many.
- **The main action stays in reach on a phone.** A long form keeps its result and main button in a bar
  at the bottom, above the bottom menu and the safe area.
- **A long form becomes short steps.** The course builder is three steps (what to build, your level,
  check and build) with sensible defaults; everything else is in sheets (**Choose parts…**,
  **Fine-tune**, native `<dialog>`s inside the form, bottom sheets on phones). Under 600 px one step shows
  at a time with **Step n of 3**, a thin progress bar and **Back** / **Next** / **Build** in the bottom
  bar; 600 to 1023 px the steps stack with the estimate and **Build** in the bar; from 1024 px two
  columns, with **Check and build** kept in view on the right. About 10 controls on first load on a
  phone instead of 30.
- **A stop always says why.** Every way a long AI job can end (you, a closed copy-and-paste step, a
  limit, a refused key, no answer for 5 minutes, a crash, a closed tab) is saved as `{why, kind,
  provider, at}` with the course and in the last build's report, and drawn by one card
  (`learn/build-status.js`) on the builder and the course page. Problems that are known before a build
  starts (no AI, many prompts to copy, a connection that cannot answer) are caught by a check first.
- **Checked, not hoped.** `scripts/layout_check.js` visits every page and reports sideways scrolling,
  anything past the right edge (in the page and in the top bar) and overlapping text (a bar that stays
  in view is checked only against itself). `layoutCheck({ stress: true })` first makes every text very
  long (a 300-letter word, long links and titles, long code names in answers, a 5,000-letter code line,
  the AI activity pill on) and times a long Markdown answer, then puts everything back.
  `node scripts/mobile_check.mjs` runs it in a test browser at 320, 360, 375, 390, 414, 600, 768, 820,
  1024, 1280 and 1440 px and on phones held sideways (667×375, 844×390), in light and dark, normal and
  stress, and with the largest text (125%). It also checks the shell: the bottom bar only under 600 px,
  the rail from 600 to 1023 px, and the end of a long page clear of the bottom bar. With `--buttons` it
  runs `scripts/button_check.js` too, and it saves phone screenshots. It needs the dev server
  (`python3 scripts/devserver.py 8766`) and Playwright; run it before a release.

## One app on every screen (v5.4, researched 2026-12-04)

The look is not iOS or Android: it takes what both do well and chooses by **window size**, not device,
following the window size classes of Material 3 and Apple's size classes.

| Size | Width | Shell |
|---|---|---|
| Compact | under 600 px | Bottom bar of 5 with labels always shown and a tonal pill behind the active icon (Material), on a translucent, blurred bar (iOS). Large page title that moves into the top bar on scroll (iOS large titles, Material top app bar). Back button with the parent's name on inner pages. Dialogs are bottom sheets with a grab handle, rounded top, pinned actions, pull to close. **More** is a sheet with every page as a grid. |
| Medium | 600 to 1023 px | Navigation rail with icons and short labels; dialogs centred, at most 560 px wide. |
| Expanded | 1024 px and wider | The full sidebar (it can collapse to the rail); keyboard shortcuts; command palette. |

- **Safe areas and installed mode.** The top and bottom bars pad for the notch, the home indicator and
  landscape cut-outs (`env(safe-area-inset-*)`); installed on iPhone the status bar is translucent over
  a blurred strip. `--nav-h` is the one source for everything that must clear the bottom bar (toasts,
  task cards, the builder's bar, scroll padding).
- **Touch.** No tap highlight flash; a short pressed state instead. Hover effects only where there is a
  mouse (`@media (hover: hover)`). No double-tap zoom delay (`touch-action: manipulation`). Targets at
  least 44 px on touch, 48 px in the bottom bar and sheets, and never under 24 px anywhere (WCAG 2.5.8).
- **Gestures have buttons.** Pull a sheet down to close it, or press its close button; Escape and the
  backdrop work too. A pull counts only when it is long (a quarter of the sheet, 70 to 140 px) or fast,
  and never while you scroll inside the sheet, a table or code.
- **Search everything** with one box (Ctrl/⌘+K, the magnifier, or `/`): a combobox over pages, actions,
  courses, lessons and saved jobs, ranked whole start > word start > anywhere > letters in order.
- **Installable** as a web app everywhere: manifest with PNG icons (any and maskable), screenshots for
  the install sheet, shortcuts, a share target and `launch_handler`. The install button uses the
  browser's own prompt where there is one (Chromium) and shows that browser's steps elsewhere (Safari on
  iPhone, iPad and Mac, Firefox, Samsung Internet), chosen by what the browser can do.
- **Works with other apps.** Share into the installed app (Android and computers) and out through the
  system share sheet; copy-and-paste AI steps open ChatGPT, Claude, Gemini or Perplexity with the
  prompt ready; AI tools reach JobKit through its MCP server (`python3 -m jobkit mcp`).

## The side menu (researched 2026-11-30)

What the guidance says, and what JobKit does with it:

| Guidance | Source | In JobKit |
|---|---|---|
| A navigation rail holds 3 to 7 main destinations. | Material navigation rail ([Android docs](https://developer.android.com/develop/ui/compose/components/navigation-rail), [Material 2](https://m2.material.io/components/navigation-rail)) | The collapsed rail shows 6: Home, Job market, Plan, Courses, Jobs, Applications. |
| Each destination has an icon and a short label; do not shrink text to fit long labels. | Same | Each rail item shows a one-word label under the icon (data-rail), at 11 px. |
| Icon labels should be visible without hovering; icons alone are hard to recognise. | [NN/g: icon usability](https://www.nngroup.com/articles/icon-usability/) | No icon-only rail. Tooltips are extra, not the only label. |
| Hidden navigation is found less and used later. | [NN/g: hamburger menus](https://www.nngroup.com/articles/hamburger-menus/) | Desktop keeps the menu visible. Pages not in the rail are one click away in **More**, which is marked when the current page is inside it. |
| On small screens use a bottom bar or a modal drawer, not a rail. | Material rail guidance | Under 600 px: bottom bar with 5 items; More opens every page in a sheet. 600 to 1023 px: the rail. |
| Group items, keep the current page clearly marked. | Material drawer, Apple HIG sidebars | Groups: Your journey, Apply, You (can fold). The current page has a filled icon and tinted row; `aria-current="page"`. |

Other rules: 44 px targets in the rail, visible keyboard focus, the More pop-up works with arrow keys, Home/End and Escape (focus returns to More). The journey is one slim line of 5 parts (done, next, to do) with "3 of 5", not big numbered circles.

## Hierarchy
- **One main action per view** (the filled button). Other actions are outlined or ghost buttons.
- **A clear type scale**: page title 30 px, card title 17 px, body 14.5 px, small 13 px. Weight and colour
  show importance before size does.
- **Colour means something.** Each area of the app has its own colour (jobs blue, applications teal,
  learning green, market purple, AI amber, you slate). Green, amber and red are only for real status.

## Touch, focus, contrast
- Buttons and rows are at least 38 to 44 px tall; touch targets never sit closer than 8 px.
- Every control shows a visible focus ring; everything works with the keyboard (lists reorder with
  Alt+↑/↓, map steps open with Enter).
- Text meets WCAG AA contrast (4.5:1 for body text) in light and dark mode, with every one of the 8
  theme colours: the theme picks a darker shade of the colour where it needs one (teal, green and orange
  look light at the same lightness), and muted text on tinted cards takes the tint's own text colour.
  `tests/js/v54.test.js` checks every seed; links inside running text are underlined, not only coloured.
- Screen readers: landmarks, `aria-current` on the bottom bar, rail and menu, dialogs and sheets with
  `aria-modal` and a name, the palette as a combobox, a polite announcer that reads each new page's
  title, toasts as status messages, and `true`/`false` on every toggle and radio state.
- Focus stays inside an open dialog or sheet and returns where it was on close; the sticky bars never
  cover the focused field (`scroll-padding`), and the phone keyboard never hides it inside a sheet.
- Fields ask for the right keyboard and autofill: email, phone and link fields, search boxes with a
  search key, and autofill for name, email, phone and city.
- Checked with axe-core (WCAG 2.2 AA and best practices) on every page at 390 and 1280 px, light and
  dark, all 8 colours, and with the palette, More sheet, job panel and dialogs open: no violations.

## Feedback and motion
- Show progress, not a frozen screen: skeletons while loading, step-by-step Activity for AI work, a
  clear result message after every action.
- Motion is short (150 to 250 ms), eases out, and explains change (things slide to their new place).
  It switches off when the computer asks for reduced motion, or in Appearance.
- Empty states say what to do next, with one button.

## Words
- Plain English, short sentences, common words; explain a term the first time.
- Buttons say what happens ("Build my course", not "Submit").
- Errors say what happened, in the provider's own words where there are some, and what to do.
