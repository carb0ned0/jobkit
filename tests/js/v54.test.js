// v5.4: the app on every device and with other apps: share in, chat-app links, install help, search, back
// targets, sheet gestures and the AI tools (MCP) settings.
import test from "node:test";
import assert from "node:assert/strict";
import { parseShare } from "../../web/js/share.js";
import { chatLink, ordered, CHAT_APPS, MAX_LINK } from "../../web/js/ai/chat-apps.js";
import { howToInstall } from "../../web/js/install.js";
import { score, rank, norm } from "../../web/js/ui/palette.js";
import { parentOf, cleanLabel } from "../../web/js/ui/shell.js";
import { shouldClose } from "../../web/js/ui/sheet.js";
import { configs, shq } from "../../web/js/ai/mcp-setup.js";

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  iphoneChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0 Mobile/15E148 Safari/604.1",
  ipadDesktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  pixel: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36",
  samsung: "Mozilla/5.0 (Linux; Android 13; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/24.0 Chrome/117.0 Mobile Safari/537.36",
  firefoxAndroid: "Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0",
  macSafari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  firefoxDesktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0",
  edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 Edg/124.0",
  chromeLinux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
};

// ---------------------------------------------------------------- share in
test("parseShare: nothing shared, junk and empty values", () => {
  assert.equal(parseShare(""), null);
  assert.equal(parseShare("?q=1&utm=x"), null);
  assert.equal(parseShare("?share_title=&share_text=%20&share_url="), null);
});
test("parseShare: title, text and url; the leading ? is optional", () => {
  assert.deepEqual(parseShare("?share_title=Job&share_text=Look&share_url=https%3A%2F%2Fa.example%2Fj%2F1"), { title: "Job", text: "Look", url: "https://a.example/j/1" });
  assert.deepEqual(parseShare("share_url=https://a.example/"), { title: "", text: "", url: "https://a.example/" });
});
test("parseShare: a link inside the text is found (Android apps do that), and trailing punctuation dropped", () => {
  const r = parseShare(`?share_text=${encodeURIComponent("Great role! https://jobs.example/123).")}`);
  assert.equal(r.url, "https://jobs.example/123");
  assert.match(r.text, /Great role/);
  assert.deepEqual(parseShare(`?share_text=${encodeURIComponent("https://jobs.example/9")}`), { title: "", text: "", url: "https://jobs.example/9" });
});
test("parseShare: only http(s) links are taken", () => {
  for (const bad of ["javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "ftp://x.example/"]) {
    const r = parseShare(`?share_url=${encodeURIComponent(bad)}&share_title=t`);
    assert.equal(r.url, "", bad);
  }
  assert.equal(parseShare(`?share_text=${encodeURIComponent("see javascript:alert(1)")}`).url, "");
});
test("parseShare: very long input is clipped, NUL removed", () => {
  const r = parseShare(`?share_title=${"t".repeat(5000)}&share_text=${"x".repeat(100000)}%00y`);
  assert.equal(r.title.length, 300);
  assert.equal(r.text.length, 60000);
  assert.ok(!r.text.includes("\u0000"));
  const u = parseShare(`?share_url=${encodeURIComponent(`https://a.example/${"p".repeat(5000)}`)}`);
  assert.ok(u.url.length <= 2000);
});

// ---------------------------------------------------------------- chat apps
test("chatLink: prompt in the link where the site takes one", () => {
  const p = "Rate my CV: A & B = 100%?\nThanks";
  const c = chatLink("chatgpt", p);
  assert.equal(c.prefilled, true);
  assert.equal(new URL(c.url).searchParams.get("q"), p);
  assert.equal(new URL(chatLink("claude", p).url).pathname, "/new");
  assert.equal(new URL(chatLink("claude", p).url).searchParams.get("q"), p);
  assert.equal(new URL(chatLink("perplexity", p).url).searchParams.get("q"), p);
});
test("chatLink: home page (copy only) for Gemini, Copilot, empty prompts and long prompts", () => {
  assert.deepEqual([chatLink("gemini", "hi").prefilled, chatLink("copilot", "hi").prefilled], [false, false]);
  assert.equal(chatLink("gemini", "hi").url, "https://gemini.google.com/app");
  assert.equal(chatLink("chatgpt", "   ").prefilled, false);
  const long = chatLink("chatgpt", "é".repeat(3000)); // 3000 chars, ~18000 once encoded
  assert.equal(long.prefilled, false);
  assert.equal(long.url, "https://chatgpt.com/");
  const edge = "a".repeat(MAX_LINK - "https://chatgpt.com/?q=".length);
  assert.equal(chatLink("chatgpt", edge).prefilled, true);
  assert.equal(chatLink("chatgpt", `${edge}a`).prefilled, false);
});
test("chatLink: an unknown app falls back to the first; every link is https", () => {
  assert.equal(chatLink("nope", "x").app.id, CHAT_APPS[0].id);
  for (const a of CHAT_APPS) assert.match(chatLink(a.id, "x").url, /^https:\/\//);
});
test("ordered: the last used app first, nothing lost", () => {
  const o = ordered("gemini");
  assert.equal(o[0].id, "gemini");
  assert.equal(o.length, CHAT_APPS.length);
  assert.deepEqual(ordered("zzz").map((a) => a.id), CHAT_APPS.map((a) => a.id));
});

// ---------------------------------------------------------------- install
test("howToInstall: installed and browser prompt come first", () => {
  assert.equal(howToInstall({ ua: UA.iphone, installed: true }).kind, "installed");
  assert.equal(howToInstall({ ua: UA.pixel, prompt: true }).kind, "prompt");
});
test("howToInstall: the right steps for each browser", () => {
  const kind = (ua, touch = 0) => howToInstall({ ua, touch }).kind;
  assert.equal(kind(UA.iphone, 5), "ios");
  assert.equal(kind(UA.iphoneChrome, 5), "ios");
  assert.equal(kind(UA.ipadDesktop, 5), "ios"); // iPadOS says "Macintosh" but has touch
  assert.equal(kind(UA.macSafari, 0), "mac-safari");
  assert.equal(kind(UA.pixel, 5), "android");
  assert.equal(kind(UA.samsung, 5), "samsung");
  assert.equal(kind(UA.firefoxAndroid, 5), "firefox-android");
  assert.equal(kind(UA.firefoxDesktop), "firefox-desktop");
  assert.equal(kind(UA.edge), "chromium");
  assert.equal(kind(UA.chromeLinux), "chromium");
  assert.equal(kind(""), "other");
  assert.match(howToInstall({ ua: UA.iphone, touch: 5 }).steps.join(" "), /Add to Home Screen/);
  assert.match(howToInstall({ ua: UA.edge }).steps.join(" "), /Apps/);
  for (const ua of Object.values(UA)) assert.ok(howToInstall({ ua, touch: 5 }).steps.length >= 2, ua);
});

// ---------------------------------------------------------------- search
test("palette score: start of text beats a word start beats anywhere beats letters in order", () => {
  const q = norm("cou");
  assert.ok(score("Course builder", q) > score("My course", q));
  assert.ok(score("My course", q) > score("Discount", q));
  assert.ok(score("Discount", q) > score("c-o-u", q) || score("c-o-u", q) === 0);
  assert.equal(score("Python", norm("zz")), 0);
  assert.equal(score("Café résumé", norm("cafe resume")), score("cafe resume", norm("cafe resume")));
  assert.equal(score("Data analyst jobs", norm("jobs data")), 35);
  assert.equal(score("Course", norm("cs")), 0); // letters in order need 3 or more
});
test("palette rank: empty query shows pages and actions; kinds break ties; limit", () => {
  const items = [
    { kind: "Job", label: "Python developer", sub: "Acme", words: "" },
    { kind: "Page", label: "Python course", sub: "", words: "" },
    { kind: "Lesson", label: "Loops", sub: "Python", words: "python loops" },
    { kind: "Action", label: "Build a course", sub: "", words: "" },
  ];
  assert.deepEqual(rank(items, "").map((x) => x.kind), ["Page", "Action"]);
  const r = rank(items, "python");
  assert.equal(r[0].kind, "Page");
  assert.ok(r.some((x) => x.label === "Loops"));
  assert.equal(rank(items, "python", 1).length, 1);
  assert.deepEqual(rank(items, "qqqq"), []);
});

// ---------------------------------------------------------------- back targets
test("parentOf: inner pages have a parent, top-level pages none", () => {
  assert.deepEqual(parentOf("#/jobs/12"), { href: "#/jobs", label: "Jobs" });
  assert.deepEqual(parentOf("#/learn/course/python/l3?x=1"), { href: "#/learn/course/python", label: "Course" });
  assert.deepEqual(parentOf("#/learn/course/sql?tab=tests"), { href: "#/learn/skills", label: "Courses" });
  assert.deepEqual(parentOf("#/learn/build/python"), { href: "#/learn/course/python", label: "Course" });
  assert.equal(parentOf("#/learn/build").href, "#/learn/skills");
  assert.equal(parentOf("#/studio/4").href, "#/pipeline");
  for (const top of ["#/", "", "#/jobs", "#/learn", "#/ai", "#/workflow", "#/jobs/abc"]) assert.equal(parentOf(top), null, top);
  assert.equal(cleanLabel("  ←  Python   course "), "Python course");
});

// ---------------------------------------------------------------- sheet gesture
test("sheet: a long or fast pull closes, a small slow one snaps back", () => {
  assert.equal(shouldClose(200, 400, 600), true);
  assert.equal(shouldClose(40, 400, 600), false);
  assert.equal(shouldClose(40, 30, 600), true); // a flick
  assert.equal(shouldClose(20, 5, 600), false); // too short to count as a flick
  assert.equal(shouldClose(75, 500, 200), true); // small sheet: 70 px is enough
  assert.equal(shouldClose(130, 500, 2000), false); // tall sheet: needs 140 px
});

// ---------------------------------------------------------------- AI tools (MCP) settings
test("mcp configs: every app, valid JSON and TOML, this computer's paths", () => {
  const setup = { python: "/usr/bin/python3", args: ["-m", "jobkit", "--data", "/home/a b/jobkit", "mcp"], env: { PYTHONPATH: "/home/a b/jobkit" } };
  const c = Object.fromEntries(configs(setup).map((x) => [x.id, x]));
  assert.deepEqual(Object.keys(c), ["claude-code", "gemini", "codex", "claude-desktop", "other"]);
  assert.equal(c["claude-code"].text, "claude mcp add jobkit --scope user -e PYTHONPATH='/home/a b/jobkit' -- /usr/bin/python3 -m jobkit --data '/home/a b/jobkit' mcp");
  const j = JSON.parse(c.gemini.text).mcpServers.jobkit;
  assert.deepEqual(j, { command: "/usr/bin/python3", args: setup.args, env: setup.env });
  assert.match(c.codex.text, /^\[mcp_servers\.jobkit\]\ncommand = "\/usr\/bin\/python3"\nargs = \["-m", "jobkit", "--data", "\/home\/a b\/jobkit", "mcp"\]\nenv = \{ PYTHONPATH = "\/home\/a b\/jobkit" \}$/);
  const d = configs(null);
  assert.equal(d[0].text, "claude mcp add jobkit --scope user -- python3 -m jobkit mcp");
  assert.equal(JSON.parse(d[1].text).mcpServers.jobkit.env, undefined);
  assert.ok(!d[2].text.includes("env ="));
});
test("shq: quotes only when needed, and safely", () => {
  assert.equal(shq("python3"), "python3");
  assert.equal(shq("C:/Python/python.exe"), "C:/Python/python.exe");
  assert.equal(shq("a b"), "'a b'");
  assert.equal(shq("it's"), `'it'"'"'s'`);
  assert.equal(shq("$(rm -rf ~)"), "'$(rm -rf ~)'");
});

// ---------------------------------------------------------------- colour contrast of every seed
import { SEEDS, palette, luminance, contrast, accentLightness } from "../../web/js/ui/theme.js";
const lumOf = (c) => { const m = c.match(/hsl\((\d+) ([\d.]+)% ([\d.]+)%\)/); return m ? luminance(+m[1], +m[2], +m[3]) : c === "#ffffff" ? 1 : null; };
test("theme: accent text keeps 4.5:1 on white and on its tint, for every seed", () => {
  for (const [seed, name] of SEEDS) {
    const p = palette(seed, false), acc = lumOf(p["--accent"]), soft = lumOf(p["--accent-soft"]), on = lumOf(p["--on-accent-soft"]), bg = lumOf(p["--bg"]);
    assert.ok(contrast(acc, 1) >= 5.4, `${name} accent on white`);
    assert.ok(contrast(acc, soft) >= 4.5, `${name} accent on its tint ${contrast(acc, soft).toFixed(2)}`);
    assert.ok(contrast(acc, bg) >= 4.5, `${name} accent on the page`);
    assert.ok(contrast(on, soft) >= 7, `${name} text on its tint`);
    assert.ok(contrast(1, acc) >= 4.5, `${name} white text on an accent button`);
    const d = palette(seed, true);
    assert.ok(contrast(lumOf(d["--accent"]), lumOf(d["--surface"])) >= 4.5, `${name} dark accent on surface`);
    assert.ok(contrast(lumOf(d["--on-accent-soft"]), lumOf(d["--accent-soft"])) >= 7, `${name} dark text on its tint`);
  }
  assert.equal(accentLightness(243, 75), 42); // indigo needs no change
  assert.ok(accentLightness(173, 85) < 42); // teal is made darker
});
