// Layout check for the web app. Paste into the browser console (or run through a test browser, as
// scripts/mobile_check.mjs does) on any page of the app: it visits every route, and reports sideways
// scrolling, things that stick out past the right edge (in the page and in the top bar), and text boxes
// that overlap.
//   await layoutCheck()                  current window size
//   await layoutCheck({ routes })        only some routes
//   await layoutCheck({ stress: true })  first make the texts very long (a 300-letter word, long links and
//                                        titles, long code names in quiz answers, a 5,000-letter code line),
//                                        show the AI activity pill, and time a 50,000-letter Markdown answer;
//                                        everything is put back afterwards
// Returns [{route, scroll, overlaps: ["A × B"], wide: ["element"], top: ["element"]}] for the routes with
// problems; in stress mode the first entry is {route: "markdown", ms} when the long answer took 100 ms or more.
window.LAYOUT_ROUTES = ["#/", "#/learn/market?tab=overview", "#/learn/market?tab=search", "#/learn/market?tab=explore", "#/learn/market?tab=sources", "#/learn/market?tab=log", "#/settings", "#/settings/boards", "#/settings/sources",
  "#/learn/needed", "#/learn/plan", "#/learn", "#/learn/skills", "#/learn/build", "#/learn/build/python", "#/learn/course/python?tab=overview", "#/learn/course/python?tab=lessons", "#/learn/course/python?tab=resources",
  "#/learn/course/python?tab=tests", "#/learn/course/python?tab=tests&unit=0", "#/learn/course/python?tab=tests&exam=1", "#/learn/course/python?tab=projects", "#/learn/course/python?tab=notes",
  "#/learn/course/python/u1-l2", "#/learn/test/python", "#/learn/review", "#/learn/library", "#/jobs", "#/pipeline", "#/studio/6", "#/workflow", "#/profile", "#/ai", "#/data", "#/app", "#/help", "#/welcome"];

window.layoutCheck = async function layoutCheck({ routes = null, wait = 1300, stress = false } = {}) {
  const ROUTES = routes || window.LAYOUT_ROUTES;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => { const s = getComputedStyle(el); return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05; };
  // leaf elements that show text (inline text that wraps is skipped: its box always overlaps its neighbours)
  const textBoxes = () => [...document.querySelectorAll("#main *")].filter((el) => el.children.length === 0 && el.textContent.trim().length > 1 && visible(el) && getComputedStyle(el).display !== "inline" && !el.closest("svg, .tip-box, details:not([open])"))
    .map((el) => ({ el, r: el.getBoundingClientRect(), layer: layerOf(el) })).filter((x) => x.r.width > 2 && x.r.height > 2 && !clipped(x.el, x.r));
  // a bar that stays in view (sticky or fixed) covers the page under it on purpose: it is checked only against itself
  const layerOf = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === "sticky" || pos === "fixed") return p; } return null; };
  // text scrolled out of view inside a scrolling box is hidden, so it cannot overlap anything
  const clipped = (el, r) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowY; if (o === "auto" || o === "scroll" || o === "hidden") { const b = p.getBoundingClientRect(); if (r.bottom <= b.top + 1 || r.top >= b.bottom - 1) return true; } } return false; };
  const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""} "${el.textContent.trim().slice(0, 24)}"`;
  // past the right edge, except inside boxes that scroll sideways on purpose, or text an ellipsis cuts off
  // inside a box that cuts off or scrolls its own overflow (and that box fits): what sticks out cannot be seen
  const clippedX = (el, W) => { for (let p = el.parentElement; p && p.id !== "main" && p !== document.body; p = p.parentElement) { if (getComputedStyle(p).overflowX !== "visible" && p.getBoundingClientRect().right <= W + 1) return true; } return false; };
  const pastEdge = (sel, W) => [...document.querySelectorAll(sel)].filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.right > W + 1 && visible(el) && !el.closest(".table-wrap, .flow-wrap, .tabs, pre, .board, .side, [hidden]") && !clippedX(el, W); }).slice(0, 3).map(name);
  const out = [];
  let undo = null;
  if (stress) { const s = await stressOn(); undo = s.undo; if (s.ms >= 100) out.push({ route: "markdown", ms: Math.round(s.ms), scroll: false, overlaps: [], wide: [], top: [] }); }
  try {
    for (const route of ROUTES) {
      location.hash = route; await sleep(wait);
      const W = document.documentElement.clientWidth, scroll = document.documentElement.scrollWidth > W + 1;
      const wide = pastEdge("#main *", W), top = pastEdge(".topbar *", W);
      const boxes = textBoxes(), overlaps = [];
      for (let i = 0; i < boxes.length && overlaps.length < 4; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a.el.contains(b.el) || b.el.contains(a.el) || a.layer !== b.layer) continue;
        const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (x > 4 && y > 4) { overlaps.push(`${name(a.el)} × ${name(b.el)}`); if (overlaps.length >= 4) break; }
      }
      if (scroll || overlaps.length || wide.length || top.length) out.push({ route, scroll, overlaps, wide, top });
    }
  } finally { if (undo) await undo(); }
  return out;

  // Very long texts everywhere they can come from (AI answers, job postings, course and skill names).
  async function stressOn() {
    const state = await import("./js/state.js"), activity = await import("./js/ai/activity.js"), markdown = await import("./js/ui/markdown.js");
    const word = "Supercalifragilisticexpialidocious".repeat(9), url = `https://example.com/${"a-very-long-path/".repeat(12)}page`, code = "numpy.lib.stride_tricks.sliding_window_view_with_a_long_name";
    const before = { courses: JSON.stringify(state.get("courses") || {}), jobs: JSON.stringify(state.get("jobs") || null) };
    const courses = JSON.parse(before.courses);
    for (const c of Object.values(courses)) for (const u of c.units || []) {
      u.title = `A unit title that goes on and on, far longer than a real one ${word}`;
      for (const l of u.lessons || []) {
        l.title = `${"A lesson with a really long name ".repeat(3)}${word}`; l.goal = `${url} ${word}`;
        if (l.content) Object.assign(l.content, { explain: `${word}\n\n${url}\n\n\`\`\`python\n${"x = 1; ".repeat(720)}\n\`\`\`\n\nInline \`${code}\` code.`, quiz: (l.content.quiz || []).map((q) => ({ ...q, choices: q.choices.map((ch) => `${ch} ${code}.${word}`) })) });
      }
      if (u.unit_test?.questions) u.unit_test.questions = u.unit_test.questions.map((q) => (q.choices ? { ...q, q: `${q.q} ${url}`, choices: q.choices.map((ch) => `${ch} ${code}`) } : q));
    }
    await state.set("courses", courses);
    const jobs = JSON.parse(before.jobs);
    if (jobs?.jobs?.length) { for (const j of jobs.jobs.slice(0, 5)) { j.title = `${"Senior Staff Principal Machine Learning Engineer ".repeat(3)}${word}`; j.company = `${word} Incorporated`; } await state.set("jobs", jobs); }
    const task = activity.begin(`Build the course: ${word}`, "layout-check");
    task.step(`Writing ${word}`);
    const long = `${"Some words with **bold** and `code` and a [link](https://example.com) ".repeat(700)}${"`".repeat(40)} ${"~".repeat(40)}`;
    const t0 = performance.now(); markdown.render(long); const ms = performance.now() - t0;
    return { ms, undo: async () => { task.done("Layout check finished"); await state.set("courses", JSON.parse(before.courses)); if (jobs) await state.set("jobs", JSON.parse(before.jobs)); } };
  }
};
