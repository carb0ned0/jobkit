// Phone and window-size check. Runs scripts/layout_check.js (and scripts/button_check.js with --buttons) in a
// test browser at phone, tablet and desktop widths, in light and dark, with very long texts (stress) too, and
// saves phone screenshots of the main learning pages.
//
//   python3 scripts/devserver.py 8766        in another terminal (the app with its demo data)
//   node scripts/mobile_check.mjs             every width, light and dark, normal and stress
//   node scripts/mobile_check.mjs --quick     360 and 1024 px, light, normal and stress
//
// Options: --url http://127.0.0.1:8766   --widths 320,360,1024   --buttons   --shots <folder>   --no-shots
// Needs Playwright with Chromium (npm i -g playwright && npx playwright install chromium). Exits with 1 when
// a page scrolls sideways, sticks out past the edge, has overlapping text, or a long answer renders slowly.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback; };
const flag = (name) => args.includes(`--${name}`);
const quick = flag("quick");
const URL_BASE = opt("url", "http://127.0.0.1:8766").replace(/\/$/, "");
const WIDTHS = (opt("widths", quick ? "360,1024" : "320,360,375,390,414,768,1024,1440")).split(",").map(Number).filter(Boolean);
const THEMES = quick ? ["light"] : ["light", "dark"];
const SHOTS = flag("no-shots") ? null : opt("shots", join(tmpdir(), "jobkit-mobile-shots"));
const PHONE = (w) => w < 700;
// the pages a phone user of the learning part sees most, saved as screenshots
const SHOT_ROUTES = [["build-one", "#/learn/build/python"], ["build-many", "#/learn/build"], ["course-lessons", "#/learn/course/python?tab=lessons"], ["course-tests", "#/learn/course/python?tab=tests"],
  ["course-notes", "#/learn/course/python?tab=notes"], ["lesson", "#/learn/course/python/u1-l2"]];

async function loadPlaywright() {
  try { return createRequire(import.meta.url)("playwright"); } catch { /* not next to this script */ }
  try { return await import("playwright"); } catch { /* not installed for ES modules either */ }
  console.error("Playwright is not installed. Run: npm i -g playwright && npx playwright install chromium");
  process.exit(2);
}

async function one(browser, width, theme, stress) {
  const phone = PHONE(width);
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 800 : 900 }, colorScheme: theme, bypassCSP: true, hasTouch: phone, isMobile: phone, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => localStorage.setItem("jobkit-space", "demo"));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${URL_BASE}/#/`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("#main")?.children.length > 0, null, { timeout: 15000 });
  await page.waitForTimeout(1200);
  await page.addScriptTag({ path: join(here, "layout_check.js") });
  const layout = await page.evaluate((o) => window.layoutCheck(o), { stress, wait: 900 });
  let buttons = [];
  if (flag("buttons") && !stress) { await page.addScriptTag({ path: join(here, "button_check.js") }); buttons = await page.evaluate(() => window.buttonCheck({ wait: 900 })); }
  if (SHOTS && phone && theme === "light" && !stress && [360, 390].includes(width)) {
    for (const [name, route] of SHOT_ROUTES) {
      await page.evaluate((h) => { location.hash = h; }, route);
      await page.waitForTimeout(1100);
      await page.screenshot({ path: join(SHOTS, `${name}-${width}.png`) });
    }
  }
  await ctx.close();
  return { width, theme, stress, layout, buttons, errors };
}

const { chromium } = await loadPlaywright();
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch();
const runs = [];
for (const width of WIDTHS) for (const theme of THEMES) for (const stress of [false, true]) if (!(stress && theme === "dark")) runs.push([width, theme, stress]);
const results = [];
// a few windows at a time: each one walks every route
for (let i = 0; i < runs.length; i += 4) results.push(...(await Promise.all(runs.slice(i, i + 4).map(([w, t, s]) => one(browser, w, t, s).catch((e) => ({ width: w, theme: t, stress: s, layout: [], buttons: [], errors: [`check failed: ${e.message}`] }))))));
await browser.close();

let bad = 0;
for (const r of results) {
  const label = `${String(r.width).padStart(4)} px ${r.theme.padEnd(5)}${r.stress ? " stress" : "       "}`;
  const problems = [...r.layout.map((p) => (p.route === "markdown" ? `long Markdown answer took ${p.ms} ms` : `${p.route}: ${[p.scroll ? "scrolls sideways" : "", p.wide.length ? `past the edge: ${p.wide.join(", ")}` : "", p.top?.length ? `top bar past the edge: ${p.top.join(", ")}` : "", p.overlaps.length ? `overlaps: ${p.overlaps.join(", ")}` : ""].filter(Boolean).join("; ")}`)),
    ...r.buttons.map((b) => `${b.route}: buttons ${JSON.stringify({ dead: b.dead, small: b.small, cut: b.cut, noname: b.noname })}`), ...r.errors.map((e) => `page error: ${e}`)];
  bad += problems.length;
  console.log(`${label}  ${problems.length ? `${problems.length} problem(s)` : "ok"}`);
  for (const p of problems) console.log(`    ${p}`);
}
if (SHOTS) console.log(`\nPhone screenshots: ${SHOTS}`);
console.log(bad ? `\n${bad} problem(s) found.` : "\nNo layout problems found.");
process.exit(bad ? 1 : 0);
