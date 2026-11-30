// What the AI is asked to do. Every task goes through the agent (memory, activity, JSON repair), sends
// only what the step needs, and every resume text it returns still passes the fact check before use.
import * as agent from "./agent.js";
import { Master, checkReport, numbers } from "../core/resume.js";
import { KINDS, COSTS, TRUSTS, STAGES } from "../core/learn.js";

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
const LEARNING_DESIGN = `Design rules (from learning research):
- Each unit starts with 3 to 5 objectives, each a thing the learner can DO at the end ("You can ...").
- Order lessons so each builds on the one before; small steps; no lesson longer than 60 minutes.
- Every lesson: explanation, a fully worked example, a partly worked example the learner completes, practice, a short recall quiz, a summary.
- Every third lesson mixes in review of earlier lessons (interleaving).
- The unit ends with a test (pass mark 80%) and a real project that someone could show an employer.`;

// The plan of a course: units (one per stage) with 4 to 8 lessons each, using vetted resources first.
export async function courseOutline(skill, stages, resources, levelNow, search, intake = "", goalJobs = "") {
  const list = resources.map((r) => `- [${r.id}] ${r.title} (${r.kind}, ${r.cost}, by ${r.by || "?"}, stage ${r.level})${r.found ? " — public find, use it only if it fits" : ""}`).join("\n");
  const out = await agent.run({ tier: "heavy", uses: ["learning"],
    area: `course:${skill.id}`, title: `Plan the course: ${skill.name}`, search, maxTokens: 12000,
    did: `planned a course for ${skill.name} from level ${levelNow}`, facts: `${resources.length} vetted resources offered${intake ? "; used the learner's answers" : ""}`,
    prompt: `Design a complete course for "${skill.name}" that takes this learner from where they are to job-ready${goalJobs ? ` for: ${goalJobs}` : ""}. Their level: ${levelNow} of ${stages.length} stages done.
Stages: ${stages.map((s) => `${s.level} ${s.name}: ${s.goal}`).join(" | ")}
${intake ? `What the learner told us:\n${intake}\nFit the course to these answers (their goal, what they know, time, formats, project interest).` : ""}

${LEARNING_DESIGN}

Resources (use their ids; give each lesson 1 to 3 that fit it):
${list || "(none)"}
${search ? "You may search for more, only from official docs, universities, well-known experts, and highly cited papers. Give real links." : "Do not invent links. A resource not in the list needs an exact official link you are sure of; otherwise leave the url empty."}

Make one unit per stage from the learner's level up. Each unit: objectives, 3 quick pre-check questions (a learner who gets all 3 right may skip ahead), 4 to 8 lessons, then a "prove_it" project.
Answer with JSON:
{"units": [{"stage": 0, "title": "", "goal": "one line", "objectives": ["You can ..."], "precheck": [{"q": "", "choices": ["4 options"], "answer": "exact right choice"}], "lessons": [{"title": "", "goal": "one line", "minutes": 30, "practice": "code|quiz", "review_of": ["titles of earlier lessons mixed in, if any"], "resources": [{"id": "vetted id or empty", "title": "", "url": "", "why": ""}]}], "prove_it": {"task": "", "rubric": ["3 to 5 checks"]}}]}`,
  });
  if (!Array.isArray(out.units) || !out.units.length) throw new agent.AgentError("The answer had no units. Try again.");
  return out.units;
}

// The text of one lesson, built from what its resources say (when their text could be read), in our own words.
export async function lessonContent(skill, unit, lesson, resources, readings = [], intake = "") {
  const src = readings.filter((r) => r.text).map((r, i) => `[${i + 1}] ${r.title} (${r.url})\n${cut(r.text, 5000)}`).join("\n\n---\n\n");
  const out = await agent.run({ tier: "heavy", uses: ["learning"],
    area: `course:${skill.id}`, title: `Write the lesson: ${lesson.title}`, did: `wrote lesson "${lesson.title}"`, maxTokens: 9000, facts: `${readings.filter((r) => r.text).length} resource texts read`,
    prompt: `Write a lesson for the course "${skill.name}", unit "${unit.title}". Lesson: "${lesson.title}" — goal: ${lesson.goal}.
${unit.objectives?.length ? `Unit objectives: ${unit.objectives.join("; ")}` : ""}
${lesson.review_of?.length ? `Also mix in a short review of: ${lesson.review_of.join(", ")}.` : ""}
${intake ? `About the learner: ${cut(intake, 800)}` : ""}
${PLAIN} Teach, do not just list. Use realistic examples from real work.
How to teach: start with a short hook (why this matters in a real job). In the worked example, show the reasoning at each step: what you look at, what you decide and why, not only the result. End with "check yourself" statements the learner can tick, tied to the unit objectives, and one real-world task they can do alone in 30 to 60 minutes.
${src ? `Build the lesson from these sources. Summarise and explain them in your own words (never copy more than a few words), cover everything important they teach for this lesson, and say which source each part comes from.\n\nSOURCES:\n${src}` : `Resources the learner will also use: ${resources.map((r) => r.title).join("; ") || "none"}.`}
${MD}
Answer with JSON:
{"hook": "2 or 3 sentences: why this matters in real work, with one concrete situation", "explain": "Markdown, 350 to 700 words, short sections with headings", "key_ideas": ["4 to 6 short points"], "example": "Markdown: a fully worked example, step by step, saying why at each step (code in fenced blocks when it helps)", "faded": {"task": "a similar problem with some steps left for the learner", "steps": "Markdown: the worked steps with 1 to 3 parts replaced by ____", "answer": "the missing parts"}, "quiz": [{"q": "a recall question", "choices": ["4 options"], "answer": "exact right choice", "why": "one sentence"}], "summary": "3 to 5 sentences", "mistakes": ["2 to 3 common mistakes"], "check_yourself": ["3 to 5 statements starting with 'I can', tied to the unit objectives"], "real_task": "one real-world task to do alone (30 to 60 minutes), with what a good result looks like", "next": ["2 to 3 things to learn after this, including newer developments"], "sources_used": [{"n": 1, "title": "", "url": "", "what": "what this lesson took from it"}]}
The quiz has 3 to 5 questions.`,
  });
  return { hook: String(out.hook || ""), check_yourself: (out.check_yourself || []).filter((x) => typeof x === "string").slice(0, 6), real_task: String(out.real_task || ""), explain: out.explain || "", key_ideas: out.key_ideas || [], example: out.example || "", faded: out.faded?.steps ? out.faded : null, quiz: (out.quiz || []).filter((q) => q?.q && q.choices?.length).slice(0, 5), summary: out.summary || "", mistakes: out.mistakes || [], next: out.next || [], sources_used: (out.sources_used || []).filter((x) => x?.title).slice(0, 6) };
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
export async function unitTest(skill, unit, lang) {
  const code = lang === "python" || lang === "sql";
  const out = await agent.run({ tier: "heavy", uses: ["learning"],
    area: `course:${skill.id}`, title: `Unit test: ${unit.title}`, maxTokens: 9000, did: `wrote the unit test for ${unit.title}`,
    prompt: `Write the end-of-unit test for "${unit.title}" in the course "${skill.name}". ${PLAIN}
Objectives: ${(unit.objectives || []).join("; ") || unit.goal || ""}
Lessons: ${unit.lessons.map((l) => l.title).join("; ")}
8 to 10 questions that together cover every objective. Mostly "choice" (4 options, one right answer) testing understanding and use, not word memory.${code ? ` Include 2 "code" questions (${lang === "sql" ? "Python functions that run SQL with sqlite3" : "Python functions"}): starter code with the signature and "pass", 3 standalone assert lines calling the function with literal inputs, and a solution that passes them.` : ""}
Answer with JSON: {"questions": [{"level": 1, "kind": "choice|code", "q": "", "choices": ["..."], "answer": "exact right choice text", "starter": "", "tests": [""], "solution": "", "why": "one sentence explanation"}]}`,
  });
  return (out.questions || []).filter((q) => q?.q).slice(0, 10).map((q, i) => ({ id: `t${i + 1}`, level: 1, kind: q.kind === "code" && code ? "code" : "choice", q: q.q, choices: q.choices || [], answer: q.answer || "", starter: q.starter || "", tests: (q.tests || []).filter((t) => /^\s*assert\b/.test(t)), solution: q.solution || "", why: q.why || "" }));
}

// A set of practice exercises. For Python and SQL each has starter code and hidden tests that run in the page.
export async function exercises(skill, lesson, count = 8, lang = "python", { avoid = [], missed = [], focus = "" } = {}) {
  const code = lang === "python" || lang === "sql";
  const fresh = avoid.length ? `\nThese were asked before; write DIFFERENT exercises (new situations and inputs, same goals):\n${avoid.slice(0, 30).map((a) => `- ${cut(a, 120)}`).join("\n")}` : "";
  const weak = missed.length ? `\nThe learner got these wrong; include exercises that practise the same idea in a new way:\n${missed.slice(0, 10).map((a) => `- ${cut(a, 120)}`).join("\n")}` : "";
  const one = focus ? `\nWrite a replacement for this exercise: same skill, a different situation: ${cut(focus, 300)}` : "";
  const out = await agent.run({ tier: "heavy", uses: ["learning"],
    area: `course:${skill.id}`, title: `Write ${count} exercises: ${lesson.title}`, did: `wrote ${count} ${lang} exercises for "${lesson.title}"`, maxTokens: 9000,
    prompt: `Write ${count} short practice exercises for the lesson "${lesson.title}" (${lesson.goal}) in the course "${skill.name}". Start easy, end harder. ${PLAIN} ${MD}${fresh}${weak}${one}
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
export async function placementTest(skill, lang) {
  const code = lang === "python" || lang === "sql";
  const out = await agent.run({ tier: "heavy", uses: ["learning"],
    area: `course:${skill.id}`, title: `Placement test: ${skill.name}`, maxTokens: 9000, did: `wrote a placement test for ${skill.name}`,
    prompt: `Write a placement test for "${skill.name}" (${skill.why || ""}) to find a learner's level. ${PLAIN}
10 questions: 2 at each stage from 1 (start from zero) to 5 (advanced), easy to hard. Stage 4 means ready for a job.
Mostly "choice" questions with 4 options and one right answer.${code ? ` Include 3 "code" questions (${lang === "sql" ? "Python functions that run SQL with sqlite3" : "Python functions"}): starter code with the signature and "pass", 3 test lines as plain asserts that call the function directly with literal inputs, and a solution that passes them.` : ""}
Answer with JSON: {"questions": [{"level": 1, "kind": "choice|code|short", "q": "the question", "choices": ["..."], "answer": "the exact right choice text, or a model answer", "starter": "", "tests": [""], "solution": ""}]}`,
  });
  return out.questions || [];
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
