// Resume studio: choose and reword lines for one job, live fact check, preview, Save as PDF, AI help.
import * as state from "../state.js";
import { $, $$, $main, S, html, raw, esc, api, post, put, del, setMain, setHTML, on, toast, fail, markDirty, markClean, withBusy, clone, debounce, plural, ago, pct, num, shortDate, when, sleep, icon, highlight, listen } from "../ui/dom.js";
import { STATUS_TEXT, STATUS_TONE, TRUST, HEALTH, COST, NEED_TONE, NEED_TEXT, STAGE_NAMES, badge, statusBadge, bar, scoreBox, extLink, empty, ring, pips, tip, card, kpi, pageHead, notice, select, segmented, payText, openDrawer, closeDrawer, openModal, closeModal, startTask, measure, resumeFileName, printHtml, download, previewFrame, md } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as ai from "../ai/providers.js";
import * as features from "../ai/features.js";
import { fitLists } from "./jobs.js";
export async function viewStudio(n) {
  let d = await api(`/applications/${n}`);
  const M = d.master;
  const job = d.job;
  let T = d.tailored ? clone(d.tailored) : null;
  let check = d.check;
  let build = null;
  let notes = d.notes ?? "";
  let notesDirty = false;
  const bulletInfo = {};
  M.experience.forEach((e) => e.bullets.forEach((b) => (bulletInfo[b.id] = b)));
  const pid = (p) => (typeof p === "string" ? p : p?.id);
  const autoCheck = debounce(async () => { try { check = (await post(`/applications/${n}/check`, { tailored: T })).check; drawCheck(); } catch (error) { fail(error); } }, 700);
  const changed = () => { markDirty(); autoCheck(); };

  const fitCard = () => card(`Fit with this posting: ${d.fit.score ?? "–"}%`, html`<p class="faint">Read from the posting's ${d.fit.basis}. ✗ marks a gap: be honest about it if asked, and see your learning plan.</p>${fitLists(d.fit)}`);

  function frame() {
    setMain(html`<div class="page-h"><div><h1>Resume studio</h1><p><a href="#/jobs/${job.number}">#${job.number}</a> ${job.title} at <strong>${job.company}</strong> ${statusBadge(job.status)} <span id="dirty" class="badge warn" hidden>Unsaved</span></p></div>
      <div class="actions"><a class="btn" href="${job.url}" target="_blank" rel="noopener noreferrer">Open the posting ↗</a>
        ${T ? html`<button data-act="redraft">Start again from a draft</button><button data-act="ai-reword">Reword with AI</button><button data-act="save">Save</button><button class="primary" data-act="build">Build resume</button>` : ""}
        ${job.status !== "applied" && d.pdf ? html`<button data-act="applied">I applied</button>` : ""}</div></div>
      ${T ? html`<div class="split"><div id="editor"></div><div class="sticky"><div id="check"></div><div id="pdf"></div><div id="studio-side"></div></div></div>`
        : html`<div class="card"><h2>No resume for this job yet</h2><p>JobKit can make a first draft. It picks the lines from your master CV that fit this posting best, puts them in order and chooses skills and projects. It never adds anything that is not in your master CV.</p><button class="primary" data-act="draft">Make a first draft</button></div>${fitCard()}`}`);
    if (T) { drawEditor(); drawCheck(); drawPdf(); drawSide(); }
  }

  function drawEditor() {
    T.experience ||= []; T.projects ||= []; T.skills ||= []; T.certifications ||= []; T.publications ||= []; T.education ||= {}; T.job ||= {};
    T.sections ||= [...M.sections];
    const used = new Map(T.experience.map((e) => [e.id, e]));
    const experience = M.experience.map((e) => {
      const picks = used.get(e.id)?.bullets || [];
      const ids = picks.map(pid);
      const order = [...ids, ...e.bullets.map((b) => b.id).filter((id) => !ids.includes(id))];
      return html`<div class="card"><div class="card-h"><h2>${e.company}: ${e.title}</h2><span class="faint">${e.dates}</span></div>
        ${order.map((id) => {
          const b = bulletInfo[id];
          if (!b) return "";
          const index = ids.indexOf(id);
          const chosen = index >= 0;
          const pick = chosen ? picks[index] : null;
          const blocked = b.confidence && b.confidence !== "ready";
          const shown = typeof pick === "object" && pick?.text ? pick.text : b.text;
          return html`<div class="studio-line ${chosen ? "" : "off"}">
            <input type="checkbox" aria-label="Use this line" data-act="bullet" data-entry="${e.id}" data-id="${id}" ${chosen ? raw("checked") : ""} ${blocked ? raw("disabled") : ""}>
            <div><div class="txt"><strong>${b.label || id}:</strong> ${shown}</div>
              ${blocked ? html`<div class="faint">${badge(b.confidence, b.confidence === "needs-input" ? "bad" : "warn")} ${b.question || "Study it, then mark it ready in your master CV."}</div>` : ""}
              ${chosen && S.reword[id] ? html`<textarea data-reword="${id}" data-entry="${e.id}" placeholder="${b.text}">${typeof pick === "object" ? pick.text || "" : ""}</textarea>
                <div class="help">Say the same fact in the posting's words. New tools, numbers or duties are refused by the fact check. Leave empty to use the original line.</div>` : ""}</div>
            <div class="row nowrap">${chosen ? html`<button class="ghost small" data-act="bmove" data-dir="-1" data-entry="${e.id}" data-id="${id}" aria-label="Move up">↑</button><button class="ghost small" data-act="bmove" data-dir="1" data-entry="${e.id}" data-id="${id}" aria-label="Move down">↓</button><button class="ghost small" data-act="reword" data-id="${id}">${S.reword[id] ? "Done" : "Reword"}</button>` : ""}</div></div>`;
        })}</div>`;
    });
    const projectIds = T.projects.map(pid);
    const projectOrder = [...projectIds, ...M.projects.map((p) => p.id).filter((id) => !projectIds.includes(id))];
    const skillGroups = new Map(T.skills.map((g) => [g.group, g]));
    const groupOrder = [...T.skills.map((g) => g.group), ...M.skills.map((g) => g.group).filter((g) => !skillGroups.has(g))];
    const sectionOrder = [...T.sections, ...M.sections.filter((s) => !T.sections.includes(s))];
    setHTML($("#editor"), html`
      ${card("Summary", html`<textarea id="summary" rows="4" aria-label="Summary">${T.summary || ""}</textarea>
        ${Object.keys(M.summaries || {}).length ? html`<div class="row mt"><span class="faint">Use a ready summary:</span>${Object.keys(M.summaries).map((k) => html`<button class="small" data-act="preset" data-k="${k}">${k}</button>`)}</div>` : ""}
        <label for="keywords">Job keywords <span class="faint">(comma between each; used only to check coverage)</span></label><input id="keywords" value="${(T.job.keywords || []).join(", ")}">`)}
      ${experience}
      ${card("Projects", html`${projectOrder.map((id) => {
        const p = M.projects.find((x) => x.id === id);
        if (!p) return "";
        const chosen = projectIds.includes(id);
        const blocked = p.confidence && p.confidence !== "ready";
        return html`<div class="studio-line ${chosen ? "" : "off"}"><input type="checkbox" aria-label="Use this project" data-act="project" data-id="${id}" ${chosen ? raw("checked") : ""} ${blocked ? raw("disabled") : ""}>
          <div class="txt"><strong>${p.name}</strong>, ${p.tagline || ""}<div class="faint">${p.text}</div></div>
          <div class="row nowrap">${chosen ? html`<button class="ghost small" data-act="pmove" data-dir="-1" data-id="${id}" aria-label="Move up">↑</button><button class="ghost small" data-act="pmove" data-dir="1" data-id="${id}" aria-label="Move down">↓</button>` : ""}</div></div>`;
      })}`)}
      ${card("Skills", html`<p class="faint">Click a skill to add or remove it. "(ai-built)" and "(course)" mark skills you have not yet used by hand; list them only when the job asks.</p>
        ${groupOrder.map((name) => {
          const group = M.skills.find((g) => g.group === name);
          if (!group) return "";
          const chosen = skillGroups.get(name)?.items || [];
          return html`<div class="mb"><div class="spread"><strong>${name}</strong>${skillGroups.has(name) ? html`<span class="row nowrap"><button class="ghost small" data-act="gmove" data-dir="-1" data-g="${name}" aria-label="Move group up">↑</button><button class="ghost small" data-act="gmove" data-dir="1" data-g="${name}" aria-label="Move group down">↓</button></span>` : ""}</div>
            <div class="chips">${group.items.map((it) => html`<button class="chip ${chosen.includes(it.name) ? "on" : ""}" data-act="skill" data-g="${name}" data-s="${it.name}">${it.name}${it.level !== "used" ? html` <span class="faint">(${it.level})</span>` : ""}</button>`)}</div></div>`;
        })}`)}
      ${card("Sections and extras", html`
        <p class="faint">Tick the sections to show, in order.</p>
        ${sectionOrder.map((s) => html`<div class="spread"><label class="check"><input type="checkbox" data-act="section" data-s="${s}" ${T.sections.includes(s) ? raw("checked") : ""}> ${s}</label>${T.sections.includes(s) ? html`<span class="row nowrap"><button class="ghost small" data-act="smove" data-dir="-1" data-s="${s}" aria-label="Move up">↑</button><button class="ghost small" data-act="smove" data-dir="1" data-s="${s}" aria-label="Move down">↓</button></span>` : ""}</div>`)}
        <label class="check"><input type="checkbox" data-act="courses" ${T.education.show_courses ? raw("checked") : ""}> Show university courses</label>
        <h3>Certificates</h3>${M.certifications.map((c) => html`<label class="check"><input type="checkbox" data-act="cert" data-id="${c.id}" ${T.certifications.includes(c.id) ? raw("checked") : ""}> ${c.name} <span class="faint">(${c.by})</span></label>`)}
        ${M.publications.length ? html`<h3>Publications</h3>${M.publications.map((p) => html`<label class="check"><input type="checkbox" data-act="pub" data-id="${p.id}" ${T.publications.includes(p.id) ? raw("checked") : ""}> ${p.title}</label>`)}` : ""}`)}`);
  }

  function drawCheck() {
    const c = check || {};
    const total = (c.present || []).length + (c.missing || []).length;
    setHTML($("#check"), html`
      ${card("Fact check", c.ok === undefined ? html`<p class="faint">Not checked yet.</p>` : c.ok ? html`<p class="ok-line">Every line comes from your master CV.</p>`
        : html`<ul class="bullets problems">${c.problems.map((p) => html`<li>${p}</li>`)}</ul><p class="faint">Fix these before building: remove the line, or reword it without new claims.</p>`)}
      ${c.ok && total ? card("Job keywords", html`<p>${(c.present || []).length} of ${total} keywords appear in the resume.</p>${c.missing?.length ? html`<p class="faint">Not in it: ${c.missing.join(", ")}. Add one only if it is true and in your master CV.</p>` : ""}`) : ""}
      ${Object.keys(c.new_words || {}).length ? card("New words to check", html`<p class="faint">These words are not in your master CV. They are fine if they only reword a fact; remove them if they add a claim.</p><ul class="bullets">${Object.entries(c.new_words).map(([where, words]) => html`<li><strong>${where}:</strong> ${words.join(", ")}</li>`)}</ul>`) : ""}
      ${c.reminders?.length ? card("Reminders", html`<ul class="bullets">${c.reminders.map((r) => html`<li>${r}</li>`)}</ul>`) : ""}
      ${build ? card("Last build", build.ok ? html`<p class="ok-line">Built: ${build.pages} page, ${build.fill ? `${Math.round(build.fill * 100)}% of the page used, ` : ""}text size ${build.size_pt} pt.</p>${build.fill && build.fill < 0.88 ? html`<p class="faint">There is space left at the bottom. Add a line that fits this job.</p>` : ""}`
        : html`<ul class="bullets problems">${(build.problems || []).map((p) => html`<li>${p}</li>`)}</ul>`) : ""}`);
  }

  function drawPdf() {
    setHTML($("#pdf"), d.html ? card("Your resume", html`${previewFrame(d.html)}<div class="row mt"><button class="primary" data-act="print">Save as PDF</button><button data-act="dlhtml">Download as HTML</button><button data-act="copytext">Copy as plain text</button></div><p class="faint">“Save as PDF” opens the print window: choose “Save as PDF” as the printer. Built ${when(d.built)}.</p>`) : "");
  }

  const EXTRA = [["cover", "Cover note"], ["why", "Why this company"], ["recruiter", "Message to a recruiter"], ["prep", "Interview prep"], ["answers", "Form answers"]];
  function aiCard() {
    const ex = d.extras || {};
    return card("AI help for this job", html`<p class="faint">${ai.ready() ? "Written from your facts and this posting. Read and change it before you use it." : raw('Set up an AI model on the <a href="#/ai">AI model</a> page (copy-and-paste needs no key).')}</p>
      <div class="row">${EXTRA.map(([k, t]) => html`<button class="small" data-act="ai-extra" data-k="${k}">${ex[k] ? "Redo: " : ""}${t}</button>`)}</div>
      ${EXTRA.filter(([k]) => ex[k]).map(([k, t]) => html`<details class="mt" open><summary><strong>${t}</strong></summary><div class="ai-out">${ex[k]}</div><div class="row mt"><button class="ghost small" data-act="ai-copy" data-k="${k}">Copy</button></div></details>`)}`);
  }
  function drawSide() {
    setHTML($("#studio-side"), html`${fitCard()}${aiCard()}
      ${card("Notes for this application", html`<textarea id="notes" rows="12" aria-label="Notes">${notes}</textarea><div class="row mt"><button data-act="notes-draft">Draft notes</button><button data-act="notes-save">Save notes</button></div><p class="faint">Fit, gaps, likely interview questions and form answers, drafted from facts only.</p>`)}
      ${d.answers.length ? card("Your standard form answers", html`<ul class="list">${d.answers.map((a, i) => html`<li><strong>${a.question}</strong><br>${a.answer} <button class="ghost small" data-act="copy" data-i="${i}">Copy</button></li>`)}</ul>`) : card("Your standard form answers", html`<p class="faint">Save answers you type again and again (notice period, links, relocation) on the <a href="#/profile/answers">Master CV page</a>.</p>`)}`);
  }

  const entryOf = (id) => {
    let entry = T.experience.find((x) => x.id === id);
    if (!entry) {
      entry = { id, bullets: [] };
      T.experience.push(entry);
      const order = M.experience.map((x) => x.id);
      T.experience.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }
    return entry;
  };
  const move = (list, index, dir) => { const j = index + dir; if (index < 0 || j < 0 || j >= list.length) return; [list[index], list[j]] = [list[j], list[index]]; };
  const toggle = (list, value, match = (x) => x === value) => { const i = list.findIndex(match); if (i >= 0) list.splice(i, 1); else list.push(value); };
  async function save(quiet = false) {
    const r = await put(`/applications/${n}`, { tailored: T });
    check = r.check;
    if (notesDirty) { await put(`/applications/${n}/notes`, { text: notes }); notesDirty = false; }
    markClean();
    drawCheck();
    if (!quiet) toast("Saved");
  }

  frame();
  $main.oninput = (e) => {
    const t = e.target;
    if (t.dataset.reword) {
      const entry = entryOf(t.dataset.entry);
      const i = entry.bullets.map(pid).indexOf(t.dataset.reword);
      if (i >= 0) entry.bullets[i] = t.value.trim() ? { id: t.dataset.reword, text: t.value } : t.dataset.reword;
      changed();
    } else if (t.id === "summary") { T.summary = t.value; changed(); } else if (t.id === "keywords") { T.job.keywords = t.value.split(",").map((s) => s.trim()).filter(Boolean); changed(); } else if (t.id === "notes") { notes = t.value; notesDirty = true; markDirty(); }
  };
  on({
    draft: async () => { const r = await post(`/applications/${n}/draft`); T = r.tailored; check = r.check; d = await api(`/applications/${n}`); markClean(); frame(); toast("First draft made. Read it, change what you like, then build the PDF."); },
    redraft: async () => { if (!confirm("Replace this resume plan with a fresh draft? Your current plan is kept as an earlier version.")) return; const r = await post(`/applications/${n}/draft`); T = r.tailored; check = r.check; markClean(); frame(); },
    save: () => save(),
    build: async () => {
      await save(true);
      await startTask(post(`/applications/${n}/build`, { tailored: T, trim: true }), async (task) => {
        build = task.result || { ok: false, problems: [task.error] };
        d = await api(`/applications/${n}`);
        T = clone(d.tailored);
        check = d.check;
        markClean();
        frame();
      });
    },
    applied: async () => { await post(`/jobs/${n}/status`, { status: "applied" }); toast("Marked as applied. Good luck!"); d = await api(`/applications/${n}`); job.status = "applied"; frame(); },
    bullet: (el) => { const entry = entryOf(el.dataset.entry); toggle(entry.bullets, el.dataset.id, (x) => pid(x) === el.dataset.id); T.experience = T.experience.filter((x) => x.bullets.length); changed(); drawEditor(); },
    bmove: (el) => { const entry = entryOf(el.dataset.entry); move(entry.bullets, entry.bullets.map(pid).indexOf(el.dataset.id), Number(el.dataset.dir)); changed(); drawEditor(); },
    reword: (el) => { S.reword[el.dataset.id] = !S.reword[el.dataset.id]; drawEditor(); },
    project: (el) => { toggle(T.projects, el.dataset.id, (x) => pid(x) === el.dataset.id); changed(); drawEditor(); },
    pmove: (el) => { move(T.projects, T.projects.map(pid).indexOf(el.dataset.id), Number(el.dataset.dir)); changed(); drawEditor(); },
    skill: (el) => {
      let group = T.skills.find((g) => g.group === el.dataset.g);
      if (!group) { group = { group: el.dataset.g, items: [] }; T.skills.push(group); }
      toggle(group.items, el.dataset.s);
      T.skills = T.skills.filter((g) => g.items.length);
      changed(); drawEditor();
    },
    gmove: (el) => { move(T.skills, T.skills.findIndex((g) => g.group === el.dataset.g), Number(el.dataset.dir)); changed(); drawEditor(); },
    section: (el) => { toggle(T.sections, el.dataset.s); changed(); drawEditor(); },
    smove: (el) => { move(T.sections, T.sections.indexOf(el.dataset.s), Number(el.dataset.dir)); changed(); drawEditor(); },
    courses: (el) => { T.education.show_courses = el.checked; changed(); },
    cert: (el) => { toggle(T.certifications, el.dataset.id); changed(); },
    pub: (el) => { toggle(T.publications, el.dataset.id); changed(); },
    preset: (el) => { T.summary = M.summaries[el.dataset.k]; changed(); drawEditor(); },
    "notes-draft": async () => { if (notes.trim() && !confirm("Replace the notes in the box with a fresh draft?")) return; notes = (await post(`/applications/${n}/notes/draft`)).notes; notesDirty = true; markDirty(); $("#notes").value = notes; },
    "notes-save": async () => { await put(`/applications/${n}/notes`, { text: $("#notes").value }); notes = $("#notes").value; notesDirty = false; toast("Notes saved"); if (!S.dirty) markClean(); },
    print: () => printHtml(d.html, resumeFileName(job)),
    dlhtml: () => download(`${resumeFileName(job)}.html`, d.html, "text/html"),
    copytext: async () => { await navigator.clipboard.writeText(state.apps()[n]?.text || ""); toast("Copied as plain text"); },
    "ai-reword": async (el) => {
      if (!needAI()) return;
      await save(true);
      const { tailored, report } = await withBusy(el, () => features.reword(job, state.profile(), T));
      T = tailored;
      await save(true);
      frame();
      toast(`${report.kept.length} lines reworded${report.reverted.length ? `, ${report.reverted.length} put back (they failed the fact check)` : ""}${report.summary === "kept" ? ", summary rewritten" : ""}. Read them, then build.`);
    },
    "ai-extra": async (el) => {
      if (!needAI()) return;
      const k = el.dataset.k;
      let extra = "";
      if (k === "answers") { extra = prompt("Paste the form questions, one per line:") || ""; if (!extra.trim()) return; }
      const text = await withBusy(el, () => (k === "prep" ? features.interviewPrep(job, state.profile(), T, d.fit) : features.writing(k, job, state.profile(), T, extra)));
      await put(`/applications/${n}/extras`, { kind: k, text });
      d.extras = { ...(d.extras || {}), [k]: text };
      drawSide();
    },
    "ai-copy": async (el) => { await navigator.clipboard.writeText(d.extras[el.dataset.k]); toast("Copied"); },
    copy: async (el) => { await navigator.clipboard.writeText(d.answers[Number(el.dataset.i)].answer); toast("Copied"); },
  });
}

