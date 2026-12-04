// Courses (all skills) and one skill in detail: your level, who asks for it, stages with resources,
// and "Find more resources" (Hacker News, GitHub, OpenAlex, plus the AI's web search when connected).
import * as state from "../state.js";
import * as intake from "../learn/intake.js";
import { $, $$, $main, html, raw, api, post, put, del, setMain, setHTML, on, toast, withBusy, pct, num, when, listen, icon } from "../ui/dom.js";
import { CATALOG } from "../core/market.js";
import { HEALTH, COST, TRUST, NEED_TONE, NEED_TEXT, STAGE_NAMES, badge, bar, extLink, empty, ring, pips, tip, card, pageHead, notice, segmented, select, openModal } from "../ui/components.js";
import { aiMode } from "../ui/ai-ui.js";
import * as ai from "../ai/providers.js";
import * as agent from "../ai/agent.js";
import * as features from "../ai/features.js";
import * as memory from "../ai/memory.js";
import * as course from "../learn/course.js";
import { addResourceFlow } from "../learn/add-resource.js";
import { skillIndex, knownUrls } from "../core/learn.js";
import { ctx } from "../api.js";
import * as extra from "../learn/sources-extra.js";

export async function viewSkills() {
  const d = await api("/learn/skills");
  const areas = [...new Set(d.skills.map((s) => s.area))];
  const needed = d.skills.filter((s) => s.need).sort((a, b) => (a.need !== "required") - (b.need !== "required") || (b.demand || 0) - (a.demand || 0));
  const tile = (s) => {
    const c = course.get(s.id), p = c ? course.progress(c) : null;
    return html`<a class="course-card" href="#/learn/skill/${s.id}">
      <div class="spread"><strong>${s.name}</strong>${s.need ? badge(NEED_TEXT[s.need], NEED_TONE[s.need]) : ""}</div>
      <div class="row">${pips(s.level, s.max)} <span class="faint small">${STAGE_NAMES[s.level] || ""}</span></div>
      ${p ? html`<div>${bar(p.pct, "good")}<span class="faint small">Course: ${p.done} of ${p.total} lessons</span></div>` : html`<span class="faint small">${s.demand ? `In ${pct(s.demand)} of your target postings` : s.why?.slice(0, 70) || ""}</span>`}</a>`;
  };
  setMain(html`${pageHead("Courses", "Every skill as a course from zero to job-ready. Start with the ones your target jobs need.", html`<a class="btn primary" href="#/learn/build">${icon("layers")} Build several courses</a><a class="btn" href="#/learn/plan">Change targets</a>`)}
    ${needed.length ? card("For your target jobs", html`<div class="course-grid stagger">${needed.map(tile)}</div>`) : ""}
    ${areas.map((a) => card(a, html`<div class="course-grid">${d.skills.filter((s) => s.area === a && !s.need).map(tile)}</div>`))}`);
}

function resourceCard(r) {
  const [healthText, healthTone] = HEALTH[r.health?.status || "unchecked"] || HEALTH.unchecked;
  return html`<div class="res ${r.progress === "done" ? "done" : ""}" data-rid="${r.id}">
    <div class="spread"><span class="t">${extLink(r.url, r.title)}</span>
      <span class="seg" role="group" aria-label="Progress">${[["todo", "To do"], ["doing", "Doing"], ["done", "Done"]].map(([v, t]) => html`<button class="${r.progress === v ? "on" : ""}" data-act="prog" data-v="${v}">${t}</button>`)}</span></div>
    <div class="meta"><span class="faint">${r.by}</span> ${badge(r.kind)} ${badge(COST[r.cost] || r.cost, r.cost === "free" ? "good" : r.cost === "paid" ? "warn" : "")}
      ${badge(r.trust === "unknown" ? "added by you" : r.trust, ["official", "university"].includes(r.trust) ? "good" : "info", TRUST[r.trust] || "")}
      ${r.hours ? html`<span class="faint">≈ ${r.hours} h</span>` : ""} ${r.health?.status && r.health.status !== "ok" ? badge(healthText, healthTone) : ""}
      ${r.github ? html`<span class="faint">★ ${num(r.github.stars)}</span>` : ""}</div>
    ${r.note ? html`<div class="faint small">${r.note}</div>` : ""}
    <div class="spread"><span class="stars" role="group" aria-label="Your rating">${[1, 2, 3, 4, 5].map((i) => html`<button class="${(r.rating || 0) >= i ? "on" : ""}" data-act="rate" data-v="${i}" aria-label="Rate ${i} of 5">★</button>`)}</span>
      <button class="ghost small" data-act="hide">${r.source === "yours" ? "Remove" : "Hide"}</button></div></div>`;
}

// The skill page is now part of its course page (one place for lessons, resources, tests and projects).
export async function viewSkill(id) { location.replace(`#/learn/course/${id}?tab=overview`); }

// The Resources tab of a course page: every stage with its resources, and suggestions to add.
export function resourcesTab(d) {
  const webFinds = state.get("discover")?.[d.skill.id]?.ai_items || [];
  const openAt = d.stages.find((st) => st.level >= d.level)?.level ?? d.stages.at(-1)?.level;
  const defaultStage = d.stages.find((st) => st.level >= Math.min(d.level, 3))?.level ?? d.stages[0].level;
  const wants = intake.summary(d.skill.id, "resources");
  return html`<div class="row mb"><button class="primary" data-act="discover">${icon("search")} Find more resources</button><button data-act="addres">${icon("plus")} Add a resource</button>${wants ? html`<span class="faint small">Searches follow your answers: ${wants.split("\n").map((l) => l.replace(/^- /, "")).join(" · ").slice(0, 140)} <button class="ghost small" data-act="rintake">Change</button></span>` : ""}</div>
    ${d.stages.map((st) => html`<details class="stage ${d.level > st.level ? "done" : ""}" ${st.level === openAt ? raw("open") : ""}>
      <summary><span class="stage-sum"><span>Stage ${st.level}: ${st.name} ${d.level > st.level ? badge("done", "good") : ""}</span><span class="faint small">${st.resources.length} resources${st.hours ? ` · about ${st.hours} h` : ""}</span></span></summary>
      <p class="mt"><strong>Goal:</strong> ${st.goal}</p>${st.topics.length ? html`<div class="chips mb">${st.topics.map((t) => html`<span class="chip static">${t}</span>`)}</div>` : ""}
      ${st.resources.length ? st.resources.map(resourceCard) : html`<p class="faint">No resources yet. Use “Find more resources” or add one.</p>`}
      <div class="proof"><strong>Prove it:</strong> ${st.proof || "Build something small that uses it."}</div></details>`)}
    <div id="finds">${findsBlock(d, webFinds, defaultStage)}</div>`;
}

// The buttons of the Resources tab. reload() draws the page again.
export function resourceHandlers(id, d, reload) {
  const s = d.skill;
  const resources = new Map(d.stages.flatMap((st) => st.resources.map((r) => [r.id, r])));
  const webFinds = () => state.get("discover")?.[id]?.ai_items || [];
  const defaultStage = d.stages.find((st) => st.level >= Math.min(d.level, 3))?.level ?? d.stages[0].level;
  const swap = (rid) => { const el = $(`[data-rid="${rid}"]`, $main); if (el) el.outerHTML = String(resourceCard(resources.get(rid))); };
  return {
    prog: async (el) => { const rid = el.closest("[data-rid]").dataset.rid, r = resources.get(rid), v = r.progress === el.dataset.v ? "" : el.dataset.v; await put("/learn/progress", { resource: rid, status: v }); r.progress = v || null; swap(rid); },
    rate: async (el) => { const rid = el.closest("[data-rid]").dataset.rid, r = resources.get(rid), v = r.rating === Number(el.dataset.v) ? 0 : Number(el.dataset.v); await put("/learn/progress", { resource: rid, rating: v }); r.rating = v || null; swap(rid); if (v) memory.add(`learning:${id}`, { did: `rated "${r.title}" ${v}/5`, facts: `${r.kind} by ${r.by}` }); },
    hide: async (el) => { const box = el.closest("[data-rid]"), r = resources.get(box.dataset.rid); if (!confirm(r.source === "yours" ? "Remove this resource?" : "Hide this resource?")) return; await del(`/learn/resources/${box.dataset.rid}`); box.remove(); memory.add(`learning:${id}`, { did: `hid "${r.title}"`, didnt: "the learner did not want it" }); },
    addres: () => addResourceFlow(id, reload),
    rintake: async () => { if (await askIntake(s, d.level, "resources", true)) reload(); },
    discover: async (el) => { if (!intake.saved(id, "resources") && !(await askIntake(s, d.level, "resources"))) return; return discover(id, s, el, reload); },
    accept: async (el) => {
      const li = el.closest("li"), level = Number(li.querySelector("select")?.value ?? defaultStage);
      if (el.dataset.src === "ai") {
        const it = webFinds()[Number(el.dataset.i)];
        await post("/learn/resources", { skill: id, level, url: it.url, title: it.title, kind: it.kind, cost: it.cost, by: it.by, trust: "unknown", note: `Found by AI web search: ${it.why}` });
        memory.add(`learning:${id}`, { did: `kept AI find "${it.title}"`, worked: `${it.kind} from ${it.by}` });
      } else {
        await post(`/learn/skills/${id}/candidates`, { url: el.dataset.url, level });
        if (el.dataset.srcId) extra.kept(el.dataset.srcId);
        memory.add(`learning:${id}`, { did: "kept a suggestion", worked: el.dataset.url.slice(0, 80) });
      }
      toast("Added"); reload();
    },
    dismiss: async (el) => { await post(`/learn/skills/${id}/candidates`, { action: "dismiss", url: el.dataset.url }); if (el.dataset.srcId) extra.dismissed(el.dataset.srcId); el.closest("li").remove(); memory.add(`learning:${id}`, { did: "dismissed a suggestion", didnt: el.dataset.url.slice(0, 80) }); toast("It will not be suggested again"); },
  };
}

// Ask the questions before a course or a resource search. Resolves true when answered.
export function askIntake(skill, level, kind = "course", force = false) {
  const prev = intake.saved(skill.id, kind);
  return new Promise((resolve) => {
    const open = (questions, note) => {
      const field = (q) => {
        const old = prev?.answers?.[q.id];
        if (q.kind === "text") return html`<label for="iq-${q.id}">${q.text}</label><input id="iq-${q.id}" name="iq-${q.id}" value="${typeof old === "string" ? old : ""}">`;
        if (q.kind === "multi") return html`<fieldset class="mt"><legend>${q.text}</legend><div class="chips">${q.options.map((o) => html`<label class="chip"><input type="checkbox" name="iq-${q.id}" value="${o}" ${Array.isArray(old) && old.includes(o) ? raw("checked") : ""}> ${o}</label>`)}</div></fieldset>`;
        return html`<fieldset class="mt"><legend>${q.text}${q.kind === "check" ? html` <span class="badge info">quick check</span>` : ""}</legend>${q.options.map((o) => html`<label class="check"><input type="radio" name="iq-${q.id}" value="${o}" ${q.kind !== "check" && old === o ? raw("checked") : ""}> ${o}</label>`)}</fieldset>`;
      };
      openModal(kind === "course" ? `Before we build your ${skill.name} course` : `What resources do you want for ${skill.name}?`, html`<p class="faint small">${note}</p>${questions.map(field)}`,
        async (form, el) => { const answers = intake.readForm(form, questions, el); const r = await intake.save(skill.id, kind, questions, answers); if (r.check) toast(`Quick check: ${r.check.right} of ${r.check.of} right. The course starts at the right place.`); resolve(true); },
        kind === "course" ? "Build my course" : "Search with these answers", { wide: true });
      const m = $("#modal"), close = m.onclick; m.onclick = (e) => { if (e.target === m || e.target.closest("[data-mact=close]")) resolve(false); close(e); };
    };
    const base = kind === "course" ? intake.COURSE_DEFAULTS : intake.RESOURCE_DEFAULTS;
    if (!force && prev) return resolve(true);
    if (ai.status().mode !== "ok") return open(base, "A few questions so the result fits you. Your answers are saved and you can change them later.");
    const targets = (state.learning().targets || []).map((t) => CATALOG.roles.find((r) => r.id === t)?.name).filter(Boolean).join(", ");
    features.intakeQuestions(skill, level, targets, kind === "resources")
      .then((qs) => open(qs.length ? qs : base, "The AI wrote these questions for this skill. Your answers shape what it builds."))
      .catch(() => open(base, "A few questions so the result fits you (standard questions: the AI could not write custom ones just now)."));
  });
}

function findsBlock(d, webFinds, defaultStage) {
  const stageSel = (i) => select(`st-${i}`, d.stages.map((st) => [st.level, st.name]), defaultStage, "Stage");
  return html`${webFinds.length || d.candidates.length ? card("Suggestions found for you", html`<p class="faint small">Nothing joins your list until you add it. What you keep or dismiss is remembered for the next search.</p>
      <ul class="list">${webFinds.map((it, i) => html`<li><div class="spread"><span>${extLink(it.url, it.title)} ${badge("AI web search", "accent")}</span><span class="row nowrap">${stageSel(`a${i}`)}<button class="small" data-act="accept" data-src="ai" data-i="${i}">Add</button><button class="small ghost" data-act="dismiss" data-url="${it.url}">Not useful</button></span></div><div class="faint small">${it.by} · ${it.kind} · ${COST[it.cost] || it.cost || ""} · ${it.why}</div></li>`)}
      ${d.candidates.map((c, i) => html`<li><div class="spread"><span>${extLink(c.url, c.title)} ${badge(c.source, "info")}</span><span class="row nowrap">${stageSel(i)}<button class="small" data-act="accept" data-url="${c.url}" data-src-id="${c.sourceId || ""}">Add</button><button class="small ghost" data-act="dismiss" data-url="${c.url}" data-src-id="${c.sourceId || ""}">Not useful</button></span></div><div class="faint small">${c.signal}${c.note ? ` · ${c.note}` : ""} · ${c.site}</div></li>`)}</ul>`, "", d.discovered ? `Last search ${when(d.discovered)}` : "") : ""}
    ${d.frontier.length ? card("Frontier: most-cited recent surveys", html`<ul class="list">${d.frontier.map((f) => html`<li>${extLink(f.url, f.title)}<br><span class="faint small">${f.signal}</span></li>`)}</ul>`) : ""}`;
}

// Search Hacker News, GitHub and OpenAlex (no AI needed), then let the AI search the web if one is connected.
async function discover(id, s, el, reload) {
  const t = agent.begin(`Find resources: ${s.name}`, `learning:${id}`);
  await withBusy(el, async () => {
    try {
      t.step("Searching Hacker News, GitHub and OpenAlex");
      const { task } = await post(`/learn/skills/${id}/discover`);
      const tasks = await import("../tasks.js");
      const done = await tasks.wait(tasks.get(task.id));
      const n = done.result?.items?.length || 0;
      t.step(`Found ${n} possible resources from public signals`);
      // two extra sources each run, in turns, favouring the ones whose finds you kept before
      const known0 = knownUrls(ctx(), skillIndex()[id]);
      const ex = await extra.run(s.discover || s.name, [...known0, ...(done.result?.items || []).map((x) => x.url)], (line) => t.step(line));
      if (done.result) done.result.items = [...(done.result.items || []), ...ex.items].sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 40);
      let aiItems = [];
      if (ai.status().mode === "ok" && ai.canSearch()) {
        const known = knownUrls(ctx(), skillIndex()[id]);
        try {
          const out = await features.findResources({ ...s, why: s.why }, known, t, intake.summary(id, "resources"));
          aiItems = (out.items || []).filter((x) => /^https?:\/\//.test(x.url || ""));
          t.step(`The AI found ${aiItems.length} more on the web`);
        } catch (e) {
          // the public results are still useful: keep them and say why the web search was skipped
          t.step(`AI web search skipped: ${e.message.slice(0, 120)}`);
          toast("The AI web search was skipped (limit reached or busy). The other suggestions are ready.", "bad");
        }
      } else t.step(ai.status().mode === "ok" ? "AI web search is off (turn it on on the AI page)" : "No AI connected: skipped the web search");
      const cache = state.get("discover") || {};
      await state.set("discover", { ...cache, [id]: { ...(cache[id] || done.result || {}), ...(done.result || {}), ai_items: aiItems } });
      await memory.add(`learning:${id}`, { did: `searched for resources (also ${ex.used.join(" and ")})`, facts: `${n} public finds, ${ex.items.length} from extra sources, ${aiItems.length} AI web finds` });
      t.done(`${n + aiItems.length} suggestions`);
    } catch (e) { t.fail(e); throw e; }
  }, "Searching…");
  toast("Suggestions are below. Add the good ones.");
  await reload();
  document.getElementById("finds")?.scrollIntoView({ behavior: "smooth" });
}
export { aiMode, notice };
