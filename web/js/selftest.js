// Checks every part of the app and says, in plain words, what works and how to fix what does not.
// "Quick" tests stay inside the browser. "Internet" tests make one small request to each outside service.
import * as state from "./state.js";
import * as local from "./api.js";
import * as ai from "./ai/providers.js";
import { courseFromCatalog } from "./ai/features.js";
import { fetchJson } from "./core/common.js";
import { newJob } from "./core/sources.js";
import { judge } from "./core/filters.js";
import * as resume from "./core/resume.js";
import * as tailor from "./core/tailor.js";
import * as learn from "./core/learn.js";
import { CATALOG } from "./core/market.js";
import * as wf from "./workflow.js";
import { completeness, counts } from "./profile-check.js";

const SAMPLE = `About us
We build AI products.

Requirements
- 0-2 years of experience
- Python and SQL
- Experience with LLM APIs

Nice to have
- Docker`;
const sampleJob = () => ({ ...newJob({ source: "manual", company: "Test Company", ext_id: "selftest", title: "AI Engineer", location: "Bengaluru, India", url: "https://example.com", description: SAMPLE }), number: 0 });

const ok = (detail) => ({ status: "ok", detail });
const warn = (detail, fix, href = "") => ({ status: "warn", detail, fix, href });
const bad = (detail, fix, href = "") => ({ status: "bad", detail, fix, href });
const info = (detail, fix, href = "") => ({ status: "info", detail, fix, href });

export const GROUPS = [
  { id: "basics", name: "The app itself" },
  { id: "you", name: "Your setup" },
  { id: "engine", name: "Jobs and resumes" },
  { id: "learn", name: "Learning" },
  { id: "net", name: "Outside services (uses the internet)" },
];

// Each test: { id, group, name, run(measure) -> {status, detail, fix} }
export function tests(measure) {
  const list = [
    { group: "basics", name: "Saving in this browser", run: async () => {
      if (state.isMemoryOnly()) return bad("This browser does not allow saving (often a private window).", "Open the app in a normal window, or download a backup before closing the tab.");
      const meta = state.get("meta") || {}, mark = Date.now();
      await state.set("meta", { ...meta, selftest: mark });
      return state.get("meta").selftest === mark ? ok("Data is saved in this browser's storage.") : bad("A test save did not come back.", "Try another browser (Chrome, Edge, Firefox, Safari).");
    } },
    { group: "basics", name: "App data files", run: async () => {
      const s = CATALOG.skills.length, r = CATALOG.roles.length;
      if (!s || !r) return bad("The skill catalog did not load.", "Reload the page. If it continues, the site owner must run scripts/build_data.py.");
      const words = resume.hasEnglish();
      const built = state.DATA.built ? new Date(state.DATA.built).toLocaleDateString() : "unknown";
      return words ? ok(`${s} skills, ${r} kinds of job, word list loaded. Catalog built ${built}.`) : warn(`${s} skills and ${r} kinds of job loaded, but the word list is missing.`, "The fact check will still block new numbers and skills, but not every new word. The site owner should run scripts/build_data.py.");
    } },
    { group: "basics", name: "Weekly link checks", run: async () => {
      const links = Object.values(state.DATA.links || {});
      if (!links.length) return warn("No link check results yet.", "They arrive after the weekly “Weekly data refresh” job runs on GitHub (Actions tab).");
      const newest = links.map((l) => l.checked || "").sort().at(-1);
      const days = newest ? Math.round((Date.now() - new Date(newest)) / 86400000) : null;
      const dead = links.filter((l) => l.status === "dead").length;
      return days != null && days > 21 ? warn(`Links were last checked ${days} days ago.`, "Run “Weekly data refresh” by hand in the GitHub Actions tab.") : ok(`${links.length} links checked${days != null ? ` ${days} days ago` : ""}; ${dead} broken.`);
    } },
    { group: "basics", name: "App version", run: async () => {
      const v = state.DATA.version;
      return v ? ok(`Version ${v.version} from ${v.date}.`) : warn("The version file is missing.", "The site owner should publish again with scripts/release.py.");
    } },
    { group: "you", name: "Master CV", run: async () => {
      const m = state.profile();
      if (!m) return bad("No master CV yet.", "Start on the Master CV page, or load your file on the Your data page.", "#/profile");
      try { local.checkProfile(m); } catch (e) { return bad(e.message, "Fix it on the Master CV page.", "#/profile/advanced"); }
      const items = completeness(m), c = counts(items);
      const first = items.find((i) => i.level === "error") || items.find((i) => i.level === "needed");
      if (first) return warn(`${c.error + c.needed} things block resumes. First: ${first.where} — ${first.text}`, first.why || "Open the Master CV review to see every item.", `#/profile/${first.step}?fix=${encodeURIComponent(first.field)}`);
      return c.optional ? info(`Ready for resumes. ${c.optional} optional improvements.`, "See them in Master CV › Review.", "#/profile/review") : ok("Complete and ready for resumes.");
    } },
    { group: "you", name: "Search settings", run: async () => {
      const p = state.prefs();
      if (!p) return bad("No search settings yet.", "Set up your job search.", "#/settings");
      try { local.checkPrefs(p); } catch (e) { return bad(e.message, "Fix it on the Job search page.", "#/settings"); }
      return ok(`${(p.company_boards || []).length} company boards, pay floor ${p.pay?.floor_lpa ?? 0} LPA, up to ${p.experience?.max_years ?? "?"} years asked.`);
    } },
    { group: "you", name: "AI model", run: async () => {
      const s = ai.settings();
      if (s.provider === "paste") return info("No AI connected: AI buttons show a prompt to copy into a chat app, and the workflow skips AI steps.", "Connect a free Gemini key so the app does this itself.", "#/ai");
      if (!ai.ready()) return warn(`${ai.PROVIDERS[s.provider]?.name}: the key or model is missing.`, "Add it on the AI page.", "#/ai");
      return info(`${ai.PROVIDERS[s.provider].name}, model ${s.model || "default"}. Not tested yet.`, "Press “Test the AI” below (it sends one tiny request).");
    } },
    { group: "you", name: "Backup", run: async () => {
      const last = state.get("meta")?.last_backup;
      const b = state.backup(), text = JSON.stringify(b);
      if (ai.settings().key && text.includes(ai.settings().key)) return bad("The backup would contain your API key.", "Please report this problem.");
      const size = `${Math.round(text.length / 1024)} KB`;
      if (!last) return info(`A backup would be ${size}. You have not downloaded one yet.`, "Download one now and then.", "#/data");
      const days = Math.round((Date.now() - new Date(last)) / 86400000);
      return days > 7 ? info(`Last backup ${days} days ago (${size} now).`, "Download a new backup.", "#/data") : ok(`Last backup ${days <= 0 ? "today" : `${days} days ago`}; a new one would be ${size}.`);
    } },
    { group: "engine", name: "Job filters and scoring", run: async () => {
      const p = state.prefs();
      if (!p) return warn("Needs search settings first.");
      const v = judge(sampleJob(), p, true);
      return typeof v.score === "number" ? ok(`A sample AI engineer job in Bengaluru scores ${v.score}; years read as “${v.years_label}”.`) : bad("Scoring did not return a number.", "Reload the page.");
    } },
    { group: "engine", name: "Resume draft and fact check", run: async () => {
      const m = state.profile();
      if (!m) return warn("Needs a master CV first.");
      const master = new resume.Master(m);
      const draft = tailor.draft(sampleJob(), m);
      const report = resume.checkReport(draft, master);
      if (!report.ok) return warn(`The automatic draft fails the fact check: ${report.problems[0]}`, "Fix that line in your master CV.");
      const firstBullet = draft.experience?.[0]?.bullets?.[0];
      if (!firstBullet) return warn("The draft has no experience lines.", "Mark some lines “ready” in your master CV.");
      const trick = JSON.parse(JSON.stringify(draft));
      trick.experience[0].bullets[0] = { id: typeof firstBullet === "string" ? firstBullet : firstBullet.id, text: "Built Zorblaxio pipelines for 9999 users." };
      const caught = !resume.checkReport(trick, master).ok;
      return caught ? ok("The draft passes, and an invented tool and number were refused, as they should be.") : bad("An invented tool and number were NOT refused.", "Do not trust AI rewording until this is fixed; reload the page and test again.");
    } },
    { group: "engine", name: "One-page resume building", run: async () => {
      const m = state.profile();
      if (!m) return warn("Needs a master CV first.");
      const master = new resume.Master(m);
      const fitted = await resume.fit(master, tailor.draft(sampleJob(), m), measure);
      if (fitted.fill == null) return bad("The resume could not be measured.", "Reload the page. Some browser extensions block hidden frames.");
      const pct = Math.round(fitted.fill * 100);
      return fitted.fill > 1 ? warn(`A full draft fills ${pct}% of a page even at the smallest size.`, "Builds will remove the weakest lines. Mark fewer lines ready, or shorten them.") : ok(`A draft fills ${pct}% of one page at ${(resume.BASE_PT * fitted.scale).toFixed(1)} pt.`);
    } },
    { group: "engine", name: "Workflow", run: async () => {
      const c = wf.config(), run = wf.lastRun();
      const modes = Object.entries(c.modes).map(([k, v]) => `${k}: ${v}`).join(", ");
      const last = run ? ` Last run: ${run.status}${run.error ? ` (${run.error})` : ""}.` : " Not run yet.";
      return run?.status === "failed" ? warn(`${modes}.${last}`, "Open Workflow and read “What happened”.") : ok(`${modes}.${last}${c.every_hours ? ` Runs every ${c.every_hours} h while open.` : ""}`);
    } },
    { group: "learn", name: "Learning plan", run: async () => {
      const c = local.ctx();
      const p = learn.plan(c);
      return ok(`${p.targets.map((t) => `${t.name} ${t.readiness}%`).join(", ") || "no targets"}; ${p.steps.length} steps, about ${p.weeks} weeks.`);
    } },
    { group: "learn", name: "Course builder (no AI)", run: async () => {
      const c = local.ctx(), skill = learn.skillIndex()[learn.plan(c).steps[0]?.skill || "python"];
      const stages = skill.levels.map((l) => ({ level: l.level, name: l.name, goal: l.goal, topics: l.topics || [], proof: l.proof, hours: l.hours, resources: learn.stageResources(skill, l.level, c) }));
      const course = courseFromCatalog(skill, stages, 0);
      return course.length ? ok(`A ${course.length}-module course for “${skill.name}” was built from the catalog.`) : bad("No modules were built.", "Reload the page.");
    } },
  ];
  // One tiny request to each outside service the app uses.
  const p = state.prefs() || {};
  const board = (ats) => (p.company_boards || []).find((b) => b.ats === ats);
  const probe = (name, url, check, why) => ({ group: "net", network: true, name, run: async () => {
    const t0 = performance.now();
    try { const d = await fetchJson(url, { retries: 0, timeout: 20000 }); const n = check(d); return ok(`Answered in ${Math.round(performance.now() - t0)} ms${n != null ? `; ${n}` : ""}.`); }
    catch (e) { return /Failed to fetch|NetworkError|Load failed/i.test(e.message) ? bad(`Not reachable from this page (${e.message}).`, why || "Check your internet connection. Some company networks block job sites.") : warn(`Answered with an error: ${e.message}.`, "Usually temporary. Try again later."); }
  } });
  const boards = [["greenhouse", (b) => `https://boards-api.greenhouse.io/v1/boards/${b.slug}/jobs`, (d) => `${(d.jobs || []).length} jobs at ${board("greenhouse").name}`],
    ["lever", (b) => `https://api.lever.co/v0/postings/${b.slug}?mode=json&limit=5`, (d) => `${board("lever").name} answered`],
    ["ashby", (b) => `https://api.ashbyhq.com/posting-api/job-board/${b.slug}`, (d) => `${(d.jobs || []).length} jobs at ${board("ashby").name}`],
    ["workable", (b) => `https://apply.workable.com/api/v1/widget/accounts/${b.slug}`, (d) => `${(d.jobs || []).length} jobs at ${board("workable").name}`],
    ["smartrecruiters", (b) => `https://api.smartrecruiters.com/v1/companies/${b.slug}/postings?limit=1`, (d) => `${d.totalFound ?? "?"} jobs at ${board("smartrecruiters").name}`]];
  for (const [ats, url, check] of boards) { const b = board(ats); if (b) list.push(probe(`Company boards: ${ats}`, url(b), check)); }
  list.push(
    probe("Job feed: Remotive", "https://remotive.com/api/remote-jobs?limit=1", (d) => `${d["job-count"] ?? (d.jobs || []).length} jobs listed`),
    probe("Job feed: Remote OK", "https://remoteok.com/api", (d) => `${Math.max(0, (d.length || 1) - 1)} jobs listed`),
    probe("Job feed: Jobicy", "https://jobicy.com/api/v2/remote-jobs?count=1", () => null),
    probe("Job feed: Arbeitnow", "https://www.arbeitnow.com/api/job-board-api", (d) => `${(d.data || []).length} jobs on page 1`),
    probe("Hacker News (jobs and resource search)", "https://hn.algolia.com/api/v1/search?query=python&hitsPerPage=1", () => null),
    probe("GitHub (resource search)", "https://api.github.com/search/repositories?q=python+tutorial&per_page=1", () => null, "GitHub allows only a few searches a minute without signing in; wait a minute and try again."),
    probe("OpenAlex (research papers)", "https://api.openalex.org/works?search=machine%20learning&per-page=1", () => null),
  );
  return list;
}

export async function run(test, measure) {
  try { return await test.run(measure); } catch (e) { return bad(`The test stopped: ${e.message}`, "Reload the page and run it again."); }
}

// The steps a new user should finish before the tool is really useful.
export function checklist() {
  const m = state.profile(), p = state.prefs(), u = state.learning(), meta = state.get("meta") || {}, db = state.jobsDb();
  const items = completeness(m), c = counts(items);
  const exampleName = !m || /example/i.test(m.person?.name || "") || (state.DATA.exampleName && m.person?.name === state.DATA.exampleName);
  return [
    { done: !!m && !exampleName && !items.some((i) => i.step === "you" && i.level !== "optional"), text: "Add your name, email and links", href: "#/profile/you" },
    { done: !!m && !items.some((i) => i.step === "experience" && i.level !== "optional"), text: "Give the facts of your experience; the AI writes the lines", href: "#/profile/experience" },
    { done: (m?.skills || []).length >= 6, text: "List your skills and how you used each", href: "#/profile/skills" },
    { done: !!p && !!(p.ui?.setup_done || !/EXAMPLE/.test(state.get("prefs")?.raw || "")), text: "Set up your job search: areas, titles, level, pay, places", href: "#/settings" },
    { done: ai.status().mode === "ok", text: "Connect an AI (a free Gemini key works)", href: "#/ai" },
    { done: !!state.get("learning") && (u.targets || []).length > 0, text: "Choose 1 to 3 target jobs to learn for", href: "#/learn/plan" },
    { done: !!db.last_run, text: "Run your first search or the workflow", href: "#/workflow" },
    { done: !!meta.last_backup, text: "Download your first backup", href: "#/data" },
  ].map((x) => ({ ...x, blocking: c.error + c.needed }));
}
