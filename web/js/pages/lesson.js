// One lesson, in focus mode: a single reading column with a sticky lesson bar. The lesson reads top to bottom:
// explanation, key ideas, worked example, "your turn", common mistakes, a recall quiz, the summary, and
// practice you run here. Resources, the sources it was built from, and what comes next are folded at the end.
// "New quiz", "New set" and "Try a different one" ask the AI for different questions about the same goals.
import { $, $$, $main, S, html, raw, api, put, setMain, setHTML, on, toast, withBusy, esc, listen, icon } from "../ui/dom.js";
import { badge, bar, empty, notice, extLink, md } from "../ui/components.js";
import { needAI, aiMode, confirmCost } from "../ui/ai-ui.js";
import * as ai from "../ai/providers.js";
import * as features from "../ai/features.js";
import * as course from "../learn/course.js";
import * as practice from "../learn/practice.js";
import * as memory from "../ai/memory.js";
import * as review from "../learn/review.js";
import * as make from "../learn/lesson-make.js";
import * as builder from "../learn/builder.js";
import { tutorModal } from "./course.js";
import { flowStrip } from "./plan.js";

export async function viewLesson(skillId, lessonId) {
  const d = await api(`/learn/skills/${skillId}`);
  const s = { ...d.skill, id: skillId };
  let c = course.get(skillId);
  if (!c) { location.replace(`#/learn/course/${skillId}`); return; }
  const found = course.find(c, lessonId);
  if (!found) { location.replace(`#/learn/course/${skillId}`); return; }
  const { unit, lesson } = found;
  const all = course.lessons(c), idx = all.findIndex((x) => x.lesson.id === lessonId);
  const prev = all[idx - 1], next = all[idx + 1];
  const lang = course.practiceLang(skillId);
  const ui = c.units.indexOf(unit), locked = !course.unitState(c, ui).open;
  // Save, unless the course was designed again (or removed) meanwhile: this lesson may not exist any more.
  const save = async () => {
    if (course.get(skillId) !== c) { setTimeout(() => { location.hash = `#/learn/course/${skillId}?tab=lessons`; }, 0); throw new Error("This course was changed meanwhile (designed again or removed), so that change was not saved."); }
    c = await course.save(skillId, c);
  };
  const token = (S.lessonPage = (S.lessonPage || 0) + 1);
  const here = () => S.lessonPage === token && location.hash.split("?")[0] === `#/learn/course/${skillId}/${lessonId}`;
  // the course builder is writing this lesson right now
  const builderWriting = () => !!builder.current()?.queue.some((q) => q.id === skillId && q.state === "running" && q.items.some((x) => x.key === `lesson:${lessonId}` && x.state === "running"));
  let shown = null, shownEx = null; // the lesson text and practice the page shows
  let moreTab = "resources";

  const sec = (ic, title, body, extra = "") => html`<section class="lesson-sec"><h2><span class="ic" data-area="learn">${icon(ic)}</span> ${title}</h2>${body}${extra}</section>`;
  const resLine = (r) => html`<li>${r.url ? extLink(r.url, r.title) : r.title} ${r.vetted ? badge("vetted", "good", "From the checked catalog") : r.url ? badge("found, not checked", "warn", "Judge it yourself before relying on it") : ""}${r.why ? html`<br><span class="faint small">${r.why}</span>` : ""}</li>`;
  const quizCard = (q, i) => {
    const r = lesson.quiz_results?.[i];
    return html`<fieldset class="quiz-q" aria-label="Question ${i + 1}: ${q.q}"><div class="q-head"><span>Question ${i + 1}</span>${r ? badge(r.ok ? "right" : "not quite", r.ok ? "good" : "warn") : ""}</div><p>${q.q}</p>
      ${q.choices.map((ch) => html`<label class="check ${r?.picked === ch ? (r.ok ? "right" : "wrong") : r && ch === q.answer ? "right" : ""}"><input type="radio" name="lq-${i}" value="${ch}" data-act="lquiz" data-i="${i}" ${r?.picked === ch ? raw("checked") : ""}> <span>${ch}</span></label>`)}
      ${r ? html`<div class="why">${r.ok ? "Right. " : `The answer: ${q.answer}. `}${q.why || ""}</div>` : ""}</fieldset>`;
  };
  const exCard = (e, n) => {
    const r = lesson.results?.[e.id] || {};
    const head = html`<div class="q-head"><span>Exercise ${n} · ${e.title}</span><span>${r.ok ? badge("✓ passed", "good") : r.tried ? badge("try again", "warn") : badge("not tried")}</span></div>`;
    const swap = ai.ready() ? html`<button class="small ghost" data-act="swapex" data-id="${e.id}" title="Ask for a different exercise about the same idea">${icon("refresh")} Try a different one</button>` : "";
    if (e.kind === "code") return html`<div class="quiz-q ${r.ok ? "passed" : ""}" data-ex="${e.id}">${head}<p>${e.task}</p>
      <textarea class="editor" spellcheck="false" data-code="${e.id}" aria-label="Your code for ${e.title}">${r.code ?? e.starter}</textarea>
      <div class="row mt"><button class="small primary" data-act="run" data-id="${e.id}">▶ Run the checks</button>${e.hint ? html`<button class="small ghost" data-act="hint" data-id="${e.id}">Hint</button>` : ""}<button class="small ghost" data-act="explain" data-id="${e.id}">Explain my mistake</button>${r.tried && e.solution ? html`<button class="small ghost" data-act="solution" data-id="${e.id}">Show a solution</button>` : ""}${swap}<span class="faint small">${e.tests.length} checks · Ctrl/⌘+Enter runs</span></div>
      <div data-out="${e.id}">${r.out ? raw(r.out) : ""}</div></div>`;
    if (e.kind === "choice") return html`<fieldset class="quiz-q" data-ex="${e.id}">${head}<p>${e.task}</p>${e.choices.map((ch, i) => html`<label class="check ${r.picked === i ? (r.ok ? "right" : "wrong") : ""}"><input type="radio" name="q-${e.id}" data-act="pick" data-id="${e.id}" data-i="${i}" ${r.picked === i ? raw("checked") : ""}> <span>${ch}</span></label>`)}
      ${r.picked != null && !r.ok ? html`<div class="why">Not quite. ${e.hint || ""}</div>` : ""}<div class="row mt">${swap}</div></fieldset>`;
    return html`<div class="quiz-q" data-ex="${e.id}">${head}<p>${e.task}</p><textarea rows="4" data-short="${e.id}" aria-label="Your answer">${r.answer || ""}</textarea>
      <div class="row mt"><button class="small primary" data-act="grade" data-id="${e.id}">Check my answer</button>${swap}</div>${r.feedback ? html`<div class="why">${r.feedback}</div>` : ""}</div>`;
  };
  const draw = () => {
    shown = lesson.content; shownEx = lesson.exercises;
    const ct = lesson.content, ex = lesson.exercises || [], ps = course.practiceScore(lesson);
    const quizScore = ct?.quiz?.length ? ct.quiz.filter((_, i) => lesson.quiz_results?.[i]?.ok).length : 0;
    setMain(html`${flowStrip("courses", s.name)}<div class="lesson">
      <div class="lesson-bar"><a class="btn small ghost lb-back" href="#/learn/course/${skillId}?tab=lessons" title="${unit.title}"><span class="ell">← ${unit.title}</span></a><span class="faint small nowrap">Lesson ${idx + 1} of ${all.length}</span>${bar(((idx + (lesson.done ? 1 : 0)) / all.length) * 100, "good")}
        <button class="small ghost" data-act="tutor">${icon("spark")} Tutor</button>${lesson.content && ai.ready() ? html`<button class="small ghost" data-act="rewrite" title="Write this lesson again from its resources">${icon("refresh")}</button>` : ""}
        <button class="small ${lesson.done ? "ghost" : "primary"}" data-act="done">${lesson.done ? "✓ Done" : "Mark as done"}</button>${next ? html`<a class="btn small" href="#/learn/course/${skillId}/${next.lesson.id}">Next →</a>` : ""}</div>
      ${locked ? notice(html`This unit opens when you master the one before (its unit test, pre-check or project). You can still read ahead.`, "warn") : ""}
      <header class="mb"><h1>${lesson.title}</h1><p class="muted mt">${lesson.goal} · about ${lesson.minutes} min</p></header>
      ${ct ? html`${!lesson.read_ok ? notice(html`No resource text could be read for this lesson, so it is written from the AI's general knowledge. Check important facts in the resources (folded at the end).`, "warn") : ""}
          ${ct.hook ? html`<div class="lesson-hook">${icon("target")}<div><strong>Why this matters</strong><p>${ct.hook}</p></div></div>` : ""}
          ${sec("book", "Lesson", html`<div class="prose">${md(ct.explain)}</div>`)}
          ${ct.key_ideas.length ? sec("bolt", "Key ideas", html`<ul class="keyideas">${ct.key_ideas.map((k) => html`<li>${k}</li>`)}</ul>`) : ""}
          ${ct.example ? sec("check", "Worked example", html`<div class="prose">${md(ct.example)}</div>`) : ""}
          ${ct.faded ? sec("play", "Your turn: finish the example", html`<div class="prose"><p>${ct.faded.task}</p>${md(ct.faded.steps)}</div><details class="mt"><summary class="small">Show the missing parts</summary><div class="prose mt">${md(ct.faded.answer || "")}</div></details>`) : ""}
          ${ct.mistakes.length ? sec("warn", "Common mistakes", html`<ul class="bullets">${ct.mistakes.map((k) => html`<li>${k}</li>`)}</ul>`) : ""}
          ${ct.quiz?.length ? sec("test", "Quick recall quiz", html`<p class="faint small">Answer from memory: recalling is what makes it stick.${lesson.quiz_results ? ` ${quizScore} of ${ct.quiz.length} right.` : ""}</p>${ct.quiz.map(quizCard)}`, ai.ready() ? html`<div class="row"><button class="small" data-act="newquiz">${icon("refresh")} New quiz</button><span class="faint small">Different questions on the same ideas${lesson.quiz_results ? ", with more on what you missed" : ""}.</span></div>` : "") : ""}
          ${ct.summary ? sec("file", "Summary", html`<div class="prose">${md(ct.summary)}</div>`) : ""}
          ${ct.check_yourself?.length ? sec("check", "Check yourself", html`<p class="faint small">Tick what you can do now without notes. Anything left unticked: read that part again or ask the tutor.</p><ul class="selfcheck">${ct.check_yourself.map((k, i) => html`<li><label class="check"><input type="checkbox" data-act="selfcheck" data-i="${i}" ${lesson.selfcheck?.[i] ? raw("checked") : ""}> <span>${k}</span></label></li>`)}</ul>`) : ""}
          ${ct.real_task ? sec("layers", "Real-world task", html`<div class="prose">${md(ct.real_task)}</div><p class="faint small">Do it on your own computer. A finished task is good proof for your resume later (only if it is really yours).</p>`) : ""}`
        : sec("book", "Lesson", aiMode() === "ok" || builderWriting() ? html`<span class="skel"></span><span class="skel"></span><span class="skel"></span><p class="faint small" id="writing">${builderWriting() ? "The course builder is writing this lesson now. It appears here when it is ready." : "Reading the resources and writing this lesson. Watch it in Activity."}</p>`
          : html`<p>Read or watch the resources at the end, then practise below.</p>${ai.ready() ? html`<button class="primary" data-act="write">Write this lesson from its resources</button>` : html`<p class="faint small">Connect an AI on the <a href="#/ai">AI page</a> to get a written lesson, a worked example and practice here.</p>`}`)}
      ${sec("target", `Practice${ps.total ? ` · ${ps.passed} of ${ps.total} done` : ""}`, html`${ps.total ? html`<div class="mb">${bar((100 * ps.passed) / ps.total, "good")}</div>${ex.map((e, i) => exCard(e, i + 1))}` : empty("No practice yet", ai.ready() ? "Make a set: each exercise is checked by running its own solution first." : "Connect an AI to make exercises.")}
        ${ai.ready() ? html`<div class="row mt"><button class="${ps.total ? "small" : "primary"}" data-act="gen" data-n="8">${ps.total ? html`${icon("refresh")} New set of 8` : "Make 8 exercises"}</button><button class="small" data-act="gen" data-n="20">20 exercises</button><span class="faint small">${lang === "python" ? "Python runs right here in your browser." : lang === "sql" ? "SQL runs here through Python's sqlite3." : "Answers are checked by the AI."}${ps.total ? " A new set asks different questions, with more on what you got wrong." : ""}</span></div>` : ""}`)}
      <section class="more-tabs"><div class="tabs" role="tablist">${[["resources", "Resources"], ["built", "Built from"], ["next", "Next and newer"]].map(([k, l]) => html`<button class="${moreTab === k ? "on" : ""}" data-act="moretab" data-k="${k}" role="tab" aria-selected="${String(!!(moreTab === k))}">${l}</button>`)}</div>
        <div class="lesson-sec">${moreTab === "resources" ? (lesson.resources.length ? html`<ul class="list">${lesson.resources.map(resLine)}</ul>` : html`<p class="faint">See the Resources tab of the course.</p>`)
          : moreTab === "built" ? html`${ct?.sources_used?.length ? html`<ul class="list small">${ct.sources_used.map((x) => html`<li>${x.url ? extLink(x.url, x.title) : x.title}${x.what ? html`<br><span class="faint">${x.what}</span>` : ""}</li>`)}</ul>` : ""}<p class="faint small">${lesson.read_note || "Not written yet."}</p>`
          : ct?.next?.length ? html`<ul class="bullets">${ct.next.map((k) => html`<li>${k}</li>`)}</ul>` : html`<p class="faint">Shown after the lesson is written.</p>`}</div></section>
      <div class="spread mt">${prev ? html`<a class="btn" href="#/learn/course/${skillId}/${prev.lesson.id}">← ${prev.lesson.title}</a>` : html`<span></span>`}${next ? html`<a class="btn primary" href="#/learn/course/${skillId}/${next.lesson.id}">${next.lesson.title} →</a>` : html`<a class="btn primary" href="#/learn/course/${skillId}?tab=tests">Unit test →</a>`}</div>
    </div>`);
    // a copy button on every code block
    for (const pre of $$(".prose pre", $main)) { if (pre.querySelector(".copy")) continue; const b = document.createElement("button"); b.className = "copy small"; b.type = "button"; b.dataset.act = "copy"; b.textContent = "Copy"; pre.append(b); }
  };
  const writeLesson = async (el) => {
    const work = () => make.writeContent(s, unit, lesson);
    await (el ? withBusy(el, work, "Reading the resources and writing…") : work());
    lesson.quiz_results = null;
    await save(); draw();
  };
  const ex = (id) => (lesson.exercises || []).find((e) => e.id === id);
  const setResult = async (id, patch) => { lesson.results = { ...(lesson.results || {}), [id]: { ...(lesson.results?.[id] || {}), ...patch } }; await save(); };
  const showOut = (id, r) => {
    const lines = [];
    if (r.stdout) lines.push(esc(r.stdout.trimEnd()));
    if (r.error) lines.push(`<span class="fail">${esc(r.error)}</span>`);
    for (const t of r.tests || []) lines.push(t.ok ? `<span class="pass">✓ ${esc(t.test)}</span>` : `<span class="fail">✗ ${esc(t.test)}${t.msg ? ` — ${esc(t.msg)}` : ""}</span>`);
    const sum = practice.summary(r);
    return `<div class="run-out">${lines.join("\n") || "(no output)"}\n\n${sum.ok ? '<span class="pass">All checks passed. Well done!</span>' : esc(sum.text)}</div>`;
  };
  const missedTasks = () => (lesson.exercises || []).filter((e) => lesson.results?.[e.id]?.tried && !lesson.results?.[e.id]?.ok).map((e) => e.task);
  const writeNow = () => { if (aiMode() === "ok") writeLesson().catch((e) => { toast(e.message, "bad"); const w = $("#writing"); if (w) w.textContent = `Could not write the lesson: ${e.message}`; }); else draw(); };
  draw();
  let waiting = builderWriting(); // the builder writes it: wait for that instead of writing it twice
  if (!lesson.content && !waiting && aiMode() === "ok") writeNow();
  // While the course builder works on this course: show this lesson's text and practice as soon as it writes them.
  if (builder.isBuilding(skillId)) {
    const off = builder.subscribe(() => {
      if (!here()) return off();
      const rewrote = !!shown && lesson.content !== shown;
      if (lesson.content !== shown || lesson.exercises !== shownEx) { draw(); if (rewrote) toast("The course builder just wrote a new version of this lesson."); }
      if (waiting && !builderWriting()) { waiting = false; if (!lesson.content) writeNow(); } // its try failed or stopped: write it here
      if (!builder.isBuilding(skillId)) off();
    });
  }
  listen("keydown", (e) => {
    if (e.target.matches?.(".editor") && e.key === "Tab") { e.preventDefault(); const t = e.target, a = t.selectionStart; t.setRangeText("    ", a, t.selectionEnd, "end"); }
    if (e.target.matches?.(".editor") && e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $(`[data-act=run][data-id="${e.target.dataset.code}"]`)?.click(); }
  });
  on({
    write: (el) => { if (needAI()) return writeLesson(el); },
    rewrite: (el) => { if (needAI() && confirm("Write this lesson again from its resources? Your practice stays.")) return writeLesson(el); },
    tutor: () => tutorModal(s, c, lesson),
    moretab: (el) => { moreTab = el.dataset.k; draw(); document.querySelector(".more-tabs")?.scrollIntoView({ block: "nearest" }); },
    copy: async (el) => { const code = el.parentElement.querySelector("code")?.innerText || el.parentElement.innerText.replace(/Copy$/, ""); await navigator.clipboard.writeText(code).catch(() => {}); el.textContent = "Copied"; setTimeout(() => { el.textContent = "Copy"; }, 1200); },
    done: async () => {
      lesson.done = !lesson.done; await save();
      if (lesson.done) { memory.add(`course:${skillId}`, { did: `finished lesson "${lesson.title}"`, facts: `practice ${course.practiceScore(lesson).passed}/${course.practiceScore(lesson).total}` }); toast("Lesson done."); if (next) location.hash = `#/learn/course/${skillId}/${next.lesson.id}`; else draw(); }
      else draw();
    },
    selfcheck: async (el) => { lesson.selfcheck = { ...(lesson.selfcheck || {}), [el.dataset.i]: el.checked }; await save(); },
    lquiz: async (el) => {
      const i = Number(el.dataset.i), q = lesson.content.quiz[i], ok = review.isRight(q, el.value);
      lesson.quiz_results = { ...(lesson.quiz_results || {}), [i]: { picked: el.value, ok } };
      await save(); draw();
      if (!ok && await review.schedule({ skill: skillId, lessonId, exId: review.qid(q.q), title: q.q, kind: "quiz", q })) toast("Missed: this question comes back tomorrow in Tests and review.");
    },
    newquiz: async (el) => {
      if (!needAI()) return;
      const prevQs = [...(lesson.content.quiz || []).map((q) => q.q), ...(lesson.quiz_history || [])];
      const missed = (lesson.content.quiz || []).filter((_, i) => lesson.quiz_results?.[i] && !lesson.quiz_results[i].ok).map((q) => q.q);
      const quiz = await withBusy(el, () => features.lessonQuiz(s, lesson, prevQs, missed), "Writing new questions…");
      if (!quiz.length) return toast("No new questions came back. Try again.", "bad");
      lesson.quiz_history = prevQs.slice(0, 40);
      lesson.content.quiz = quiz; lesson.quiz_results = null;
      await save(); draw(); toast(`${quiz.length} new questions${missed.length ? ", with more on what you missed" : ""}.`);
    },
    gen: async (el) => {
      if (!needAI()) return;
      const n = Number(el.dataset.n);
      if (n >= 20 && !(await confirmCost(`Write ${n} exercises`, [{ calls: 1, tier: "heavy" }], "One long answer from the AI, then each exercise is checked by running its own solution here."))) return;
      const avoid = [...(lesson.exercises || []).map((e) => e.task), ...(lesson.exercise_history || [])];
      const { list, dropped } = await withBusy(el, () => make.makeExercises(s, lesson, n, lang, { avoid, missed: missedTasks() }), "Writing and checking exercises…");
      if (!list.length) return toast("The AI's exercises did not pass their own checks. Press the button again.", "bad");
      lesson.exercise_history = avoid.slice(0, 60);
      lesson.exercises = list.map((e, i) => ({ ...e, id: `ex${Date.now().toString(36)}${i}` }));
      lesson.results = {};
      memory.add(`course:${skillId}`, { did: `made ${list.length} exercises for "${lesson.title}"`, didnt: dropped ? `${dropped} exercises had checks their own solution failed` : "", next: dropped ? "write tests that call the function directly with literal inputs" : "" });
      await save(); draw(); toast(`${list.length} exercises are ready${dropped ? ` (${dropped} removed: their own solution failed the checks)` : ""}.`);
    },
    swapex: async (el) => {
      if (!needAI()) return;
      const old = ex(el.dataset.id);
      const avoid = [...(lesson.exercises || []).map((e) => e.task), ...(lesson.exercise_history || [])];
      const { list } = await withBusy(el, () => make.makeExercises(s, lesson, 1, lang, { avoid, focus: old.task }), "Finding a different one…");
      if (!list.length) return toast("No replacement came back (or it failed its own checks). Try again.", "bad");
      const i = lesson.exercises.indexOf(old);
      lesson.exercises[i] = { ...list[0], id: `ex${Date.now().toString(36)}` };
      lesson.exercise_history = [old.task, ...(lesson.exercise_history || [])].slice(0, 60);
      await save(); draw(); toast("Here is a different exercise on the same idea.");
    },
    run: async (el) => {
      const e = ex(el.dataset.id), code = $(`[data-code="${e.id}"]`).value, out = $(`[data-out="${e.id}"]`);
      let r;
      try { r = await withBusy(el, () => practice.run(code, e.tests, { onStatus: (t) => setHTML(out, html`<p class="faint small"><span class="spin"></span> ${t}</p>`) }), "Running…"); }
      catch (err) { setHTML(out, notice(err.message, "bad")); return; }
      const sum = practice.summary(r), outHtml = showOut(e.id, r);
      await setResult(e.id, { code, ok: sum.ok, tried: true, out: outHtml, last: r });
      if (sum.ok) { memory.add(`course:${skillId}`, { did: `passed "${e.title}"` }); review.schedule({ skill: skillId, lessonId, exId: e.id, title: e.title }); }
      draw();
      $(`[data-ex="${e.id}"]`)?.scrollIntoView({ block: "nearest" });
      if (sum.ok && course.practiceScore(lesson).passed === course.practiceScore(lesson).total) toast("Every exercise passed. Mark the lesson as done when you are ready.");
    },
    hint: (el) => toast(ex(el.dataset.id).hint),
    solution: (el) => { const e = ex(el.dataset.id); const ta = $(`[data-code="${e.id}"]`); if (confirm("Show a solution? Try once more first if you can.")) ta.value = e.solution; },
    explain: async (el) => {
      if (!needAI()) return;
      const e = ex(el.dataset.id), code = $(`[data-code="${e.id}"]`).value, last = lesson.results?.[e.id]?.last;
      const out = last ? [last.error, ...(last.tests || []).map((t) => `${t.ok ? "PASS" : "FAIL"} ${t.test} ${t.msg || ""}`)].filter(Boolean).join("\n") : "Not run yet.";
      const g = await withBusy(el, () => features.grade(s, e, code, out), "Looking…");
      setHTML($(`[data-out="${e.id}"]`), html`${raw(lesson.results?.[e.id]?.out || "")}<div class="why"><p>${g.feedback}</p>${g.next_step ? html`<p class="small"><strong>Try:</strong> ${g.next_step}</p>` : ""}</div>`);
    },
    pick: async (el) => {
      const e = ex(el.dataset.id), i = Number(el.dataset.i), okk = review.isRight(e, i);
      await setResult(e.id, { picked: i, ok: okk, tried: true }); draw();
      // right or wrong, a choice question comes back for spaced review (wrong: tomorrow, then further apart)
      await review.schedule({ skill: skillId, lessonId, exId: e.id, title: e.title || e.task, kind: "choice", q: { q: e.task, choices: e.choices, answer: e.answer, why: e.why || e.hint || "" } });
    },
    grade: async (el) => {
      if (!needAI()) return;
      const e = ex(el.dataset.id), answer = $(`[data-short="${e.id}"]`).value.trim();
      if (!answer) return toast("Write an answer first.", "bad");
      const g = await withBusy(el, () => features.grade(s, e, answer), "Checking…");
      await setResult(e.id, { answer, ok: !!g.correct, tried: true, feedback: `${g.feedback}${g.next_step ? ` Try: ${g.next_step}` : ""}` });
      draw();
    },
  });
}
export { put };
