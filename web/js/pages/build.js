// The course builder page: build a whole course, or several courses, in one go. Choose what to build (a preset
// or single parts), set the options, see the estimate, then follow the progress. The build keeps going while
// you use the rest of the app; this page only shows it (learn/builder.js does the work).
//   #/learn/build/<skill>          one course
//   #/learn/build?skills=a,b       several courses (the list is preselected)
import { $, $$, S, html, raw, api, setMain, setHTML, on, toast, icon, listen } from "../ui/dom.js";
import { badge, bar, pageHead } from "../ui/components.js";
import { needAI, confirmCost, preflight, openStatus } from "../ui/ai-ui.js";
import * as why from "../learn/build-status.js";
import * as ai from "../ai/providers.js";
import * as course from "../learn/course.js";
import * as intake from "../learn/intake.js";
import * as builder from "../learn/builder.js";
import { askIntake } from "./skills.js";
import { flowStrip } from "./plan.js";

const STATE = { waiting: ["waiting", ""], running: ["building", "info"], built: ["built", "good"], "partly built": ["partly built", "warn"], stopped: ["stopped", "warn"], skipped: ["skipped", ""], "not started": ["not started", ""] };
const PART_COUNT = { lessons: "lessons", exercises: "lessons", projects: "units", prechecks: "units", unit_tests: "units" };

export async function viewBuild(oneId = null) {
  const token = (S.buildPage = (S.buildPage || 0) + 1); // a newer visit to this page replaces this one
  const many = !oneId;
  const cache = new Map(); // skill id → skill page data
  const dataFor = async (id) => { if (!cache.has(id)) cache.set(id, await api(`/learn/skills/${id}`)); return cache.get(id); };
  let list = [];
  if (many) {
    const d = await api("/learn/skills");
    const rank = (s) => (s.need === "required" ? 0 : s.need ? 1 : course.get(s.id) ? 2 : 3);
    list = d.skills.map((s) => ({ id: s.id, name: s.name, need: s.need, demand: s.demand || 0, level: s.level })).sort((a, b) => rank(a) - rank(b) || b.demand - a.demand || a.name.localeCompare(b.name));
  } else {
    const d = await dataFor(oneId);
    list = [{ id: oneId, name: d.skill.name, need: null, level: d.level }];
  }
  const nameOf = (id) => list.find((s) => s.id === id)?.name || id;
  const last = builder.lastChoice();
  const asked = (S.params?.get("skills") || "").split(",").map((x) => x.trim()).filter((x) => list.some((s) => s.id === x));
  const selected = new Set(many ? (asked.length ? asked : list.filter((s) => s.need === "required" && !builder.complete(course.get(s.id))).slice(0, 4).map((s) => s.id)) : [oneId]);
  // "Rebuild this course" on the course page opens this page with ?redo=outline
  let opts = builder.normalizeOptions(builder.withLocalDefault({ ...(last.opts || {}), redo: false, redoOutline: !many && !!course.get(oneId) && S.params?.get("redo") === "outline" }));
  let parts = new Set(builder.normalizeParts(last.parts?.length ? last.parts : builder.PART_IDS));
  let preset = builder.presetOf([...parts]);
  const one = !many ? course.get(oneId) : null;

  // ---------------------------------------------------------------- pieces
  const courseLine = (id) => {
    const c = course.get(id);
    if (!c) return "No course yet";
    if (builder.complete(c)) return "Every part is written";
    const st = builder.status(c);
    return `Course: ${st.lessons.have} of ${st.lessons.of} lessons written${st.exercises.have ? `, ${st.exercises.have} practice sets` : ""}${c.build && !c.build.finished ? ` · stopped: ${builder.stopOf(c, id) ? why.shortWhy(builder.stopOf(c, id)) : "before the end"}` : ""}`;
  };
  const answered = (id) => !!intake.saved(id, "course");
  const skillRow = (s) => html`<label class="check build-skill"><input type="checkbox" name="skill" value="${s.id}" ${selected.has(s.id) ? raw("checked") : ""}><span><strong>${s.name}</strong>${s.need ? html` ${badge(s.need === "required" ? "needed" : "nice to have", s.need === "required" ? "accent" : "info")}` : ""}<span class="faint small block">${courseLine(s.id)} · ${answered(s.id) ? "your answers saved" : "no answers yet"}</span></span></label>`;
  // Step 1: what to build. Three common choices as cards, and "Choose parts…" for the rest (a sheet).
  const MAIN = ["everything", "outline", "modules"];
  const partsText = () => builder.PARTS.filter((p) => p.id !== "outline" && parts.has(p.id)).map((p) => p.label.toLowerCase()).join(", ") || "only the outline";
  const presetCards = () => {
    const cur = builder.presetOf([...parts]), mainPick = MAIN.includes(cur) ? cur : "custom";
    return html`<div class="preset-grid" role="radiogroup" aria-label="What to build">${builder.PRESETS.filter((p) => MAIN.includes(p.id)).map((p) => html`<label class="preset-card"><input type="radio" name="preset" value="${p.id}" ${mainPick === p.id ? raw("checked") : ""}><span><strong>${p.label}${p.id === "everything" ? html` ${badge("recommended", "accent")}` : ""}</strong><span class="faint small block">${p.about}</span></span></label>`)}
      <label class="preset-card"><input type="radio" name="preset" value="custom" ${mainPick === "custom" ? raw("checked") : ""}><span><strong>Choose parts…</strong><span class="faint small block" id="parts-text">${mainPick === "custom" ? `Chosen: ${partsText()}.` : "Practice sets, test sets, or exactly the parts you want."}</span></span></label></div>
      <button type="button" class="ghost small mt-sm" data-act="openparts">${icon("sliders")} See every part</button>`;
  };
  const stepOne = () => html`<section class="card build-step" data-step="1" aria-labelledby="bs1"><h2 id="bs1"><span class="step-n" aria-hidden="true">1</span> What to build</h2>
    ${many ? coursesSection() : html`<div class="build-one"><strong>${nameOf(oneId)}</strong><span class="faint small block">${courseLine(oneId)}</span>${one ? html`<details class="mt-sm written-now"><summary class="small">What is written now</summary>${statusChips(one)}</details>` : ""}<a class="small" href="#/learn/build?skills=${oneId}">Build several courses instead</a></div>`}
    <h3 class="mt">Parts</h3>${presetCards()}
    ${one ? html`<label class="check mt"><input type="checkbox" name="redoOutline" ${opts.redoOutline ? raw("checked") : ""}> <span>Design the outline again <span class="faint small block">A new set of units and lessons. Your progress in this course starts again; the old course stays until the new outline is ready.</span></span></label>` : ""}</section>`;
  // The parts sheet: every part, grouped, with quick picks. A native <dialog> inside the form, so its boxes are form fields.
  const GROUPS = [...new Set(builder.PARTS.map((p) => p.group))];
  const partsSheet = () => html`<dialog class="build-sheet" id="parts-sheet" aria-labelledby="ps-h"><div class="sheet-grip" aria-hidden="true"></div><div class="spread"><h2 id="ps-h">Choose parts</h2><button type="button" class="ghost icon" data-act="closesheet" aria-label="Close">✕</button></div>
    <div class="row mt-sm" role="group" aria-label="Quick picks">${builder.PRESETS.filter((p) => p.parts).map((p) => html`<button type="button" class="small ghost" data-act="pickpreset" data-id="${p.id}">${p.label}</button>`)}</div>
    ${GROUPS.map((g) => html`<fieldset class="part-group"><legend>${g}</legend>${builder.PARTS.filter((p) => p.group === g).map(partRow)}</fieldset>`)}
    <div class="row mt sheet-foot"><button type="button" class="primary" data-act="closesheet">Done</button></div></dialog>`;
  const coursesSection = () => {
    const needed = list.filter((s) => s.need), withCourse = list.filter((s) => !s.need && course.get(s.id)), rest = list.filter((s) => !s.need && !course.get(s.id));
    return html`<div class="build-courses"><h3>Courses <span class="faint small" id="course-count"></span></h3><p class="faint small">Built one after another, in this order. Courses that exist keep what is written.</p>
      <div class="row mt-sm"><button type="button" class="small ghost" data-act="pickneeded">Choose the needed ones</button><button type="button" class="small ghost" data-act="picknone">Clear</button></div>
      ${needed.length ? html`<h4 class="small mt">Needed for your target jobs</h4>${needed.map(skillRow)}` : ""}
      ${withCourse.length ? html`<details class="mt" ${withCourse.some((s) => selected.has(s.id)) ? raw("open") : ""}><summary class="small">Your other courses (${withCourse.length})</summary>${withCourse.map(skillRow)}</details>` : ""}
      ${rest.length ? html`<details class="mt" ${rest.some((s) => selected.has(s.id)) ? raw("open") : ""}><summary class="small">All other skills (${rest.length})</summary>${rest.map(skillRow)}</details>` : ""}</div>`;
  };
  const statusChips = (c) => {
    const st = builder.status(c);
    return html`<div class="chips mt-sm" aria-label="What is written now">${builder.PARTS.map((p) => { const s = st[p.id], full = s.have >= s.of && s.of > 0; return html`<span class="chip static ${full ? "on" : ""}">${full ? "✓ " : ""}${p.label}${s.of > 1 ? ` ${s.have}/${s.of}` : ""}</span>`; })}</div>`;
  };
  const partRow = (p) => {
    const locked = p.id === "outline";
    let count = "";
    if (one && PART_COUNT[p.id]) { const s = builder.status(one)[p.id]; count = `${s.have} of ${s.of} written`; }
    else if (one && p.id !== "outline") count = builder.status(one)[p.id].have ? "written" : "";
    else if (locked) count = many ? "made first where a course has none" : one ? "already designed" : "made first";
    return html`<label class="part ${locked ? "locked" : ""}"><input type="checkbox" name="part" value="${p.id}" ${locked || parts.has(p.id) ? raw("checked") : ""} ${locked ? raw("disabled") : ""}><span><strong>${p.label}</strong>${count ? html` <span class="faint small">· ${count}</span>` : ""}<span class="faint small block">${p.about}</span></span></label>`;
  };
  const optionItem = (it) => {
    const v = opts[it.key], hidden = it.when && !it.when(opts);
    if (it.check) return html`<label class="check"><input type="checkbox" name="${it.key}" ${v ? raw("checked") : ""}> <span>${it.label}</span></label>`;
    if (it.text) return html`<label for="bo-${it.key}">${it.label}</label><input id="bo-${it.key}" name="${it.key}" value="${v || ""}" placeholder="${it.placeholder || ""}" maxlength="${it.text}" autocomplete="off">`;
    return html`<fieldset class="opt ${hidden ? "hidden-opt" : ""}" data-opt="${it.key}" ${hidden ? raw("hidden") : ""}><legend>${it.label}</legend><div class="chips">${it.values.map(([x, t]) => html`<label class="chip opt-chip ${String(x) === String(v) ? "on" : ""}"><input type="radio" name="${it.key}" value="${x}" ${String(x) === String(v) ? raw("checked") : ""}><span>${t}</span></label>`)}</div>${it.about ? html`<p class="faint small mt-sm">${it.about}</p>` : ""}</fieldset>`;
  };
  // Step 2: your level. The level group of the options, and the "About you" answers.
  const LEVEL = builder.OPTION_GROUPS.find((g) => g.id === "level");
  const TUNE = builder.OPTION_GROUPS.filter((g) => g.id !== "level");
  const stepTwo = () => html`<section class="card build-step" data-step="2" aria-labelledby="bs2"><h2 id="bs2"><span class="step-n" aria-hidden="true">2</span> Your level</h2>
    <div class="opt-body">${LEVEL.items.map(optionItem)}</div><div id="build-about">${aboutSection()}</div></section>`;
  // Step 3: check and build. The plan in one sentence, the AI that writes it, Fine-tune, Build.
  const stepThree = () => html`<section class="card build-step build-check" data-step="3" aria-labelledby="bs3"><h2 id="bs3"><span class="step-n" aria-hidden="true">3</span> Check and build</h2>
    <div class="build-est" id="build-est" aria-live="polite">Working out what to build…</div>
    <p class="small build-ai">${aiLine()}</p>
    <button type="button" class="ghost tune-btn" data-act="opentune">${icon("sliders")} <span>Fine-tune <span class="faint small block" id="tune-sum">${tuneSummary()}</span></span></button>
    <button type="button" class="primary build-go card-go" data-act="startbuild">${icon("play")} Build</button></section>`;
  const aiLine = () => { const st = ai.status(); return html`<span class="faint">Written by:</span> <strong>${st.text}</strong> · <a href="#/ai">Change</a>`; };
  const changed = (g) => g.items.filter((it) => !(it.when && !it.when(opts)) && String(opts[it.key] ?? "") !== String(builder.DEFAULTS[it.key] ?? ""));
  const valueText = (it) => it.check ? (opts[it.key] ? "on" : "off") : it.text ? opts[it.key] || "default" : it.values.find(([x]) => String(x) === String(opts[it.key]))?.[1] || "";
  const groupSummary = (g) => { const ch = changed(g); return ch.length ? `Changed: ${ch.map((it) => `${it.label.toLowerCase()} ${valueText(it)}`).join(" · ")}` : "Default"; };
  const tuneSummary = () => { const n = TUNE.reduce((a, g) => a + changed(g).length, 0); return n ? `${n} ${n === 1 ? "setting" : "settings"} changed` : "Lessons, practice, tests, sources: the defaults suit most learners"; };
  const tuneSheet = () => html`<dialog class="build-sheet" id="tune-sheet" aria-labelledby="ts-h"><div class="sheet-grip" aria-hidden="true"></div><div class="spread"><h2 id="ts-h">Fine-tune</h2><button type="button" class="ghost icon" data-act="closesheet" aria-label="Close">✕</button></div>
    <p class="faint small">The defaults suit most learners. Your choices are kept for next time.</p>
    ${TUNE.map((g) => html`<details class="opt-group"><summary>${g.label} <span class="faint small block" data-sum="${g.id}">${groupSummary(g)}</span></summary><div class="opt-body">${g.items.map(optionItem)}</div></details>`)}
    <div class="row mt sheet-foot"><button type="button" class="primary" data-act="closesheet">Done</button><button type="button" class="ghost" data-act="tunereset">Back to the defaults</button></div></dialog>`;
  const aboutSection = () => {
    if (!many) {
      const sum = intake.summary(oneId, "course");
      return html`<h3 class="mt">About you</h3>${sum ? html`<pre class="small wrap">${sum}</pre><button type="button" class="small mt-sm" data-act="intake" data-id="${oneId}">Change my answers</button>` : html`<p class="muted">A few questions about your goal, what you know and your time, so the course fits you. They are asked when you press Build.</p><button type="button" class="small" data-act="intake" data-id="${oneId}">Answer now</button>`}`;
    }
    const missing = [...selected].filter((id) => !answered(id));
    return missing.length ? html`<h3 class="mt">About you</h3><p class="muted">Answers make a course fit you. Without them a course is built from your level and your target jobs.</p><ul class="list">${missing.map((id) => html`<li class="spread"><span>${nameOf(id)}</span><button type="button" class="small" data-act="intake" data-id="${id}">Answer now</button></li>`)}</ul>` : html`<p class="faint small mt">Your answers are saved for every chosen course.</p>`;
  };
  // Phones: one step at a time. Back and Next (Build on the last step) in a bar above the bottom bar.
  const STEPS = 3;
  const stepHead = () => html`<div class="step-head" aria-live="polite"><span id="step-text">Step ${step} of ${STEPS}</span><span class="step-bar" aria-hidden="true"><span style="width:${(100 * step) / STEPS}%"></span></span></div>`;
  const footer = () => html`<div class="build-bar" role="region" aria-label="Build"><button type="button" class="step-back" data-act="stepback">Back</button><div class="build-est-bar" id="build-est-bar"></div><button type="button" class="primary step-next" data-act="stepnext">Next</button><button type="button" class="primary build-go bar-go" data-act="startbuild">${icon("play")} Build</button></div>`;
  const showStep = (n, focus = false) => {
    step = Math.max(1, Math.min(STEPS, n));
    const f = $("#build-form");
    if (!f) return;
    f.dataset.step = String(step);
    const t = $("#step-text"); if (t) t.textContent = `Step ${step} of ${STEPS}`;
    const bar2 = $(".step-bar > span"); if (bar2) bar2.style.width = `${(100 * step) / STEPS}%`;
    const back = $(".step-back"); if (back) back.hidden = step === 1;
    if (focus && phone()) { const h = $(`.build-step[data-step="${step}"] h2`); h?.setAttribute("tabindex", "-1"); h?.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" }); }
  };
  const phone = () => window.matchMedia?.("(max-width: 599px)").matches;
  let step = S.params?.get("step") === "3" ? 3 : 1;

  // ---------------------------------------------------------------- progress
  const unitBreakdown = (q) => {
    const c = course.get(q.id);
    if (!c || !q.items.some((x) => x.unit)) return "";
    const rows = c.units.map((u) => { const its = q.items.filter((x) => x.unit === u.id); if (!its.length) return ""; const ok = its.filter((x) => x.state === "done").length, bad = its.filter((x) => x.state === "failed").length, now = its.some((x) => x.state === "running"); return html`<li class="spread"><span>${now ? html`<span class="spin"></span> ` : ok === its.length ? "✓ " : ""}${u.title}</span><span class="faint small nowrap">${ok}/${its.length}${bad ? ` · ${bad} failed` : ""}</span></li>`; });
    const whole = q.items.filter((x) => !x.unit && x.kind !== "outline");
    return html`<details class="mt-sm bq-units" data-k="units-${q.id}"><summary class="small">By unit</summary><ul class="list small">${rows}${whole.map((x) => html`<li class="spread"><span>${x.state === "done" ? "✓ " : x.state === "running" ? raw('<span class="spin"></span> ') : ""}${x.label}</span><span class="faint small">${x.state === "failed" ? "failed" : x.state === "done" ? "done" : x.state === "running" ? "now" : "waiting"}</span></li>`)}</ul></details>`;
  };
  const progressHTML = (b) => {
    if (!b) return "";
    const again = !b.running && b.queue.filter((q) => q.failed.length || ["stopped", "skipped", "not started"].includes(q.state));
    return html`<section class="card build-run ${b.running ? "on" : ""}" id="build-run">
      <div class="spread"><h2>${b.running ? raw('<span class="spin"></span> Building') : "Your last build"}</h2>${b.running ? html`<div class="row">${b.queue.length > 1 ? html`<button type="button" class="small" data-act="skipcourse">Skip this course</button>` : ""}<button type="button" class="small danger" data-act="stopbuild">Stop</button></div>` : ""}</div>
      <p class="faint small">${b.running ? "It keeps going while you use the rest of the app, and saves each part as soon as it is written. Keep this tab open." : builder.summary(b)}</p>
      <ol class="build-queue">${b.queue.map((q) => { const [word, tone] = STATE[q.state] || [q.state, ""]; return html`<li class="bq ${q.state.replace(/\s/g, "-")}">
        <div class="spread"><strong>${q.name}</strong>${badge(word, tone)}</div>
        ${q.total ? html`${bar((100 * q.done) / q.total, q.failed.length ? "warn" : "good")}<p class="faint small">${q.done} of ${q.total} parts${q.failed.length ? ` · ${q.failed.length} could not be written` : ""}</p>` : ""}
        ${q.now.length ? html`<ul class="bq-now small">${q.now.map((n) => html`<li><span class="spin"></span> ${n}</li>`)}</ul>` : ""}
        ${!b.running && q.state === "stopped" && q.stop ? raw(why.whyCard(q.stop, { failed: q.failed, canContinue: false, others: otherNames() })) : html`${q.note ? html`<p class="small warn-text">${q.note}</p>` : ""}
        ${q.failed.length ? html`<details class="mt-sm" data-k="fail-${q.id}"><summary class="small">What could not be written (${q.failed.length})</summary><ul class="bullets small">${q.failed.map((f) => html`<li><strong>${f.label}:</strong> ${f.error}</li>`)}</ul></details>` : ""}`}
        ${unitBreakdown(q)}
        ${q.state !== "waiting" && q.state !== "not started" && course.get(q.id) ? html`<div class="row mt-sm"><a class="btn small" href="#/learn/course/${q.id}?tab=lessons">Open the course</a></div>` : ""}</li>`; })}</ol>
      ${again?.length ? html`<div class="row mt"><button type="button" class="primary small" data-act="continue" data-ids="${again.map((q) => q.id).join(",")}">${icon("play")} Build what is still missing</button><span class="faint small">Parts already written are kept.</span></div>` : ""}</section>`;
  };
  const otherNames = () => ai.connections().filter((c) => !c.active && c.ready && c.id !== "demo").map((c) => c.name);
  // No build in this visit: why the last one stopped (saved, so it survives a reload), or a build the page was
  // closed in the middle of. One card with Continue.
  const resumeNote = () => {
    if (builder.running() || builder.current()) return "";
    const cut = builder.cutOff();
    const rep2 = builder.lastReport();
    const mine = (id) => many ? list.some((s) => s.id === id) : id === oneId;
    if (cut) {
      const ids = (cut.queue || []).filter(mine);
      if (ids.length) return raw(why.whyCard({ kind: "cut", why: `${ids.map(nameOf).join(", ")}: the build was still running when the page closed or reloaded.`, at: cut.started }, { ids }));
    }
    const stopped = (rep2?.queue || []).filter((q) => mine(q.id) && (q.state === "stopped" || q.failed.length) && !builder.complete(course.get(q.id)));
    if (stopped.length) {
      const q = stopped.find((x) => x.stop) || stopped[0];
      const ids = stopped.map((x) => x.id);
      const head = stopped.length > 1 ? `${q.name} and ${stopped.length - 1} more did not finish` : "";
      return raw(why.whyCard(q.stop || { kind: "", why: q.note }, { ids, failed: q.failed, others: otherNames(), title: head }));
    }
    const ids = (last.queue || []).filter(mine);
    const open = ids.length ? ids : (oneId && one?.build && !one.build.finished ? [oneId] : []);
    if (!open.length) return "";
    const st = !many ? builder.stopOf(one, oneId) : null;
    return raw(why.whyCard(st || { kind: "", why: `${open.map(nameOf).join(", ")}: a build stopped before it finished.` }, { ids: open, failed: one?.build?.failed || [], others: otherNames() }));
  };

  // ---------------------------------------------------------------- drawing
  const draw = () => {
    if (S.buildPage !== token) return;
    const b = builder.current();
    const back = many ? ["#/learn/skills", "Courses"] : [`#/learn/course/${oneId}`, nameOf(oneId)];
    const head = pageHead("Course builder", many ? "Build several whole courses in one go: outline, lessons, practice, tests, projects and notes." : "Build the whole course in one go, or only the parts you choose.", "", back);
    const form = b?.running ? "" : html`<form id="build-form" class="build-form" data-step="${step}" novalidate>${stepHead()}${stepOne()}${stepTwo()}${stepThree()}${partsSheet()}${tuneSheet()}${footer()}</form>`;
    setMain(html`${phone() ? "" : flowStrip("courses", "Course builder")}${head}${resumeNote()}<div id="build-progress">${progressHTML(b)}</div>${form}`);
    if (!b?.running) { showStep(step); wireSheets(); refresh(); }
  };
  // Read the form into {skills, parts, opts}.
  const read = () => {
    const f = $("#build-form");
    if (!f) return null;
    const fd = new FormData(f), o = {};
    for (const g of builder.OPTION_GROUPS) for (const it of g.items) o[it.key] = it.check ? fd.has(it.key) : fd.get(it.key);
    o.redoOutline = fd.has("redoOutline");
    return { skills: many ? fd.getAll("skill") : [oneId], parts: ["outline", ...fd.getAll("part")], opts: builder.normalizeOptions(o), preset: builder.presetOf(["outline", ...fd.getAll("part")]) };
  };
  // Update the estimate, the "Build" button, chip states and group summaries after any change.
  let est = 0;
  const refresh = async () => {
    const r = read();
    if (!r) return;
    const mine = ++est;
    opts = r.opts; parts = new Set(r.parts); preset = r.preset;
    $$(".opt-chip").forEach((l) => l.classList.toggle("on", !!l.querySelector("input:checked")));
    $$("[data-opt]").forEach((fs) => { const it = builder.OPTION_GROUPS.flatMap((g) => g.items).find((x) => x.key === fs.dataset.opt); if (it?.when) fs.hidden = !it.when(opts); });
    for (const g of builder.OPTION_GROUPS) { const el = document.querySelector(`[data-sum="${g.id}"]`); if (el) el.textContent = groupSummary(g); }
    const ts = $("#tune-sum"); if (ts) ts.textContent = tuneSummary();
    const pt = $("#parts-text"); if (pt) pt.textContent = MAIN.includes(preset) ? "Practice sets, test sets, or exactly the parts you want." : `Chosen: ${partsText()}.`;
    const cc = $("#course-count"); if (cc) cc.textContent = r.skills.length ? `· ${r.skills.length} chosen` : "";
    const box = $("#build-est"), barBox = $("#build-est-bar"), gos = $$(".build-go");
    const say = (h) => { box.innerHTML = String(h); if (barBox) barBox.innerHTML = String(h); };
    if (!r.skills.length) { say("Choose at least one course."); gos.forEach((g) => { g.disabled = true; }); return; }
    let calls = 0, lo = 0, hi = 0, guess = false;
    for (const id of r.skills) {
      const c = course.get(id), d = c && !r.opts.redoOutline ? null : await dataFor(id).catch(() => null);
      const e = builder.estimate(c, r.parts, r.opts, d);
      calls += e.calls; lo += e.minutes[0]; hi += e.minutes[1]; guess ||= e.guess;
    }
    if (mine !== est || !box.isConnected) return;
    gos.forEach((g) => { g.disabled = !calls; });
    const paste = ai.baseState?.() === "paste";
    const what = r.skills.length > 1 ? `${r.skills.length} courses` : nameOf(r.skills[0]);
    const pick = builder.PRESETS.find((p) => p.id === preset && p.id !== "custom")?.label.toLowerCase() || partsText();
    const time = paste ? `${calls} prompts to copy and paste` : lo === hi ? `about ${lo} min` : `about ${lo} to ${hi} min`;
    say(calls ? html`<strong>${what} · ${pick}</strong><span class="faint small">${guess ? "About " : ""}${calls} AI ${calls === 1 ? "call" : "calls"} · ${time}</span>` : html`<strong>Nothing to build</strong><span class="faint small">The chosen parts are already written. Choose more parts, or “write again” in Fine-tune.</span>`);
  };

  // ---------------------------------------------------------------- starting
  const jobsFor = async (ids) => Promise.all(ids.map(async (id) => { const d = await dataFor(id); return { skill: { ...d.skill, id }, data: d }; }));
  const launch = async (ids, chosenParts, chosenOpts, resume) => {
    const jobs = await jobsFor(ids);
    builder.run(jobs, chosenOpts, { parts: chosenParts, resume, onFinish: (b, text) => toast(text, b.queue.some((q) => q.failed.length || q.state === "stopped") ? "" : "good") }).catch((e) => toast(e.message, "bad"));
    draw();
    follow();
    document.getElementById("build-run")?.scrollIntoView({ block: "start" }); // on a phone the progress is the thing to see
  };
  const estimates = (r) => Promise.all(r.skills.map(async (id) => { const c = course.get(id), d = c && !r.opts.redoOutline ? null : await dataFor(id); return builder.estimate(c, r.parts, r.opts, d); }));
  const start = async () => {
    const r = read();
    if (!r || !r.skills.length) return toast("Choose at least one course.", "bad");
    if (builder.running()) return toast("A build is running. Wait for it, or stop it first.", "bad");
    let calls = await estimates(r);
    if (!calls.reduce((a, e) => a + e.calls, 0)) return toast("Nothing to build: the chosen parts are already written.", "bad");
    // The check before Build: no AI, many copy-and-paste steps, a connection that cannot answer now, demo.
    const go = await preflight(calls.reduce((a, e) => a + e.calls, 0), { outline: r.skills.some((id) => !course.get(id) || r.opts.redoOutline), check: why.preflightCheck });
    const aiBox = $(".build-ai"); if (aiBox) setHTML(aiBox, aiLine());
    if (go === "cancel") return;
    if (!ai.ready()) return needAI();
    const outlineOnly = go === "outline";
    if (outlineOnly) { r.parts = ["outline"]; calls = await estimates(r); }
    const total = calls.reduce((a, e) => a + e.calls, 0);
    if (!many) { const d = await dataFor(oneId); if (!(await askIntake({ ...d.skill, id: oneId }, d.level, "course", false))) return; }
    if (r.opts.redoOutline && !confirm("Design the outline again? Your progress in this course starts again (your skill level is kept).")) return;
    const heavy = calls.reduce((a, e) => a + (e.parts.find((p) => p.tier === "heavy")?.calls || 0), 0), light = total - heavy;
    const what = `${r.skills.length > 1 ? `${r.skills.length} courses, one after another` : nameOf(r.skills[0])}: ${builder.PARTS.filter((p) => r.parts.includes(p.id)).map((p) => p.label.toLowerCase()).join(", ")}. Each part is saved as soon as it is written; you can stop at any time and continue later.`;
    if (!(await confirmCost(r.skills.length > 1 ? "Build several courses" : `Build the course: ${nameOf(r.skills[0])}`, [{ calls: heavy, tier: "heavy" }, { calls: light, tier: "light" }].filter((p) => p.calls), what))) return;
    if (r.opts.notify) await builder.askToNotify();
    await builder.saveChoice({ ...(outlineOnly ? {} : { preset: r.preset, parts: r.parts }), opts: { ...r.opts, redo: false, redoOutline: false } });
    await launch(r.skills, r.parts, r.opts, false);
  };
  // Redraw only the progress box while a build runs (once per frame at most); the whole page when it ends.
  let queued = false;
  const follow = () => {
    const off = builder.subscribe((b) => {
      if (S.buildPage !== token || !document.getElementById("build-progress")) return off();
      if (!b.running) { off(); draw(); return; }
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; const box = document.getElementById("build-progress"); if (box && S.buildPage === token) { const open = new Set($$("details[open]", box).map((d) => d.dataset.k)); setHTML(box, progressHTML(builder.current())); $$("details[data-k]", box).forEach((d) => { if (open.has(d.dataset.k)) d.open = true; }); } });
    });
  };

  // The sheets (parts, Fine-tune) are native dialogs inside the form: Escape and the backdrop close them, and
  // focus goes back to the button that opened them.
  let opener = null;
  const openSheet = (id, from = null) => { const d = document.getElementById(id); if (!d || d.open) return; opener = from || document.activeElement; d.showModal(); d.querySelector("button, input")?.focus(); };
  const closeSheets = () => { $$("dialog.build-sheet[open]").forEach((d) => d.close()); };
  const setParts = (want) => { $$('input[name="part"]').forEach((cb) => { if (!cb.disabled) cb.checked = want.includes(cb.value); }); const id = builder.presetOf(["outline", ...want]); const r = $(`input[name="preset"][value="${MAIN.includes(id) ? id : "custom"}"]`); if (r) r.checked = true; };
  const wireSheets = () => $$("dialog.build-sheet").forEach((d) => {
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); }); // the backdrop
    d.addEventListener("close", () => { refresh(); opener?.focus?.(); opener = null; });
  });
  const go = async (el) => {
    if (builder.running()) return toast("A build is running.", "bad");
    const b = builder.current(), ids = el.dataset.ids.split(",").filter(Boolean);
    const chosen = b ? { parts: b.parts, opts: b.opts } : { parts: last.parts || builder.PART_IDS, opts: last.opts || {} };
    const est = await Promise.all(ids.map(async (id) => builder.estimate(course.get(id), chosen.parts, chosen.opts, course.get(id) ? null : await dataFor(id).catch(() => null))));
    if ((await preflight(est.reduce((a, e) => a + e.calls, 0), { outline: false, check: why.preflightCheck })) === "cancel") return;
    if (!needAI()) return;
    const redesign = !!chosen.opts.redoOutline && ids.length === 1 && !!b?.queue.find((q) => q.id === ids[0])?.failed.some((f) => f.key === "outline");
    await launch(ids, chosen.parts, { ...chosen.opts, redoOutline: redesign }, true);
  };

  draw();
  if (builder.running()) follow();
  listen("change", (e) => {
    const t = e.target;
    if (t.name === "preset") { const p = builder.PRESETS.find((x) => x.id === t.value); if (p?.parts) setParts(p.parts); else openSheet("parts-sheet", t); }
    else if (t.name === "part") { const want = ["outline", ...$$('input[name="part"]:checked').map((cb) => cb.value)]; const id = builder.presetOf(want); const r = $(`input[name="preset"][value="${MAIN.includes(id) ? id : "custom"}"]`); if (r) r.checked = true; }
    else if (t.name === "skill") { if (t.checked) selected.add(t.value); else selected.delete(t.value); setHTML($("#build-about"), aboutSection()); }
    refresh();
  });
  listen("input", (e) => { if (e.target.name === "language" || e.target.name === "examples") refresh(); });
  listen("submit", (e) => e.preventDefault()); // Enter in a text field does not start a build
  on({
    startbuild: () => start(),
    stopbuild: () => { if (confirm("Stop the build? Parts already written are kept, and you can continue later.")) builder.stop(); },
    skipcourse: () => builder.skip(),
    continue: (el) => go(el),
    whyswitch: () => openStatus(),
    openparts: (el) => openSheet("parts-sheet", el),
    opentune: (el) => openSheet("tune-sheet", el),
    closesheet: () => closeSheets(),
    pickpreset: (el) => { const p = builder.PRESETS.find((x) => x.id === el.dataset.id); if (p?.parts) { setParts(p.parts); refresh(); } },
    tunereset: () => { for (const g of TUNE) for (const it of g.items) { const v = builder.DEFAULTS[it.key]; $$(`#tune-sheet [name="${it.key}"]`).forEach((x) => { if (it.check) x.checked = !!v; else if (it.text) x.value = v || ""; else x.checked = String(x.value) === String(v); }); } refresh(); },
    stepnext: () => { if (step === 1 && many && !$$('input[name="skill"]:checked').length) return toast("Choose at least one course.", "bad"); showStep(step + 1, true); },
    stepback: () => showStep(step - 1, true),
    intake: async (el) => { const id = el.dataset.id, d = await dataFor(id); if (await askIntake({ ...d.skill, id }, d.level, "course", true)) { toast("Saved. The course is built from your answers."); draw(); } },
    pickneeded: () => { $$('input[name="skill"]').forEach((cb) => { const s = list.find((x) => x.id === cb.value); cb.checked = !!s?.need && !builder.complete(course.get(s.id)); if (cb.checked) selected.add(cb.value); else selected.delete(cb.value); }); setHTML($("#build-about"), aboutSection()); refresh(); },
    picknone: () => { $$('input[name="skill"]').forEach((cb) => { cb.checked = false; }); selected.clear(); setHTML($("#build-about"), aboutSection()); refresh(); },
  });
}
