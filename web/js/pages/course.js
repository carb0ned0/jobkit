// One skill and its course, in one place: Overview (your level, who asks for it, your answers), Lessons
// (units with goals, a pre-check, lessons and a unit test that unlocks the next unit), Resources (every
// stage, find more, add your own), Tests (placement test, unit tests, final exam), Projects (Prove-it
// projects with step-by-step guides and reviews) and Notes (cheat sheet, glossary, interview questions).
// The course builder (#/learn/build) makes a course, or any of its parts, in one go; this page follows it.
import * as state from "../state.js";
import { $, S, html, raw, api, put, setMain, setHTML, on, toast, fail, withBusy, when, icon, pct, plural, listen } from "../ui/dom.js";
import { badge, bar, empty, ring, card, pageHead, notice, openModal, md, segmented, tip, iconTitle } from "../ui/components.js";
import { needAI, aiMode, confirmCost, preflight, openStatus } from "../ui/ai-ui.js";
import * as why from "../learn/build-status.js";
import * as ai from "../ai/providers.js";
import * as features from "../ai/features.js";
import * as memory from "../ai/memory.js";
import * as course from "../learn/course.js";
import * as intake from "../learn/intake.js";
import * as practice from "../learn/practice.js";
import * as buildAll from "../learn/build-all.js";
import * as builder from "../learn/builder.js";
import * as make from "../learn/lesson-make.js";
import { STAGES } from "../core/learn.js";
import { CATALOG } from "../core/market.js";
import { STAGE_NAMES } from "../ui/components.js";
import { resourcesTab, resourceHandlers, askIntake } from "./skills.js";
import { flowStrip } from "./plan.js";
import { shareOrCopy } from "../share.js";

const TABS = [["overview", "Overview", "compass"], ["lessons", "Lessons", "book"], ["resources", "Resources", "shelf"], ["tests", "Tests", "test"], ["projects", "Projects", "target"], ["notes", "Notes", "file"]];

export async function viewCourse(id) {
  const tab = TABS.some(([t]) => t === S.params?.get("tab")) ? S.params.get("tab") : course.get(id) ? "lessons" : "overview";
  const d = await api(`/learn/skills/${id}`);
  const s = { ...d.skill, id };
  let c = course.get(id);
  const lang = course.practiceLang(id);
  const targets = () => (state.learning().targets || []).map((t) => CATALOG.roles.find((r) => r.id === t)?.name).filter(Boolean).join(", ");
  const go = (t, extra = "") => { location.hash = `#/learn/course/${id}?tab=${t}${extra}`; };
  const reload = () => viewCourse(id);
  // Save this page's course, unless it was designed again (or removed) meanwhile: then show it as it is now.
  const save = async () => {
    if (c && course.get(id) !== c) { setTimeout(reload, 0); throw new Error("This course was changed meanwhile (designed again or removed), so that change was not saved. The page now shows the course as it is."); }
    c = await course.save(id, c);
  };
  const token = (S.coursePage = (S.coursePage || 0) + 1); // a newer visit to this page replaces this one
  const here = () => S.coursePage === token && location.hash.split("?")[0] === `#/learn/course/${id}`;
  const opts = () => builder.optionsFor(c), style = () => builder.styleOf(opts());

  const p = c ? course.progress(c) : null, nx = c ? course.next(c) : null;
  const head = pageHead(s.name, s.why, html`<button data-act="tutor">${icon("spark")} Ask the tutor</button>${c && nx ? html`<a class="btn primary" href="#/learn/course/${id}/${nx.lesson.id}">${p.done ? "Continue" : "Start"}</a>` : !c ? html`<a class="btn primary" href="#/learn/build/${id}">${icon("plus")} Build my course</a>` : ""}`, ["#/learn/skills", "Courses"]);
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
          <p class="faint small mt">${c.by === "ai" ? "Designed by AI" : "Built from the vetted catalog"} · ${when(c.built)}</p><div class="row mt">${nx ? html`<a class="btn primary small" href="#/learn/course/${id}/${nx.lesson.id}">Next: ${nx.lesson.title}</a>` : ""}<a class="btn small" href="#/learn/course/${id}?tab=lessons">All lessons</a>${builder.complete(c) ? "" : html`<a class="btn small ghost" href="#/learn/build/${id}">Build the rest</a>`}</div>`
        : html`<p class="muted">No course yet. The course builder makes it in one go: units from your level up, every lesson with practice, tests, project guides and notes. Or only the parts you choose.</p><div class="row mt"><a class="btn primary" href="#/learn/build/${id}">${icon("plus")} Build my course</a><button data-act="catalog">Build from the catalog (no AI)</button></div>`)}
      ${card(iconTitle("user", "What you told us", "learn"), answers ? html`<pre class="small wrap">${answers}</pre><button class="small mt" data-act="reintake">Change my answers</button>` : html`<p class="faint">Answer a few questions so the course and the resources fit you.</p><button class="small" data-act="reintake">Answer now</button>`)}
    </div>`;
  };

  // ---------------------------------------------------------------- the builder card (top of Lessons)
  const WORDS = { lesson: ["lesson", "lessons"], exercises: ["practice set", "practice sets"], precheck: ["pre-check", "pre-checks"], unit_test: ["unit test", "unit tests"], project: ["project guide", "project guides"], placement: ["the placement test"], final_exam: ["the final exam"], notes: ["the cheat sheet and glossary"], interview: ["the interview questions"] };
  const todoText = (todo) => { const n = {}; for (const t of todo) n[t.kind] = (n[t.kind] || 0) + 1; return Object.entries(WORDS).filter(([k]) => n[k]).map(([k, w]) => (w.length > 1 ? `${n[k]} ${n[k] === 1 ? w[0] : w[1]}` : w[0])).join(", "); };
  const buildLine = () => {
    const q = builder.current()?.queue.find((x) => x.id === id);
    if (!q) return "";
    if (q.state === "waiting") return html`<p class="faint small">Waiting: the course before it in the queue is being built.</p>`;
    return html`${q.total ? html`${bar((100 * q.done) / q.total, "good")}<p class="faint small">${q.done} of ${q.total} parts written${q.failed.length ? ` · ${q.failed.length} could not be written` : ""}</p>` : html`<p class="faint small">Starting…</p>`}${q.now.length ? html`<ul class="bq-now small">${q.now.map((n) => html`<li><span class="spin"></span> ${n}</li>`)}</ul>` : ""}`;
  };
  const builderCard = () => {
    if (builder.isBuilding(id)) return html`<section class="card accent" data-area="learn"><div class="spread"><h2><span class="spin"></span> Building this course</h2><a class="btn small" href="#/learn/build/${id}">See the build</a></div><p class="muted small">Each part appears here as soon as it is written: you can start the first lessons now.</p><div id="course-build">${buildLine()}</div></section>`;
    const todo = builder.plan(c, builder.PART_IDS, { redo: false }), half = !!(c.build && !c.build.finished);
    if (!todo.length) return html`<section class="card accent" data-area="learn"><div class="spread"><div><h2>${icon("layers")} The whole course is ready</h2><p class="muted mt">Every lesson, practice set, test, project guide and note is written. It works offline in this browser, and from your data folder.</p></div>${badge("available offline", "good")}</div><div class="row mt"><a class="btn small ghost" href="#/learn/build/${id}">Write parts again</a></div></section>`;
    return html`<section class="card accent" data-area="learn"><h2>${icon("layers")} ${half ? "Finish building the course" : "Build the rest of the course"}</h2>
      <p class="muted mt">${plural(todo.length, "part")} not written yet: ${todoText(todo)}. Build them in one go and the course also works offline.</p>
      ${half ? raw(why.whyCard(builder.stopOf(c, id) || { kind: "", why: "The last build stopped before the end. Continue goes on where it stopped." }, { failed: c.build.failed || [], canContinue: false, others: ai.connections().filter((x) => !x.active && x.ready && x.id !== "demo").map((x) => x.name) })) : ""}
      <div class="row mt"><button class="primary" data-act="buildall">${icon("play")} ${half ? "Continue building" : "Build everything that is missing"}</button><a class="btn" href="#/learn/build/${id}">Choose what to build</a></div></section>`;
  };

  // ---------------------------------------------------------------- lessons
  const lessonStat = (l) => { const ps = course.practiceScore(l); return `${l.content ? "" : "not written yet · "}${ps.total ? `${ps.passed}/${ps.total} · ` : ""}${l.minutes} min`; };
  const lessons = () => {
    const nextId = c ? course.next(c)?.lesson.id : null;
    if (!c) return html`<div class="grid-2 stagger">
      <section class="card accent"><h2>${icon("spark")} Build it with AI</h2><p class="muted mt">A few questions about your goal and what you know, then the course builder makes the whole course in one go: units from your level up, every lesson, practice sets, tests, project guides and notes. Or only the parts you choose. It uses the vetted resources first${ai.canSearch() && aiMode() === "ok" ? " and can search trusted sites for newer ones" : ""}.</p>
        ${aiMode() === "ok" ? "" : notice(aiMode() === "paste" ? "No AI connected: you will copy prompts into a chat app." : "Connect an AI first.", "warn")}<a class="btn primary mt" href="#/learn/build/${id}">${icon("plus")} Open the course builder</a></section>
      <section class="card"><h2>${icon("book")} Build from the catalog</h2><p class="muted mt">Free and instant, no AI. One unit per stage, lessons from each stage's topics, the best vetted resources, and a Prove-it project.</p><button data-act="catalog">Build from the catalog</button></section></div>`;
    return html`${builderCard()}${c.units.map((u, ui) => {
      const st = course.unitState(c, ui), pc = u.precheck_result;
      return html`<section class="unit ${st.open ? "" : "locked"}">
        <div class="unit-h"><span class="n">${st.mastered ? icon("check") : ui + 1}</span><div><h2>${u.title} ${st.mastered ? badge("mastered", "good") : st.open ? "" : badge("locked", "")} ${buildAll.unitReady(u) ? badge("available offline", "info") : ""}</h2><p class="faint small">${STAGES[u.stage] || ""} · ${st.lessonsDone}/${u.lessons.length} lessons · about ${Math.round(u.lessons.reduce((a, l) => a + l.minutes, 0) / 60)} h</p></div></div>
        ${u.objectives.length ? html`<div class="objectives"><strong class="small">At the end you can</strong><ul class="bullets small">${u.objectives.map((o) => html`<li>${o.replace(/^you can\s*/i, "")}</li>`)}</ul></div>` : ""}
        ${!st.open ? html`<div class="notice"><svg aria-hidden="true"><use href="#i-info"/></svg><div>Opens when you master the unit before (its unit test, pre-check or project). <button class="ghost small" data-act="unlock" data-u="${ui}">Open it anyway</button></div></div>` : ""}
        ${u.precheck.length && !st.mastered ? html`<details class="mt"><summary class="small">${pc ? `Pre-check: ${pc.right} of ${pc.of} right` : "Already know this? Take the 3-question pre-check"}</summary>${precheckForm(u, ui)}</details>` : ""}
        <div class="lessons stagger">${u.lessons.map((l) => { const lp = course.lessonProgress(l), isNext = nextId === l.id; return html`<a class="lesson-row ${l.done ? "done" : ""} ${isNext ? "next" : ""}" href="#/learn/course/${id}/${l.id}" ${isNext ? raw('aria-current="step"') : ""}><span class="lp" title="${lp}% done">${l.done ? html`<span class="tick">✓</span>` : ring(lp, "", "good", 30)}</span><span><strong>${l.title}</strong>${isNext ? html` ${badge("continue here", "accent")}` : ""}<br><span class="faint small">${l.goal}${l.review_of?.length ? " · with review" : ""}</span></span><span class="faint small nowrap" data-lstat="${l.id}">${lessonStat(l)}</span></a>`; })}</div>
        <div class="row mt"><a class="btn small ${u.unit_test?.passed ? "ghost" : ""}" href="#/learn/course/${id}?tab=tests&unit=${ui}">${icon("test")} Unit test${u.unit_test?.score ? ` · ${u.unit_test.score.pct}%` : ""}</a><a class="btn small ghost" href="#/learn/course/${id}?tab=projects">${icon("target")} Prove it${u.proof?.passed ? " ✓" : ""}</a></div>
      </section>`;
    })}<div class="row mt"><button class="ghost small" data-act="rebuild">Rebuild this course</button><a class="btn ghost small" href="#/learn/build/${id}">Course builder</a></div>`;
  };
  const precheckForm = (u, ui) => html`<div class="mt">${u.precheck.map((q) => html`<fieldset class="mt"><legend>${q.q}</legend>${q.choices.map((ch) => html`<label class="check"><input type="radio" name="pc-${ui}-${q.id}" value="${ch}"> ${ch}</label>`)}</fieldset>`)}<button class="small primary mt" data-act="precheck" data-u="${ui}">Check my answers</button></div>`;

  // ---------------------------------------------------------------- tests
  const tests = () => {
    const placement = state.learning().tests?.[id]?.[0], pm = Math.round(course.passMark(c) * 100);
    const uiSel = S.params?.get("unit"), exam = !!S.params?.get("exam");
    const block = c && exam ? testBlock("exam") : c && uiSel != null && c.units[Number(uiSel)] ? testBlock("unit", Number(uiSel)) : "";
    const stored = c?.placement?.questions?.length || 0, fe = c?.final_exam;
    return html`${block}<div class="grid-2">
      ${card(iconTitle("test", "Placement test", "learn"), html`<p class="muted">About 10 questions from easy to hard set your level for this skill.${stored ? ` ${stored} questions are saved with the course: it starts at once and works offline.` : ""}</p>${placement ? html`<p class="small">Last result: level ${placement.level} · ${when(placement.at)}</p>` : ""}<a class="btn primary small mt" href="#/learn/test/${id}">${placement ? "Take it again" : "Take the test"}</a>`)}
      ${card(iconTitle("check", "Unit tests", "learn"), c ? html`<p class="faint small">Each unit ends with a test. Pass mark: ${pm}%. Passing opens the next unit.</p><ul class="list">${c.units.map((u, ui) => html`<li class="spread"><span><strong>${u.title}</strong> ${u.unit_test?.passed ? badge(`passed${u.unit_test.score ? ` ${u.unit_test.score.pct}%` : ""}`, "good") : u.unit_test?.score ? badge(`${u.unit_test.score.pct}%`, "warn") : badge(u.unit_test?.questions?.length ? "not taken" : "not written yet", "")}</span><a class="btn small" href="#/learn/course/${id}?tab=tests&unit=${ui}">${u.unit_test?.questions?.length ? "Open" : "Write it"}</a></li>`)}</ul>` : empty("No course yet", "Build the course first."))}
      ${c ? card(iconTitle("target", "Final exam", "learn"), fe?.questions?.length ? html`<p class="muted">${fe.questions.length} questions over the whole course. Pass mark ${pm}%. It shows which units to review.</p>${fe.score ? html`<p class="small">Last result: ${fe.score.right} of ${fe.score.of} (${fe.score.pct}%) ${fe.passed ? badge("passed", "good") : ""}</p>` : ""}<a class="btn primary small mt" href="#/learn/course/${id}?tab=tests&exam=1">${fe.score ? "Open the exam" : "Take the exam"}</a>`
        : html`<p class="muted">One exam over the whole course, about ${opts().exam_n} questions, that shows which units to review.</p>${ai.ready() ? html`<button class="primary small" data-act="writeexam">Write the final exam</button>` : notice("The final exam is written by the AI. Connect an AI first.", "warn")}`) : ""}
    </div>`;
  };
  const testOf = (el) => (el.dataset.t === "exam" ? c.final_exam : c.units[Number(el.dataset.u)].unit_test);
  // A unit test or the final exam: choice and code questions, checked here; scored against the course's pass mark.
  const testBlock = (kind, ui = null) => {
    const exam = kind === "exam", u = exam ? null : c.units[ui], t = exam ? c.final_exam : u.unit_test, pm = Math.round(course.passMark(c) * 100);
    const title = exam ? `Final exam: ${s.name}` : `Unit test: ${u.title}`, at = raw(exam ? 'data-t="exam"' : `data-u="${ui}"`), writeAct = exam ? "writeexam" : "maketest";
    if (!t?.questions?.length) return card(iconTitle("test", title, "learn"), html`<p class="muted">${exam ? `About ${opts().exam_n} questions over the whole course` : `About ${opts().test_n} questions that cover every goal of this unit`}. Pass mark ${pm}%.</p>${ai.ready() ? html`<button class="primary" data-act="${writeAct}" ${at}>${exam ? "Write the final exam" : "Write the unit test"}</button>` : notice(`The ${exam ? "final exam" : "unit test"} is written by the AI. Connect an AI first.`, "warn")}`);
    const r = t.results || {};
    return card(iconTitle("test", title, "learn"), html`${t.score ? notice(html`<strong>${t.score.right} of ${t.score.of} right (${t.score.pct}%).</strong> ${t.score.passed ? (exam ? "Passed: you know this course well." : "Passed: the next unit is open.") : "Not yet: read the explanations, review the lessons, then try again."}`, t.score.passed ? "good" : "warn", t.score.passed ? "check" : "info") : ""}
      ${exam && t.score ? reviewList(t) : ""}
      ${t.questions.map((q, i) => html`<div class="quiz-q" data-q="${q.id}"><p><strong>${i + 1}.</strong> ${q.q}</p>
        ${q.kind === "code" ? html`<textarea class="editor" spellcheck="false" data-tcode="${q.id}" aria-label="Your code">${r[q.id]?.code ?? q.starter}</textarea><div class="row mt"><button class="small" data-act="truncode" ${at} data-q="${q.id}">▶ Run the checks</button>${r[q.id] ? badge(r[q.id].ok ? "✓ passed" : "not yet", r[q.id].ok ? "good" : "warn") : ""}</div><div data-tout="${q.id}" class="small"></div>`
          : q.choices.map((ch) => html`<label class="check ${r[q.id]?.picked === ch ? (r[q.id].ok ? "right" : "wrong") : ""}"><input type="radio" name="tq-${q.id}" value="${ch}" data-act="tpick" ${at} data-q="${q.id}" ${r[q.id]?.picked === ch ? raw("checked") : ""}> <span>${ch}</span></label>`)}
        ${t.score && q.why ? html`<p class="faint small">${r[q.id]?.ok ? "✓" : "✗"} ${q.why}</p>` : ""}</div>`)}
      <div class="row mt"><button class="primary" data-act="finishtest" ${at}>Finish and score</button><button class="ghost small" data-act="${writeAct}" ${at}>New questions</button></div>`);
  };
  // After the final exam: the units with missed questions, most missed first.
  const reviewList = (t) => {
    const miss = {};
    for (const q of t.questions) if (!t.results?.[q.id]?.ok && q.unit) miss[q.unit] = (miss[q.unit] || 0) + 1;
    const rows = Object.entries(miss).map(([n, k]) => ({ u: c.units[Number(n) - 1], k })).filter((x) => x.u).sort((a, b) => b.k - a.k);
    return rows.length ? html`<div class="card tint"><strong class="small">Units to review</strong><ul class="list small">${rows.map((x) => html`<li class="spread"><span>${x.u.title}</span><span class="row"><span class="faint">${plural(x.k, "question")} missed</span><a class="btn small ghost" href="#/learn/course/${id}/${x.u.lessons[0].id}">Review</a></span></li>`)}</ul></div>` : "";
  };

  // ---------------------------------------------------------------- projects
  const guide = (u, ui) => {
    const g = u.prove_it.guide;
    if (!g?.steps?.length) return ai.ready() ? html`<button class="small ghost" data-act="writeguide" data-u="${ui}">${icon("spark")} Write a step-by-step guide</button>` : "";
    return html`<details class="guide"><summary><strong>Step-by-step guide</strong> <span class="faint small">· ${plural(g.steps.length, "step")}${g.hours ? ` · about ${g.hours} h` : ""}</span></summary>
      <ol class="guide-steps">${g.steps.map((st) => html`<li><strong>${st.title}</strong>${md(st.do)}${st.done_when ? html`<p class="faint small">Done when: ${st.done_when}</p>` : ""}</li>`)}</ol>
      ${g.deliverables?.length ? html`<p class="small"><strong>Show at the end:</strong> ${g.deliverables.join("; ")}</p>` : ""}${g.stretch?.length ? html`<p class="small"><strong>To go further:</strong> ${g.stretch.join("; ")}</p>` : ""}
      ${ai.ready() ? html`<button class="small ghost" data-act="writeguide" data-u="${ui}">Write the guide again</button>` : ""}</details>`;
  };
  const projects = () => (c ? html`${c.units.map((u, ui) => card(html`${iconTitle("target", `Prove it: ${u.title}`, "apps")} ${u.proof?.passed ? badge("passed", "good") : ""}`, html`<p>${u.prove_it.task}</p>${u.prove_it.rubric.length ? html`<ul class="bullets small">${u.prove_it.rubric.map((r) => html`<li>${r}</li>`)}</ul>` : ""}${guide(u, ui)}<div class="row mt"><button class="small ${u.proof?.passed ? "ghost" : "primary"}" data-act="proof" data-u="${ui}">${u.proof ? "See the review" : "Submit my project"}</button></div>`))}` : empty("No course yet", "Build the course first; each unit ends with a project you can show an employer."));

  // ---------------------------------------------------------------- notes
  const notes = () => {
    if (!c) return empty("No course yet", "Build the course first: then a cheat sheet, a glossary and interview questions are written here.");
    const n = c.notes, iv = c.interview, can = ai.ready();
    const sheet = n?.cheatsheet ? md(n.cheatsheet) : html`<p class="muted">One page with the key facts, rules, commands or formulas of every unit: what you look up again and again.</p>${can ? html`<button class="primary small" data-act="writenotes">Write the cheat sheet and glossary</button>` : notice("These are written by the AI. Connect an AI first.", "warn")}`;
    const gloss = n?.glossary?.length ? html`<dl class="glossary">${n.glossary.map((g) => html`<div><dt>${g.term}</dt><dd>${g.means}</dd></div>`)}</dl>` : html`<p class="muted">The key terms of the course, each in one plain sentence. They are written with the cheat sheet.</p>`;
    const LEVEL = ["", "basic", "middle", "hard"];
    const qs = iv?.questions?.length ? html`<ol class="iv-list">${iv.questions.map((q) => html`<li><p><strong>${q.q}</strong> ${badge(LEVEL[q.level] || "basic", q.level === 3 ? "warn" : q.level === 2 ? "info" : "")}</p><details><summary class="small">Show a strong answer</summary>${md(q.answer)}${q.tip ? html`<p class="faint small">Tip: ${q.tip}</p>` : ""}</details></li>`)}</ol>`
      : html`<p class="muted">Questions an interviewer would ask about ${s.name}, easy to hard, each with a strong answer and a tip.</p>${can ? html`<button class="primary small" data-act="writeinterview">Write interview questions</button>` : ""}`;
    return html`${card(iconTitle("file", "Cheat sheet", "learn"), sheet, n?.cheatsheet ? html`<span class="row"><button class="small ghost" data-act="sharenotes">${icon("share")} Share</button>${can ? html`<button class="small ghost" data-act="writenotes">Write it again</button>` : ""}</span>` : "", n?.at ? `Written ${when(n.at)}` : "")}
      ${card(iconTitle("book", "Glossary", "learn"), gloss, "", n?.glossary?.length ? plural(n.glossary.length, "term") : "")}
      ${card(iconTitle("user", "Interview questions", "learn"), qs, iv?.questions?.length && can ? html`<button class="small ghost" data-act="writeinterview">New questions</button>` : "", iv?.at ? `Written ${when(iv.at)}` : "")}`;
  };

  const body = { overview, lessons, resources: () => resourcesTab(d), tests, projects, notes }[tab]();
  setMain(html`${flowStrip("courses", s.name)}${head}${tabs}${body}`);

  // ---------------------------------------------------------------- actions
  const buildCatalog = async () => {
    if (builder.isBuilding(id)) return toast("This course is being built right now. Stop that build first (on the builder page).", "bad");
    const next = course.normalize(features.courseFromCatalog(s, d.stages, d.level), "catalog");
    for (const u of next.units) { u.unlocked = true; for (const l of u.lessons) l.resources = l.resources.map((r) => ({ ...r, vetted: true })); }
    c = await course.save(id, next); toast("Course built from the catalog."); go("lessons");
  };
  const levelUp = async (stage) => { if (stage + 1 > d.level) await put("/learn/level", { skill: id, level: Math.min(d.max, stage + 1) }); };
  on({
    ...resourceHandlers(id, d, reload),
    catalog: buildCatalog,
    reintake: async () => { if (await askIntake(s, d.level, "course", true)) { toast("Saved. New lessons and searches use your answers."); reload(); } },
    clear: async () => { await put("/learn/level", { skill: id, clear: true }); reload(); },
    rebuild: () => openModal("Rebuild this course?", html`<p>Your lesson progress and practice in this course start again. Your skill level is kept.</p>
      <label class="check"><input type="radio" name="how" value="ai" checked> <span>Design it again with AI, in the course builder (the course you have stays until the new outline is ready)</span></label><label class="check"><input type="radio" name="how" value="catalog"> <span>Build from the catalog (no AI)</span></label>`,
      async (f) => { if (f.how === "catalog") await buildCatalog(); else location.hash = `#/learn/build/${id}?redo=outline`; }, "Rebuild"),
    tutor: () => tutorModal(s, c),
    whyswitch: () => openStatus(),
    proof: (el) => proofModal(id, s, c, Number(el.dataset.u), save, reload),
    buildall: async () => {
      if (builder.running()) { location.hash = `#/learn/build/${id}`; return toast("Another build is running. Its progress is on the builder page.", "bad"); }
      const o = opts(), todo = builder.plan(c, builder.PART_IDS, o), e = builder.estimate(c, builder.PART_IDS, o, d);
      if (!todo.length) return toast("Nothing is missing.");
      if ((await preflight(e.calls, { outline: false, check: why.preflightCheck })) === "cancel") return reload();
      if (!needAI()) return;
      if (!(await confirmCost(`Build the rest of the course: ${s.name}`, e.parts, `${todoText(todo)}. Each part is saved as soon as it is written; you can stop at any time and continue later.`))) return;
      builder.run([{ skill: s, data: d }], o, { parts: builder.PART_IDS, resume: !!(c.build && !c.build.finished), onFinish: (b, text) => toast(text, b.queue.some((q) => q.failed.length || q.state === "stopped") ? "" : "good") }).catch(fail);
      reload();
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
      const ui = Number(el.dataset.u), u = c.units[ui], o = opts();
      const keep = await withBusy(el, async () => make.keepPassing(await features.unitTest(s, u, lang, { n: o.test_n, code: o.code, style: builder.styleOf(o) })), "Writing the test…");
      if (keep.length < 3) return toast("The test did not come out right. Press the button again.", "bad");
      u.unit_test = { questions: keep, results: {}, at: new Date().toISOString(), passed: u.unit_test?.passed || false };
      await save(); go("tests", `&unit=${ui}`); reload();
    },
    writeexam: async (el) => {
      if (!needAI()) return;
      const o = opts();
      const keep = await withBusy(el, async () => make.keepPassing(await features.finalExam(s, c, lang, { n: o.exam_n, code: o.code, style: builder.styleOf(o) })), "Writing the exam…");
      if (keep.length < 5) return toast("The exam did not come out right. Press the button again.", "bad");
      c.final_exam = { questions: keep, results: {}, at: new Date().toISOString(), passed: c.final_exam?.passed || false, score: null };
      await save(); go("tests", "&exam=1"); reload();
    },
    writeguide: async (el) => {
      if (!needAI()) return;
      const u = c.units[Number(el.dataset.u)];
      const g = await withBusy(el, () => features.projectGuide(s, u, { style: style() }), "Writing the guide…");
      if (!(g.steps?.length >= 2)) return toast("The guide came back without steps. Press the button again.", "bad");
      u.prove_it = { ...u.prove_it, guide: g }; await save(); reload();
    },
    sharenotes: () => shareOrCopy({ title: `${s.name}: cheat sheet`, text: [c.notes?.cheatsheet || "", ...(c.notes?.glossary || []).map((g) => `${g.term}: ${g.means}`)].filter(Boolean).join("\n\n") }),
    writenotes: async (el) => {
      if (!needAI()) return;
      const n = await withBusy(el, () => features.courseNotes(s, c, { style: style() }), "Writing…");
      if (!n.cheatsheet && !n.glossary.length) return toast("The cheat sheet came back empty. Press the button again.", "bad");
      c.notes = n; await save(); reload();
    },
    writeinterview: async (el) => {
      if (!needAI()) return;
      const o = opts();
      const r = await withBusy(el, () => features.interviewSet(s, c, { n: o.interview_n, style: builder.styleOf(o), goalJobs: targets() }), "Writing questions…");
      if (r.questions.length < 2) return toast("No interview questions came back. Press the button again.", "bad");
      c.interview = r; await save(); reload();
    },
    tpick: async (el) => { const t = testOf(el), q = t.questions.find((x) => x.id === el.dataset.q); t.results = { ...(t.results || {}), [q.id]: { picked: el.value, ok: el.value.trim() === String(q.answer).trim() } }; await save(); },
    truncode: async (el) => {
      const t = testOf(el), q = t.questions.find((x) => x.id === el.dataset.q), code = document.querySelector(`[data-tcode="${q.id}"]`).value, out = document.querySelector(`[data-tout="${q.id}"]`);
      const r = await withBusy(el, () => practice.run(code, q.tests, { onStatus: (x) => setHTML(out, html`<span class="spin"></span> ${x}`) }), "Running…").catch((e) => ({ error: e.message, tests: [] }));
      const ok = practice.summary(r).ok;
      t.results = { ...(t.results || {}), [q.id]: { code, ok } }; await save();
      setHTML(out, html`${ok ? badge("✓ all checks passed", "good") : html`<span class="fail">${practice.summary(r).text}</span>`}`);
    },
    finishtest: async (el) => {
      const exam = el.dataset.t === "exam", ui = Number(el.dataset.u), t = testOf(el), pass = course.passMark(c), sc = course.score(t.questions, t.results || {}, pass);
      t.score = sc; t.passed = t.passed || sc.passed; t.taken = new Date().toISOString();
      if (!exam && sc.passed) { await levelUp(c.units[ui].stage); if (c.units[ui + 1]) c.units[ui + 1].unlocked = true; }
      await save();
      const missed = t.questions.filter((q) => !t.results?.[q.id]?.ok).map((q) => q.q.slice(0, 50)).join("; ");
      memory.add(`course:${id}`, { did: exam ? `took the final exam of the ${s.name} course` : `took the unit test of "${c.units[ui].title}"`, facts: `${sc.right}/${sc.of}`, didnt: sc.passed ? "" : `missed: ${missed}` });
      toast(sc.passed ? (exam ? `Passed the final exam with ${sc.pct}%.` : `Passed with ${sc.pct}%. The next unit is open.`) : `${sc.pct}%. ${Math.round(pass * 100)}% is needed. See the explanations.`, sc.passed ? "good" : "bad");
      reload();
    },
  });
  listen("click", (e) => {
    const b = e.target.closest("[data-seg=level]");
    if (b) put("/learn/level", { skill: id, level: Number(b.dataset.v) }).then(() => { toast("Level saved"); reload(); });
  }, undefined, "course-level"); // one listener, however often the page redraws itself

  // While this course is being built: the progress line follows it; when it is done the page shows the new parts.
  if (builder.isBuilding(id)) {
    let queued = false;
    const off = builder.subscribe(() => {
      if (!here()) return off();
      if (!builder.isBuilding(id)) { off(); if (tab !== "resources" && (tab !== "tests" || (S.params?.get("unit") == null && !S.params?.get("exam")))) reload(); return; }
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const box = document.getElementById("course-build");
        if (!box || !here()) return;
        setHTML(box, buildLine());
        for (const el of document.querySelectorAll("[data-lstat]")) { const f = course.find(c, el.dataset.lstat); if (f) el.textContent = lessonStat(f.lesson); } // lessons show "written" as they land
      });
    });
  }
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
