// Skill test (placement): answer 10 questions from easy to hard; your level becomes the highest stage you pass.
// Spaced review: practice that is due today, so what you learned stays in memory.
import * as state from "../state.js";
import { $, html, raw, api, setMain, setHTML, on, toast, withBusy, esc, when, icon, listen } from "../ui/dom.js";
import { STAGE_NAMES, badge, empty, pips, ring, card, pageHead, notice, iconTitle } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as skilltest from "../learn/skilltest.js";
import * as course from "../learn/course.js";
import * as review from "../learn/review.js";
import * as practice from "../learn/practice.js";
import * as make from "../learn/lesson-make.js";
import * as builder from "../learn/builder.js";
import { CATALOG } from "../core/market.js";

const running = {}; // skill -> {questions, results, answers}

export async function viewTest(id) {
  const d = await api(`/learn/skills/${id}`);
  const s = { ...d.skill, id }, lang = course.practiceLang(id);
  const hist = state.learning().tests?.[id] || [];
  const t = running[id];
  const stored = () => course.get(id)?.placement?.questions || [];
  // A new set of questions; with a course it is saved there, so the next test starts at once (and offline).
  const freshSet = async () => {
    const c = course.get(id), o = builder.optionsFor(c);
    const qs = await make.keepPassing(await skilltest.make(s, lang, { code: o.code, style: builder.styleOf(o) }));
    if (c && qs.length >= 4) { c.placement = { questions: qs, at: new Date().toISOString() }; await course.save(id, c); }
    return qs;
  };
  const begin = (questions) => { running[id] = { questions: questions.map((q) => ({ ...q })), results: {}, answers: {} }; draw(); window.scrollTo(0, 0); };
  const draw = () => {
    const cur = running[id];
    if (!cur) {
      setMain(html`${pageHead(`Skill test: ${s.name}`, "About 10 questions, from easy to hard. Your level becomes the highest stage where you get at least 7 in 10 right.", "", ["#/learn/skill/" + id, s.name])}
        <div class="grid-2"><section class="card accent"><h2>${icon("test")} Find your level</h2><p class="muted mt">${lang === "text" ? "Multiple-choice and short questions, checked by the AI." : "Multiple-choice questions and a few code questions that run right here."} It takes about 15 minutes.${stored().length ? ` ${stored().length} questions are saved with your course: the test starts at once.` : ""}</p><div class="row"><button class="primary" data-act="${stored().length ? "startsaved" : "start"}">Start the test</button>${stored().length ? html`<button class="ghost small" data-act="newset">New questions</button>` : ""}</div></section>
        ${card("Your results", hist.length ? html`<ul class="list">${hist.map((h) => html`<li class="spread"><span>${pips(h.level, 5)} ${STAGE_NAMES[h.level]}</span><span class="faint small">${h.score}% · ${when(h.at)}</span></li>`)}</ul>` : empty("No test yet", "Your level now comes from your master CV."))}</div>`);
      return;
    }
    const done = cur.questions.filter((q) => cur.results[q.id]).length;
    setMain(html`${pageHead(`Skill test: ${s.name}`, `${done} of ${cur.questions.length} answered`, html`<button data-act="finish" class="primary" ${done ? "" : raw("disabled")}>Finish and see my level</button><button class="ghost" data-act="quit">Stop</button>`, ["#/learn/skill/" + id, s.name])}
      ${cur.questions.map((q, i) => { const r = cur.results[q.id]; return html`<section class="card" id="${q.id}"><div class="spread"><strong>${i + 1}. ${q.q}</strong>${r ? badge(r.ok ? "✓ right" : "✗ not quite", r.ok ? "good" : "warn") : badge(`stage ${q.level}`)}</div>
        ${q.kind === "choice" ? html`<div class="quiz-q">${q.choices.map((ch, ci) => html`<label class="check ${r && cur.answers[q.id] === ch ? (r.ok ? "right" : "wrong") : ""}"><input type="radio" name="${q.id}" value="${ch}" ${cur.answers[q.id] === ch ? raw("checked") : ""} ${r ? raw("disabled") : ""}> ${ch}</label>`)}</div>`
          : q.kind === "code" ? html`<textarea class="editor mt" data-code="${q.id}" spellcheck="false" ${r ? raw("readonly") : ""} aria-label="Your code">${cur.answers[q.id] ?? q.starter}</textarea>`
          : html`<textarea class="mt" rows="3" data-short="${q.id}" ${r ? raw("readonly") : ""} aria-label="Your answer">${cur.answers[q.id] || ""}</textarea>`}
        ${r?.feedback ? html`<p class="small faint mt">${r.feedback}</p>` : ""}
        ${r ? "" : html`<div class="row mt"><button class="small" data-act="check" data-q="${q.id}">Check</button><button class="small ghost" data-act="skip" data-q="${q.id}">I don't know</button></div>`}</section>`; })}`);
  };
  draw();
  listen("keydown", (e) => { if (e.target.matches?.(".editor") && e.key === "Tab") { e.preventDefault(); e.target.setRangeText("    ", e.target.selectionStart, e.target.selectionEnd, "end"); } });
  const handlers = {
    startsaved: (el) => handlers.start(el), // a saved set needs no AI for choice and code questions
    start: async (el) => {
      const saved = stored();
      if (saved.length) { if (saved.some((q) => q.kind === "short") && !needAI()) return; return begin(saved); } // choice and code questions are checked here, without AI
      if (!needAI()) return;
      const questions = await withBusy(el, freshSet, "Writing the test…");
      if (!questions.length) return toast("No questions came back. Try again.", "bad");
      begin(questions);
    },
    newset: async (el) => {
      if (!needAI()) return;
      const questions = await withBusy(el, freshSet, "Writing new questions…");
      if (!questions.length) return toast("No questions came back. Try again.", "bad");
      begin(questions);
    },
    check: async (el) => {
      const cur = running[id], q = cur.questions.find((x) => x.id === el.dataset.q);
      const a = q.kind === "choice" ? $(`[name="${q.id}"]:checked`)?.value : q.kind === "code" ? $(`[data-code="${q.id}"]`).value : $(`[data-short="${q.id}"]`).value;
      if (!a) return toast("Answer first, or press “I don't know”.", "bad");
      cur.answers[q.id] = a;
      cur.results[q.id] = await withBusy(el, () => skilltest.check(s, q, a), q.kind === "code" ? "Running…" : "Checking…");
      draw(); document.getElementById(q.id)?.scrollIntoView({ block: "nearest" });
    },
    skip: (el) => { running[id].results[el.dataset.q] = { ok: false, feedback: "Skipped." }; draw(); },
    finish: async () => { const cur = running[id]; const r = await skilltest.saveResult(id, cur.questions, cur.results); delete running[id]; toast(`Your level: ${STAGE_NAMES[r.level]} (${r.score}% right).`); viewTest(id); },
    quit: () => { if (confirm("Stop this test? Your answers are not saved.")) { delete running[id]; draw(); } },
  };
  on(handlers);
}

export async function viewReview() {
  const items = review.due(), all = Object.values(review.all());
  const find = (it) => { const c = course.get(it.skill); const f = c && course.find(c, it.lessonId); return f && (f.lesson.exercises || []).find((e) => e.id === it.exId) && { lesson: f.lesson, ex: f.lesson.exercises.find((e) => e.id === it.exId) }; };
  // A quiz or choice question in the review deck: pick, then see the right answer and why.
  const shown = {};
  const qCard = (it) => {
    const r = shown[it.id], q = it.q;
    return html`<section class="card" data-rv="${it.id}"><div class="spread"><strong>${it.kind === "quiz" ? "Quiz question" : "Question"}</strong><span class="faint small">${it.skill} · next gap ${review.GAPS[Math.min(review.GAPS.length - 1, it.step + 1)]} days</span></div>
      <fieldset class="quiz-q" aria-label="${q.q}"><p>${q.q}</p>${q.choices.map((ch, i) => html`<label class="check ${r ? (review.isRight(q, i) ? "right" : r.picked === i ? "wrong" : "") : ""}"><input type="radio" name="rq-${it.id}" data-act="rpick" data-id="${it.id}" data-i="${i}" ${r ? raw("disabled") : ""} ${r?.picked === i ? raw("checked") : ""}> <span>${ch}</span></label>`)}</fieldset>
      ${r ? html`<p class="${r.ok ? "ok-line" : "warn-text"} mt-sm">${r.ok ? "Right. It comes back later." : "Not this time. It comes back tomorrow."}</p>${q.why ? html`<p class="faint small">${q.why}</p>` : ""}` : ""}</section>`;
  };
  const draw = () => {
    const dueNow = review.due(), dueIds = new Set(dueNow.map((x) => x.id));
    const list = [...dueNow, ...Object.keys(shown).filter((id) => !dueIds.has(id)).map((id) => review.all()[id]).filter(Boolean)]; // answered ones stay until you leave
    const tests = Object.fromEntries(Object.entries(state.learning().tests || {}).map(([k, v]) => [k, v[0]]).filter(([, v]) => v)), courses = course.all();
    const skillIds = [...new Set([...Object.keys(courses), ...Object.keys(tests)])];
    const testsCard = card(iconTitle("test", "Your tests", "learn"), skillIds.length ? html`<ul class="list">${skillIds.map((sid) => { const c = courses[sid], t = tests[sid], units = c ? c.units.filter((u) => u.unit_test?.passed).length : 0; return html`<li class="spread"><span><strong>${CATALOG.skills.find((x) => x.id === sid)?.name || sid}</strong> <span class="faint small">${t ? `placement: level ${t.level}` : "no placement test yet"}${c ? ` · unit tests passed: ${units} of ${c.units.length}` : ""}</span></span><span class="row nowrap"><a class="btn small" href="#/learn/test/${sid}">Placement test</a>${c ? html`<a class="btn small ghost" href="#/learn/course/${sid}?tab=tests">Unit tests</a>` : ""}</span></li>`; })}</ul>` : empty("No tests yet", "Open a course and take its placement test."));
    setMain(html`${pageHead("Tests and review", "Placement and unit tests show your level. Practice you passed comes back after 1, 3, 7, 14 and 30 days: solving it again from memory is what makes learning last.")}
      ${testsCard}
      <div class="kpis">${[["Due today", dueNow.length], ["In your review deck", all.length], ["Long-term (14+ days)", all.filter((x) => x.step >= 3).length]].map(([l, v]) => html`<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`)}</div>
      ${list.length ? list.map((it) => { if (it.q) return qCard(it); const f = find(it); return f ? html`<section class="card" data-rv="${it.id}"><div class="spread"><strong>${f.ex.title}</strong><span class="faint small">${it.skill} · next gap ${review.GAPS[Math.min(review.GAPS.length - 1, it.step + 1)]} days</span></div><p>${f.ex.task}</p>
          <textarea class="editor" data-rcode="${esc(it.id)}" spellcheck="false" aria-label="Your code">${f.ex.starter}</textarea>
          <div class="row mt"><button class="small primary" data-act="rrun" data-id="${it.id}">▶ Run the checks</button><button class="small ghost" data-act="rforgot" data-id="${it.id}">I forgot this</button></div><div data-rout="${esc(it.id)}"></div></section>` : ""; }) : empty("Nothing due today", "Pass exercises in your lessons and they will come back here at the right time.", html`<a class="btn" href="#/learn">Back to learning</a>`)}`);
  };
  draw();
  listen("keydown", (e) => { if (e.target.matches?.(".editor") && e.key === "Tab") { e.preventDefault(); e.target.setRangeText("    ", e.target.selectionStart, e.target.selectionEnd, "end"); } });
  on({
    rrun: async (el) => {
      const it = review.all()[el.dataset.id], f = find(it), code = document.querySelector(`[data-rcode="${CSS.escape(it.id)}"]`).value;
      const r = await withBusy(el, () => practice.run(code, f.ex.tests), "Running…"), sum = practice.summary(r);
      setHTML(document.querySelector(`[data-rout="${CSS.escape(it.id)}"]`), html`<div class="run-out">${sum.text}${r.error ? `\n${r.error}` : ""}</div>`);
      if (sum.ok) { await review.answer(it.id, true); toast("Remembered. It comes back later."); setTimeout(draw, 900); }
    },
    rpick: async (el) => {
      const it = review.all()[el.dataset.id], i = Number(el.dataset.i), ok = review.isRight(it.q, i);
      shown[it.id] = { picked: i, ok };
      await review.answer(it.id, ok);
      draw();
    },
    rforgot: async (el) => { await review.answer(el.dataset.id, false); toast("It will come back tomorrow."); draw(); },
  });
}
export { ring, notice, iconTitle };
