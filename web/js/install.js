// Install JobKit as an app: on Android, iPhone, iPad, Windows, macOS, Linux and ChromeOS.
//   Chrome, Edge, Samsung Internet and other Chromium browsers offer their own install sheet: we keep its
//   event and show an "Install the app" button that opens it. Where the browser has no such sheet (Safari on
//   iPhone, iPad and Mac, Firefox), we show the browser's own steps. The browser is told apart by what it can
//   do; its name is only used to pick the words of the steps. Nothing shows once JobKit runs as an installed app.
let deferred = null;
const listeners = new Set();
const doc = typeof document !== "undefined" ? document : null;

export const isInstalled = () => typeof matchMedia !== "undefined" && (matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: minimal-ui)").matches || matchMedia("(display-mode: window-controls-overlay)").matches || navigator.standalone === true);
export const canPrompt = () => !!deferred;

// Which way to install on this device. Pure, for tests: {ua, touch, prompt, installed} → {kind, title, steps}
export function howToInstall({ ua = "", touch = 0, prompt = false, installed = false } = {}) {
  if (installed) return { kind: "installed", title: "JobKit is installed", steps: [] };
  if (prompt) return { kind: "prompt", title: "Install the app", steps: [] };
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  const android = /Android/.test(ua);
  const firefox = /Firefox|FxiOS/.test(ua), samsung = /SamsungBrowser/.test(ua), edge = /Edg\//.test(ua);
  const chromium = /Chrome|Chromium|CriOS/.test(ua) && !samsung;
  const safari = /Safari/.test(ua) && !chromium && !firefox && !/Android/.test(ua);
  if (ios) return { kind: "ios", title: "Add JobKit to your Home Screen", steps: [
    `Tap the Share button ${/CriOS|FxiOS|EdgiOS/.test(ua) ? "(in the address bar or the menu)" : "(the square with an arrow, at the bottom or top of Safari)"}.`,
    "Scroll down the list and tap Add to Home Screen.",
    "Keep “Open as Web App” on, then tap Add. JobKit opens full screen from its icon and works offline."] };
  if (android && firefox) return { kind: "firefox-android", title: "Install JobKit", steps: ["Tap the menu ⋮ next to the address bar.", "Tap Install (or Add to Home screen).", "Tap Add. JobKit opens from its icon like any app."] };
  if (samsung) return { kind: "samsung", title: "Install JobKit", steps: ["Tap the menu ≡ at the bottom.", "Tap Add page to, then Home screen (or the install icon in the address bar).", "Tap Add."] };
  if (android) return { kind: "android", title: "Install JobKit", steps: ["Tap the menu ⋮ next to the address bar.", "Tap Install app (or Add to Home screen, then Install).", "Tap Install. JobKit opens from its icon and works offline."] };
  if (safari && /Macintosh/.test(ua)) return { kind: "mac-safari", title: "Add JobKit to the Dock", steps: ["In Safari's menu bar choose File, then Add to Dock (Safari 17 or newer).", "Click Add. JobKit opens in its own window from the Dock and Launchpad."] };
  if (firefox) return { kind: "firefox-desktop", title: "Install JobKit", steps: ["Firefox on computers does not install web apps yet.", "Open this page in Chrome, Edge, Brave or Opera and choose Install, or keep it as a bookmark: it works the same in a tab."] };
  if (chromium || edge) return { kind: "chromium", title: "Install JobKit", steps: [`Click the install icon at the right end of the address bar, or open the menu ⋮ and choose ${edge ? "Apps, then Install this site as an app" : "Cast, save and share, then Install page as app"}.`, "Click Install. JobKit gets its own window, a Start menu or Dock icon, and works offline."] };
  return { kind: "other", title: "Install JobKit", steps: ["Open your browser's menu and look for Install, Add to Home Screen or Add to Dock.", "If there is none, Chrome, Edge and Safari can all install JobKit."] };
}
export const howHere = () => howToInstall({ ua: navigator.userAgent, touch: navigator.maxTouchPoints || 0, prompt: canPrompt(), installed: isInstalled() });

const changed = () => listeners.forEach((fn) => { try { fn(); } catch { /* a page that went away */ } });
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

// Open the browser's install sheet, or show the steps for this browser.
export async function install() {
  if (deferred) {
    const e = deferred; deferred = null;
    e.prompt();
    const { outcome } = await e.userChoice.catch(() => ({ outcome: "dismissed" }));
    changed();
    return outcome;
  }
  const how = howHere();
  const { openModal } = await import("./ui/components.js");
  const { html } = await import("./ui/dom.js");
  if (how.kind === "installed") return openModal(how.title, html`<p>You are using the installed app.</p>`, () => {}, "", { cancel: "Close" });
  openModal(how.title, html`<ol class="install-steps">${how.steps.map((s) => html`<li>${s}</li>`)}</ol>
    <p class="faint small">Installed, JobKit opens full screen from its own icon, shows in the app switcher, works offline and can receive links and text you share from other apps (on Android and computers). Your data stays on this device.</p>`, () => {}, "", { cancel: "Got it" });
  return "steps";
}

// A button for a page or sheet: hidden when installed.
export function button(cls = "") {
  if (!doc || isInstalled()) return "";
  return `<button type="button" class="${cls} install-btn" data-install><svg aria-hidden="true"><use href="#i-plus"/></svg> Install the app</button>`;
}

// Home: a one-time card from the second visit on, when this device can install. Dismissed for good with ✕.
const CARD_KEY = "jobkit-install-card";
export function maybeHomeCard(main) {
  if (!doc || isInstalled() || !main) return;
  let st = {};
  try { st = JSON.parse(localStorage.getItem(CARD_KEY) || "{}"); } catch { /* storage blocked */ }
  if (st.dismissed || (st.visits || 0) < 2) return;
  const how = howHere();
  if (!["prompt", "ios", "android", "samsung", "firefox-android"].includes(how.kind) || main.querySelector(".install-card")) return;
  const card = doc.createElement("div");
  card.className = "card install-card";
  card.innerHTML = `<div class="ic"><img src="icons/icon-192.png" alt="" width="44" height="44"></div><div class="install-text"><strong>Get the JobKit app</strong><span class="faint small">Full screen, its own icon, works offline. Free, no store needed.</span></div><button type="button" class="primary small" data-install>Install</button><button type="button" class="ghost icon small" data-install-x aria-label="Do not show this again"><svg aria-hidden="true"><use href="#i-close"/></svg></button>`;
  card.querySelector("[data-install-x]").addEventListener("click", () => { card.remove(); try { localStorage.setItem(CARD_KEY, JSON.stringify({ ...st, dismissed: true })); } catch { /* fine */ } });
  main.querySelector(".page-h")?.after(card);
}

export function setup() {
  if (!doc) return;
  try { const st = JSON.parse(localStorage.getItem(CARD_KEY) || "{}"); if (!sessionStorage.getItem(CARD_KEY)) { sessionStorage.setItem(CARD_KEY, "1"); localStorage.setItem(CARD_KEY, JSON.stringify({ ...st, visits: (st.visits || 0) + 1 })); } } catch { /* storage blocked */ }
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; changed(); });
  window.addEventListener("appinstalled", () => { deferred = null; doc.querySelectorAll(".install-card, [data-install]").forEach((el) => el.remove()); changed(); import("./ui/dom.js").then(({ toast }) => toast("JobKit is installed. Open it from its icon.")); });
  doc.addEventListener("click", (e) => { if (e.target.closest("[data-install]")) { e.preventDefault(); install(); } });
  doc.addEventListener("install-app", () => install());
  // More (phones): an install row under the pages
  doc.addEventListener("more-open", (e) => { const box = e.detail; if (box && !isInstalled()) box.insertAdjacentHTML("beforeend", button("tonal")); });
  doc.documentElement.classList.toggle("installed", isInstalled());
}
