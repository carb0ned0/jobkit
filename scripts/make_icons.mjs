// Makes the app icons and the install screenshots in web/icons/ from the logo SVGs and the demo.
// Run again only when the logo or the look changes; the files are kept in git.
//
//   python3 scripts/devserver.py 8766       in another terminal (for the screenshots)
//   node scripts/make_icons.mjs              icons and screenshots
//   node scripts/make_icons.mjs --icons      icons only (no server needed)
//
// Icons: icon-192.png and icon-512.png (rounded, for Android and computers), icon-maskable-512.png (full
// square with the logo in the safe zone, Android crops it to its own shape), apple-touch-icon.png (180 px,
// full square: iPhone and iPad round the corners themselves). Screenshots: what Chrome shows in its install
// sheet, two for phones (narrow) and one for computers (wide).
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdirSync, readFileSync } from "node:fs";

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, "..", "web"), OUT = join(WEB, "icons");
const iconsOnly = process.argv.includes("--icons");
let playwright;
try { playwright = createRequire(import.meta.url)("playwright"); } catch { playwright = await import("playwright"); }
mkdirSync(OUT, { recursive: true });

const rounded = readFileSync(join(WEB, "favicon.svg"), "utf8");
const maskable = readFileSync(join(WEB, "icon-maskable.svg"), "utf8");
// Apple: the full square, logo a little larger than the maskable safe zone
const apple = maskable.replace('transform="translate(12.8 12.8) scale(.6)"', 'transform="translate(9.6 9.6) scale(.7)"');
const ICONS = [["icon-192.png", rounded, 192, true], ["icon-512.png", rounded, 512, true], ["icon-maskable-512.png", maskable, 512, false], ["apple-touch-icon.png", apple, 180, false]];

const browser = await playwright.chromium.launch();
for (const [name, svg, size, transparent] of ICONS) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}" width="${size}" height="${size}" style="display:block"></body></html>`);
  await page.screenshot({ path: join(OUT, name), omitBackground: transparent });
  await page.close();
  console.log(`  ${name} ${size}×${size}`);
}

if (!iconsOnly) {
  const URL_BASE = "http://127.0.0.1:8766";
  const SHOTS = [["shot-phone-home.jpg", "#/", 390, 844, 2], ["shot-phone-course.jpg", "#/learn/course/python?tab=lessons", 390, 844, 2], ["shot-wide-home.jpg", "#/", 1280, 800, 1]];
  for (const [name, hash, width, height, scale] of SHOTS) {
    const phone = width < 600;
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, isMobile: phone, hasTouch: phone, bypassCSP: true, colorScheme: "light" });
    await ctx.addInitScript(() => localStorage.setItem("jobkit-space", "demo"));
    const page = await ctx.newPage();
    await page.goto(`${URL_BASE}/${hash}`, { waitUntil: "networkidle" });
    await page.addStyleTag({ content: "#demo-banner, #daily-banner, #tasks, #toast { display: none !important; }" });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(OUT, name), type: "jpeg", quality: 82 });
    await ctx.close();
    console.log(`  ${name} ${width * scale}×${height * scale}`);
  }
}
await browser.close();
