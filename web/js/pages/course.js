// One skill and its course, in one place: Overview (your level, who asks for it, your answers), Lessons
// (units with goals, a pre-check, lessons and a unit test that unlocks the next unit), Resources (every
// stage, find more, add your own), Tests (placement test and unit tests) and Projects (Prove-it reviews).
// Building a course starts with a few questions, so it fits the learner.
import * as state from "../state.js";
import { $, S, html, raw, api, put, setMain, setHTML, on, toast, withBusy, when, icon, pct, listen } from "../ui/dom.js";
import { badge, bar, empty, ring, card, pageHead, notice, openModal, md, segmented, tip, iconTitle } from "../ui/components.js";
import { needAI, aiMode, confirmCost } from "../ui/ai-ui.js";
import * as ai from "../ai/providers.js";
import * as features from "../ai/features.js";
import * as memory from "../ai/memory.js";
import * as course from "../learn/course.js";
import * as intake from "../learn/intake.js";
import * as practice from "../learn/practice.js";
import * as extra from "../learn/sources-extra.js";
import * as buildAll from "../learn/build-all.js";
import { STAGES } from "../core/learn.js";
import { CATALOG } from "../core/market.js";
import { STAGE_NAMES } from "../ui/components.js";
import { resourcesTab, resourceHandlers, askIntake } from "./skills.js";
import { flowStrip } from "./plan.js";

const TABS = [["overview", "Overview", "compass"], ["lessons", "Lessons", "book"], ["resources", "Resources", "shelf"], ["tests", "Tests", "test"], ["projects", "Projects", "target"]];

export async function viewCourse(id) {
  const tab = TABS.some(([t]) => t === S.params?.get("tab")) ? S.params.get("tab") : course.get(id) ? "lessons" : "overview";
  const d = await api(`/learn/skills/${id}`);
  const s = { ...d.skill, id };
  let c = course.get(id);
  const lang = course.practiceLang(id);
  const vetted = d.stages.flatMap((st) => st.resources.filter((r) => r.health?.status !== "dead").slice(0, 6));
  const targets = () => (state.learning().targets || []).map((t) => CATALOG.roles.find((r) => r.id === t)?.name).filter(Boolean).join(", ");
  const save = async () => { c = await course.save(id, c); };
  const go = (t, extra = "") => { location.hash = `#/learn/course/${id}?tab=${t}${extra}`; };
  const reload = () => viewCourse(id);

  const p = c ? course.progress(c) : null, nx = c ? course.next(c) : null;
  const head = pageHead(s.name, s.why, html`<button data-act="tutor">${icon("spark")} Ask the tutor</button>${c && nx ? html`<a class="btn primary" href="#/learn/course/${id}/${nx.lesson.id}">${p.done ? "Continue" : "Start"}</a>` : !c ? html`<button class="primary" data-act="build">${icon("plus")} Build my course</button>` : ""}`, ["#/learn/skills", "Courses"]);
  const tabs = html`<div class="tabs">${TABS.map(([t, label, ic]) => html`<a class="${tab === t ? "on" : ""}" href="#/learn/course/${id}?tab=${t}">${icon(ic)} ${label}</a>`)}</div>`;

  // ---------------------------------------------------------------- overview
  const overview = () => {
    const answers = intake.summary(id, "course");
    return html`<div class="grid-2">
      ${card(iconTitle("target", "Your level", "learn"), html`<div class="ring-item">${ring((100 * d.level) / d.max, `${d.level}/${d.max}`, "good")}<div><strong>${d.level ? `Finished: ${STAGE_NAMES[d.level]}` : "Not started"}</strong><p class="faint small">${d.level < d.max ? `Next: ${STAGE_NAMES[d.level + 1]}` : "Every stage is done."}</p></div></div>
        <label>Set your level ${tip("Counted in finished stages. It starts from your master CV; passing a placement test, a unit test or a Prove-it project raises it.")}</label>${segmented("level", Array.from({ length: d.max + 1 }, (_, i) => [i, String(i)]), d.level, "Your level")}
        <p class="faint small mt">From your master CV: ${d.cv_level}. ${d.level !== d.cv_level ? html`<button class="ghost small" data-act="clear">Use that</button>` : ""} · <a href="#/learn/test/${id}">Take the placement test</a></p>
        ${d.needs.length ? html`<p class="small"><strong>Learn first:</strong> ${d.needs.map((x, i) => html`${i ? ", " : ""}<a href="#/learn/course/${x.id}">${x.name}</a>`)}</p>` : ""}`)}
      ${card(iconTitle("chart", "Who asks for it", "market"), d.demand.length ? html`<div class="table-wrap"><table><tbody>${d.demand.slice(0, 7).map((r) => html`<tr><td><a href="#/learn/role/${r.role}">${r.name}</a></td><td class="nowrap small">${pct(r.any_pct)}</td><td>${bar(r.any_pct)}</td></tr>`)}</tbody></table></div><p class="faint small mt">Share of postings for each kind of job that name this skill.</p>` : empty("No market data yet", "Run “Search everything” on the Job market page."))}
      ${card(iconTitle("compass", "Your course", "learn"), c ? html`<p>${p.done} of ${p.total} lessons done · ${c.units.filter(course.mastered).length} of ${c.units.length} units mastered · ${p.proofs} projects passed</p>${bar(p.pct, "good")}
          <p class="faint small mt">${c.by === "ai" ? "Designed by AI" : "Built from the vetted catalog"} · ${when(c.built)}</p><div class="row mt">${nx ? html`<a class="btn primary small" href="#/learn/course/${id}/${nx.lesson.id}">Next: ${nx.lesson.title}</a>` : ""}<a class="btn small" href="#/learn/course/${id}?tab=lessons">All lessons</a></div>`
        : html`<p class="muted">No course yet. A few questions first, then the AI designs units from your level up: goals, lessons with worked examples and practice, a test per unit and a real project.</p><div class="row mt"><button class="primary" data-act="build">${icon("plus")} Build my course</button><button data-act="catalog">Build from the catalog (no AI)</button></div>`)}
      ${card(iconTitle("user", "What you told us", "learn"), answers ? html`<pre class="small wrap">${answers}</pre><button class="small mt" data-act="reintake">Change my answers</button>` : html`<p class="faint">Answer a few questions so the course and the resources fit you.</p><button class="small" data-act="reintake">Answer now</button>`)}
    </div>`;
  };

  // ---------------------------------------------------------------- lessons
  const lessons = () => {
    const nextId = c ? course.next(c)?.lesson.id : null;
    if (!c) return html`<div class="grid-2 stagger">
      <section class="card accent"><h2>${icon("spark")} Design it with AI</h2><p class="muted mt">First a few questions about your goal, what you know and how you like to learn. Then the AI plans units from your level up, using the vetted resources first${ai.canSearch() && aiMode() === "ok" ? " and searching trusted sites for newer ones" : ""}. Lessons are written from what the resources say.</p>
        ${aiMode() === "ok" ? "" : notice(aiMode() === "paste" ? "No AI connected: you will copy prompts into a chat app." : "Connect an AI first.", "warn")}<button class="primary mt" data-act="build">Build my course</button></section>
      <section class="card"><h2>${icon("book")} Build from the catalog</h2><p class="muted mt">Free and instant, no AI. One unit per stage, lessons from each stage's topics, the best vetted resources, and a Prove-it project.</p><button data-act="catalog">Build from the catalog</button></section></div>`;
    const todo = buildAll.missing(c), building = buildAll.isRunning(id);
    const offlineCard = html`<section class="card accent" data-area="learn"><div class="spread"><div><h2>${icon("layers")} ${todo.length ? "Build the whole course now" : "The whole course is ready"}</h2>
        <p class="muted mt">${todo.length ? `${todo.length} parts are not written yet (lessons, exercise sets, unit tests). Build them all now and the course works offline: on a train, or without internet.` : "Every lesson, exercise set and unit test is written. It works offline in this browser (and from your data folder)."}</p></div>
        ${todo.length ? html`<button class="${building ? "" : "primary"}" data-act="buildall" ${building ? raw("disabled") : ""}>${building ? raw('<span class="spin"></span> Building…') : html`${icon("play")} Build it all`}</button>` : badge("available offline", "good")}</div>
      <div id="build-progress"></div></section>`;
    return html`${ai.ready() || !todo.length ? offlineCard : ""}${c.units.map((u, ui) => {
      const st = course.unitState(c, ui), pc = u.precheck_result;
      return html`<section class="unit ${st.open ? "" : "locked"}">
        <div class="unit-h"><span class="n">${st.mastered ? icon("check") : ui + 1}</span><div><h2>${u.title} ${st.mastered ? badge("mastered", "good") : st.open ? "" : badge("locked", "")} ${buildAll.unitReady(u) ? badge("available offline", "info") : ""}</h2><p class="faint small">${STAGES[u.stage] || ""} · ${st.lessonsDone}/${u.lessons.length} lessons · about ${Math.round(u.lessons.reduce((a, l) => a + l.minutes, 0) / 60)} h</p></div></div>
        ${u.objectives.length ? html`<div class="objectives"><strong class="small">At the end you can</strong><ul class="bullets small">${u.objectives.map((o) => html`<li>${o.replace(/^you can\s*/i, "")}</li>`)}</ul></div>` : ""}
        ${!st.open ? html`<div class="notice"><svg aria-hidden="true"><use href="#i-info"/></svg><div>Opens when you master the unit before (its unit test, pre-check or project). <button class="ghost small" data-act="unlock" data-u="${ui}">Open it anyway</button></div></div>` : ""}
        ${u.precheck.length && !st.mastered ? html`<details class="mt"><summary class="small">${pc ? `Pre-check: ${pc.right} of ${pc.of} right` : "Already know this? Take the 3-question pre-check"}</summary>${precheckForm(u, ui)}</details>` : ""}
        <div class="lessons stagger">${u.lessons.map((l) => { const ps = course.practiceScore(l), lp = course.lessonProgress(l), isNext = nextId === l.id; return html`<a class="lesson-row ${l.done ? "done" : ""} ${isNext ? "next" : ""}" href="#/learn/course/${id}/${l.id}" ${isNext ? raw('aria-current="step"') : ""}><span class="lp" title="${lp}% done">${l.done ? html`<span class="tick">✓</span>` : ring(lp, "", "good", 30)}</span><span><strong>${l.title}</strong>${isNext ? html` ${badge("continue here", "accent")}` : ""}<br><span class="faint small">${l.goal}${l.review_of?.length ? " · with review" : ""}</span></span><span class="faint small nowrap">${l.content ? "" : "not written yet · "}${ps.total ? `${ps.passed}/${ps.total} · ` : ""}${l.minutes} min</span></a>`; })}</div>
        <div class="row mt"><a class="btn small ${u.unit_test?.passed ? "ghost" : ""}" href="#/learn/course/${id}?tab=tests&unit=${ui}">${icon("test")} Unit test${u.unit_test?.score ? ` · ${u.unit_test.score.pct}%` : ""}</a><a class="btn small ghost" href="#/learn/course/${id}?tab=projects">${icon("target")} Prove it${u.proof?.passed ? " ✓" : ""}</a></div>
      </section>`;
    })}<div class="row mt"><button class="ghost small" data-act="rebuild">Rebuild this course</button></div>`;
  };
  const precheckForm = (u, ui) => html`<div class="mt">${u.precheck.map((q) => html`<fieldset class="mt"><legend>${q.q}</legend>${q.choices.map((ch) => html`<label class="check"><input type="radio" name="pc-${ui}-${q.id}" value="${ch}"> ${ch}</label>`)}</fieldset>`)}<button class="small primary mt" data-act="precheck" data-u="${ui}">Check my answers</button></div>`;

  // ---------------------------------------------------------------- tests
  const tests = () => {
    const placement = state.learning().tests?.[id]?.[0];
    const uiSel = S.params?.get("unit");
    const unitBlock = c && uiSel != null && c.units[Number(uiSel)] ? unitTestBlock(Number(uiSel)) : "";
    return html`${unitBlock}<div class="grid-2">
      ${card(iconTitle("test", "Placement test", "learn"), html`<p class="muted">About 10 questions from easy to hard set your level for this skill.</p>${placement ? html`<p class="small">Last result: level ${placement.level} · ${when(placement.at)}</p>` : ""}<a class="btn primary small mt" href="#/learn/test/${id}">${placement ? "Take it again" : "Take the test"}</a>`)}
      ${card(iconTitle("check", "Unit tests", "learn"), c ? html`<p class="faint small">Each unit ends with a test. Pass mark: ${Math.round(course.MASTERY * 100)}%. Passing opens the next unit.</p><ul class="list">${c.units.map((u, ui) => html`<li class="spread"><span><strong>${u.title}</strong> ${u.unit_test?.passed ? badge(`passed ${u.unit_test.score.pct}%`, "good") : u.unit_test?.score ? badge(`${u.unit_test.score.pct}%`, "warn") : badge("not taken", "")}</span><a class="btn small" href="#/learn/course/${id}?tab=tests&unit=${ui}">${u.unit_test ? "Open" : "Take it"}</a></li>`)}</ul>` : empty("No course yet", "Build the course first."))}
    </div>`;
  };
  const unitTestBlock = (ui) => {
    const u = c.units[ui], t = u.unit_test;
    if (!t?.questions?.length) return card(iconTitle("test", `Unit test: ${u.title}`, "learn"), html`<p class="muted">8 to 10 questions that cover every goal of this unit. Pass mark ${Math.round(course.MASTERY * 100)}%.</p>${ai.ready() ? html`<button class="primary" data-act="maketest" data-u="${ui}">Write the unit test</button>` : notice("The unit test is written by the AI. Connect an AI first.", "warn")}`);
    const r = t.results || {};
    return card(iconTitle("test", `Unit test: ${u.title}`, "learn"), html`${t.score ? notice(html`<strong>${t.score.right} of ${t.score.of} right (${t.score.pct}%).</strong> ${t.passed ? "Passed: the next unit is open." : "Not yet: read the explanations, review the lessons, then try again."}`, t.passed ? "good" : "warn", t.passed ? "check" : "info") : ""}
      ${t.questions.map((q, i) => html`<div class="quiz-q" data-q="${q.id}"><p><strong>${i + 1}.</strong> ${q.q}</p>
        ${q.kind === "code" ? html`<textarea class="editor" spellcheck="false" data-tcode="${q.id}" aria-label="Your code">${r[q.id]?.code ?? q.starter}</textarea><div class="row mt"><button class="small" data-act="truncode" data-u="${ui}" data-q="${q.id}">▶ Run the checks</button>${r[q.id] ? badge(r[q.id].ok ? "✓ passed" : "not yet", r[q.id].ok ? "good" : "warn") : ""}</div><div data-tout="${q.id}" class="small"></div>`
          : q.choices.map((ch) => html`<label class="check ${r[q.id]?.picked === ch ? (r[q.id].ok ? "right" : "wrong") : ""}"><input type="radio" name="tq-${q.id}" value="${ch}" data-act="tpick" data-u="${ui}" data-q="${q.id}" ${r[q.id]?.picked === ch ? raw("checked") : ""}> ${ch}</label>`)}
        ${t.score && q.why ? html`<p class="faint small">${r[q.id]?.ok ? "✓" : "✗"} ${q.why}</p>` : ""}</div>`)}
      <div class="row mt"><button class="primary" data-act="finishtest" data-u="${ui}">Finish and score</button><button class="ghost small" data-act="maketest" data-u="${ui}">New questions</button></div>`);
  };

  // ---------------------------------------------------------------- projects
  const projects = () => (c ? html`${c.units.map((u, ui) => card(html`${iconTitle("target", `Prove it: ${u.title}`, "apps")} ${u.proof?.passed ? badge("passed", "good") : ""}`, html`<p>${u.prove_it.task}</p>${u.prove_it.rubric.length ? html`<ul class="bullets small">${u.prove_it.rubric.map((r) => html`<li>${r}</li>`)}</ul>` : ""}<button class="small ${u.proof?.passed ? "ghost" : "primary"}" data-act="proof" data-u="${ui}">${u.proof ? "See the review" : "Submit my project"}</button>`))}` : empty("No course yet", "Build the course first; each unit ends with a project you can show an employer."));

  const body = { overview, lessons, resources: () => resourcesTab(d), tests, projects }[tab]();
  setMain(html`${flowStrip("courses", s.name)}${head}${tabs}${body}`);

  // ---------------------------------------------------------------- actions
  const buildAI = async (el) => {
    if (!needAI()) return;
    if (!(await askIntake(s, d.level, "course", !intake.saved(id, "course")))) return;
    if (!(await confirmCost(`Design the course: ${s.name}`, [{ calls: 1, tier: "heavy" }], "One long answer: units, goals, pre-checks and lessons. Lessons are written later, when you open them (or all at once with “Build the whole course”)."))) return;
    // Few resources (new or custom skills): collect public ones first, so lessons have real sources to read and cite.
    let offer = vetted;
    if (vetted.length < 3) {
      const found = await withBusy(el, async () => {
        const known = vetted.map((r) => r.url);
        const all = [];
        // a short query (no brackets), plus the key terms in brackets for overviews: "Support metrics (CSAT, FCR)" → "Support metrics", "CSAT"
        const base = (s.discover || s.name).replace(/\(.*?\)/g, " ").replace(/\s+/g, " ").trim();
        const terms = ((s.name.match(/\(([^)]*)\)/) || [])[1] || "").split(/,|\/| and /).map((x) => x.trim()).filter((x) => x.length >= 2).slice(0, 2);
        for (const [src, q] of [["wikipedia", base], ...terms.map((t) => ["wikipedia", t]), ["stackoverflow", base], ["crossref", base], ["devto", base]]) { try { all.push(...(await extra.EXTRA[src].run(q)).map((x) => ({ ...x, src }))); } catch { /* source did not answer */ } }
        return all.filter((x) => /^https?:\/\//.test(x.url) && !known.includes(x.url)).slice(0, 12);
      }, "Collecting public resources…");
      offer = [...vetted, ...found.map((x, i) => ({ id: `found-${i + 1}`, title: x.title, url: x.url, kind: x.kind || "article", cost: "free", by: x.src, level: 1, found: true }))];
    }
    const units = await withBusy(el, () => features.courseOutline({ ...s, levels: d.stages }, d.stages, offer, d.level, ai.canSearch(), intake.summary(id, "course"), targets()), "Designing…");
    c = course.normalize(units, "ai");
    const known = new Map(offer.map((r) => [r.id, r]));
    for (const u of c.units) for (const l of u.lessons) l.resources = l.resources.map((r) => { const k = known.get(r.id); return k ? { ...r, url: k.url, title: k.title, vetted: !k.found } : r; });
    await save(); toast("Your course is ready. Lessons are written when you open them."); go("lessons");
  };
  const buildCatalog = async () => { c = course.normalize(features.courseFromCatalog(s, d.stages, d.level), "catalog"); for (const u of c.units) { u.unlocked = true; for (const l of u.lessons) l.resources = l.resources.map((r) => ({ ...r, vetted: true })); } await save(); toast("Course built from the catalog."); go("lessons"); };
  const levelUp = async (stage) => { if (stage + 1 > d.level) await put("/learn/level", { skill: id, level: Math.min(d.max, stage + 1) }); };
  on({
    ...resourceHandlers(id, d, reload),
    build: (el) => (c ? go("lessons") : buildAI(el)),
    catalog: buildCatalog,
    reintake: async () => { if (await askIntake(s, d.level, "course", true)) { toast("Saved. New lessons and searches use your answers."); reload(); } },
    clear: async () => { await put("/learn/level", { skill: id, clear: true }); reload(); },
    rebuild: () => openModal("Rebuild this course?", html`<p>Your lesson progress and practice in this course start again. Your skill level is kept.</p>
      <label class="check"><input type="radio" name="how" value="ai" checked> Design it again with AI (asks the questions again)</label><label class="check"><input type="radio" name="how" value="catalog"> Build from the catalog</label>`,
      async (f) => { if (f.how === "catalog") await buildCatalog(); else { await course.remove(id); c = null; setTimeout(() => buildAI(null), 50); } }, "Rebuild"),
    tutor: () => tutorModal(s, c),
    proof: (el) => proofModal(id, s, c, Number(el.dataset.u), save, reload),
    buildall: async (el) => {
      if (!needAI()) return;
      const todo = buildAll.missing(course.get(id));
      if (!(await confirmCost(`Build the whole course: ${s.name}`, buildAll.parts(todo), `${todo.filter((t) => t.kind === "lesson").length} lessons, ${todo.filter((t) => t.kind === "exercises").length} exercise sets and ${todo.filter((t) => t.kind === "unit_test").length} unit tests, one after another. It saves after each part; you can stop it in Activity and continue later.`))) return;
      el.disabled = true; el.innerHTML = '<span class="spin"></span> Building…';
      const box = document.getElementById("build-progress");
      try {
        const r = await buildAll.buildAll(s, lang, { onProgress: (n, total) => { if (box?.isConnected) box.innerHTML = String(html`<div class="mt">${bar((100 * n) / total, "good")}<span class="faint small">${n} of ${total} parts written</span></div>`); } });
        toast(r.done === r.total ? "The whole course is written. It works offline now." : `Stopped after ${r.done} of ${r.total}. Press the button again to continue.`);
      } finally { reload(); }
    },
    unlock: async (el) => { c.units[Number(el.dataset.u)].unlocked = true; await save(); reload(); },
    precheck: async (el) => {
      const ui = Number(el.dataset.u), u = c.units[ui];
      const res = Object.fromEntries(u.precheck.map((q) => [q.id, { ok: document.querySelector(`input[name="pc-${ui}-${q.id}"]:checked`)?.value === q.answer }]));
      const sc = course.score(u.precheck, res, 1);
      u.precheck_result = { ...sc, at: new Date().toISOString() };
      if (sc.passed) { await levelUp(u.stage); if (c.units[ui + 1]) c.units[ui + 1].unlocked = true; }
      await save(); memory.add(`course:${id}`, { did: `took the pre-check of "${u.title}"`, facts: `${sc.right}/${sc.of}` });
      toast(sc.passed ? "All right: this unit counts as mastered and the next one is open." : `${sc.right} of ${sc.of} right. Work through the lessons.`, sc.passed ? "good" : "");
      reload();
    },
    maketest: async (el) => {
      if (!needAI()) return;
      const ui = Number(el.dataset.u), u = c.units[ui];
      let qs = await withBusy(el, () => features.unitTest(s, u, lang), "Writing the test…");
      // code questions must pass their own checks, like exercises
      const keep = [];
      for (const q of qs) { if (q.kind !== "code") { keep.push(q); continue; } const r = q.solution && q.tests.length ? await practice.run(q.solution, q.tests).catch(() => null) : null; if (r && practice.summary(r).ok) keep.push(q); }
      if (!keep.length) return toast("The test did not come out right. Press the button again.", "bad");
      u.unit_test = { questions: keep, results: {}, at: new Date().toISOString(), passed: u.unit_test?.passed || false };
      await save(); go("tests", `&unit=${ui}`); reload();
    },
    tpick: async (el) => { const u = c.units[Number(el.dataset.u)], q = u.unit_test.questions.find((x) => x.id === el.dataset.q); u.unit_test.results[q.id] = { picked: el.value, ok: el.value.trim() === String(q.answer).trim() }; await save(); },
    truncode: async (el) => {
      const u = c.units[Number(el.dataset.u)], q = u.unit_test.questions.find((x) => x.id === el.dataset.q), code = document.querySelector(`[data-tcode="${q.id}"]`).value, out = document.querySelector(`[data-tout="${q.id}"]`);
      const r = await withBusy(el, () => practice.run(code, q.tests, { onStatus: (t) => setHTML(out, html`<span class="spin"></span> ${t}`) }), "Running…").catch((e) => ({ error: e.message, tests: [] }));
      const ok = practice.summary(r).ok;
      u.unit_test.results[q.id] = { code, ok }; await save();
      setHTML(out, html`${ok ? badge("✓ all checks passed", "good") : html`<span class="fail">${practice.summary(r).text}</span>`}`);
    },
    finishtest: async (el) => {
      const ui = Number(el.dataset.u), u = c.units[ui], t = u.unit_test, sc = course.score(t.questions, t.results);
      t.score = sc; t.passed = t.passed || sc.passed; t.taken = new Date().toISOString();
      if (sc.passed) { await levelUp(u.stage); if (c.units[ui + 1]) c.units[ui + 1].unlocked = true; }
      await save(); memory.add(`course:${id}`, { did: `took the unit test of "${u.title}"`, facts: `${sc.right}/${sc.of}`, didnt: sc.passed ? "" : `missed: ${t.questions.filter((q) => !t.results[q.id]?.ok).map((q) => q.q.slice(0, 50)).join("; ")}` });
      toast(sc.passed ? `Passed with ${sc.pct}%. The next unit is open.` : `${sc.pct}%. ${Math.round(course.MASTERY * 100)}% is needed. See the explanations.`, sc.passed ? "good" : "bad");
      reload();
    },
  });
  listen("click", (e) => {
    const b = e.target.closest("[data-seg=level]");
    if (b) put("/learn/level", { skill: id, level: Number(b.dataset.v) }).then(() => { toast("Level saved"); reload(); });
  });
}

export function tutorModal(skill, c, lesson = null) {
  if (!needAI()) return;
  openModal(`Ask the tutor${lesson ? `: ${lesson.title}` : ""}`, html`<label for="tq">Your question</label><textarea id="tq" name="q" rows="3" required placeholder="For example: explain this with a simple example"></textarea><div id="tutor-answer" class="mt"></div>`,
    async (form) => {
      const box = document.getElementById("tutor-answer");
      box.innerHTML = '<span class="skel"></span><span class="skel"></span>';
      const t = await features.tutor(form.q, { skill: skill.name, skillId: skill.id, stage: lesson?.title || "", goal: lesson?.goal || skill.why });
      box.innerHTML = String(md(t));
      return true;
    }, "Ask", { wide: true, cancel: "Close" });
}

function proofModal(id, s, c, ui, save, draw) {
  const u = c.units[ui];
  const review = u.proof?.review;
  openModal(`Prove it: ${u.title}`, html`<p>${u.prove_it.task}</p>${u.prove_it.rubric.length ? html`<ul class="bullets small">${u.prove_it.rubric.map((r) => html`<li>${r}</li>`)}</ul>` : ""}
    ${review ? html`<div class="card tint"><strong>${review.passed ? "✓ Passed" : "Not yet"}</strong><p class="small mt">${review.summary}</p>${(review.checks || []).length ? html`<ul class="bullets small">${review.checks.map((k) => html`<li class="${k.met ? "ok-line" : "no-line"}">${k.check}${k.note ? html` <span class="faint">— ${k.note}</span>` : ""}</li>`)}</ul>` : ""}${(review.improve || []).length ? html`<p class="small"><strong>Improve:</strong> ${review.improve.join("; ")}</p>` : ""}</div>` : ""}
    <label for="pf-link">Link to your work (GitHub, demo, post)</label><input id="pf-link" name="link" type="url" value="${u.proof?.link || ""}" placeholder="https://github.com/…">
    <label for="pf-notes">What you built, in a few lines</label><textarea id="pf-notes" name="notes" rows="4">${u.proof?.notes || ""}</textarea>
    <p class="faint small">${ai.ready() ? "The AI checks it against the list above. It is honest: passing means every check is met." : "No AI connected: you can mark it done yourself."}</p>`,
  async (f) => {
    if (f.link && !/^https?:\/\//.test(f.link)) throw new Error("The link must start with https://");
    let r = { passed: true, summary: "Marked done by you.", checks: [] };
    if (ai.ready()) r = await features.reviewProof(s, u, f.link, f.notes);
    u.proof = { link: f.link, notes: f.notes, passed: !!r.passed, review: r, date: new Date().toISOString() };
    await save();
    if (r.passed) { await put("/learn/proof", { skill: id, stage: u.stage, done: true, link: f.link || "" }); toast("Passed. Your level for this skill went up."); }
    else toast("Not yet. Read the review and try again.", "bad");
    draw();
  }, review ? "Review again" : "Submit", { wide: true });
}
export { empty, bar, raw, md };
