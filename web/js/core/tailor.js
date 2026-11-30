// A first draft of a tailored resume, and an honest fit check, made without AI. A port of jobkit/tailor.py.
import { norm } from "./common.js";
import { stem, SECTIONS } from "./resume.js";
import { postingSkills, matcher, classify, GENERIC, CATALOG } from "./market.js";
import { skillIndex } from "./learn.js";

const SUMMARY_FOR = { "voice-ai": "voice", "robotics-software": "robotics", "embedded-firmware": "robotics", "computer-vision": "robotics" };
const COURSES_FOR = new Set(["robotics-software", "embedded-firmware", "computer-vision", "voice-ai", "research-engineer"]);
const WORD = /[a-z][a-z0-9+#]{2,}/g;
const STOP = new Set("the and for with you our are will your have this that from who work team about able more into than what when where which while their they them using use build building strong experience years year skills ability across within including such other also must should would could help make new all can way well want looking role company join".split(" "));
const stems = (t) => new Set((String(t).toLowerCase().match(WORD) || []).filter((w) => !STOP.has(w)).map(stem));
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function asWritten(alias, text) {
  const re = new RegExp(`(?<![A-Za-z0-9])${alias.split(" ").map(escRe).join("[\\W_]+")}(?![A-Za-z0-9])`, "i");
  const m = text.match(re);
  return m ? m[0] : alias;
}

export function requirements(job) {
  const { kinds, aliases } = postingSkills(`${job.title || ""}\n${job.description || ""}`);
  const index = skillIndex(), names = {};
  for (const s of Object.keys(kinds)) if (index[s]) names[s] = index[s].name;
  const by = (k) => Object.entries(kinds).filter(([, v]) => v === k).map(([s]) => s);
  return { required: by("req"), preferred: by("pref"), mentioned: by("any"), aliases: [...aliases].sort(), names };
}

export function fit(job, levels) {
  const req = requirements(job);
  const row = (s) => ({ id: s, name: req.names[s] || s, level: levels[s] || 0, have: (levels[s] || 0) >= 2 });
  const required = req.required.map(row), preferred = req.preferred.map(row), mentioned = req.mentioned.map(row);
  const basis = required.length ? required : mentioned;
  const total = 2 * basis.length + preferred.length;
  const got = 2 * basis.filter((r) => r.have).length + preferred.filter((r) => r.have).length;
  return { score: total ? Math.round((100 * got) / total) : null, required, preferred, mentioned: required.length ? mentioned : [], basis: required.length ? "requirements section" : "whole posting", aliases: req.aliases };
}

export function draft(record, master) {
  const jobText = `${record.title || ""}\n${record.description || ""}`;
  const req = requirements(record), aliasSkill = matcher().aliasSkill, bySkill = {};
  for (const a of req.aliases) (bySkill[aliasSkill[a]] ||= new Set()).add(a);
  const asked = req.required.length ? req.required : req.mentioned;
  const strong = new Set(asked.flatMap((s) => [...(bySkill[s] || [])]));
  const weak = new Set(req.preferred.flatMap((s) => [...(bySkill[s] || [])]));
  const counts = {};
  for (const w of (jobText.toLowerCase().match(WORD) || []).filter((w) => !STOP.has(w))) { const s = stem(w); counts[s] = (counts[s] || 0) + 1; }
  const jobStems = new Set(Object.entries(counts).filter(([, n]) => n >= 2).map(([w]) => w));
  const score = (text, tags = []) => {
    const padded = ` ${norm(text)} `;
    let p = 3 * [...strong].filter((a) => padded.includes(` ${a} `)).length + 2 * [...weak].filter((a) => padded.includes(` ${a} `)).length;
    p += Math.min(6, 0.5 * [...stems(`${text} ${tags.join(" ")}`)].filter((s) => jobStems.has(s)).length);
    if (tags.includes("built")) p += 4;
    if (tags.includes("results")) p += 2;
    return p;
  };
  const experience = [];
  (master.experience || []).forEach((e, pos) => {
    const ready = (e.bullets || []).filter((b) => (b.confidence || "ready") === "ready");
    const ranked = ready.map((b, i) => [b, score(`${b.label || ""} ${b.text || ""}`, b.tags || []), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map((x) => x[0]);
    const keep = ranked.slice(0, pos === 0 ? 8 : 2);
    if (keep.length) experience.push({ id: e.id, bullets: keep.map((b) => b.id) });
  });
  const projects = (master.projects || []).filter((p) => (p.confidence || "ready") === "ready").map((p, i) => [p, score(`${p.name || ""} ${p.tagline || ""} ${p.text || ""} ${p.tech || ""}`, p.tags || []), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map((x) => x[0]);
  const jobNorm = ` ${norm(jobText)} `, groups = {};
  for (const s of master.skills || []) {
    const named = [s.name, ...(s.aliases || [])].some((n) => norm(n) && jobNorm.includes(` ${norm(n)} `));
    const level = s.level || "used";
    if (level === "course" && !named) continue;
    (groups[s.group || "Other"] ||= []).push([named, level === "used", s.name]);
  }
  const skillGroups = Object.entries(groups).map(([g, items]) => {
    items = items.map((x, i) => [...x, i]).sort((a, b) => (Number(!a[0]) - Number(!b[0])) || (Number(!a[1]) - Number(!b[1])) || a[3] - b[3]);
    return [items.filter((x) => x[0]).length, g, items.map((x) => x[2]).slice(0, 8)];
  }).map((x, i) => [...x, i]).sort((a, b) => b[0] - a[0] || a[3] - b[3]);
  const jobStemSet = stems(jobText);
  const certs = (master.certifications || []).map((c, i) => [c, [...stems(c.name || "")].filter((s) => jobStemSet.has(s)).length, i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map((x) => x[0]);
  const role = classify(record.title || "");
  const summaries = master.summaries || {};
  const summary = summaries[SUMMARY_FOR[role] || "ai"] || Object.values(summaries)[0] || "";
  const keywords = [];
  const byLen = (x, y) => y.length - x.length || x.localeCompare(y);
  for (const a of [...[...strong].sort(byLen), ...[...weak].sort(byLen)]) {
    const w = asWritten(a, jobText);
    if (!GENERIC.has(a) && !keywords.some((k) => k.toLowerCase() === w.toLowerCase())) keywords.push(w);
  }
  return {
    job: { number: record.number, company: record.company || "", title: record.title || "", url: record.url || "", keywords: keywords.slice(0, 15) },
    summary: String(summary).trim(), sections: [...SECTIONS], experience,
    projects: projects.slice(0, 2).map((p) => p.id), skills: skillGroups.slice(0, 6).map(([, g, items]) => ({ group: g, items })),
    education: { show_courses: COURSES_FOR.has(role) }, publications: (master.publications || []).map((p) => p.id), certifications: certs.slice(0, 3).map((c) => c.id),
  };
}

export function notes(record, tailored, master, levels) {
  const f = fit(record, levels);
  const chosenIds = new Set((tailored.experience || []).flatMap((e) => (e.bullets || []).map((b) => (typeof b === "string" ? b : b.id))));
  const chosen = (master.experience || []).flatMap((e) => e.bullets || []).filter((b) => chosenIds.has(b.id));
  const detect = Object.fromEntries(CATALOG.skills.map((s) => [s.id, (s.detect || []).map(norm)]));
  const lines = [`# ${record.title || ""} at ${record.company || ""} (job ${record.number})`, "", `Apply here: ${record.url || ""}`, "", `**Fit: ${f.score ?? "?"}%** of the skills this posting asks for (based on its ${f.basis}).`, "", "## Fit", "", "| The posting asks for | Your evidence |", "|---|---|"];
  const gaps = [];
  for (const row of [...f.required, ...f.preferred, ...f.mentioned]) {
    const ev = chosen.find((b) => (detect[row.id] || []).some((a) => ` ${norm(`${b.label || ""} ${b.text}`)} `.includes(` ${a} `)));
    if (ev) lines.push(`| ${row.name} | ${ev.label || ev.text.slice(0, 60)} |`);
    else if (row.have) lines.push(`| ${row.name} | In your skills list. Be ready with an example. |`);
    else { lines.push(`| ${row.name} | **Gap** |`); gaps.push(row.name); }
  }
  lines.push("", "## Gaps (say these plainly if asked)", "");
  lines.push(...(gaps.length ? gaps.map((g) => `- ${g}: you have not used this yet. Say what you would do to learn it fast.`) : ["- None found in the skills list. Check the posting yourself."]));
  if (record.years_min) lines.push(`- The posting asks for ${record.years_label}. Point to what you built, not the years.`);
  lines.push("", "## Be ready for", "");
  const qs = chosen.filter((b) => b.prepare).map((b) => b.prepare).slice(0, 6);
  lines.push(...(qs.length ? qs.map((q) => `- ${q}`) : ["- Walk through your strongest project for two minutes."]));
  lines.push("", "## Form answers", "");
  const ans = (master.answers || []).filter((a) => a.question);
  lines.push(...(ans.length ? ans.map((a) => `- **${a.question}** ${a.answer}`) : ["- Add your standard answers on the Profile page (Form answers)."]));
  lines.push("", "## Do not claim", "", "- Anything not in your resume for this job. Every line must be explainable without notes.", "");
  return lines.join("\n");
}
