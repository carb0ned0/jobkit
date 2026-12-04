// Phone and window-size check. Runs scripts/layout_check.js (and scripts/button_check.js with --buttons) in a
// test browser at phone, tablet and desktop widths, in light and dark, with very long texts (stress) too, and
// saves phone screenshots of the main learning pages.
//
//   python3 scripts/devserver.py 8766        in another terminal (the app with its demo data)
//   node scripts/mobile_check.mjs             every width, light and dark, normal and stress
//   node scripts/mobile_check.mjs --quick     360 and 1024 px, light, normal and stress
//
// Sizes are widths (the height is 800 on phones, 900 elsewhere) or WIDTHxHEIGHT for phones held sideways.
// Every size also runs with the app's largest text (125%), and checks the app shell: the bottom bar only under
// 600 px, the rail from 600 to 1023 px, the sidebar from 1024 px, and nothing hidden under the bottom bar.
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
const SIZES = (opt("widths", quick ? "360,1024" : "320,360,375,390,414,600,768,820,1024,1280,1440,667x375,844x390")).split(",").map((s) => s.split("x").map(Number)).filter(([w]) => w);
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

// The app shell for this width: which navigation shows, and whether the end of a long page clears the bottom bar.
async function shellCheck(page, width) {
  return page.evaluate(async (width) => {
    const out = [], vis = (el) => !!el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 0;
    const bottom = vis(document.querySelector(".bottombar")), rail = document.documentElement.classList.contains("rail"), side = vis(document.getElementById("side"));
    if (width < 600 && !bottom) out.push("no bottom bar on a phone");
    if (width >= 600 && bottom) out.push("bottom bar shown on a wide screen");
    if (width >= 600 && width < 1024 && !rail) out.push("no rail on a tablet");
    if (width >= 600 && !side) out.push("no sidebar or rail");
    if (bottom) {
      location.hash = "#/help"; await new Promise((r) => setTimeout(r, 900));
      window.scrollTo(0, document.documentElement.scrollHeight); await new Promise((r) => setTimeout(r, 300));
      const main = document.getElementById("main"), last = [...main.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().height > 0 && !e.children.length).pop();
      const bar = document.querySelector(".bottombar").getBoundingClientRect();
      if (last && last.getBoundingClientRect().bottom > bar.top + 1) out.push(`the end of the page is under the bottom bar (${Math.round(last.getBoundingClientRect().bottom - bar.top)} px)`);
      location.hash = "#/";
    }
    return out;
  }, width);
}

async function one(browser, [width, tall], theme, stress, big = false) {
  const phone = PHONE(width) || (tall && tall < 500);
  const ctx = await browser.newContext({ viewport: { width, height: tall || (phone ? 800 : 900) }, colorScheme: theme, bypassCSP: true, hasTouch: phone, isMobile: phone, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => localStorage.setItem("jobkit-space", "demo"));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${URL_BASE}/#/`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("#main")?.children.length > 0, null, { timeout: 15000 });
  await page.waitForTimeout(1200);
  if (big) { await page.evaluate(async () => { const t = await import("./js/ui/theme.js"); await t.save({ text: 125 }); }); await page.waitForTimeout(300); }
  const shell = stress ? [] : (await shellCheck(page, width)).map((s) => `shell: ${s}`);
  await page.addScriptTag({ path: join(here, "layout_check.js") });
  const layout = await page.evaluate((o) => window.layoutCheck(o), { stress, wait: 900 });
  let buttons = [];
  if (flag("buttons") && !stress) { await page.addScriptTag({ path: join(here, "button_check.js") }); buttons = await page.evaluate(() => window.buttonCheck({ wait: 900 })); }
  if (SHOTS && phone && theme === "light" && !stress && !big && !tall && [360, 390].includes(width)) {
    for (const [name, route] of SHOT_ROUTES) {
      await page.evaluate((h) => { location.hash = h; }, route);
      await page.waitForTimeout(1100);
      await page.screenshot({ path: join(SHOTS, `${name}-${width}.png`) });
    }
  }
  await ctx.close();
  return { width: tall ? `${width}x${tall}` : width, theme: big ? `${theme} 125%` : theme, stress, layout, buttons, errors: [...shell, ...errors] };
}

const { chromium } = await loadPlaywright();
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch();
const runs = [];
for (const size of SIZES) { for (const theme of THEMES) for (const stress of [false, true]) if (!(stress && theme === "dark")) runs.push([size, theme, stress, false]); runs.push([size, "light", false, true]); }
const results = [];
// a few windows at a time: each one walks every route
for (let i = 0; i < runs.length; i += 4) results.push(...(await Promise.all(runs.slice(i, i + 4).map(([w, t, s, big]) => one(browser, w, t, s, big).catch((e) => ({ width: w.join("x"), theme: t, stress: s, layout: [], buttons: [], errors: [`check failed: ${e.message}`] }))))));
await browser.close();

let bad = 0;
for (const r of results) {
  const label = `${String(r.width).padStart(7)} px ${r.theme.padEnd(10)}${r.stress ? " stress" : "       "}`;
  const problems = [...r.layout.map((p) => (p.route === "markdown" ? `long Markdown answer took ${p.ms} ms` : `${p.route}: ${[p.scroll ? "scrolls sideways" : "", p.wide.length ? `past the edge: ${p.wide.join(", ")}` : "", p.top?.length ? `top bar past the edge: ${p.top.join(", ")}` : "", p.overlaps.length ? `overlaps: ${p.overlaps.join(", ")}` : ""].filter(Boolean).join("; ")}`)),
    ...r.buttons.map((b) => `${b.route}: buttons ${JSON.stringify({ dead: b.dead, small: b.small, cut: b.cut, noname: b.noname })}`), ...r.errors.map((e) => `page error: ${e}`)];
  bad += problems.length;
  console.log(`${label}  ${problems.length ? `${problems.length} problem(s)` : "ok"}`);
  for (const p of problems) console.log(`    ${p}`);
}
if (SHOTS) console.log(`\nPhone screenshots: ${SHOTS}`);
console.log(bad ? `\n${bad} problem(s) found.` : "\nNo layout problems found.");
process.exit(bad ? 1 : 0);
