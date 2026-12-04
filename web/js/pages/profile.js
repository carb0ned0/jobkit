// Master CV: you give hard facts; the AI writes the resume lines and summaries, and the fact check guards them.
import { $, $$, $main, S, html, raw, api, put, post, setMain, setHTML, on, toast, markDirty, markClean, withBusy, clone, highlight, num } from "../ui/dom.js";
import { card, badge, pageHead, notice, empty, tip, input, bindForm, listHandlers, moveButtons, versionsCard, segmented, getPath, setPath, printHtml } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as features from "../ai/features.js";
import { completeness, counts, LEVEL } from "../profile-check.js";

const STEPS = [["review", "Review"], ["you", "You"], ["experience", "Experience"], ["projects", "Projects"], ["skills", "Skills"], ["education", "Education"], ["answers", "Form answers"], ["generated", "Summaries"], ["advanced", "Advanced"]];
const CONF = [["ready", "Ready to use"], ["study-first", "Study first"], ["needs-input", "Facts missing"]];
const CONF_TIP = "Ready to use: you can explain it for two minutes without notes; resumes use it. Study first: true, but revise it before claiming it. Facts missing: something is still unknown; resumes skip it.";
const LEVELS = [["used", "By hand"], ["ai-built", "With AI agents"], ["course", "Course only"]];
// Segmented buttons that write a value into the data (data-act + data-path).
const segAct = (options, value, label, act, path) => html`<div class="seg" role="radiogroup" aria-label="${label}">${options.map(([v, t]) => html`<button type="button" role="radio" aria-checked="${String(!!(String(v) === String(value)))}" class="${String(v) === String(value) ? "on" : ""}" data-act="${act}" data-path="${path}" data-v="${v}">${t}</button>`)}</div>`;
const SUMMARY_KINDS = [["general", "Any engineering job"], ["ai", "AI engineering"], ["voice", "Voice AI"], ["robotics", "Robotics and embedded"]];

export async function viewProfile(step = "review") {
  if (step === "health" || step === "details") step = step === "health" ? "review" : "you";
  let d = await api("/profile");
  const D = clone(d.data) || {};
  let suggestions = {}; // line id -> {label, text, check}
  let generated = null;
  const redraw = () => {
    const items = completeness(D), c = counts(items);
    setMain(html`${pageHead("Master CV", "Your hard facts. The AI writes the resume lines and summaries from them, and nothing that is not here can reach a resume.", html`<span id="dirty" class="badge warn" ${S.dirty ? "" : raw("hidden")}>Unsaved</span><button data-act="review-pdf">Review as PDF</button>${step === "advanced" || step === "review" ? "" : html`<button class="primary" data-act="save">Save</button>`}`)}
      <div class="tabs" role="tablist">${STEPS.map(([id, label]) => { const n = items.filter((i) => i.step === id && i.level !== "optional").length; return html`<a role="tab" aria-selected="${String(!!(step === id))}" class="${step === id ? "on" : ""}" href="#/profile/${id}">${label}${n && id !== "review" ? html` <span class="badge warn">${n}</span>` : ""}</a>`; })}</div>
      ${body(step, D, d, items, c)}`);
    if (S.params.get("fix")) { highlight(S.params.get("fix")); S.params.delete("fix"); }
  };
  const body = (stepId, D2, d2, items, c) => {
    if (stepId === "review") return reviewStep(items, c);
    if (stepId === "you") return youStep(D2);
    if (stepId === "experience") return experienceStep(D2, suggestions);
    if (stepId === "projects") return projectsStep(D2);
    if (stepId === "skills") return skillsStep(D2);
    if (stepId === "education") return educationStep(D2);
    if (stepId === "answers") return answersStep(D2);
    if (stepId === "generated") return generatedStep(D2, generated);
    return html`${card("The whole file", html`<p class="faint">Your master CV as text (YAML). Saving checks it first. Use this only if you know the format.</p><textarea id="raw" class="code" spellcheck="false" aria-label="Master CV file">${d2.raw}</textarea><button class="primary mt" data-act="rawsave">Save the file</button>`)}${versionsCard(d2.versions)}`;
  };
  const save = async (quiet) => { d = await put("/profile", { data: D }); markClean(); if (!quiet) toast("Saved"); };
  redraw();
  bindForm(D, (el) => { if (el.dataset.path?.includes(".facts.") || el.dataset.path?.endsWith(".text")) { /* keep typing smooth: no redraw */ } });
  $main.onclick = null;
  on({
    ...listHandlers(D, redraw),
    save: () => save(false).then(redraw),
    rawsave: async () => { await put("/profile", { raw: $("#raw").value }); S.dirty = false; toast("Saved"); viewProfile("advanced"); },
    restore: async (el) => { if (!confirm("Replace your master CV with this earlier version? The current one is kept as a version too.")) return; await post("/profile/restore", { version: el.dataset.v }); toast("Restored"); viewProfile("review"); },
    "review-pdf": async () => { if (S.dirty) await save(true); const r = await post("/profile/review"); printHtml(r.html, "Master_CV_review"); },
    goto: (el) => { location.hash = `#/profile/${el.dataset.step}?fix=${encodeURIComponent(el.dataset.field || "")}`; },
    conf: (el) => { setPath(D, el.dataset.path, el.dataset.v); markDirty(); redraw(); },
    how: (el) => { setPath(D, el.dataset.path, el.dataset.v); markDirty(); redraw(); },
    level: (el) => { setPath(D, el.dataset.path, el.dataset.v); markDirty(); redraw(); },
    write: async (el) => {
      if (!needAI()) return;
      const [i, j] = el.dataset.ij.split("-").map(Number), e = D.experience[i], b = e.bullets[j];
      const f = b.facts || {};
      if (!f.did && !b.text) return toast("First write what you did, in your own words.", "bad");
      const r = await withBusy(el, () => features.writeLine(D, e.id, b), "Writing…");
      suggestions[b.id] = r; redraw(); highlight(`#line-${i}-${j}`);
    },
    usesug: (el) => {
      const [i, j] = el.dataset.ij.split("-").map(Number), b = D.experience[i].bullets[j], sg = suggestions[b.id];
      b.text = sg.text; if (sg.label && !b.label) b.label = sg.label;
      if (b.confidence === "needs-input") b.confidence = "ready";
      delete suggestions[b.id]; markDirty(); redraw(); toast("Line updated. Press Save to keep it.");
    },
    dropsug: (el) => { const [i, j] = el.dataset.ij.split("-").map(Number); delete suggestions[D.experience[i].bullets[j].id]; redraw(); },
    summaries: async (el) => {
      if (!needAI()) return;
      if (S.dirty) await save(true);
      generated = await withBusy(el, () => features.writeSummaries(D, SUMMARY_KINDS.map(([k]) => k)), "Writing…");
      redraw();
    },
    keepsum: (el) => { (D.summaries ||= {})[el.dataset.k] = generated[el.dataset.k].text; delete generated[el.dataset.k]; markDirty(); redraw(); toast("Kept. Press Save."); },
    keepall: () => { for (const [k, g] of Object.entries(generated || {})) if (g.ok) (D.summaries ||= {})[k] = g.text; generated = null; markDirty(); save(false).then(redraw); },
    delsum: (el) => { delete D.summaries[el.dataset.k]; markDirty(); redraw(); },
  });
  if (step === "advanced") $main.oninput = () => markDirty();
}

// ------------------------------------------------------------ steps
function reviewStep(items, c) {
  const groups = [["error", "Broken: fix these first"], ["needed", "Needed before resumes can use them"], ["optional", "Optional improvements"]];
  if (!items.length) return notice(html`<strong>Your master CV is complete.</strong> Resumes can use every part of it.`, "good", "check");
  return html`<div class="kpis stagger">
      <div class="kpi"><div class="v">${c.error}</div><div class="l">Broken</div><div class="s">must be fixed</div></div>
      <div class="kpi"><div class="v">${c.needed}</div><div class="l">Needed</div><div class="s">for resumes to use them</div></div>
      <div class="kpi"><div class="v">${c.optional}</div><div class="l">Optional</div><div class="s">would make resumes better</div></div></div>
    ${groups.filter(([lv]) => items.some((i) => i.level === lv)).map(([lv, title]) => card(title, html`<ul class="list">${items.filter((i) => i.level === lv).map((i) => html`<li class="spread"><span>${badge(LEVEL[lv][0], LEVEL[lv][1])} <strong>${i.where}</strong> — ${i.text}${i.why ? html`<br><span class="faint small">${i.why}</span>` : ""}</span><button class="small ${lv === "optional" ? "" : "primary"}" data-act="goto" data-step="${i.step}" data-field="${i.field}">Fix it</button></li>`)}</ul>`))}`;
}
function youStep(D) {
  const p = D.person || {};
  return html`${card("Your details", html`<div class="form-grid"><div>${input("Full name", "person.name", p.name)}</div><div>${input("Email", "person.email", p.email, { type: "email" })}</div><div>${input("Phone", "person.phone", p.phone, { help: "With country code, for example +91 …" })}</div><div>${input("City", "person.city", p.city, { help: "For example: Bengaluru, India. Leave empty to hide." })}</div></div>`)}
    ${card("Links", html`${(p.links || []).map((l, i) => html`<div class="form-grid"><div>${input("Name", `person.links.${i}.label`, l.label, { placeholder: "GitHub" })}</div><div>${input("Address", `person.links.${i}.url`, l.url, { type: "url", placeholder: "https://github.com/…" })}</div><div>${input("Shown as", `person.links.${i}.show`, l.show, { placeholder: "github.com/you" })}</div><div><label>&nbsp;</label>${moveButtons(`person.links.${i}`)}</div></div>`)}
      <button class="small mt" data-act="add" data-path="person.links" data-template="link">Add a link</button>`, "", "GitHub, portfolio, LinkedIn. Resumes show them under your name.")}`;
}
function lineCard(e, i, b, j, suggestions) {
  const f = b.facts || {}, sg = suggestions[b.id], path = `experience.${i}.bullets.${j}`;
  return html`<div class="res" id="line-${i}-${j}">
    <div class="spread"><strong>${b.label || "New line"}</strong><span class="row">${segAct(CONF, b.confidence || "ready", "How sure is this line", "conf", `${path}.confidence`)}${tip(CONF_TIP)}${moveButtons(path)}</span></div>
    <div class="form-grid"><div>${input("What you did, in your own words", `${path}.facts.did`, f.did, { placeholder: "Built a tool that removes background noise from call recordings" })}</div>
      <div>${input("Tools and technologies", `${path}.facts.tools`, f.tools, { placeholder: "Python, FFmpeg, WebRTC VAD" })}</div>
      <div>${input("Result or number (only if real)", `${path}.facts.result`, f.result, { placeholder: "cut review time by 30%", hint: "Leave empty if you do not know an exact number. Never guess." })}</div>
      <div><label>How it was built</label>${segAct([["hand", "By hand"], ["ai", "With AI coding agents"]], f.how || "hand", "How it was built", "how", `${path}.facts.how`)}</div></div>
    ${input("The resume line", `${path}.text`, b.text, { rows: 2, placeholder: "Press “Write it for me”, or write it yourself", help: "Every word must be backed by your facts. The fact check refuses new tools and numbers." })}
    <div class="row mt"><button class="small primary" data-act="write" data-ij="${i}-${j}">Write it for me</button></div>
    ${sg ? html`<div class="card tint mt"><p class="small faint">AI suggestion ${sg.label ? html`· label: <strong>${sg.label}</strong>` : ""}</p><p>${sg.text}</p>
      ${sg.check.ok ? html`<p class="small ok-line">✓ Passes the fact check.</p><div class="row"><button class="small primary" data-act="usesug" data-ij="${i}-${j}">Use this line</button><button class="small ghost" data-act="dropsug" data-ij="${i}-${j}">Discard</button></div>`
        : html`<p class="small">✗ Refused by the fact check: ${sg.check.problems.join(" · ")}</p><p class="faint small">Add the missing fact above (if it is true), or press “Write it for me” again.</p><button class="small ghost" data-act="dropsug" data-ij="${i}-${j}">Discard</button>`}</div>` : ""}
    <details class="mt"><summary class="faint small">More: label, interview prep, notes</summary><div class="form-grid">
      <div>${input("Short label", `${path}.label`, b.label, { placeholder: "Noise remover" })}</div>
      <div>${input("Be ready for (interview questions)", `${path}.prepare`, b.prepare)}</div>
      <div>${input("Missing fact (if any)", `${path}.question`, b.question)}</div>
      <div>${input("Tags", `${path}.tags`, b.tags, { dataType: "list", help: "Comma between each: built, audio, testing" })}</div></div></details>
  </div>`;
}
function experienceStep(D, suggestions) {
  return html`${notice(html`Give the <strong>facts</strong> of each thing you did. Press <strong>Write it for me</strong> and the AI turns them into a resume line; it is offered only if it passes the fact check.`)}
    ${(D.experience || []).map((e, i) => html`<section class="card" id="exp-${i}"><header class="card-h"><div><h2>${e.company || "New entry"}${e.title ? ` · ${e.title}` : ""}</h2><p>${e.dates || "dates not set"} · ${(e.bullets || []).length} lines</p></div>${moveButtons(`experience.${i}`, "Remove entry")}</header>
      <div class="form-grid"><div>${input("Company or lab", `experience.${i}.company`, e.company)}</div><div>${input("Your title", `experience.${i}.title`, e.title)}</div><div>${input("Place", `experience.${i}.location`, e.location)}</div><div>${input("Dates", `experience.${i}.dates`, e.dates, { placeholder: "Jan 2026 – present" })}</div></div>
      <h3>Lines</h3>${(e.bullets || []).map((b, j) => lineCard(e, i, b, j, suggestions))}
      <button class="small" data-act="add" data-path="experience.${i}.bullets" data-template="bullet">Add a line</button></section>`)}
    <button data-act="add" data-path="experience" data-template="experience">Add a job, internship or research role</button>`;
}
function projectsStep(D) {
  return html`${(D.projects || []).map((p, i) => card(p.name || "New project", html`
      <div class="form-grid"><div>${input("Name", `projects.${i}.name`, p.name)}</div><div>${input("In a few words", `projects.${i}.tagline`, p.tagline, { placeholder: "a Git clone in Python" })}</div><div>${input("Tech", `projects.${i}.tech`, p.tech)}</div>
        <div><label>How sure ${tip(CONF_TIP)}</label>${segAct(CONF, p.confidence || "ready", "How sure", "conf", `projects.${i}.confidence`)}</div></div>
      ${input("What you built and what it does (facts)", `projects.${i}.text`, p.text, { rows: 3 })}
      <h3>Links</h3>${(p.links || []).map((l, j) => html`<div class="form-grid"><div>${input("Name", `projects.${i}.links.${j}.label`, l.label)}</div><div>${input("Address", `projects.${i}.links.${j}.url`, l.url, { type: "url" })}</div><div><label>&nbsp;</label>${moveButtons(`projects.${i}.links.${j}`)}</div></div>`)}
      <button class="small" data-act="add" data-path="projects.${i}.links" data-template="link">Add a link</button>`, moveButtons(`projects.${i}`, "Remove")))}
    <button data-act="add" data-path="projects" data-template="project">Add a project</button>`;
}
function skillsStep(D) {
  const groups = [...new Set((D.skills || []).map((s) => s.group).filter(Boolean))];
  return card("Skills", html`<p class="faint">Say how you used each skill. Resumes list “Course only” skills only when a job asks for them.</p>
    <datalist id="skill-groups">${groups.map((g) => html`<option value="${g}">`)}</datalist>
    <div class="table-wrap"><table><thead><tr><th>Skill</th><th>Group</th><th>How you used it ${tip("By hand: you wrote it yourself in a project. With AI agents: in a tool you built by directing AI coding agents. Course only: learned, not used yet.")}</th><th>Other names ${tip("Lets job postings match the same skill, for example ‘JS’ for JavaScript.")}</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>
    ${(D.skills || []).map((s, i) => html`<tr><td><input data-path="skills.${i}.name" value="${s.name}" aria-label="Skill"></td><td><input data-path="skills.${i}.group" value="${s.group || ""}" list="skill-groups" aria-label="Group"></td>
      <td>${segAct(LEVELS, s.level || "used", "How you used it", "level", `skills.${i}.level`)}</td>
      <td><input data-path="skills.${i}.aliases" data-type="list" value="${(s.aliases || []).join(", ")}" aria-label="Other names"></td><td>${moveButtons(`skills.${i}`)}</td></tr>`)}</tbody></table></div>
    <button class="small mt" data-act="add" data-path="skills" data-template="skill">Add a skill</button>`, "", `${num((D.skills || []).length)} skills`);
}
function educationStep(D) {
  return html`${card("Education", html`${(D.education || []).map((e, i) => html`<div class="res"><div class="form-grid"><div>${input("School", `education.${i}.school`, e.school)}</div><div>${input("Degree", `education.${i}.degree`, e.degree)}</div><div>${input("Place", `education.${i}.location`, e.location)}</div><div>${input("Dates", `education.${i}.dates`, e.dates)}</div></div>${input("Courses", `education.${i}.courses`, e.courses, { rows: 2 })}${moveButtons(`education.${i}`)}</div>`)}<button class="small" data-act="add" data-path="education" data-template="education">Add education</button>`)}
    ${card("Publications", html`${(D.publications || []).map((p, i) => html`<div class="res"><div class="form-grid"><div>${input("Title", `publications.${i}.title`, p.title)}</div><div>${input("Where", `publications.${i}.venue`, p.venue)}</div><div>${input("Date", `publications.${i}.date`, p.date)}</div><div>${input("Link", `publications.${i}.link.url`, p.link?.url, { type: "url" })}</div></div>${moveButtons(`publications.${i}`)}</div>`)}<button class="small" data-act="add" data-path="publications" data-template="publication">Add a publication</button>`)}
    ${card("Certificates", html`${(D.certifications || []).map((c, i) => html`<div class="form-grid"><div>${input("Name", `certifications.${i}.name`, c.name)}</div><div>${input("From", `certifications.${i}.by`, c.by)}</div><div>${input("Proof link", `certifications.${i}.url`, c.url, { type: "url" })}</div><div><label>&nbsp;</label>${moveButtons(`certifications.${i}`)}</div></div>`)}<button class="small mt" data-act="add" data-path="certifications" data-template="certification">Add a certificate</button>`)}`;
}
function answersStep(D) {
  return card("Standard form answers", html`<p class="faint">Answers you type on many application forms. They appear with a Copy button next to every resume, and the AI uses them for form questions.</p>
    ${(D.answers || []).map((a, i) => html`<div class="res"><div class="spread"><strong>${a.question || "New answer"}</strong>${moveButtons(`answers.${i}`)}</div>${input("Question", `answers.${i}.question`, a.question, { placeholder: "Notice period" })}${input("Your answer", `answers.${i}.answer`, a.answer, { rows: 2, placeholder: "30 days" })}</div>`)}
    <button class="small" data-act="add" data-path="answers" data-template="answer">Add an answer</button>`);
}
function generatedStep(D, generated) {
  const sums = D.summaries || {};
  return html`${notice(html`Summaries are <strong>written by the AI from your facts</strong>, one per kind of job, and fact-checked. Each job's resume also gets its own summary when it is reworded. You do not need to write them.`)}
    ${card("Your summaries", html`<div class="row mb"><button class="primary" data-act="summaries">${Object.keys(sums).length ? "Write them again" : "Write my summaries"}</button>${generated ? html`<button data-act="keepall">Keep all that pass</button>` : ""}</div>
      ${generated ? html`<h3>New suggestions</h3>${Object.entries(generated).map(([k, g]) => html`<div class="res"><div class="spread"><strong>${(SUMMARY_KINDS.find((x) => x[0] === k) || [k, k])[1]}</strong>${g.ok ? badge("passes the fact check", "good") : badge("refused", "bad")}</div><p>${g.text}</p>${g.ok ? html`<button class="small primary" data-act="keepsum" data-k="${k}">Keep</button>` : html`<p class="small faint">${g.problem}</p>`}</div>`)}<hr>` : ""}
      ${Object.keys(sums).length ? html`<h3>In use</h3>${Object.entries(sums).map(([k, t]) => html`<div class="res"><div class="spread"><strong>${(SUMMARY_KINDS.find((x) => x[0] === k) || [k, k])[1]}</strong><button class="small ghost danger" data-act="delsum" data-k="${k}">Remove</button></div><p>${t}</p></div>`)}` : empty("No summaries yet", "Press “Write my summaries”. Fill in your experience first for the best result.")}`)}`;
}
