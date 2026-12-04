// What the AI is asked to do. Every task goes through the agent (memory, activity, JSON repair), sends
// only what the step needs, and every resume text it returns still passes the fact check before use.
import * as agent from "./agent.js";
import { Master, checkReport, numbers } from "../core/resume.js";
import { KINDS, COSTS, TRUSTS, STAGES } from "../core/learn.js";
import { matchChoice, cleanPrecheck } from "../learn/course.js";

const RULES = `Rules you must follow:
- Use only facts given below. Never add a tool, number, employer, duty, result or skill that is not in the facts.
- Keep every number exactly as written in the facts.
- Plain, simple English. Short sentences. No buzzwords, no exaggeration.
- If something was built by directing AI coding agents, say so honestly.`;
const PLAIN = "Write in plain, simple English for a reader who is not a native speaker. Short sentences.";
// How Markdown must look, so code shows correctly in the app.
const MD = "Markdown rules: put code in fenced blocks, with the opening ``` and a language name (```python) on its own line and the closing ``` on its own line. Use single backticks only for short code inside a sentence (`len(x)`). Never leave a backtick unclosed.";

const cut = (s, n) => String(s || "").slice(0, n);
const pick = (p) => (typeof p === "string" ? p : p.id);
const factLine = (b) => {
  const f = b.facts || {};
  const extra = [f.did, f.tools && `tools: ${f.tools}`, f.result && `result: ${f.result}`, f.how === "ai" && "built by directing AI coding agents"].filter(Boolean).join("; ");
  return `${b.label ? b.label + ": " : ""}${b.text || ""}${extra ? ` (${extra})` : ""}`;
};
function factsFor(master, tailored) {
  const m = master.data, lines = [];
  const exp = tailored?.experience || (m.experience || []).map((e) => ({ id: e.id, bullets: (e.bullets || []).filter((b) => (b.confidence || "ready") === "ready").map((b) => b.id) }));
  for (const e of exp) {
    const job = master.experience[e.id];
    if (!job) continue;
    lines.push(`## ${job.title}, ${job.company} (${job.dates || ""})`);
    for (const b of e.bullets || []) { const x = master.bullets[pick(b)]?.[1]; if (x) lines.push(`- [${x.id}] ${factLine(x)}`); }
  }
  const projects = tailored?.projects || (m.projects || []).filter((p) => (p.confidence || "ready") === "ready").map((p) => p.id);
  for (const p of projects) { const x = master.projects[pick(p)]; if (x) lines.push(`## Project ${x.name}: ${x.text} Tech: ${x.tech || ""}`); }
  lines.push(`## Skills: ${(m.skills || []).map((s) => `${s.name}${s.level && s.level !== "used" ? ` (${s.level})` : ""}`).join(", ")}`);
  for (const ed of m.education || []) lines.push(`## Education: ${ed.degree}, ${ed.school} (${ed.dates || ""})`);
  for (const p of m.publications || []) lines.push(`## Publication: ${p.title}, ${p.venue || ""} ${p.date || ""}`);
  return lines.join("\n");
}
const jobBrief = (job) => `Job: ${job.title} at ${job.company}\nPlace: ${job.location || "not stated"}\n\nPosting:\n${cut(job.description, 7000)}`;
const clone = (x) => JSON.parse(JSON.stringify(x));

// ------------------------------------------------------------ resumes and applications

// Reword chosen lines (and the summary) in the job's words. Lines that fail the fact check go back to the original.
export async function reword(job, masterData, tailored, task = null) {
  const master = new Master(masterData);
  const ids = (tailored.experience || []).flatMap((e) => (e.bullets || []).map(pick)).filter((id) => master.bullets[id]);
  const out = await agent.run({ tier: "heavy", uses: ["cv", "jobs"],
    area: `applications:${job.number}`, title: `Reword the resume for ${job.company}`, task,
    did: `reworded ${ids.length} lines for ${job.title}`,
    prompt: `${RULES}
- Rewrite each resume line so it uses the words this job posting uses, where the facts allow. Keep each line about the same length.
- Also write a 2 to 3 line summary for this job from the facts only.
- Answer with JSON only: {"summary": "...", "lines": {"line-id": "new text", ...}}

${jobBrief(job)}

Facts (each line starts with its id in brackets):
${factsFor(master, tailored)}`,
  });
  const result = clone(tailored), report = { kept: [], reverted: [], summary: null };
  for (const e of result.experience || []) {
    e.bullets = (e.bullets || []).map((b) => {
      const id = pick(b), text = out.lines?.[id];
      if (!text || !ids.includes(id)) return b;
      const r = checkReport({ summary: "", experience: [{ id: e.id, bullets: [{ id, text }] }], projects: [], skills: [], certifications: [], publications: [] }, master);
      if (r.ok) { report.kept.push(id); return { id, text }; }
      report.reverted.push({ id, why: r.problems[0] });
      return b;
    });
  }
  if (out.summary) {
    const r = checkReport({ summary: out.summary, experience: [], projects: [], skills: [] }, master);
    if (r.ok) { result.summary = out.summary.trim(); report.summary = "kept"; } else report.summary = r.problems[0];
  }
  return { tailored: result, report };
}

// Read any job text the user pastes.
export async function parseJob(text, url = "") {
  return agent.run({ tier: "light", uses: ["jobs"],
    area: "jobs", title: "Read a job posting", remember: false, maxTokens: 1500,
    prompt: `Read this job posting and answer with JSON only:
{"title": "", "company": "", "location": "", "remote": true|false|null, "years_min": number|null, "skills": ["..."], "pay": "as printed or empty", "summary": "two plain sentences"}
Use only what the posting says. Empty string or null when it does not say.
${url ? `Link: ${url}\n` : ""}
Posting:
${cut(text, 12000)}`,
  });
}

// Cover note, "why this company", recruiter message, and answers to form questions.
export async function writing(kind, job, masterData, tailored, extra = "") {
  const master = new Master(masterData);
  const asks = {
    cover: "Write a short cover note (under 180 words) for this job. Open with why this role fits, give two facts as proof, end with a simple thank-you. No address lines.",
    why: "Write 3 to 4 sentences answering 'Why do you want to work here?' Use only what the posting says about the company and the facts below. If the posting says little about the company, add a note in brackets.",
    recruiter: "Write a polite message to a recruiter or engineer at this company, under 90 words, asking about this role. Mention one fact that fits the job.",
    answers: `Answer these application form questions, one by one, under 120 words each. Use the saved answers when a question matches one. If a question needs a fact that is not given, write [YOU MUST FILL THIS IN] instead of guessing.\n\nQuestions:\n${extra}`,
  };
  const saved = (masterData.answers || []).map((a) => `- ${a.question}: ${a.answer}`).join("\n");
  const out = await agent.run({ tier: "heavy", uses: ["cv", "jobs", "notes"],
    area: `applications:${job.number}`, title: { cover: "Cover note", why: "Why this company", recruiter: "Recruiter message", answers: "Form answers" }[kind], did: `wrote: ${kind}`,
    prompt: `${RULES}\n\n${asks[kind]}\nAnswer with JSON: {"text": "the finished text"}\n\n${jobBrief(job)}\n\nFacts:\n${factsFor(master, tailored)}\n\nSaved answers:\n${saved || "(none)"}\n\nCandidate name: ${master.person.name || ""}`,
  });
  return String(out.text || "").trim();
}

// Interview preparation for one job (Markdown).
export async function interviewPrep(job, masterData, tailored, fit) {
  const master = new Master(masterData);
  const gaps = [...(fit?.required || []), ...(fit?.preferred || []), ...(fit?.mentioned || [])].filter((r) => !r.have).map((r) => r.name);
  const out = await agent.run({ tier: "heavy", uses: ["cv", "jobs"],
    area: `applications:${job.number}`, title: `Interview prep for ${job.company}`, did: "wrote interview prep",
    prompt: `${RULES}

Prepare this candidate for interviews for this job. Put Markdown in the JSON field "text":
## Likely questions (8 to 10) — each with why they ask it and an answer outline in 3 bullets using only the facts.
## Technical topics to revise — one line each.
## Gaps and how to talk about them — an honest line each, and what to learn first.
## Questions to ask them (3)
Answer with JSON: {"text": "..."}

Gaps found by the app: ${gaps.join(", ") || "none"}

${jobBrief(job)}

Facts:
${factsFor(master, tailored)}`,
  });
  return String(out.text || "").trim();
}

// ------------------------------------------------------------ master CV: facts in, writing out

// Turn the fact fields of one line into a resume line. The line is offered only if it passes the fact check.
export async function writeLine(masterData, entryId, bullet) {
  const f = bullet.facts || {};
  const facts = [f.did && `What was done: ${f.did}`, f.tools && `Tools: ${f.tools}`, f.result && `Result: ${f.result}`, f.how === "ai" ? "How: built by directing AI coding agents from written specifications, and tested every result" : "How: written by hand", bullet.text && `Current line: ${bullet.text}`].filter(Boolean).join("\n");
  const out = await agent.run({ tier: "heavy", uses: ["cv"],
    area: "profile", title: "Write a resume line from your facts", did: "wrote one resume line from facts", maxTokens: 800,
    prompt: `${RULES}
Write ONE strong resume line (max 30 words) from these facts. Start with a verb. Include the result if given. Also give a 2 to 4 word label.
Answer with JSON: {"label": "...", "text": "..."}

${facts}`,
  });
  const text = String(out.text || "").trim();
  return { label: String(out.label || "").trim(), text, check: checkLine(masterData, entryId, bullet, text) };
}
// Fact check one new line against the master CV without that line's old text (only its facts count).
export function checkLine(masterData, entryId, bullet, text) {
  const data = clone(masterData);
  const entry = (data.experience || []).find((e) => e.id === entryId);
  if (!entry) return { ok: false, problems: ["Save the experience entry first."] };
  let b = (entry.bullets || []).find((x) => x.id === bullet.id);
  if (!b) { b = { ...bullet }; (entry.bullets ||= []).push(b); }
  const f = bullet.facts || {};
  b.text = [f.did, f.tools, f.result].filter(Boolean).join(". ") || bullet.text || "";
  b.facts = {};
  b.confidence = "ready";
  return checkReport({ summary: "", experience: [{ id: entryId, bullets: [{ id: b.id, text }] }], projects: [], skills: [], certifications: [], publications: [] }, new Master(data));
}

// Summaries are written by the AI from the facts, for each kind of job. Each one is fact-checked.
export async function writeSummaries(masterData, kinds = ["general", "ai", "voice", "robotics"]) {
  const master = new Master(masterData);
  const out = await agent.run({ tier: "heavy", uses: ["cv"],
    area: "profile", title: "Write your summaries", did: `wrote summaries: ${kinds.join(", ")}`,
    prompt: `${RULES}
Write a 2 to 3 line resume summary for each kind of job below, using only the facts. Lead with the strongest fact for that kind of job. No "passionate", no "results-driven".
Kinds: ${kinds.join(", ")} (general = any engineering job).
Answer with JSON: {"summaries": {"general": "...", ...}}

Facts:
${factsFor(master, null)}`,
  });
  const result = {};
  for (const [k, text] of Object.entries(out.summaries || {})) {
    const r = checkReport({ summary: String(text), experience: [], projects: [], skills: [] }, master);
    result[k] = { text: String(text).trim(), ok: r.ok, problem: r.problems[0] || null };
  }
  return result;
}

// ------------------------------------------------------------ job search settings

export async function suggestTitles(domains, current, seenTitles = []) {
  return agent.run({ tier: "light", uses: ["jobs"],
    area: "settings", title: "Suggest job titles", did: `suggested titles for ${domains.join(", ")}`, maxTokens: 1500,
    prompt: `A job seeker (early career engineer, about 0 to 2 years of experience) wants jobs in these areas: ${domains.join(", ")}.
They already search for: ${current.join(", ") || "(nothing)"}.
${seenTitles.length ? `Titles seen in their recent job searches (with counts): ${seenTitles.slice(0, 40).join("; ")}.` : ""}
Suggest more title words that real job postings use for these areas, and words that mark jobs they should avoid.
Answer with JSON: {"role_words": ["short title words like 'engineer'"], "focus_words": ["area words like 'llm', 'robotics'"], "avoid": ["senior", "..."], "why": "one line"}`,
  });
}

// Title words for one kind of job (your own kind of job on the Job market page).
export async function roleWords(name, current = [], seenTitles = []) {
  return agent.run({ tier: "light", uses: ["jobs"],
    area: "market", title: `Title words for ${name}`, did: `suggested title words for "${name}"`, maxTokens: 1200,
    prompt: `Job ads for the kind of job "${cut(name, 80)}" use several titles. List the title words and short title phrases employers really use for it (any country, mostly India and remote), and 3 to 6 related kinds of job worth tracking too.
${current.length ? `Already used: ${current.join(", ")}.` : ""}
${seenTitles.length ? `Titles seen in the user's postings: ${seenTitles.slice(0, 30).join("; ")}.` : ""}
Keep each phrase short (1 to 4 words, lower case). Do not include seniority words like "senior" or "lead".
Answer with JSON: {"match": ["title phrases"], "related": [{"name": "Related kind of job", "match": ["title phrases"]}], "why": "one plain line"}`,
  });
}

// ------------------------------------------------------------ learning

export async function tutor(question, context) {
  const out = await agent.run({ tier: "light", uses: ["learning"],
    area: `learning:${context.skillId || context.skill}`, title: "Learning help", did: `answered: ${cut(question, 80)}`, maxTokens: 2500,
    prompt: `The learner is studying "${context.skill}" (${context.stage || ""}). Lesson: ${context.goal || ""}.
${PLAIN} ${MD} Use a short example. Put Markdown in "text".
Answer with JSON: {"text": "..."}

Question: ${question}`,
  });
  return String(out.text || "").trim();
}

// How people learn best, built into every course: clear goals, a check of what you already know, short
// lessons that go explanation → worked example → partly worked example → practice → recall quiz → summary,
// mixed review of earlier lessons, a unit test with a mastery bar, a real project, and spaced review.
const learningDesign = ({ pass = 0.8, review = true, minutes = 0 } = {}) => `Design rules (from learning research):
- Each unit starts with 3 to 5 objectives, each a thing the learner can DO at the end ("You can ...").
- Order lessons so each builds on the one before; small steps; ${minutes ? `each lesson takes about ${minutes} minutes` : "no lesson longer than 60 minutes"}.
- Every lesson: explanation, a fully worked example, a partly worked example the learner completes, practice, a short recall quiz, a summary.
${review ? "- Every third lesson mixes in review of earlier lessons (interleaving).\n" : ""}- The unit ends with a test (pass mark ${Math.round(pass * 100)}%) and a real project that someone could show an employer.`;

// ------------------------------------------------------------ course builder options
// Every learning prompt below takes optional options from the course builder; without them the prompts are
// the same as before. style: {language, difficulty: gentle|balanced|challenging, examples, depth: short|
// standard|deep, quiz: recall questions per lesson}. task: an Activity task to log into (one per course build).
const oneLine = (x, n) => cut(String(x || "").replace(/[\r\n"`]+/g, " ").replace(/\s+/g, " ").trim(), n);
const isEnglish = (lang) => !lang || /^(english|en|en-\w+)$/i.test(lang);
export function plainFor(style = {}) {
  const lang = oneLine(style.language, 40);
  return isEnglish(lang) ? PLAIN : `Write every text value in plain, simple ${lang} for a learner who reads ${lang}. Short sentences. Keep the JSON keys, code, code names and standard technical terms in English.`;
}
const LEVEL_LINES = { gentle: "Difficulty: gentle. Small steps, friendly numbers, a hint for every task, no trick questions.", challenging: "Difficulty: challenging. Fewer hints, realistic messy inputs, more edge cases, and harder final tasks." };
export function styleLines(style = {}) {
  const ex = oneLine(style.examples, 160);
  return [LEVEL_LINES[style.difficulty] || "", ex ? `Take examples and situations from: ${ex}.` : ""].filter(Boolean).join("\n");
}
const WORDS = { short: "200 to 400", standard: "350 to 700", deep: "700 to 1200" };
const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
// When the course builder passes its task, each call logs into it (quietly: the builder logs its own steps).
const via = (o) => (o?.task ? { task: o.task, quiet: true } : {});
const strs = (list, n) => (Array.isArray(list) ? list : []).filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()).slice(0, n);
// Test questions in the one shape every test uses (unit tests, the final exam, pre-checks): a choice question
// needs 2 to 6 choices and an answer that is one of them; a code question needs assert lines (callers run the
// solution before keeping it). A code question in a course without code is dropped.
export function cleanQuestions(list, { code = false, max = 10, prefix = "t" } = {}) {
  const out = [];
  for (const q of Array.isArray(list) ? list : []) {
    if (out.length >= max) break;
    if (!q || typeof q !== "object" || !q.q) continue;
    const base = { id: `${prefix}${out.length + 1}`, level: clampInt(q.level, 1, 5, 1), q: String(q.q), why: String(q.why || ""), ...(q.unit != null && Number.isFinite(Number(q.unit)) ? { unit: clampInt(q.unit, 1, 99, 1) } : {}) };
    if (q.kind === "code") {
      if (!code) continue;
      const tests = (Array.isArray(q.tests) ? q.tests : []).map(String).filter((t) => /^\s*assert\b/.test(t));
      if (!tests.length || !q.solution) continue;
      out.push({ ...base, kind: "code", choices: [], answer: "", starter: String(q.starter || ""), tests, solution: String(q.solution) });
      continue;
    }
    const choices = (Array.isArray(q.choices) ? q.choices : []).map(String).filter((c) => c.trim()).slice(0, 6), answer = matchChoice(choices, q.answer);
    if (choices.length < 2 || answer == null) continue;
    out.push({ ...base, kind: "choice", choices, answer, starter: "", tests: [], solution: "" });
  }
  return out;
}

// The plan of a course: units (one per stage) with 4 to 8 lessons each, using vetted resources first.
// shape (optional, from the course builder): {from, to} stages, lessons: [fewest, most] per unit, minutes per
// lesson, review (mix in review lessons, default on), pass (pass mark), style, task.
export async function courseOutline(skill, stages, resources, levelNow, search, intake = "", goalJobs = "", shape = {}) {
  const list = resources.map((r) => `- [${r.id}] ${r.title} (${r.kind}, ${r.cost}, by ${r.by || "?"}, stage ${r.level})${r.found ? " — public find, use it only if it fits" : ""}`).join("\n");
  const levels = stages.map((st) => st.level), last = levels.length ? Math.max(...levels) : 4;
  const to = clampInt(shape.to ?? last, 0, last, last), from = Math.min(clampInt(shape.from ?? levelNow, 0, last, 0), to);
  const [few, many] = Array.isArray(shape.lessons) ? [clampInt(shape.lessons[0], 1, 10, 4), clampInt(shape.lessons[1], 1, 10, 8)] : [4, 8];
  const minutes = clampInt(shape.minutes, 0, 120, 0), review = shape.review !== false, style = shape.style || {};
  const name = (lv) => stages.find((st) => st.level === lv)?.name || STAGES[lv] || `stage ${lv}`;
  const range = shape.from == null && shape.to == null ? "from the learner's level up" : `from stage ${from} (${name(from)}) to stage ${to} (${name(to)}), and no others`;
  const out = await agent.run({ tier: "heavy", uses: ["learning"], ...via(shape),
    area: `course:${skill.id}`, title: `Plan the course: ${skill.name}`, search, maxTokens: 12000,
    did: `planned a course for ${skill.name} from level ${levelNow}`, facts: `${resources.length} vetted resources offered${intake ? "; used the learner's answers" : ""}`,
    prompt: `Design a complete course for "${skill.name}" that takes this learner from where they are to job-ready${goalJobs ? ` for: ${goalJobs}` : ""}. Their level: ${levelNow} of ${stages.length} stages done.
Stages: ${stages.map((s) => `${s.level} ${s.name}: ${s.goal}`).join(" | ")}
${intake ? `What the learner told us:\n${intake}\nFit the course to these answers (their goal, what they know, time, formats, project interest).` : ""}
${[isEnglish(oneLine(style.language, 40)) ? "" : plainFor(style), styleLines(style)].filter(Boolean).join("\n")}

${learningDesign({ pass: shape.pass, review, minutes })}

Resources (use their ids; give each lesson 1 to 3 that fit it):
${list || "(none)"}
${search ? "You may search for more, only from official docs, universities, well-known experts, and highly cited papers. Give real links." : "Do not invent links. A resource not in the list needs an exact official link you are sure of; otherwise leave the url empty."}

Make one unit per stage ${range}. Each unit: objectives, 3 quick pre-check questions (a learner who gets all 3 right may skip ahead), ${few === many ? few : `${few} to ${many}`} lessons, then a "prove_it" project.
Answer with JSON:
{"units": [{"stage": 0, "title": "", "goal": "one line", "objectives": ["You can ..."], "precheck": [{"q": "", "choices": ["4 options"], "answer": "exact right choice"}], "lessons": [{"title": "", "goal": "one line", "minutes": ${minutes || 30}, "practice": "code|quiz", "review_of": [${review ? '"titles of earlier lessons mixed in, if any"' : ""}], "resources": [{"id": "vetted id or empty", "title": "", "url": "", "why": ""}]}], "prove_it": {"task": "", "rubric": ["3 to 5 checks"]}}]}`,
  });
  if (!Array.isArray(out.units) || !out.units.length) throw new agent.AgentError("The answer had no units. Try again.");
  return out.units;
}

// The text of one lesson, built from what its resources say (when their text could be read), in our own words.
// style (optional, from the course builder): language, difficulty, examples, depth, quiz (questions), task.
export async function lessonContent(skill, unit, lesson, resources, readings = [], intake = "", style = {}) {
  const src = readings.filter((r) => r.text).map((r, i) => `[${i + 1}] ${r.title} (${r.url})\n${cut(r.text, 5000)}`).join("\n\n---\n\n");
  const depth = WORDS[style.depth] ? style.depth : "standard", nq = style.quiz ? clampInt(style.quiz, 2, 10, 5) : 0;
  const out = await agent.run({ tier: "heavy", uses: ["learning"], ...via(style),
    area: `course:${skill.id}`, title: `Write the lesson: ${lesson.title}`, did: `wrote lesson "${lesson.title}"`, maxTokens: depth === "deep" ? 14000 : 9000, facts: `${readings.filter((r) => r.text).length} resource texts read`,
    prompt: `Write a lesson for the course "${skill.name}", unit "${unit.title}". Lesson: "${lesson.title}" — goal: ${lesson.goal}.
${unit.objectives?.length ? `Unit objectives: ${unit.objectives.join("; ")}` : ""}
${lesson.review_of?.length ? `Also mix in a short review of: ${lesson.review_of.join(", ")}.` : ""}
${intake ? `About the learner: ${cut(intake, 800)}` : ""}
${plainFor(style)} Teach, do not just list. Use realistic examples from real work.
${styleLines(style)}
How to teach: start with a short hook (why this matters in a real job). In the worked example, show the reasoning at each step: what you look at, what you decide and why, not only the result. End with "check yourself" statements the learner can tick, tied to the unit objectives, and one real-world task they can do alone in 30 to 60 minutes.
${src ? `Build the lesson from these sources. Summarise and explain them in your own words (never copy more than a few words), cover everything important they teach for this lesson, and say which source each part comes from.\n\nSOURCES:\n${src}` : `Resources the learner will also use: ${resources.map((r) => r.title).join("; ") || "none"}.`}
${MD}
Answer with JSON:
{"hook": "2 or 3 sentences: why this matters in real work, with one concrete situation", "explain": "Markdown, ${WORDS[depth]} words, short sections with headings", "key_ideas": ["4 to 6 short points"], "example": "Markdown: a fully worked example, step by step, saying why at each step (code in fenced blocks when it helps)", "faded": {"task": "a similar problem with some steps left for the learner", "steps": "Markdown: the worked steps with 1 to 3 parts replaced by ____", "answer": "the missing parts"}, "quiz": [{"q": "a recall question", "choices": ["4 options"], "answer": "exact right choice", "why": "one sentence"}], "summary": "3 to 5 sentences", "mistakes": ["2 to 3 common mistakes"], "check_yourself": ["3 to 5 statements starting with 'I can', tied to the unit objectives"], "real_task": "one real-world task to do alone (30 to 60 minutes), with what a good result looks like", "next": ["2 to 3 things to learn after this, including newer developments"], "sources_used": [{"n": 1, "title": "", "url": "", "what": "what this lesson took from it"}]}
${nq ? `The quiz has exactly ${nq} questions.` : "The quiz has 3 to 5 questions."}`,
  });
  const quiz = (out.quiz || []).filter((q) => q?.q && Array.isArray(q.choices) && q.choices.length).map((q) => ({ ...q, choices: q.choices.map(String), answer: matchChoice(q.choices, q.answer) ?? String(q.answer ?? "") }));
  return { hook: String(out.hook || ""), check_yourself: (out.check_yourself || []).filter((x) => typeof x === "string").slice(0, 6), real_task: String(out.real_task || ""), explain: out.explain || "", key_ideas: out.key_ideas || [], example: out.example || "", faded: out.faded?.steps ? out.faded : null, quiz: quiz.slice(0, Math.max(5, nq)), summary: out.summary || "", mistakes: out.mistakes || [], next: out.next || [], sources_used: (out.sources_used || []).filter((x) => x?.title).slice(0, 6) };
}

// Questions to ask before building a course (or searching for resources), fitted to the skill and learner.
export async function intakeQuestions(skill, levelNow, goalJobs = "", forResources = false) {
  const out = await agent.run({ tier: "light", uses: ["learning"],
    area: `course:${skill.id}`, title: `Questions before ${forResources ? "searching" : "building"}: ${skill.name}`, maxTokens: 3000, did: `asked intake questions for ${skill.name}`, remember: false,
    prompt: `Before ${forResources ? "searching for learning resources" : "building a course"} on "${skill.name}" (${skill.why || ""}), ask the learner ${forResources ? "3 to 4" : "5 to 7"} short questions so the result fits them. Their current level: ${levelNow} of 5.${goalJobs ? ` Their target jobs: ${goalJobs}.` : ""}
${PLAIN}
${forResources ? "Ask about: preferred formats, free only or paid allowed, depth (overview or deep), and what they want to learn next." : "Ask about: their goal, what they already know, hours a week, preferred formats, a project they would like to build. Also include 3 quick \"check\" questions that test real knowledge from easy to medium, each with one right answer."}
Answer with JSON: {"questions": [{"id": "short-id", "text": "", "kind": "choice|multi|text|check", "options": ["for choice, multi and check"], "answer": "for check only: the exact right option"}]}`,
  });
  return (out.questions || []).filter((q) => q?.text).slice(0, 9);
}

// The end-of-unit test: covers every lesson, mixes question types, pass mark 80%.
// o (optional, from the course builder): n questions, code (false = no code questions), style, task.
export async function unitTest(skill, unit, lang, o = {}) {
  const code = (lang === "python" || lang === "sql") && o.code !== false;
  const n = o.n ? clampInt(o.n, 4, 20, 10) : 0, codeN = n ? Math.max(1, Math.min(3, Math.round(n / 5))) : 2;
  const out = await agent.run({ tier: "heavy", uses: ["learning"], ...via(o),
    area: `course:${skill.id}`, title: `Unit test: ${unit.title}`, maxTokens: n > 12 ? 12000 : 9000, did: `wrote the unit test for ${unit.title}`,
    prompt: `Write the end-of-unit test for "${unit.title}" in the course "${skill.name}". ${plainFor(o.style)}
${styleLines(o.style)}
Objectives: ${(unit.objectives || []).join("; ") || unit.goal || ""}
Lessons: ${unit.lessons.map((l) => l.title).join("; ")}
${n ? `${n} questions` : "8 to 10 questions"} that together cover every objective. Mostly "choice" (4 options, one right answer) testing understanding and use, not word memory.${code ? ` Include ${codeN} "code" question${codeN > 1 ? "s" : ""} (${lang === "sql" ? "Python functions that run SQL with sqlite3" : "Python functions"}): starter code with the signature and "pass", 3 standalone assert lines calling the function with literal inputs, and a solution that passes them.` : ""}
Answer with JSON: {"questions": [{"level": 1, "kind": "choice|code", "q": "", "choices": ["..."], "answer": "exact right choice text", "starter": "", "tests": [""], "solution": "", "why": "one sentence explanation"}]}`,
  });
  return cleanQuestions(out.questions, { code, max: n || 10, prefix: "t" }).map((q) => ({ ...q, level: 1 }));
}

// A set of practice exercises. For Python and SQL each has starter code and hidden tests that run in the page.
export async function exercises(skill, lesson, count = 8, lang = "python", { avoid = [], missed = [], focus = "", style = {}, task = null } = {}) {
  const code = lang === "python" || lang === "sql";
  const fresh = avoid.length ? `\nThese were asked before; write DIFFERENT exercises (new situations and inputs, same goals):\n${avoid.slice(0, 30).map((a) => `- ${cut(a, 120)}`).join("\n")}` : "";
  const weak = missed.length ? `\nThe learner got these wrong; include exercises that practise the same idea in a new way:\n${missed.slice(0, 10).map((a) => `- ${cut(a, 120)}`).join("\n")}` : "";
  const one = focus ? `\nWrite a replacement for this exercise: same skill, a different situation: ${cut(focus, 300)}` : "";
  const extra = styleLines(style);
  const out = await agent.run({ tier: "heavy", uses: ["learning"], ...via({ task }),
    area: `course:${skill.id}`, title: `Write ${count} exercises: ${lesson.title}`, did: `wrote ${count} ${lang} exercises for "${lesson.title}"`, maxTokens: count > 8 ? 12000 : 9000,
    prompt: `Write ${count} short practice exercises for the lesson "${lesson.title}" (${lesson.goal}) in the course "${skill.name}". Start easy, end harder. ${plainFor(style)} ${MD}${extra ? `\n${extra}` : ""}${fresh}${weak}${one}
${code ? `Language: ${lang === "sql" ? "SQL, run through Python's sqlite3 (write the solution as a Python function that runs SQL on a connection given to it)" : "Python 3 (standard library only, no input(), no files, no network)"}.
Each exercise: one function that takes inputs (parameters) and returns a result. Starter code has the signature, a short docstring and "pass". Give 3 to 5 tests as plain Python assert lines. Each test must stand alone on one line: it calls the function (or class) directly with literal inputs, for example assert total([1, 2]) == 3 or assert User('A', 'a@b.c').name == 'A'. Never use variables that the solution or another test would have to create. Include one edge case (empty, zero, negative or unusual input). The solution must pass every test.
Answer with JSON: {"exercises": [{"title": "", "task": "what to do, 1 to 3 sentences", "starter": "code", "tests": ["assert f(1) == 2", "..."], "hint": "", "solution": "code"}]}`
    : `Each exercise is a short question. Use multiple choice when there is one right answer, otherwise a short written answer that an AI will grade.
Answer with JSON: {"exercises": [{"title": "", "task": "", "kind": "choice|short", "choices": ["..."], "answer": "the right choice text or a model answer", "hint": ""}]}`}`,
  });
  const list = (out.exercises || []).filter((e) => e && e.task).slice(0, count);
  if (!list.length) throw new agent.AgentError("No exercises came back. Try again.");
  return list.map((e, i) => ({ id: `ex${i + 1}`, title: e.title || `Exercise ${i + 1}`, task: e.task, starter: e.starter || "", tests: Array.isArray(e.tests) ? e.tests.filter((t) => /^\s*assert\b/.test(t)) : [], hint: e.hint || "", solution: e.solution || "", kind: code ? "code" : e.kind === "choice" ? "choice" : "short", choices: e.choices || [], answer: e.answer || "" }));
}

// A fresh recall quiz for a lesson, different from the questions asked before; more on what was missed.
export async function lessonQuiz(skill, lesson, previous = [], missed = []) {
  const out = await agent.run({ tier: "light", uses: ["learning"],
    area: `course:${skill.id}`, title: `New quiz: ${lesson.title}`, maxTokens: 2500, did: `wrote a new quiz for "${lesson.title}"`, remember: false,
    prompt: `Write 4 recall questions for the lesson "${lesson.title}" (${lesson.goal}) in the course "${skill.name}". ${PLAIN}
Test understanding and use, not word memory. Each has 4 options and one right answer, and a one-sentence explanation.
${previous.length ? `Do NOT repeat these earlier questions; ask about the same ideas from a new angle:\n${previous.slice(0, 20).map((q) => `- ${cut(q, 140)}`).join("\n")}` : ""}
${missed.length ? `The learner got these wrong; include at least two questions on the same ideas:\n${missed.slice(0, 8).map((q) => `- ${cut(q, 140)}`).join("\n")}` : ""}
Answer with JSON: {"quiz": [{"q": "", "choices": ["4 options"], "answer": "exact right choice", "why": "one sentence"}]}`,
  });
  return (out.quiz || []).filter((q) => q?.q && q.choices?.length && q.choices.includes(q.answer)).slice(0, 6);
}

// Grade a short written answer, or explain why code failed.
export async function grade(skill, exercise, answer, output = "") {
  return agent.run({ tier: "light", uses: ["learning"],
    area: `course:${skill.id}`, title: `Check your answer: ${exercise.title}`, did: `checked an answer for "${exercise.title}"`, maxTokens: 1500,
    prompt: `You are a kind, exact teacher for "${skill.name}". ${PLAIN}
Exercise: ${exercise.task}
${exercise.answer ? `Model answer: ${exercise.answer}` : ""}
${exercise.kind === "code" ? `Learner's code:\n${cut(answer, 4000)}\n\nWhat happened when it ran:\n${cut(output, 2000)}\nExplain the mistake without giving the full solution unless they are very close.` : `Learner's answer: ${cut(answer, 2000)}`}
Answer with JSON: {"correct": true|false, "feedback": "2 to 5 short sentences", "next_step": "one small thing to try"}`,
  });
}

// Review a Prove-it project against its rubric.
export async function reviewProof(skill, unit, link, notes) {
  return agent.run({ tier: "heavy", uses: ["learning"],
    area: `course:${skill.id}`, title: `Review your project: ${unit.title}`, did: `reviewed a prove-it project for ${unit.title}`, maxTokens: 2500, search: !!link,
    prompt: `Review this learner's project for the unit "${unit.title}" of "${skill.name}". ${PLAIN}
Task: ${unit.prove_it?.task || ""}
Rubric: ${(unit.prove_it?.rubric || []).join("; ")}
${link ? `Link (open it if you can): ${link}` : ""}
Learner's description: ${cut(notes, 3000)}
Be honest. Passing means every rubric check is clearly met.
Answer with JSON: {"passed": true|false, "checks": [{"check": "", "met": true|false, "note": ""}], "summary": "2 to 3 sentences", "improve": ["1 to 3 things"]}`,
  });
}

// File a resource the user adds under the right skill, stage and part of the course.
export async function classifyResource({ url, title, text }, skills, search) {
  const list = skills.map((s) => `${s.id}: ${s.name} (${s.area})`).join("\n");
  return agent.run({ tier: "light", uses: ["learning"],
    area: "resources", title: "Sort a new resource", search: search && !text, maxTokens: 1500, did: `sorted ${url}`,
    prompt: `A learner wants to add this learning resource. ${search && !text ? "Open the link and read it." : ""}
Link: ${url}
Title: ${title || "(unknown)"}
${text ? `Page text (start):\n${cut(text, 6000)}` : ""}

Pick where it belongs. Answer with JSON:
{"skill": "one id from the list", "level": 0-4, "title": "", "by": "who made it", "kind": "${KINDS.join("|")}", "cost": "${COSTS.join("|")}", "trust": "${TRUSTS.join("|")}", "part": "theory|practice|next", "module": "short module name", "hours": number, "why": "one line", "warning": "empty, or a concern (outdated, low quality, paid, marketing)"}
Levels: ${STAGES.map((s, i) => `${i} ${s}`).join(", ")}.
trust: official = made by the tool's own makers; university = a university course; expert = a well-known practitioner; platform = a known learning site; community = a known open project; unknown = cannot tell.

Skills:
${list}`,
  });
}

// Look for new, trusted resources on the web (needs a model that can search). Uses what was kept or dismissed before.
export async function findResources(skill, known, task, wants = "") {
  return agent.run({ tier: "heavy", uses: ["learning"],
    area: `learning:${skill.id}`, title: `Search the web for ${skill.name} resources`, search: true, task, maxTokens: 4000,
    did: `searched the web for ${skill.name} resources`, facts: `${known.length} already known${wants ? `; wants: ${cut(wants, 120)}` : ""}`,
    prompt: `Find up to 8 of the best current learning resources for "${skill.name}" (${skill.why || ""}) for someone aiming at a job that uses it.
${wants ? `What the learner wants: ${cut(wants, 600)}. Follow it.` : ""}
Only trusted kinds of sources: official documentation, university courses, well-known experts, respected open-source projects, highly cited papers. Prefer free. Prefer resources updated in the last 2 years. Give the real, exact link.
Do not suggest any of these (already known): ${known.slice(0, 60).join(" ")}
Answer with JSON: {"items": [{"title": "", "url": "", "by": "", "kind": "${KINDS.join("|")}", "level": 0-4, "cost": "${COSTS.join("|")}", "why": "one line: why it is good and current"}]}`,
  });
}

// Say in one line what each found resource is about, so the library shows it. Marks clear junk as not useful.
export async function describeFinds(items) {
  return agent.run({ tier: "light", uses: ["learning"],
    area: "library", title: `Describe ${items.length} new finds`, maxTokens: 3000, did: `described ${items.length} library finds`,
    prompt: `For each learning resource below, say in one plain line what it is about and who it suits, from its title, link and signal. ${PLAIN}
Mark "useful": false when it does not teach the named skill: off-topic (a word that means something else, like "agents" in AI versus support agents), opinion pieces, announcements, job ads, spam or marketing pages. Be strict: only keep what a learner of that skill would really use.
${items.map((x, i) => `${i + 1}. ${x.title} — ${x.url} — skill: ${x.skill} — ${x.signal || ""}`).join("\n")}
Answer with JSON: {"items": [{"about": "one line", "kind": "${KINDS.join("|")}", "level": 0-4, "useful": true}]} in the same order.`,
  });
}

// A placement test: 8 to 12 questions from easy (stage 1) to hard (stage 5). Code questions run in the page.
// o (optional, from the course builder): code (false = no code questions), style, task.
export async function placementTest(skill, lang, o = {}) {
  const code = (lang === "python" || lang === "sql") && o.code !== false;
  const out = await agent.run({ tier: "heavy", uses: ["learning"], ...via(o),
    area: `course:${skill.id}`, title: `Placement test: ${skill.name}`, maxTokens: 9000, did: `wrote a placement test for ${skill.name}`,
    prompt: `Write a placement test for "${skill.name}" (${skill.why || ""}) to find a learner's level. ${plainFor(o.style)}
10 questions: 2 at each stage from 1 (start from zero) to 5 (advanced), easy to hard. Stage 4 means ready for a job.
Mostly "choice" questions with 4 options and one right answer.${code ? ` Include 3 "code" questions (${lang === "sql" ? "Python functions that run SQL with sqlite3" : "Python functions"}): starter code with the signature and "pass", 3 test lines as plain asserts that call the function directly with literal inputs, and a solution that passes them.` : ""}
Answer with JSON: {"questions": [{"level": 1, "kind": "choice|code|short", "q": "the question", "choices": ["..."], "answer": "the exact right choice text, or a model answer", "starter": "", "tests": [""], "solution": ""}]}`,
  });
  return out.questions || [];
}

// ------------------------------------------------------------ more parts of a course (made by the course builder)

// Three quick pre-check questions for a unit (all right = the learner may skip ahead). For courses made from
// the catalog, or when the AI outline left them out.
export async function precheck(skill, unit, o = {}) {
  const out = await agent.run({ tier: "light", uses: ["learning"], ...via(o),
    area: `course:${skill.id}`, title: `Pre-check: ${unit.title}`, maxTokens: 2500, did: `wrote the pre-check for ${unit.title}`, remember: false,
    prompt: `Write a pre-check for the unit "${unit.title}" of the course "${skill.name}": 3 quick questions that someone who already masters this unit answers easily and a beginner cannot guess. ${plainFor(o.style)}
Objectives: ${(unit.objectives || []).join("; ") || unit.goal || ""}
Lessons: ${unit.lessons.map((l) => l.title).join("; ")}
Each question has 4 options and one right answer.
Answer with JSON: {"precheck": [{"q": "", "choices": ["4 options"], "answer": "exact right choice"}]}`,
  });
  return cleanPrecheck(out.precheck || out.questions).slice(0, 3);
}

// The final exam: the whole course in one test, the same question shape as unit tests, each question tagged
// with the unit it checks (so the result can say which units to review).
export async function finalExam(skill, c, lang, o = {}) {
  const code = (lang === "python" || lang === "sql") && o.code !== false;
  const n = clampInt(o.n, 6, 40, 20), codeN = code ? Math.max(1, Math.min(4, Math.round(n / 7))) : 0;
  const units = c.units.map((u, i) => `${i + 1}. ${u.title}: ${(u.objectives || []).join("; ") || u.goal || u.lessons.map((l) => l.title).join(", ")}`).join("\n");
  const out = await agent.run({ tier: "heavy", uses: ["learning"], ...via(o),
    area: `course:${skill.id}`, title: `Final exam: ${skill.name}`, maxTokens: n > 20 ? 16000 : 12000, did: `wrote the final exam for ${skill.name}`,
    prompt: `Write the final exam for the course "${skill.name}". ${plainFor(o.style)}
${styleLines(o.style)}
It checks the whole course: every unit gets questions in proportion to its size, and the last questions combine ideas from several units. Test understanding and use in realistic situations, not word memory.
Units and their objectives:
${units}
${n} questions. Mostly "choice" (4 options, one right answer)${codeN ? `, plus ${codeN} "code" question${codeN > 1 ? "s" : ""} (${lang === "sql" ? "Python functions that run SQL with sqlite3" : "Python functions"}): starter code with the signature and "pass", 3 standalone assert lines calling the function with literal inputs, and a solution that passes them` : ""}. Give each question the number of the unit it checks most as "unit".
Answer with JSON: {"questions": [{"unit": 1, "kind": "choice|code", "q": "", "choices": ["..."], "answer": "exact right choice text", "starter": "", "tests": [""], "solution": "", "why": "one sentence explanation"}]}`,
  });
  return cleanQuestions(out.questions, { code, max: n, prefix: "f" });
}

// A step-by-step guide for a unit's Prove-it project: steps, what to hand in, harder extras and the hours.
export async function projectGuide(skill, unit, o = {}) {
  const out = await agent.run({ tier: "heavy", uses: ["learning"], ...via(o),
    area: `course:${skill.id}`, title: `Project guide: ${unit.title}`, maxTokens: 6000, did: `wrote a project guide for ${unit.title}`,
    prompt: `Write a step-by-step guide for the project that ends the unit "${unit.title}" of the course "${skill.name}". ${plainFor(o.style)}
${styleLines(o.style)}
Project: ${unit.prove_it?.task || "Build something small that uses what the unit taught."}
How it is judged: ${(unit.prove_it?.rubric || []).join("; ") || "it works and the learner can explain it"}
What the unit taught: ${unit.lessons.map((l) => l.title).join("; ")}
Give 5 to 8 steps a learner can follow alone. Each step: a short title, what to do (Markdown, 2 to 5 sentences; code only as small hints), and how to know the step is done. Do not give the full solution.
${MD}
Answer with JSON: {"steps": [{"title": "", "do": "Markdown", "done_when": "one line"}], "deliverables": ["what to hand in or show"], "stretch": ["1 or 2 harder extras"], "hours": 6}`,
  });
  const steps = (Array.isArray(out.steps) ? out.steps : []).filter((x) => x && (x.title || x.do)).slice(0, 10).map((x) => ({ title: String(x.title || "").trim(), do: String(x.do || "").trim(), done_when: String(x.done_when || "").trim() }));
  return { steps, deliverables: strs(out.deliverables, 6), stretch: strs(out.stretch, 3), hours: clampInt(out.hours, 0, 200, 0) || null, at: new Date().toISOString() };
}

// A one-page cheat sheet and a glossary for the whole course, to look things up later.
export async function courseNotes(skill, c, o = {}) {
  const out = await agent.run({ tier: "heavy", uses: ["learning"], ...via(o),
    area: `course:${skill.id}`, title: `Cheat sheet and glossary: ${skill.name}`, maxTokens: 9000, did: `wrote the cheat sheet and glossary for ${skill.name}`,
    prompt: `Write a one-page cheat sheet and a glossary for the course "${skill.name}". ${plainFor(o.style)}
${styleLines(o.style)}
Units and lessons:
${c.units.map((u) => `- ${u.title}: ${u.lessons.map((l) => l.title).join("; ")}`).join("\n")}
Cheat sheet: Markdown, one short section per unit (a "##" heading each) with the key facts, rules, commands or formulas and a tiny example: what a learner looks up again and again. Under 900 words.
Glossary: 12 to 30 terms from the course, each explained in one plain sentence.
${MD}
Answer with JSON: {"cheatsheet": "Markdown", "glossary": [{"term": "", "means": "one sentence"}]}`,
  });
  const glossary = (Array.isArray(out.glossary) ? out.glossary : []).filter((g) => g?.term && g?.means).slice(0, 40).map((g) => ({ term: String(g.term).trim(), means: String(g.means).trim() })).sort((a, b) => a.term.localeCompare(b.term));
  return { cheatsheet: String(out.cheatsheet || "").trim(), glossary, at: new Date().toISOString() };
}

// Interview practice for the skill: questions an interviewer would ask, each with a model answer and a tip.
export async function interviewSet(skill, c, o = {}) {
  const n = clampInt(o.n, 4, 20, 10);
  const out = await agent.run({ tier: "heavy", uses: ["learning"], ...via(o),
    area: `course:${skill.id}`, title: `Interview questions: ${skill.name}`, maxTokens: n > 12 ? 12000 : 9000, did: `wrote interview practice questions for ${skill.name}`,
    prompt: `Write interview practice questions about "${skill.name}" for someone applying to jobs that use it${o.goalJobs ? ` (${oneLine(o.goalJobs, 160)})` : ""}. ${plainFor(o.style)}
${styleLines(o.style)}
The course covered: ${c.units.map((u) => u.title).join("; ")}
${n} questions an interviewer would really ask, easy to hard: ideas, "how would you…" problems, and one or two about the learner's projects. For each: a strong model answer (Markdown, 3 to 8 sentences or a short list), one tip on answering well, and the level (1 basic, 2 middle, 3 hard).
${MD}
Answer with JSON: {"questions": [{"q": "", "answer": "Markdown", "tip": "one line", "level": 1}]}`,
  });
  const questions = (Array.isArray(out.questions) ? out.questions : []).filter((x) => x?.q && x?.answer).slice(0, n).map((x, i) => ({ id: `i${i + 1}`, q: String(x.q).trim(), answer: String(x.answer).trim(), tip: String(x.tip || "").trim(), level: clampInt(x.level, 1, 3, 1) }));
  return { questions, at: new Date().toISOString() };
}

// Research which skills a kind of job needs, with level and evidence. Uses web search when available.
export async function analyseSkills(role, ctx) {
  return agent.run({ tier: "heavy", uses: ["jobs", "learning"],
    area: `analysis:${role.id}`, title: `Skill analysis: ${role.name}`, search: true, maxTokens: 9000, did: `analysed skills for ${role.name}`,
    prompt: `Research what skills an early-career person needs to get hired as a "${role.name}" (${role.about || ""}).
Use these sources, and search the web for current hiring guides and job postings if you can:
- Live postings data from this user's job searches:\n${ctx.live}
- Hand-made list for this job: ${ctx.curated || "none"}
- O*NET hot technologies: ${ctx.onet || "not downloaded"}
- ESCO essential skills: ${ctx.esco || "not downloaded"}

Give 10 to 20 skills, most important first. For each: need = "required" or "preferred"; level = the stage needed to get hired (1 start from zero, 2 foundations, 3 can build things, 4 job-ready, 5 advanced); why (one line); evidence (numbers from the data above or what sources say).
Map each skill to one id from this catalog when it matches (else leave catalog_id empty and give 3 to 4 "stages" with goal and topics so a course can be built):
${ctx.catalog}
Answer with JSON: {"summary": "3 plain sentences: what this job really needs and what to learn first", "skills": [{"name": "", "catalog_id": "", "need": "required|preferred", "level": 1-5, "why": "", "evidence": "", "sources": [{"title": "", "url": ""}], "stages": [{"level": 0, "goal": "", "topics": [""]}]}]}`,
  });
}

// Onboarding: turn pasted resume text into master CV facts. Nothing is invented; every line is marked for you to check.
export async function factsFromResume(text) {
  return agent.run({ tier: "heavy", uses: ["cv"],
    area: "profile", title: "Read your old resume", maxTokens: 9000, remember: false,
    prompt: `Read this resume text and turn it into facts. Copy facts exactly; do not add, improve or guess anything. Leave fields empty when the text does not say.
Answer with JSON: {"person": {"name": "", "email": "", "phone": "", "city": "", "links": [{"label": "", "url": ""}]},
"experience": [{"company": "", "title": "", "location": "", "dates": "", "lines": [{"did": "what was done, in the resume's words", "tools": "", "result": "numbers or results exactly as written, or empty"}]}],
"projects": [{"name": "", "text": "", "tech": "", "url": ""}], "skills": [""], "education": [{"school": "", "degree": "", "dates": ""}]}

Resume text:
${cut(text, 14000)}`,
  });
}

// Onboarding: from what the person wants, propose kinds of job (catalog ids) and a first search preset.
export async function proposeTargets(wish, level, roles) {
  return agent.run({ tier: "light", uses: ["learning"],
    area: "settings", title: "Suggest your target jobs", maxTokens: 2500, did: "proposed target jobs",
    prompt: `A job seeker (${level}) says what they want: "${cut(wish, 1500)}".
This can be any field: engineering, sales, healthcare, teaching, trades, design, anything.
Pick 1 to 3 kinds of job from this list that fit best (use the ids). If none fits well, add new ones in "new_roles" instead (at most 3 in total), each with the title words employers use in job ads.
Then propose a first job search. Pay floor in lakh rupees a year (LPA); use 0 if you cannot tell.
Kinds of job:
${roles.map((r) => `${r.id}: ${r.name} (${r.group})`).join("\n")}
Answer with JSON: {"roles": ["id"], "new_roles": [{"name": "Bakery manager", "match": ["bakery manager", "bakery supervisor", "pastry chef"], "about": "one plain sentence"}], "focus_words": ["title words for these jobs"], "max_years": 0-10, "places": {"india": true, "remote": true, "abroad": "sponsorship|yes|no"}, "pay_floor_lpa": number, "why": "two plain sentences"}`,
  });
}

export async function weeklyReview(summary) {
  return agent.run({ tier: "light", uses: ["learning", "jobs"],
    area: "coach", title: "Your weekly review", maxTokens: 2000, did: "wrote a weekly review",
    prompt: `You are a kind, direct career coach for an early-career engineer. ${PLAIN} From these numbers, write a short weekly review in Markdown (under 150 words): what went well, what to change, and 3 concrete things to do next week. If your earlier notes gave advice, say whether it was followed.
Answer with JSON: {"text": "..."}

${summary}`,
  });
}

export async function explainPlan(summary) {
  return agent.run({ tier: "light", uses: ["learning"],
    area: "plan", title: "Explain my learning plan", maxTokens: 2500, did: "explained the learning plan",
    prompt: `Explain this learning plan to the learner in plain English (they are not a native speaker), in Markdown, under 250 words: why this order, what to focus on first, how to study well (practice, spaced review, small projects), and one honest warning about the time needed. Suggest one change if the plan looks unrealistic.
Answer with JSON: {"text": "..."}

${summary}`,
  });
}

export async function suggestCompanies(targets, known) {
  return agent.run({ tier: "light", uses: ["jobs"],
    area: "market", title: "Find companies to cover", maxTokens: 2500, did: `suggested companies for ${targets.join(", ")}`, facts: `${known.length} boards already read`,
    prompt: `Name 10 real companies that hire early-career engineers for these kinds of job: ${targets.join(", ")}. Prefer companies in India or that hire remotely, and companies that publish jobs on Greenhouse, Lever, Ashby, Workable or SmartRecruiters.
Do not include any of these (already covered): ${known.slice(0, 150).join(", ")}
Answer with JSON: {"companies": [{"name": "exact company name", "why": "one short line"}]}`,
  });
}

export async function marketInsight(summary) {
  return agent.run({ tier: "heavy", uses: ["jobs"],
    area: "market", title: "What changed in the job market", maxTokens: 1500, did: "wrote a market insight",
    prompt: `Here are job market numbers from this person's job searches. ${PLAIN} Say in 3 to 5 bullet points what stands out and what it means for an early-career engineer aiming at AI engineering or robotics. Mention changes since your earlier notes if any.
Answer with JSON: {"text": "Markdown bullets"}

${cut(summary, 5000)}`,
  });
}

// ------------------------------------------------------------ no-AI fallback
// A course built only from the vetted catalog: one unit per stage, lessons from the stage's topics.
export function courseFromCatalog(skill, stagesWithResources, levelNow) {
  const theoryKinds = new Set(["course", "book", "docs", "video", "article", "paper"]);
  const from = Math.min(levelNow, stagesWithResources.at(-1).level);
  return stagesWithResources.filter((st) => st.level >= from).map((st) => {
    const res = st.resources.filter((r) => r.health?.status !== "dead");
    const theory = res.filter((r) => theoryKinds.has(r.kind)), practice = res.filter((r) => !theoryKinds.has(r.kind));
    const topics = (st.topics || []).length ? st.topics : [st.goal || st.name];
    return {
      stage: st.level, title: st.name, goal: st.goal || "",
      lessons: topics.map((t, i) => ({ title: String(t).replace(/^\w/, (c) => c.toUpperCase()), goal: `Understand and use: ${t}.`, minutes: Math.round(((st.hours || 10) * 60) / topics.length), practice: "code", resources: [theory[i % Math.max(1, theory.length)], i === 0 ? practice[0] : null].filter(Boolean).map((r) => ({ id: r.id, title: r.title, url: r.url, why: r.note || `${r.kind} by ${r.by || "a trusted source"}` })) })),
      prove_it: { task: st.proof || "Build something small that uses what you learned.", rubric: ["It works and you can show it", "You can explain every part without notes", "The code or write-up is on GitHub or a public page"] },
    };
  });
}

export const numbersIn = numbers;
