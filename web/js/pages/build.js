// The course builder page: build a whole course, or several courses, in one go. Choose what to build (a preset
// or single parts), set the options, see the estimate, then follow the progress. The build keeps going while
// you use the rest of the app; this page only shows it (learn/builder.js does the work).
//   #/learn/build/<skill>          one course
//   #/learn/build?skills=a,b       several courses (the list is preselected)
import { $, $$, S, html, raw, api, setMain, setHTML, on, toast, icon, listen } from "../ui/dom.js";
import { badge, bar, pageHead, notice, tip, iconTitle } from "../ui/components.js";
import { needAI, confirmCost } from "../ui/ai-ui.js";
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
    return `Course: ${st.lessons.have} of ${st.lessons.of} lessons written${st.exercises.have ? `, ${st.exercises.have} practice sets` : ""}${c.build && !c.build.finished ? " · a build stopped halfway" : ""}`;
  };
  const answered = (id) => !!intake.saved(id, "course");
  const skillRow = (s) => html`<label class="check build-skill"><input type="checkbox" name="skill" value="${s.id}" ${selected.has(s.id) ? raw("checked") : ""}><span><strong>${s.name}</strong>${s.need ? html` ${badge(s.need === "required" ? "needed" : "nice to have", s.need === "required" ? "accent" : "info")}` : ""}<span class="faint small block">${courseLine(s.id)} · ${answered(s.id) ? "your answers saved" : "no answers yet"}</span></span></label>`;
  const coursesSection = () => {
    if (!many) return html`<section class="card build-sec"><div class="spread"><div><h2>${iconTitle("book", nameOf(oneId), "learn")}</h2><p class="faint small">${courseLine(oneId)}</p></div><a class="btn small ghost" href="#/learn/build?skills=${oneId}">Build several courses</a></div>${one ? statusChips(one) : ""}</section>`;
    const needed = list.filter((s) => s.need), withCourse = list.filter((s) => !s.need && course.get(s.id)), rest = list.filter((s) => !s.need && !course.get(s.id));
    return html`<section class="card build-sec"><h2>${iconTitle("layers", "Courses to build", "learn")}</h2><p class="faint small">They are built one after another, in this order. ${tip("Courses that already exist keep everything written; only the missing parts are made, unless you choose “write again”.")}</p>
      <div class="row mt-sm"><button type="button" class="small ghost" data-act="pickneeded">Choose the needed ones</button><button type="button" class="small ghost" data-act="picknone">Clear</button></div>
      ${needed.length ? html`<h3 class="small mt">Needed for your target jobs</h3>${needed.map(skillRow)}` : ""}
      ${withCourse.length ? html`<h3 class="small mt">Your other courses</h3>${withCourse.map(skillRow)}` : ""}
      ${rest.length ? html`<details class="mt" ${rest.some((s) => selected.has(s.id)) ? raw("open") : ""}><summary class="small">All other skills (${rest.length})</summary>${rest.map(skillRow)}</details>` : ""}</section>`;
  };
  const statusChips = (c) => {
    const st = builder.status(c);
    return html`<div class="chips mt-sm" aria-label="What is written now">${builder.PARTS.map((p) => { const s = st[p.id], full = s.have >= s.of && s.of > 0; return html`<span class="chip static ${full ? "on" : ""}">${full ? "✓ " : ""}${p.label}${s.of > 1 ? ` ${s.have}/${s.of}` : ""}</span>`; })}</div>`;
  };
  const presetSection = () => html`<section class="card build-sec"><h2>${iconTitle("spark", "What do you want to build?", "learn")}</h2>
    <div class="preset-grid" role="radiogroup" aria-label="What to build">${builder.PRESETS.map((p) => html`<label class="preset-card"><input type="radio" name="preset" value="${p.id}" ${preset === p.id ? raw("checked") : ""}><span><strong>${p.label}</strong><span class="faint small block">${p.about}</span></span></label>`)}</div>
    <h3 class="small mt">Parts ${tip("Pick single parts and the choice above becomes “Choose parts”. The outline is always made first when a course has none.")}</h3>
    <div class="part-list">${builder.PARTS.map((p) => partRow(p))}</div>
    ${one ? html`<label class="check mt"><input type="checkbox" name="redoOutline" ${opts.redoOutline ? raw("checked") : ""}> <span>Design the outline again <span class="faint small block">A new set of units and lessons. Your progress in this course starts again; the old course stays until the new outline is ready.</span></span></label>` : ""}</section>`;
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
  const optionsSection = () => html`<section class="card build-sec"><h2>${iconTitle("sliders", "Options", "learn")}</h2><p class="faint small">The defaults suit most learners. Your choices are kept for next time.</p>
    ${builder.OPTION_GROUPS.map((g, i) => html`<details class="opt-group" ${i === 0 ? raw("open") : ""}><summary>${g.label} <span class="faint small" data-sum="${g.id}">${groupSummary(g)}</span></summary><div class="opt-body">${g.items.map(optionItem)}</div></details>`)}</section>`;
  const groupSummary = (g) => g.items.filter((it) => !it.check && !it.text && !(it.when && !it.when(opts))).map((it) => it.values.find(([x]) => String(x) === String(opts[it.key]))?.[1]).filter(Boolean).join(" · ");
  const aboutSection = () => {
    if (!many) {
      const sum = intake.summary(oneId, "course");
      return html`<section class="card build-sec"><h2>${iconTitle("user", "About you", "learn")}</h2>${sum ? html`<pre class="small wrap">${sum}</pre><button type="button" class="small mt-sm" data-act="intake" data-id="${oneId}">Change my answers</button>` : html`<p class="muted">A few questions about your goal, what you know and your time, so the course fits you. They are asked when you press Build.</p><button type="button" class="small" data-act="intake" data-id="${oneId}">Answer now</button>`}</section>`;
    }
    const missing = [...selected].filter((id) => !answered(id));
    return missing.length ? html`<section class="card build-sec"><h2>${iconTitle("user", "About you", "learn")}</h2><p class="muted">Answers make a course fit you. Without them a course is built from your level and your target jobs.</p><ul class="list">${missing.map((id) => html`<li class="spread"><span>${nameOf(id)}</span><button type="button" class="small" data-act="intake" data-id="${id}">Answer now</button></li>`)}</ul></section>` : "";
  };
  const modeNote = () => {
    const st = ai.baseState?.() || "";
    if (st === "paste") return notice(html`<strong>No AI is connected.</strong> Every part becomes a prompt you copy into a chat app and paste back, one at a time. <a href="#/ai">Connect an AI</a> to build it all automatically.`, "warn", "warn");
    if (st === "demo") return notice("Demo AI: the parts are sample answers, not real AI. Connect a real AI on the AI page for real courses.", "", "info");
    if (st === "off") return notice(html`Connect an AI first: the builder writes every part with it. <a href="#/ai">Open the AI page</a>.`, "warn", "warn");
    return "";
  };
  const footer = () => html`<div class="build-bar" role="region" aria-label="Build"><div class="build-est" id="build-est" aria-live="polite">Working out what to build…</div><button type="button" class="primary" data-act="startbuild" id="build-go">${icon("play")} Build</button></div>`;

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
        ${q.note ? html`<p class="small warn-text">${q.note}</p>` : ""}
        ${q.failed.length ? html`<details class="mt-sm" data-k="fail-${q.id}"><summary class="small">What could not be written (${q.failed.length})</summary><ul class="bullets small">${q.failed.map((f) => html`<li><strong>${f.label}:</strong> ${f.error}</li>`)}</ul></details>` : ""}
        ${unitBreakdown(q)}
        ${q.state !== "waiting" && q.state !== "not started" && course.get(q.id) ? html`<div class="row mt-sm"><a class="btn small" href="#/learn/course/${q.id}?tab=lessons">Open the course</a></div>` : ""}</li>`; })}</ol>
      ${again?.length ? html`<div class="row mt"><button type="button" class="primary small" data-act="continue" data-ids="${again.map((q) => q.id).join(",")}">${icon("play")} Build what is still missing</button><span class="faint small">Parts already written are kept.</span></div>` : ""}</section>`;
  };
  // A build that stopped when the page was closed (nothing is running now): offer to continue it.
  const resumeNote = () => {
    if (builder.running()) return "";
    const ids = (last.queue || []).filter((id) => list.some((s) => s.id === id) || id === oneId);
    const open = ids.length ? ids : (oneId && one?.build && !one.build.finished ? [oneId] : []);
    if (!open.length || builder.current()) return "";
    return notice(html`<strong>A build stopped before it finished:</strong> ${open.map(nameOf).join(", ")}. <button type="button" class="small primary" data-act="continue" data-ids="${open.join(",")}">Continue it</button>`, "warn", "info");
  };

  // ---------------------------------------------------------------- drawing
  const draw = () => {
    if (S.buildPage !== token) return;
    const b = builder.current();
    const back = many ? ["#/learn/skills", "Courses"] : [`#/learn/course/${oneId}`, nameOf(oneId)];
    const head = pageHead("Course builder", many ? "Build several whole courses in one go: outline, lessons, practice, tests, projects and notes." : "Build the whole course in one go, or only the parts you choose.", "", back);
    const form = b?.running ? "" : html`<form id="build-form" class="build-form" novalidate>${coursesSection()}${presetSection()}${optionsSection()}<div id="build-about">${aboutSection()}</div>${footer()}</form>`;
    setMain(html`${flowStrip("courses", "Course builder")}${head}${modeNote()}${resumeNote()}<div id="build-progress">${progressHTML(b)}</div>${form}`);
    if (!b?.running) refresh();
  };
  // Read the form into {skills, parts, opts}.
  const read = () => {
    const f = $("#build-form");
    if (!f) return null;
    const fd = new FormData(f), o = {};
    for (const g of builder.OPTION_GROUPS) for (const it of g.items) o[it.key] = it.check ? fd.has(it.key) : fd.get(it.key);
    o.redoOutline = fd.has("redoOutline");
    return { skills: many ? fd.getAll("skill") : [oneId], parts: ["outline", ...fd.getAll("part")], opts: builder.normalizeOptions(o), preset: String(fd.get("preset") || "custom") };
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
    const box = $("#build-est"), go = $("#build-go");
    if (!r.skills.length) { box.textContent = "Choose at least one course."; go.disabled = true; return; }
    let calls = 0, lo = 0, hi = 0, guess = false;
    for (const id of r.skills) {
      const c = course.get(id), d = c && !r.opts.redoOutline ? null : await dataFor(id).catch(() => null);
      const e = builder.estimate(c, r.parts, r.opts, d);
      calls += e.calls; lo += e.minutes[0]; hi += e.minutes[1]; guess ||= e.guess;
    }
    if (mine !== est || !box.isConnected) return;
    go.disabled = !calls;
    const paste = ai.baseState?.() === "paste";
    box.innerHTML = String(calls ? html`<strong>${guess ? "About " : ""}${calls} AI ${calls === 1 ? "call" : "calls"}</strong><span class="faint small">${r.skills.length > 1 ? `${r.skills.length} courses · ` : ""}${paste ? `${calls} prompts to copy and paste` : lo === hi ? `about ${lo} min` : `about ${lo} to ${hi} min`}</span>` : html`<strong>Nothing to build</strong><span class="faint small">The chosen parts are already written. Choose more parts, or “write again”.</span>`);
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
  const start = async () => {
    const r = read();
    if (!r || !r.skills.length) return toast("Choose at least one course.", "bad");
    if (builder.running()) return toast("A build is running. Wait for it, or stop it first.", "bad");
    if (!needAI()) return;
    if (!many) { const d = await dataFor(oneId); if (!(await askIntake({ ...d.skill, id: oneId }, d.level, "course", false))) return; }
    const calls = (await Promise.all(r.skills.map(async (id) => { const c = course.get(id), d = c && !r.opts.redoOutline ? null : await dataFor(id); return builder.estimate(c, r.parts, r.opts, d); })));
    const total = calls.reduce((a, e) => a + e.calls, 0);
    if (!total) return toast("Nothing to build: the chosen parts are already written.", "bad");
    if (r.opts.redoOutline && !confirm("Design the outline again? Your progress in this course starts again (your skill level is kept).")) return;
    const heavy = calls.reduce((a, e) => a + (e.parts.find((p) => p.tier === "heavy")?.calls || 0), 0), light = total - heavy;
    const what = `${r.skills.length > 1 ? `${r.skills.length} courses, one after another` : nameOf(r.skills[0])}: ${builder.PARTS.filter((p) => r.parts.includes(p.id)).map((p) => p.label.toLowerCase()).join(", ")}. Each part is saved as soon as it is written; you can stop at any time and continue later.`;
    if (!(await confirmCost(r.skills.length > 1 ? "Build several courses" : `Build the course: ${nameOf(r.skills[0])}`, [{ calls: heavy, tier: "heavy" }, { calls: light, tier: "light" }].filter((p) => p.calls), what))) return;
    if (r.opts.notify) await builder.askToNotify();
    await builder.saveChoice({ preset: r.preset, parts: r.parts, opts: { ...r.opts, redo: false, redoOutline: false } });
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

  draw();
  if (builder.running()) follow();
  listen("change", (e) => {
    const t = e.target;
    if (t.name === "preset") { const p = builder.PRESETS.find((x) => x.id === t.value); if (p?.parts) $$('input[name="part"]').forEach((cb) => { if (!cb.disabled) cb.checked = p.parts.includes(cb.value); }); }
    else if (t.name === "part") { const want = ["outline", ...$$('input[name="part"]:checked').map((cb) => cb.value)]; const id = builder.presetOf(want); const r = $(`input[name="preset"][value="${id}"]`); if (r) r.checked = true; }
    else if (t.name === "skill") { if (t.checked) selected.add(t.value); else selected.delete(t.value); setHTML($("#build-about"), aboutSection()); }
    refresh();
  });
  listen("input", (e) => { if (e.target.name === "language" || e.target.name === "examples") refresh(); });
  listen("submit", (e) => e.preventDefault()); // Enter in a text field does not start a build
  on({
    startbuild: () => start(),
    stopbuild: () => { if (confirm("Stop the build? Parts already written are kept, and you can continue later.")) builder.stop(); },
    skipcourse: () => builder.skip(),
    continue: async (el) => {
      if (builder.running()) return toast("A build is running.", "bad");
      if (!needAI()) return;
      const b = builder.current(), ids = el.dataset.ids.split(",").filter(Boolean);
      const chosen = b ? { parts: b.parts, opts: b.opts } : { parts: last.parts || builder.PART_IDS, opts: last.opts || {} };
      const redesign = !!chosen.opts.redoOutline && ids.length === 1 && !!b?.queue.find((q) => q.id === ids[0])?.failed.some((f) => f.key === "outline");
      await launch(ids, chosen.parts, { ...chosen.opts, redoOutline: redesign }, true);
    },
    intake: async (el) => { const id = el.dataset.id, d = await dataFor(id); if (await askIntake({ ...d.skill, id }, d.level, "course", true)) { toast("Saved. The course is built from your answers."); draw(); } },
    pickneeded: () => { $$('input[name="skill"]').forEach((cb) => { const s = list.find((x) => x.id === cb.value); cb.checked = !!s?.need && !builder.complete(course.get(s.id)); if (cb.checked) selected.add(cb.value); else selected.delete(cb.value); }); setHTML($("#build-about"), aboutSection()); refresh(); },
    picknone: () => { $$('input[name="skill"]').forEach((cb) => { cb.checked = false; }); selected.clear(); setHTML($("#build-about"), aboutSection()); refresh(); },
  });
}
