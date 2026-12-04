// Library: every resource, a coverage map of the skills and stages you need (gaps show in amber), new finds
// to review, and "Grow my library", which searches different sources each run for the gaps and learns from
// what you keep. Each resource says what it is about.
import { addResourceFlow } from "../learn/add-resource.js";
import * as state from "../state.js";
import { $, $main, S, html, raw, api, post, del, setMain, setHTML, on, toast, withBusy, plural, num, when, icon, listen } from "../ui/dom.js";
import { TRUST, HEALTH, COST, badge, extLink, empty, card, pageHead, select, iconTitle, notice } from "../ui/components.js";
import * as grow from "../learn/library-grow.js";
import * as extra from "../learn/sources-extra.js";
import * as agent from "../ai/agent.js";
import { confirmCost } from "../ui/ai-ui.js";
import * as memory from "../ai/memory.js";
import { skillIndex } from "../core/learn.js";
import { askIntake } from "./skills.js";
import * as intake from "../learn/intake.js";

export async function viewLibrary() {
  const [d, plan] = await Promise.all([api("/learn/library"), api("/learn/plan").catch(() => ({ steps: [] }))]);
  const f = (S.libFilter ||= { q: "", skill: "", stage: "", kind: "", cost: "", trust: "", status: "", health: "", group: "" });
  const index = skillIndex();
  const cov = grow.coverage(d.resources, plan, index);
  const pending = grow.finds();
  const notes = memory.notes("library");
  const skills = [...new Map(d.resources.map((r) => [r.skill, r.skill_name])).entries()];
  const wants = intake.summary("_library", "resources");
  const dupes = grow.duplicates(d.resources);
  setMain(html`${pageHead("Library", `${num(d.resources.length)} resources for ${num(skills.length)} skills. It grows each run where your target jobs need more, and learns from what you keep.`, html`<button data-act="addres">${icon("plus")} Add a resource</button><button class="primary" data-act="grow">${icon("spark")} Grow my library</button>`)}
    <div class="grid-3 mb">${[["Resources", num(d.resources.length)], ["Gaps in what you need", num(cov.gaps.length)], ["New finds to review", num(pending.length)]].map(([l, v]) => html`<div class="kpi"><span class="v">${v}</span><span class="l">${l}</span></div>`)}</div>
    ${wants ? html`<p class="faint small mb">Growth follows your answers: ${wants.split("\n").map((l) => l.replace(/^- /, "")).join(" · ")} <button class="ghost small" data-act="prefs">Change</button></p>` : html`<p class="faint small mb">Tell the library what you like (formats, free only, depth) and it searches for that. <button class="ghost small" data-act="prefs">Set my preferences</button></p>`}
    ${pending.length ? card(iconTitle("spark", `New finds to review (${pending.length})`, "learn"), html`<p class="faint small">Nothing joins your library until you add it. What you keep or dismiss is remembered, so the next run looks in better places.</p>
      <div class="row mb"><button class="small" data-act="checklinks">${icon("refresh")} Check these links</button><span class="faint small">Opens each new find to see that it still works.</span></div>
      <ul class="list">${pending.slice(0, 30).map((x, i) => html`<li><div class="spread"><span>${extLink(x.url, x.title)} ${badge(x.source || "found", x.sourceId === "ai" ? "accent" : "info")}${x.link ? html` ${badge({ ok: "link works", dead: "link broken", unknown: "could not check" }[x.link], { ok: "good", dead: "bad", unknown: "" }[x.link])}` : ""} <span class="faint small">${x.skill_name} · stage ${x.level ?? "?"}</span></span><span class="row nowrap"><button class="small" data-act="keep" data-i="${i}">Add</button><button class="small ghost" data-act="drop" data-i="${i}">Not useful</button></span></div>${x.about ? html`<div class="small">${x.about}</div>` : ""}</li>`)}</ul>`) : ""}
    ${card(iconTitle("layers", "Coverage of what you need", "learn"), cov.rows.length ? html`<p class="faint small">Resources per skill and stage. <span class="cov-cell gap">amber</span> = a stage your plan needs with fewer than ${grow.ENOUGH} resources. Click a cell to see its resources.</p>
      <div class="table-wrap"><table class="cov"><thead><tr><th>Skill</th>${[0, 1, 2, 3, 4].map((i) => html`<th>Stage ${i}</th>`)}</tr></thead><tbody>
      ${cov.rows.slice(0, 40).map((r) => html`<tr><td><a href="#/learn/course/${r.id}?tab=resources">${r.name}</a>${r.needed ? html` ${badge("needed", "accent")}` : ""}</td>${[0, 1, 2, 3, 4].map((lv) => { const s = r.stages.find((x) => x.level === lv); return s ? html`<td><button class="cov-cell ${s.needed && s.n < grow.ENOUGH ? "gap" : s.n ? "ok" : ""}" data-act="cell" data-s="${r.id}" data-l="${lv}" title="${s.name}: ${s.n} resources">${s.n}</button></td>` : html`<td></td>`; })}</tr>`)}</tbody></table></div>` : empty("Choose target jobs first", "The plan decides which skills and stages you need."))}
    ${dupes.length ? card(iconTitle("layers", `Possible duplicates (${dupes.length})`, "learn"), html`<p class="faint small">The same address, or the same title for the same skill. “Keep one” keeps the copy you used or the trusted one; extra catalog copies are hidden (Show hidden resources brings them back) and extra copies you added are removed.</p>
      <ul class="list">${dupes.slice(0, 10).map((g, gi) => html`<li><div class="spread"><span><strong>${g[0].title}</strong> <span class="faint small">${g.length} copies: ${g.map((r) => `${r.skill_name} stage ${r.stage}`).join(", ")}</span></span><button class="small" data-act="merge" data-g="${gi}">Keep one</button></div></li>`)}</ul>`) : ""}
    ${card(iconTitle("shelf", "All resources", "learn"), html`<div class="filters"><input id="lib-q" type="search" enterkeyhint="search" placeholder="Search titles, makers, topics" value="${f.q}" aria-label="Search resources">
      ${select("lib-skill", [["", "All skills"], ...skills], f.skill, "Skill")} ${select("lib-stage", [["", "Any stage"], ...[0, 1, 2, 3, 4].map((i) => [String(i), `Stage ${i}`])], f.stage, "Stage")} ${select("lib-kind", [["", "Any kind"], ...["course", "book", "docs", "video", "practice", "article", "project", "paper", "tool"].map((k) => [k, k])], f.kind, "Kind")}
      ${select("lib-cost", [["", "Any cost"], ...Object.entries(COST)], f.cost, "Cost")} ${select("lib-trust", [["", "Any source"], ...Object.keys(TRUST).map((k) => [k, k])], f.trust, "Source")} ${select("lib-status", [["", "Any progress"], ["todo", "To do"], ["doing", "Doing"], ["done", "Done"], ["none", "Not started"]], f.status, "Progress")}
      ${select("lib-health", [["", "Any link state"], ...Object.entries(HEALTH).map(([k, v]) => [k, v[0]])], f.health, "Link")}
      ${select("lib-group", [["", "One list"], ["skill", "Collections by skill"]], f.group, "Show as")}</div><div id="lib-rows"></div>
      <div class="row mt"><button class="ghost small" data-act="restore">Show hidden resources again</button><span class="faint small">${Object.entries(d.health).map(([k, n]) => `${(HEALTH[k] || [k])[0]}: ${n}`).join(" · ")}${d.checked ? ` · last link check ${when(d.checked)}` : ""}</span></div>`)}
    ${card(iconTitle("layers", "Where the library looks", "learn"), html`<p class="faint small">Each run uses two of these in turn, preferring the ones whose finds you keep. Switch off any you do not want. The AI's web search is used too when your connection can search.</p>
      <ul class="list">${Object.entries(extra.EXTRA).map(([id, x]) => { const st = extra.stats()[id] || {}, rate = extra.keepRate(id); return html`<li class="spread"><span><strong>${x.name}</strong> <span class="faint small">${st.runs || 0} runs · ${st.offered || 0} offered · ${st.kept || 0} kept${rate != null ? ` (${rate}%)` : ""}</span></span><label class="check"><input type="checkbox" data-libsrc="${id}" ${extra.isOff(id) ? "" : raw("checked")}> on</label></li>`; })}</ul>`)}
    ${notes.length ? card("What the library will do better next time", html`<ul class="list small">${notes.slice(0, 5).map((n) => html`<li><span class="faint">${n.date}</span> ${n.next || n.worked || n.did}</li>`)}</ul>`) : ""}`);
  const draw = () => {
    const q = f.q.toLowerCase();
    const rows = d.resources.filter((r) => (!q || `${r.title} ${r.by} ${r.why || ""} ${r.note || ""}`.toLowerCase().includes(q)) && (!f.skill || r.skill === f.skill) && (f.stage === "" || String(r.stage) === f.stage) && (!f.kind || r.kind === f.kind) && (!f.cost || r.cost === f.cost) && (!f.trust || r.trust === f.trust)
      && (!f.status || (f.status === "none" ? !r.progress : r.progress === f.status)) && (!f.health || (r.health?.status || "unchecked") === f.health));
    // what a catalog resource is, from what we know about it (the catalog has no free-text description)
    const about = (r) => `${{ course: "A course", book: "A book", docs: "Official documentation", video: "A video course", practice: "Hands-on practice", article: "An article", project: "A project to build", paper: "A research paper", tool: "A tool" }[r.kind] || "A resource"}${r.by ? ` by ${r.by}` : ""}${r.hours ? `, about ${r.hours} hours` : ""}, for the “${r.stage_name}” stage of ${r.skill_name}. ${TRUST[r.trust] || ""}.`;
    const kindIcon = { course: "learn", book: "book", docs: "file", video: "play", practice: "target", article: "file", project: "layers", paper: "file", tool: "sliders" };
    const cardOf = (r) => html`<article class="lib-card"><div class="spread"><span class="ic" data-area="learn">${icon(kindIcon[r.kind] || "book")}</span><span class="row">${badge(...(HEALTH[r.health?.status || "unchecked"] || HEALTH.unchecked))}${badge(COST[r.cost] || r.cost || "", r.cost === "free" ? "good" : "")}</span></div>
        <div class="t">${extLink(r.url, r.title)}</div><div class="faint small">${r.by || ""}${r.by ? " · " : ""}${r.kind} · ${r.trust === "unknown" ? "added by you" : r.trust}</div>
        <div class="about">${String(r.why || r.note || "").slice(0, 200) || about(r)}</div>
        <div class="spread small"><a href="#/learn/course/${r.skill}?tab=resources">${r.skill_name} · ${r.stage_name}</a><span class="row">${r.progress ? badge(r.progress, r.progress === "done" ? "good" : "info") : ""}<button class="ghost small" data-act="more" data-s="${r.skill}" data-l="${r.stage}" data-k="${r.kind || ""}" title="Find more resources like this one: same skill and stage">More like this</button></span></div></article>`;
    const shown = rows.slice(0, 120);
    const body = f.group === "skill"
      ? [...new Map(shown.map((r) => [r.skill, r.skill_name])).entries()].map(([id, name]) => { const list = shown.filter((r) => r.skill === id); return html`<details class="lib-coll" open><summary><strong>${name}</strong> <span class="faint small">${list.length} resource${list.length === 1 ? "" : "s"} · stages ${[...new Set(list.map((r) => r.stage))].sort().join(", ")}</span></summary><div class="lib-grid">${list.map(cardOf)}</div></details>`; })
      : html`<div class="lib-grid">${shown.map(cardOf)}</div>`;
    setHTML($("#lib-rows"), rows.length ? html`<p class="faint small">${num(rows.length)} resources${rows.length > 120 ? " (the first 120 are shown; filter to see others)" : ""}</p>${body}` : empty("Nothing matches these filters.", "Clear a filter, or press Grow my library."));
  };
  draw();
  listen("input", (e) => { if (e.target.id === "lib-q") { f.q = e.target.value; draw(); } });
  listen("change", async (e) => { if (e.target.dataset.libsrc) { await extra.setOff(e.target.dataset.libsrc, !e.target.checked); toast(e.target.checked ? "On" : "Off: the library will not search there"); return; } const key = { "lib-group": "group", "lib-skill": "skill", "lib-stage": "stage", "lib-kind": "kind", "lib-cost": "cost", "lib-trust": "trust", "lib-status": "status", "lib-health": "health" }[e.target.id]; if (key) { f[key] = e.target.value; draw(); } });
  on({
    addres: () => addResourceFlow(null, () => viewLibrary()),
    restore: async () => { const r = await post("/learn/hidden/restore"); toast(`${plural(r.restored, "resource")} shown again`); viewLibrary(); },
    prefs: async () => { if (await askIntake({ id: "_library", name: "your library", why: "learning resources for the skills you need" }, 0, "resources", true)) viewLibrary(); },
    cell: (el) => { Object.assign(f, { skill: el.dataset.s, stage: el.dataset.l, q: "" }); viewLibrary().then(() => $("#lib-rows")?.scrollIntoView({ behavior: "smooth" })); },
    grow: async (el) => {
      if (!(await confirmCost("Grow my library", [{ calls: 3, tier: "heavy" }, { calls: 1, tier: "light" }], "Up to 3 gaps are searched in public sources (free) and with the AI's web search when it is on, then one short AI pass describes the finds."))) return;
      const t = agent.begin("Grow the library", "library");
      try {
        const r = await withBusy(el, () => grow.grow({ resources: d.resources, plan, catalog: index, log: (m) => t.step(m), task: t }), "Searching…");
        t.done(`${r.found.length} new finds`);
        toast(r.found.length ? `${r.found.length} new finds for ${r.searched.map((g) => g.name).join(", ")}. Review them at the top.` : "No new finds this time.");
      } catch (e) { t.fail(e); throw e; }
      viewLibrary();
    },
    keep: async (el) => {
      const x = grow.finds()[Number(el.dataset.i)];
      await post("/learn/resources", { skill: x.skill, level: Number(x.level ?? 0), url: x.url, title: x.title, kind: x.kind || "article", cost: x.cost || "free", by: x.by || x.site || "", trust: "unknown", note: x.about || `Found by ${x.source}` });
      await grow.keep(x); toast("Added to your library"); viewLibrary();
    },
    more: async (el) => {
      const sk = index[el.dataset.s], lv = Number(el.dataset.l);
      if (!sk) return toast("This skill is not in the catalog.");
      const here = d.resources.filter((r) => r.skill === el.dataset.s && r.stage === lv);
      const place = { skill: el.dataset.s, name: sk.name, level: lv, stage: sk.levels.find((l) => l.level === lv)?.name || `stage ${lv}`, n: here.length, have: [...new Set(here.map((r) => r.kind))], format: el.dataset.k };
      const t = agent.begin(`More like this: ${sk.name}, stage ${lv}`, "library");
      try {
        const r = await withBusy(el, () => grow.growSkills({ resources: d.resources, skills: [], catalog: index, places: [place], limit: 1, log: (m) => t.step(m), task: t }), "Searching…");
        t.done(`${r.found.length} new finds`); toast(r.found.length ? `${r.found.length} new finds. Review them at the top.` : "No new finds this time.");
      } catch (e) { t.fail(e); throw e; }
      viewLibrary();
    },
    checklinks: async (el) => {
      const list = grow.finds();
      await withBusy(el, async () => { for (const x of list.slice(0, 30)) if (!x.link) x.link = await grow.checkLink(x.url); }, "Checking…");
      await state.set("library_finds", list);
      const dead = list.filter((x) => x.link === "dead").length;
      toast(dead ? `${dead} broken link${dead === 1 ? "" : "s"}: press Not useful on them.` : "Checked. No broken links found.");
      viewLibrary();
    },
    merge: async (el) => {
      const g = dupes[Number(el.dataset.g)], [keep, ...rest] = [...g].sort((a, b) => (b.progress ? 1 : 0) - (a.progress ? 1 : 0) || (a.trust === "unknown") - (b.trust === "unknown"));
      for (const r of rest) if (r.id) await del(`/learn/resources/${r.id}`).catch(() => {});
      toast(`Kept “${keep.title}” (${keep.skill_name}); ${rest.length} extra cop${rest.length === 1 ? "y" : "ies"} hidden.`);
      viewLibrary();
    },
    drop: async (el) => { await grow.dismiss(grow.finds()[Number(el.dataset.i)]); toast("It will not be suggested again"); viewLibrary(); },
  });
  // from the daily research bar: start growing right away (after the usual estimate)
  if (S.params?.get("grow") === "1") { history.replaceState(null, "", "#/learn/library"); setTimeout(() => document.querySelector("[data-act=grow]")?.click(), 300); }
}
export { notice, raw, $main };
