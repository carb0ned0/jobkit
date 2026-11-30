// The five steps of the journey (research → choose → plan → learn → library) and how far you are in each.
// The menu marks done steps and the next one; Home shows them as a map.
import * as state from "./state.js";
import * as course from "./learn/course.js";

export function steps() {
  const u = state.learning() || {}, postings = state.get("postings")?.items?.length || 0;
  const analysed = Object.keys(u.analysis || {}).filter((k) => (u.targets || []).includes(k)).length;
  const courses = Object.values(course.all());
  const lessons = courses.flatMap((c) => course.lessons(c)), done = lessons.filter((x) => x.lesson.done).length;
  const mine = (u.custom || []).length, kept = (state.get("source_stats") ? Object.values(state.get("source_stats")).reduce((a, x) => a + (x.kept || 0), 0) : 0);
  const list = [
    { n: 1, key: "research", label: "Research the market", href: "#/learn/market", icon: "chart", done: postings > 0, detail: postings ? `${postings.toLocaleString()} postings read` : "Search every board and feed" },
    { n: 2, key: "choose", label: "Choose targets and skills", href: "#/learn/needed", icon: "target", done: (u.targets || []).length > 0 && analysed > 0, detail: analysed ? `${analysed} of ${(u.targets || []).length} target jobs analysed` : (u.targets || []).length ? "Run the skill analysis" : "Pick 1 to 3 target jobs" },
    { n: 3, key: "plan", label: "Make a plan", href: "#/learn/plan", icon: "calendar", done: courses.length > 0 || !!state.get("plan2"), detail: courses.length ? `${courses.length} course${courses.length > 1 ? "s" : ""} in your plan` : "Fit the skills into your week" },
    { n: 4, key: "learn", label: "Learn and test", href: "#/learn", icon: "book", done: done > 0, detail: lessons.length ? `${done} of ${lessons.length} lessons done` : "Build your first course" },
    { n: 5, key: "library", label: "Build your library", href: "#/learn/library", icon: "shelf", done: mine + kept > 0, detail: mine + kept ? `${mine + kept} resources you added or kept` : "Grow it where you need more" },
  ];
  const next = list.find((s) => !s.done);
  for (const s of list) s.next = s === next;
  return list;
}

// The menu's slim journey line: each part done, the next one, or still to do; plus "3 of 5".
export function markMenu() {
  try {
    const list = steps();
    for (const el of document.querySelectorAll("#jline i")) {
      const s = list.find((x) => String(x.n) === el.dataset.step);
      el.classList.toggle("done", !!s?.done); el.classList.toggle("next", !!s?.next);
      el.title = s ? `${s.n}. ${s.label}: ${s.done ? "done" : s.detail}` : "";
    }
    const done = list.filter((x) => x.done).length, nx = list.find((x) => x.next);
    const count = document.getElementById("jcount"), line = document.getElementById("jline");
    if (count) count.textContent = `${done} of ${list.length}`;
    if (line) line.setAttribute("aria-label", `Journey: ${done} of ${list.length} steps done${nx ? `. Next: ${nx.label}` : ""}`);
  } catch { /* no data yet */ }
}
