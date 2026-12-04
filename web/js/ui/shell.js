// The app shell on every screen size: the top bar's back button and title, and the page announcer.
//   Back: an inner page (course, lesson, studio, a kind of job…) shows a back button in the top bar on phones.
//   It goes to the page's own "← parent" link, or to the parent in PARENTS. When the last page you came from is
//   that parent, it goes back in the history instead, so the browser keeps your place.
//   Title: on phones the page title sits large at the top; when it scrolls away, the top bar shows it.
//   Announcer: screen readers hear the name of each new page.

// path (without #) → [parent hash, parent name], for inner pages that do not draw their own back link
export const PARENTS = [
  [/^\/jobs\/\d+$/, "#/jobs", "Jobs"],
  [/^\/studio\/\d+$/, "#/pipeline", "Applications"],
  [/^\/learn\/course\/([\w-]+)\/[\w-]+$/, (m) => `#/learn/course/${m[1]}`, "Course"],
  [/^\/learn\/course\/[\w-]+$/, "#/learn/skills", "Courses"],
  [/^\/learn\/build\/([\w-]+)$/, (m) => `#/learn/course/${m[1]}`, "Course"],
  [/^\/learn\/build$/, "#/learn/skills", "Courses"],
  [/^\/learn\/skill\/[\w-]+$/, "#/learn/skills", "Courses"],
  [/^\/learn\/test\/[\w-]+$/, "#/learn/review", "Tests"],
  [/^\/learn\/role\/[\w-]+$/, "#/learn/market", "Job market"],
  [/^\/settings\/[\w-]+$/, "#/settings", "Job search"],
  [/^\/profile\/[\w-]+$/, "#/profile", "Master CV"],
];
// The parent of a route, or null for a top-level page. `hash` is like "#/learn/course/python?tab=tests".
export function parentOf(hash) {
  const path = String(hash || "").replace(/^#/, "").split("?")[0] || "/";
  for (const [re, to, name] of PARENTS) {
    const m = path.match(re);
    if (m) return { href: typeof to === "function" ? to(m) : to, label: name };
  }
  return null;
}
// "← Python" → "Python"
export const cleanLabel = (t) => String(t || "").replace(/^\s*[←‹<]\s*/, "").replace(/\s+/g, " ").trim();

let observer = null, prevHash = "", lastHash = "";
const doc = typeof document !== "undefined" ? document : null;

function topOffset() {
  const bar = doc.getElementById("topbar"), sub = doc.querySelector("#main .lesson-bar"); // the lesson's own bar sticks under it
  return (bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 60) + (sub ? sub.offsetHeight : 0);
}

// After a page is drawn (or redrawn): the back button, the title, and the announcement.
export function refresh({ announce = false, title = "" } = {}) {
  if (!doc) return;
  const main = doc.getElementById("main"), bar = doc.getElementById("topbar"), back = doc.getElementById("tb-back");
  if (!main || !bar || !back) return;
  // back
  const own = main.querySelector(".page-h .back, .lesson-bar .lb-back");
  const target = own ? { href: own.getAttribute("href"), label: cleanLabel(own.getAttribute("title") || own.textContent) } : parentOf(location.hash);
  if (target?.href) {
    back.hidden = false;
    back.href = target.href;
    back.setAttribute("aria-label", `Back to ${target.label || "the last page"}`);
    doc.getElementById("tb-back-label").textContent = target.label || "Back";
  } else back.hidden = true;
  doc.body.classList.toggle("has-back", !back.hidden);
  // title
  const h1 = main.querySelector("h1");
  const t = doc.getElementById("tb-title");
  t.textContent = (h1?.textContent || title || doc.getElementById("crumb")?.textContent || "").replace(/\s+/g, " ").trim();
  observer?.disconnect();
  if (h1 && typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(([e]) => bar.classList.toggle("titled", !e.isIntersecting && e.boundingClientRect.top < topOffset()), { rootMargin: `-${Math.round(topOffset())}px 0px 0px 0px` });
    observer.observe(h1);
  } else bar.classList.toggle("titled", !h1);
  if (announce) { const a = doc.getElementById("route-announcer"); if (a) { a.textContent = ""; setTimeout(() => { a.textContent = doc.title.replace(/ · JobKit$/, ""); }, 60); } }
}

export function setup() {
  if (!doc) return;
  lastHash = location.hash;
  window.addEventListener("hashchange", () => { prevHash = lastHash; lastHash = location.hash; });
  doc.getElementById("tb-back")?.addEventListener("click", (e) => {
    const href = e.currentTarget.getAttribute("href");
    if (prevHash && prevHash.split("?")[0] === href.split("?")[0]) { e.preventDefault(); history.back(); }
  });
}
