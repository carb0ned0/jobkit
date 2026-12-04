// Button check for the web app. Paste into the browser console (or run through a test browser) on any page:
// it visits every route and lists buttons that would do nothing, buttons that are cut off or too small to
// tap, and buttons without a name for screen readers. It never clicks anything.
//   await buttonCheck()            all routes
//   await buttonCheck({ routes })  only some routes
// Returns [{route, dead: [...], small: [...], cut: [...], noname: [...]}] for the routes with problems.
window.buttonCheck = async function buttonCheck({ routes = null, wait = 1300 } = {}) {
  const ROUTES = routes || ["#/", "#/learn/market?tab=overview", "#/learn/market?tab=search", "#/learn/market?tab=explore", "#/learn/market?tab=sources", "#/learn/market?tab=log", "#/settings", "#/settings/boards", "#/settings/sources", "#/settings/advanced",
    "#/learn/needed", "#/learn/plan", "#/learn", "#/learn/skills", "#/learn/build", "#/learn/build/python", "#/learn/course/python?tab=overview", "#/learn/course/python?tab=lessons", "#/learn/course/python?tab=resources",
    "#/learn/course/python?tab=tests", "#/learn/course/python?tab=tests&unit=0", "#/learn/course/python?tab=tests&exam=1", "#/learn/course/python?tab=projects", "#/learn/course/python?tab=notes",
    "#/learn/course/python/u1-l2", "#/learn/test/python", "#/learn/review", "#/learn/library", "#/jobs", "#/pipeline", "#/studio/6", "#/workflow", "#/profile", "#/ai", "#/data", "#/app", "#/help"];
  // attributes that other listeners handle (forms, segmented controls, dialogs, tag inputs, page-level listeners)
  const OTHER = ["data-seg", "data-c", "data-x", "data-u", "data-dact", "data-mact", "data-st", "data-stop", "data-f", "data-fold", "data-clear", "data-tag", "data-tags", "data-rm", "data-add", "data-v", "data-tab", "data-sort", "data-page", "data-move", "data-del", "data-install", "data-install-x", "data-sh", "data-close"];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && !el.closest("details:not([open]), [hidden]"); };
  const name = (el) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || el.title || "").trim().replace(/\s+/g, " ").slice(0, 28)}"${el.dataset.act ? ` [${el.dataset.act}]` : ""}`;
  const out = [];
  for (const route of ROUTES) {
    location.hash = route; await sleep(wait);
    const main = document.getElementById("main"), acts = main.__acts || {};
    const buttons = [...main.querySelectorAll("button, a.btn, [role=button]")].filter(visible);
    const dead = [], small = [], cut = [], noname = [];
    for (const b of buttons) {
      const act = b.dataset.act;
      const handledElsewhere = OTHER.some((a) => b.hasAttribute(a)) || b.type === "submit" || b.closest("form") || b.onclick || b.tagName === "A" || b.closest("label") || b.id || b.matches(".tip"); // a help tip opens on hover and focus
      if (act && !acts[act] && !handledElsewhere) dead.push(name(b));
      if (!act && !handledElsewhere && b.tagName === "BUTTON" && !b.disabled) dead.push(name(b) + " (no action)");
      const r = b.getBoundingClientRect(), pad = b.matches(".tip") ? 8 : 0; // .tip has a larger invisible tap area
      if (r.height + pad < 24 || r.width + pad < 24) small.push(`${name(b)} ${Math.round(r.width)}×${Math.round(r.height)}`);
      if (b.scrollWidth > b.clientWidth + 2 && getComputedStyle(b).overflow !== "visible") cut.push(name(b));
      if (!(b.getAttribute("aria-label") || b.textContent.trim() || b.title)) noname.push(b.outerHTML.slice(0, 80));
    }
    if (dead.length || small.length || cut.length || noname.length) out.push({ route, dead: dead.slice(0, 8), small: small.slice(0, 6), cut: cut.slice(0, 6), noname: noname.slice(0, 4) });
  }
  return out;
};
