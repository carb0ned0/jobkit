// Layout check for the web app. Paste into the browser console (or run through a test browser) on any
// page of the app: it visits every route, and reports sideways scrolling and text boxes that overlap.
//   await layoutCheck()            current window size
//   await layoutCheck({ routes })  only some routes
// Returns [{route, scroll, overlaps: ["A × B"], wide: ["element"]}] for the routes with problems.
window.layoutCheck = async function layoutCheck({ routes = null, wait = 1300 } = {}) {
  const ROUTES = routes || ["#/", "#/learn/market?tab=overview", "#/learn/market?tab=search", "#/learn/market?tab=explore", "#/learn/market?tab=sources", "#/learn/market?tab=log", "#/settings", "#/settings/boards", "#/settings/sources",
    "#/learn/needed", "#/learn/plan", "#/learn", "#/learn/skills", "#/learn/course/python?tab=overview", "#/learn/course/python?tab=lessons", "#/learn/course/python?tab=resources", "#/learn/course/python?tab=tests",
    "#/learn/course/python/u1-l2", "#/learn/review", "#/learn/library", "#/jobs", "#/pipeline", "#/workflow", "#/profile", "#/ai", "#/data", "#/app", "#/help", "#/welcome"];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => { const s = getComputedStyle(el); return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05; };
  // leaf elements that show text (inline text that wraps is skipped: its box always overlaps its neighbours)
  const textBoxes = () => [...document.querySelectorAll("#main *")].filter((el) => el.children.length === 0 && el.textContent.trim().length > 1 && visible(el) && getComputedStyle(el).display !== "inline" && !el.closest("svg, .tip-box, details:not([open])"))
    .map((el) => ({ el, r: el.getBoundingClientRect() })).filter((x) => x.r.width > 2 && x.r.height > 2 && !clipped(x.el, x.r));
  // text scrolled out of view inside a scrolling box is hidden, so it cannot overlap anything
  const clipped = (el, r) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowY; if (o === "auto" || o === "scroll" || o === "hidden") { const b = p.getBoundingClientRect(); if (r.bottom <= b.top + 1 || r.top >= b.bottom - 1) return true; } } return false; };
  const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""} "${el.textContent.trim().slice(0, 24)}"`;
  const out = [];
  for (const route of ROUTES) {
    location.hash = route; await sleep(wait);
    const W = document.documentElement.clientWidth, scroll = document.documentElement.scrollWidth > W + 1;
    const wide = [...document.querySelectorAll("#main *")].filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.right > W + 1 && !el.closest(".table-wrap, .flow-wrap, .tabs, pre, .board"); }).slice(0, 3).map(name);
    const boxes = textBoxes(), overlaps = [];
    for (let i = 0; i < boxes.length && overlaps.length < 4; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (x > 4 && y > 4) { overlaps.push(`${name(a.el)} × ${name(b.el)}`); if (overlaps.length >= 4) break; }
    }
    if (scroll || overlaps.length || wide.length) out.push({ route, scroll, overlaps, wide });
  }
  return out;
};
