// Demo AI: sample answers for every AI task, so every button can be tried without a key or quota.
// Answers are built from the text the app sends (your facts, the posting), so they pass the same fact check.
// This is not real AI and is shown as "Demo AI" everywhere.
const pause = (ms, signal) => new Promise((res, rej) => { const t = setTimeout(res, ms); signal?.addEventListener("abort", () => { clearTimeout(t); rej(Object.assign(new Error("Stopped."), { kind: "stopped" })); }, { once: true }); });
const NOTE = { worked: "demo answer", didnt: "", next: "connect a real AI for real research" };
// "- [id] label: text (facts…)": keep the text, drop only the facts note that the app adds at the end.
const factLines = (p) => [...p.matchAll(/^- \[([\w-]+)\] (?:[^:\n]{1,40}: )?(.+?)(?: \([^()]*(?:tools:|result:|built by|; )[^()]*\))?$/gm)].map((m) => ({ id: m[1], text: m[2].trim() }));
const between = (p, a, b) => { const i = p.indexOf(a); if (i < 0) return ""; const j = b ? p.indexOf(b, i + a.length) : -1; return p.slice(i + a.length, j < 0 ? undefined : j).trim(); };
const first = (re, p, d = "") => (p.match(re) || [])[1]?.trim() || d;

const HANDLERS = [
  [/Reply with exactly the word/, () => "ready"],
  [/Rewrite each resume line/, (p) => { const lines = factLines(p); return { summary: lines.slice(0, 2).map((l) => l.text).join(" "), lines: Object.fromEntries(lines.slice(0, 3).map((l) => [l.id, l.text])) }; }],
  [/Write ONE strong resume line/, (p) => {
    const did = first(/What was done: (.+)/, p), tools = first(/Tools: (.+)/, p), result = first(/Result: (.+)/, p);
    const base = did || first(/Current line: (.+)/, p, "Built a tool");
    return { label: base.split(" ").slice(0, 3).join(" "), text: `${base}${tools ? ` using ${tools}` : ""}${result ? `, with ${result}` : ""}.`.replace(/\.\./g, ".") };
  }],
  [/resume summary for each kind of job/, (p) => { const lines = factLines(p).map((l) => l.text); const kinds = first(/Kinds: ([^(]+)/, p, "general").split(",").map((k) => k.trim()).filter(Boolean); return { summaries: Object.fromEntries(kinds.map((k, i) => [k, lines.slice(i % Math.max(1, lines.length), (i % Math.max(1, lines.length)) + 2).join(" ") || lines[0] || ""])) }; }],
  [/Read this job posting/, (p) => { const t = between(p, "Posting:"); const line = t.split("\n").find((x) => x.trim()) || ""; return { title: line.slice(0, 60) || "Software Engineer", company: "", location: /remote/i.test(t) ? "Remote" : "", remote: /remote/i.test(t), years_min: Number(first(/(\d+)\+? years/i, t, "")) || null, skills: ["Python"], pay: "", summary: "A sample reading of the posting from the demo AI." }; }],
  [/Write a short cover note/, (p) => ({ text: `Dear hiring team,\n\nI am applying for the ${first(/Job: (.+?) at/, p, "role")} role. ${factLines(p)[0]?.text || ""}\n\nThank you for your time.\n\n(Sample text from the demo AI.)` })],
  [/Why do you want to work here/, () => ({ text: "I like the problems this team works on and the skills the role asks for match what I have built. (Sample text from the demo AI.)" })],
  [/polite message to a recruiter/, (p) => ({ text: `Hello, I saw the ${first(/Job: (.+?) at/, p, "")} opening and would love to learn more. (Sample text from the demo AI.)` })],
  [/Answer these application form questions/, () => ({ text: "1. [YOU MUST FILL THIS IN]\n\n(Sample answers from the demo AI.)" })],
  [/Prepare this candidate for interviews/, () => ({ text: "## Likely questions\n- Walk me through your strongest project.\n- How did you test it?\n\n## Questions to ask them\n- What does success look like in the first 90 days?\n\n(Sample from the demo AI.)" })],
  [/List the title words and short title phrases employers really use/, () => ({ match: ["data platform engineer", "etl developer", "big data engineer", "analytics engineer"], related: [{ name: "Analytics engineer", match: ["analytics engineer", "dbt developer"] }, { name: "Data analyst", match: ["data analyst", "bi analyst"] }], why: "Sample suggestions from the demo AI." })],
  [/Suggest more title words/, () => ({ role_words: ["developer", "scientist"], focus_words: ["llm", "genai", "rag", "agents"], avoid: ["senior", "lead", "manager"], why: "Sample suggestions from the demo AI." })],
  [/The learner is studying/, (p) => ({ text: `Here is a simple explanation of "${first(/Question: (.+)/, p, "your question")}".\n\nThink of it step by step, and try a tiny example in Python.\n\n(Sample answer from the demo AI.)` })],
  [/Design a (?:practical|complete) course/, (p) => {
    const stages = [...p.matchAll(/(\d) ([A-Z][\w ]+): ([^|\n]+)/g)].slice(0, 2);
    return { units: (stages.length ? stages : [[0, "0", "Foundations", "Learn the basics"]]).map((m) => ({ stage: Number(m[1]), title: m[2].trim(), lessons: ["Core ideas", "Hands-on basics", "Common patterns", "Putting it together"].map((t) => ({ title: `${t}`, goal: `${m[3].trim().replace(/\.$/, "")}: ${t.toLowerCase()}`, minutes: 40, practice: "code", resources: [] })), prove_it: { task: "Build a small project that uses what you learned.", rubric: ["It works", "You can explain every part", "It is on GitHub"] }, objectives: [`You can explain the core ideas of ${m[2].trim().toLowerCase()}`, "You can solve small problems with it", "You can spot common mistakes"], precheck: [{ q: "Which is a good first step when learning something new?", choices: ["Practise with small examples", "Skip the basics", "Memorise everything", "Avoid mistakes"], answer: "Practise with small examples" }, { q: "What makes learning stick?", choices: ["Recalling from memory", "Reading once", "Highlighting", "Re-reading notes"], answer: "Recalling from memory" }, { q: "A worked example shows…", choices: ["Every step of a solution", "Only the answer", "Only the question", "Nothing"], answer: "Every step of a solution" }] })) };
  }],
  [/Write a lesson for the course/, (p) => ({ explain: `This lesson covers **${first(/Lesson: "([^"]+)"/, p, "the topic")}**.\n\nRead the explanation, look at the example, then practise. (Sample lesson from the demo AI.)`, key_ideas: ["Start simple", "Test with small inputs", "Name things clearly"], example: "```python\ndef greet(name):\n    return f'Hello, {name}'\n```", faded: { task: "Write shout(name) that returns the name in capitals with an exclamation mark.", steps: "```python\ndef shout(name):\n    return ____ + '!'\n```", answer: "`name.upper()`" }, quiz: [{ q: "What should you do first with a new idea?", choices: ["Try a small example", "Build a big project", "Skip it", "Read about it for a week"], answer: "Try a small example", why: "Small examples show how it works quickly." }, { q: "Why test with small inputs?", choices: ["Mistakes are easy to see", "It is faster to type", "Big inputs are not allowed", "No reason"], answer: "Mistakes are easy to see", why: "Small cases make errors obvious." }], summary: "Start small, test each step, and name things clearly. (Sample summary from the demo AI.)", mistakes: ["Skipping tests"], next: ["Practise with real data"], sources_used: [{ n: 1, title: "The Python Tutorial", url: "https://docs.python.org/3/tutorial/", what: "the basics of functions (sample)" }] })],
  [/ask the learner .* short questions so the result fits them/, (p) => ({ questions: /searching for learning resources/.test(p) ? [{ id: "formats", text: "Which formats do you like?", kind: "multi", options: ["Docs", "Videos", "Practice sites", "Books"] }, { id: "cost", text: "Free only?", kind: "choice", options: ["Free only", "Paid is fine"] }, { id: "depth", text: "How deep?", kind: "choice", options: ["Overview", "Working knowledge", "Expert"] }]
    : [{ id: "goal", text: "Why do you want to learn this?", kind: "choice", options: ["For a job", "For a project", "Curiosity"] }, { id: "known", text: "What have you done with it so far?", kind: "choice", options: ["Nothing", "A tutorial", "Small projects", "Real work"] }, { id: "hours", text: "Hours a week?", kind: "choice", options: ["1-2", "3-5", "6+"] }, { id: "project", text: "A project you would like to build?", kind: "text", options: [] }, { id: "c1", text: "What does a function return when it has no return line?", kind: "check", options: ["None", "0", "An error", "The last value"], answer: "None" }, { id: "c2", text: "Which keeps items in order and can change?", kind: "check", options: ["list", "set", "tuple", "frozenset"], answer: "list" }, { id: "c3", text: "len('abc') is…", kind: "check", options: ["3", "2", "abc", "an error"], answer: "3" }] })],
  [/say in one plain line what it is about and who it suits/, (p) => ({ items: [...p.matchAll(/^\d+\. (.+?) — /gm)].map((m) => ({ about: `About ${m[1].slice(0, 60)}: a good read for learners (demo).`, kind: "article", level: 1, useful: true })) })],
  [/Write 4 recall questions for the lesson/, () => ({ quiz: [
    { q: "Which habit helps you remember a new idea longest?", choices: ["Recall it again after a few days", "Read it ten times today", "Highlight it", "Copy it out"], answer: "Recall it again after a few days", why: "Spaced recall makes memories last." },
    { q: "When your code fails a check, what should you do first?", choices: ["Read the failing check and the error", "Rewrite everything", "Delete the test", "Ask someone else"], answer: "Read the failing check and the error", why: "The check tells you what was expected." },
    { q: "Why test with an empty input?", choices: ["It is a common edge case", "It is faster", "It is required by Python", "No reason"], answer: "It is a common edge case", why: "Edge cases find hidden bugs." },
    { q: "A good function name…", choices: ["says what it does", "is very short", "uses numbers", "is random"], answer: "says what it does", why: "Clear names make code easy to read." }] })],
  [/Write the end-of-unit test/, () => ({ questions: [
    { kind: "choice", q: "What is a worked example for?", choices: ["Showing every step of a solution", "Testing you", "Decoration", "Nothing"], answer: "Showing every step of a solution", why: "It lets you see how an expert solves it." },
    { kind: "choice", q: "Which helps you remember longer?", choices: ["Practice spread over days", "One long session", "Re-reading", "Highlighting"], answer: "Practice spread over days", why: "Spacing beats cramming." },
    { kind: "choice", q: "What should a small test check?", choices: ["One behaviour", "Everything at once", "Only the happy path", "Nothing"], answer: "One behaviour", why: "Small tests find the cause of a failure quickly." },
    { kind: "choice", q: "len([1, 2, 3]) is…", choices: ["3", "2", "6", "an error"], answer: "3", why: "len counts the items." },
    { kind: "code", q: "Write double(x) that returns x times two.", starter: "def double(x):\n    pass\n", tests: ["assert double(2) == 4", "assert double(0) == 0", "assert double(-3) == -6"], solution: "def double(x):\n    return x * 2\n", why: "Multiply by two." }] })],
  [/short practice exercises/, () => ({ exercises: [
    { title: "Double it", task: "Write double(n) that returns n times 2.", starter: "def double(n):\n    pass\n", tests: ["assert double(2) == 4", "assert double(0) == 0", "assert double(-3) == -6"], hint: "Multiply by 2.", solution: "def double(n):\n    return n * 2\n" },
    { title: "Longest word", task: "Write longest(words) that returns the longest word, or '' for an empty list.", starter: "def longest(words):\n    pass\n", tests: ["assert longest(['a', 'abc', 'ab']) == 'abc'", "assert longest([]) == ''", "assert longest(['hi']) == 'hi'"], hint: "Use max with key=len.", solution: "def longest(words):\n    return max(words, key=len) if words else ''\n" },
    { title: "Is even", task: "Write is_even(n) that returns True for even numbers.", starter: "def is_even(n):\n    pass\n", tests: ["assert is_even(4) is True", "assert is_even(7) is False", "assert is_even(0) is True"], hint: "Use n % 2.", solution: "def is_even(n):\n    return n % 2 == 0\n" },
  ] })],
  [/kind, exact teacher/, (p) => { const empty = /\bpass\b/.test(between(p, "Learner's code:", "What happened")); return { correct: !empty, feedback: empty ? "Your function still has 'pass', so it returns nothing. Replace it with your own code. (Demo AI.)" : "This looks right. (Demo AI.)", next_step: empty ? "Return a value from the function." : "Try the next exercise." }; }],
  [/Review this learner's project/, (p) => { const rubric = between(p, "Rubric:", "\n").split(";").map((r) => r.trim()).filter(Boolean); return { passed: false, checks: rubric.map((c, i) => ({ check: c, met: i === 0, note: i === 0 ? "Described clearly." : "Not shown yet." })), summary: "A good start. Some checks are not shown yet. (Demo AI review.)", improve: ["Add a link to the code", "Add a README"] }; }],
  [/wants to add this learning resource/, (p) => ({ skill: first(/\n([\w-]+): /, between(p, "Skills:"), "python"), level: 1, title: first(/Title: (.+)/, p, ""), by: "", kind: "article", cost: "free", trust: "unknown", part: "theory", module: "Basics", hours: 2, why: "Sample sorting from the demo AI.", warning: "" })],
  [/Find up to 8 of the best current learning resources/, () => ({ items: [{ title: "The Python Tutorial", url: "https://docs.python.org/3/tutorial/", by: "Python Software Foundation", kind: "docs", level: 1, cost: "free", why: "The official tutorial (sample find from the demo AI)." }] })],
  [/Write a placement test for/, () => ({ questions: [
    { level: 1, kind: "choice", q: "What does print('hi') do?", choices: ["Shows hi", "Saves a file", "Nothing", "An error"], answer: "Shows hi" },
    { level: 1, kind: "choice", q: "Which is a list?", choices: ["[1, 2]", "(1, 2)", "{1: 2}", "'12'"], answer: "[1, 2]" },
    { level: 2, kind: "code", q: "Write add(a, b) that returns the sum.", starter: "def add(a, b):\n    pass\n", tests: ["assert add(1, 2) == 3", "assert add(0, 0) == 0", "assert add(-1, 1) == 0"], solution: "def add(a, b):\n    return a + b\n" },
    { level: 2, kind: "choice", q: "What does len('abc') return?", choices: ["3", "2", "abc", "Error"], answer: "3" },
    { level: 3, kind: "choice", q: "Which keyword handles errors?", choices: ["try", "for", "def", "with"], answer: "try" },
    { level: 3, kind: "code", q: "Write evens(nums) that returns only the even numbers.", starter: "def evens(nums):\n    pass\n", tests: ["assert evens([1, 2, 3, 4]) == [2, 4]", "assert evens([]) == []", "assert evens([5]) == []"], solution: "def evens(nums):\n    return [n for n in nums if n % 2 == 0]\n" },
    { level: 4, kind: "choice", q: "What does a virtual environment give you?", choices: ["Separate packages per project", "A faster CPU", "A web server", "A database"], answer: "Separate packages per project" },
    { level: 4, kind: "choice", q: "Which tests one function in isolation?", choices: ["A unit test", "A load test", "A smoke test", "A demo"], answer: "A unit test" },
    { level: 5, kind: "choice", q: "What does the GIL limit in CPython?", choices: ["Threads running Python code at once", "Memory size", "File size", "Imports"], answer: "Threads running Python code at once" },
    { level: 5, kind: "choice", q: "asyncio is best for…", choices: ["Many waits on network or disk", "Heavy maths", "GPU work", "Drawing"], answer: "Many waits on network or disk" },
  ] })],
  // course builder parts
  [/Write a pre-check for the unit/, () => ({ precheck: [
    { q: "Which step comes first when you meet a new problem?", choices: ["Understand what is asked", "Write code at once", "Ask for the answer", "Skip it"], answer: "Understand what is asked" },
    { q: "What does a tiny example help you see?", choices: ["How the idea works", "Nothing useful", "Only the spelling", "The final grade"], answer: "How the idea works" },
    { q: "Why try an empty or unusual input?", choices: ["It finds hidden mistakes", "It runs faster", "It looks good", "No reason"], answer: "It finds hidden mistakes" },
  ] })],
  [/Write the final exam for the course/, (p) => {
    const units = [...p.matchAll(/^(\d+)\. ([^:\n]{1,80}):/gm)].slice(0, 8);
    const qs = (units.length ? units : [[0, "1", "the course"]]).flatMap((m) => [
      { unit: Number(m[1]), kind: "choice", q: `What is the best way to check you really understand “${m[2].trim()}”?`, choices: ["Solve a new problem with it", "Read the notes again", "Copy an example", "Watch a video"], answer: "Solve a new problem with it", why: "Using an idea on a new problem shows real understanding." },
      { unit: Number(m[1]), kind: "choice", q: `You get stuck on a task from “${m[2].trim()}”. What should you do first?`, choices: ["Break it into smaller steps", "Start again from zero", "Give up", "Change the task"], answer: "Break it into smaller steps", why: "Small steps make the stuck part easy to find." },
      { unit: Number(m[1]), kind: "choice", q: `Which habit helps you remember “${m[2].trim()}” for months?`, choices: ["Practise it again after a few days", "Read it once very carefully", "Highlight the notes", "Learn it all in one night"], answer: "Practise it again after a few days", why: "Spaced practice makes memories last." },
    ]);
    const last = units.length ? Number(units[units.length - 1][1]) : 1;
    qs.push(
      { unit: 1, kind: "choice", q: "You finished the course. What shows an employer best that you can use the skill?", choices: ["A small project you can explain", "A list of videos you watched", "A certificate on its own", "Your notes"], answer: "A small project you can explain", why: "A project you can explain shows the skill at work." },
      { unit: last, kind: "choice", q: "A week after the course you have forgotten a detail. What is the best next step?", choices: ["Look it up and use it in a tiny example", "Start the whole course again", "Ignore it", "Learn the whole page by heart"], answer: "Look it up and use it in a tiny example", why: "Using it once more makes the detail stick again." },
    );
    qs.push({ unit: 1, kind: "code", q: "Write total(nums) that returns the sum of a list (0 for an empty list).", starter: "def total(nums):\n    pass\n", tests: ["assert total([1, 2, 3]) == 6", "assert total([]) == 0", "assert total([-1, 1]) == 0"], solution: "def total(nums):\n    return sum(nums)\n", why: "sum() adds every item and gives 0 for an empty list." });
    return { questions: qs };
  }],
  [/Write a step-by-step guide for the project/, () => ({ steps: [
    { title: "Plan it", do: "Write what your project must do in 3 to 5 lines. Pick the smallest version that still shows the skill.", done_when: "You have a short written plan." },
    { title: "Build the core", do: "Make the main part work on one tiny example first. Run it after every change.", done_when: "The main part works on one example." },
    { title: "Test it", do: "Try a normal, an empty and an unusual input. Fix what breaks.", done_when: "All three kinds of input work." },
    { title: "Explain it", do: "Write a README: what it does, how to run it, and one thing you learned.", done_when: "Someone else could run it from your README." },
    { title: "Share it", do: "Put it on GitHub or a public page and add the link to your project here.", done_when: "The link opens for anyone." },
  ], deliverables: ["A link to the code or write-up", "A README that says how to run it"], stretch: ["Add one feature a real user would ask for"], hours: 6 })],
  [/Write a one-page cheat sheet/, (p) => {
    const units = [...between(p, "Units and lessons:", "Cheat sheet:").matchAll(/^- ([^:\n]{1,80}): (.+)$/gm)].slice(0, 8);
    const cheatsheet = (units.length ? units : [[0, "Basics", "Core ideas"]]).map((m) => `## ${m[1].trim()}\n${m[2].split(";").slice(0, 4).map((l) => `- **${l.trim()}**: the one rule to remember (demo)`).join("\n")}`).join("\n\n") + "\n\n```python\n# a tiny example\nprint(sum([1, 2, 3]))  # 6\n```\n\n(Sample cheat sheet from the demo AI.)";
    return { cheatsheet, glossary: [{ term: "Edge case", means: "An unusual input, like an empty list, that often finds mistakes." }, { term: "Worked example", means: "A solution shown step by step, with the reason for each step." }, { term: "Spaced review", means: "Practising again after a few days so you remember longer." }, { term: "Rubric", means: "The list of checks used to judge a piece of work." }] };
  }],
  [/Write interview practice questions/, () => ({ questions: [
    { q: "Tell me about a project where you used this skill.", answer: "Pick one project. Say the problem, what **you** did, one hard part and how you solved it, and the result.\n\n(Sample answer from the demo AI.)", tip: "Keep it under two minutes and end with the result.", level: 1 },
    { q: "How do you check that your work is correct?", answer: "- Test small examples first\n- Try edge cases (empty, zero, very large)\n- Ask someone to review it\n\n(Sample answer from the demo AI.)", tip: "Name a real check you used.", level: 2 },
    { q: "What would you do if you found a bug the day before a release?", answer: "Judge the impact, tell the team early, fix or roll back the smallest part, and add a test so it cannot come back.\n\n(Sample answer from the demo AI.)", tip: "Show calm steps, not panic.", level: 3 },
  ] })],
  [/Research what skills an early-career person needs/, (p) => {
    const ids = [...p.matchAll(/ \[([\w-]+)\]: named in ([\d.]+)%/g)].slice(0, 8);
    const skills = ids.map((m, i) => ({ name: m[1].replace(/-/g, " "), catalog_id: m[1], need: Number(m[2]) >= 25 ? "required" : "preferred", level: i < 3 ? 4 : 3, why: "Named often in your postings (demo).", evidence: `named in ${m[2]}% of postings`, sources: [] }));
    if (!skills.length) skills.push({ name: "Python", catalog_id: "python", need: "required", level: 4, why: "Core language (demo).", evidence: "", sources: [] });
    skills.push({ name: "Prompt evaluation", catalog_id: "", need: "preferred", level: 3, why: "A custom skill example (demo).", evidence: "", sources: [], stages: [{ level: 0, goal: "Know what an eval is", topics: ["test sets", "metrics"] }, { level: 1, goal: "Write small evals", topics: ["assertions", "scoring"] }] });
    return { summary: "This is a sample analysis from the demo AI, built from your postings numbers.", skills };
  }],
  [/Read this resume text and turn it into facts/, (p) => { const t = between(p, "Resume text:"); const name = (t.split("\n").find((x) => x.trim()) || "").trim().slice(0, 40); return { person: { name, email: first(/([\w.+-]+@[\w-]+\.[\w.]+)/, t), phone: "", city: "", links: [] }, experience: [{ company: "Your company", title: "Your title", location: "", dates: "", lines: [{ did: "What you did (copied from your resume)", tools: "", result: "" }] }], projects: [], skills: ["Python"], education: [] }; }],
  [/says what they want/, () => ({ roles: ["ai-engineer", "voice-ai"], focus_words: ["ai engineer", "llm", "voice ai"], max_years: 2, places: { india: true, remote: true, abroad: "sponsorship" }, pay_floor_lpa: 6, why: "These fit what you wrote (sample from the demo AI)." })],
  [/kind, direct career coach/, () => ({ text: "**Went well:** you kept learning most days.\n\n**Change:** send applications earlier in the week.\n\n**Next week:**\n1. Send 6 applications.\n2. Finish one lesson a day.\n3. Do your reviews on Sunday.\n\n(Sample review from the demo AI.)" })],
  [/Explain this learning plan/, () => ({ text: "**Why this order:** the skills your target jobs need most come first, and skills they build on come before them.\n\n- Do the lessons, then the practice.\n- Do your review every week.\n- Finish each Prove-it project: it is proof for employers.\n\n(Sample explanation from the demo AI.)" })],
  [/Name 10 real companies that hire/, () => ({ companies: [{ name: "Sarvam AI", why: "Indian AI company (demo)" }, { name: "Postman", why: "Large engineering team in India (demo)" }, { name: "Razorpay", why: "Hires engineers in Bengaluru (demo)" }] })],
  [/job market numbers/, () => ({ text: "- AI engineering roles are the largest share of the postings read.\n- Python appears in most requirement lists.\n- Entry-level openings are fewer; projects matter.\n\n(Sample insight from the demo AI.)" })],
];

let delay = 700; // a short pause, like a real answer (tests set it lower)
export const setDelay = (ms) => { delay = Math.max(0, Number(ms) || 0); };
export async function answer({ prompt = "", json, signal }) {
  await pause(delay, signal);
  for (const [re, fn] of HANDLERS) if (re.test(prompt)) {
    const out = fn(prompt);
    if (typeof out === "string") return out;
    return JSON.stringify({ ...out, notes_for_next_time: NOTE });
  }
  return json ? JSON.stringify({ text: "This is a sample answer from the demo AI.", notes_for_next_time: NOTE }) : "This is a sample answer from the demo AI.";
}
export const HANDLER_COUNT = HANDLERS.length;
