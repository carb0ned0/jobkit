// What is missing or wrong in the master CV, item by item, each with the exact step and field to fix.
//   level "error"    = something is broken (the file cannot be used): shown in red
//   level "needed"   = resumes cannot use this yet: shown in amber
//   level "optional" = would make resumes better: shown in grey
// The example person shipped with the app counts as "not yours yet".
let EXAMPLE_NAME = "";
export const setExampleName = (n) => { EXAMPLE_NAME = String(n || "").trim().toLowerCase(); };
const isExample = (s) => /example/i.test(String(s || "")) || (!!EXAMPLE_NAME && String(s || "").trim().toLowerCase() === EXAMPLE_NAME);

export function completeness(m) {
  const items = [];
  const add = (level, step, field, where, text, why = "") => items.push({ level, step, field, where, text, why });
  if (!m) { add("error", "you", "", "Master CV", "There is no master CV yet.", "Every resume is built from it."); return items; }
  const p = m.person || {};
  if (!p.name || isExample(p.name)) add("needed", "you", "[data-path='person.name']", "Your details", p.name ? "Replace the example name with yours." : "Add your name.", "It is the top line of every resume.");
  if (!p.email || isExample(p.email)) add("needed", "you", "[data-path='person.email']", "Your details", "Add your own email address.", "Recruiters reply to it.");
  if (!p.phone) add("optional", "you", "[data-path='person.phone']", "Your details", "Add a phone number.", "Many Indian employers call first.");
  if (!(p.links || []).length) add("optional", "you", "[data-act='add'][data-template='link']", "Your details", "Add a link (GitHub, portfolio or LinkedIn).", "Proof of your work.");
  const exp = m.experience || [];
  if (!exp.length) add("needed", "experience", "[data-act='add'][data-path='experience']", "Experience", "Add at least one job, internship or research role.", "The main part of a resume.");
  let ready = 0;
  exp.forEach((e, i) => {
    if (!e.company || !e.title) add("error", "experience", `#exp-${i} [data-path='experience.${i}.company']`, e.company || `Entry ${i + 1}`, "Company and title are both needed.", "The entry cannot be shown without them.");
    if (!e.dates) add("optional", "experience", `#exp-${i} [data-path='experience.${i}.dates']`, e.company || `Entry ${i + 1}`, "Add the dates.", "Resumes show when you worked there.");
    (e.bullets || []).forEach((b, j) => {
      const where = `${e.company || "Entry"}: ${b.label || b.text?.slice(0, 40) || `line ${j + 1}`}`;
      const level = b.confidence || "ready";
      if (!String(b.text || "").trim()) add("needed", "experience", `#line-${i}-${j}`, where, "This line has no text yet. Fill in the facts and press “Write it for me”.", "Empty lines are never used.");
      else if (level === "needs-input") add("needed", "experience", `#line-${i}-${j}`, where, b.question || "A fact is missing. Fill it in, then mark the line “Ready to use”.", "Lines with missing facts stay out of resumes.");
      else if (level === "study-first") add("optional", "experience", `#line-${i}-${j}`, where, "Marked “Study first”. When you can explain it for two minutes without notes, mark it “Ready to use”.", b.prepare ? `Be ready for: ${b.prepare}` : "");
      else ready++;
      if (b.check) add("optional", "experience", `#line-${i}-${j}`, where, b.check, "A note to check.");
    });
  });
  if (exp.length && ready < 4) add("needed", "experience", "#exp-0", "Experience", `Only ${ready} lines are ready to use. Aim for at least 6.`, "A one-page resume needs about 6 to 10 strong lines.");
  if (!(m.projects || []).length) add("optional", "projects", "[data-act='add'][data-path='projects']", "Projects", "Add a project you built.", "Projects prove skills, especially early in a career.");
  if ((m.skills || []).length < 6) add("needed", "skills", "[data-act='add'][data-path='skills']", "Skills", `List your skills (now ${(m.skills || []).length}; aim for 10 or more).`, "The fact check only allows skills on this list.");
  if (!(m.education || []).length) add("optional", "education", "[data-act='add'][data-path='education']", "Education", "Add your degree.", "");
  if ((m.answers || []).length < 2) add("optional", "answers", "[data-act='add'][data-path='answers']", "Form answers", "Save answers you type often: notice period, relocation, links.", "They appear with a Copy button next to every resume.");
  const sums = m.summaries || {};
  if (!Object.values(sums).some((s) => String(s || "").trim())) add("optional", "generated", "[data-act='summaries']", "Summaries", "Let the AI write your summaries from your facts.", "Each resume can start with one.");
  return items;
}
export function counts(items) {
  return { error: items.filter((i) => i.level === "error").length, needed: items.filter((i) => i.level === "needed").length, optional: items.filter((i) => i.level === "optional").length };
}
export const LEVEL = { error: ["Fix this", "bad"], needed: ["Needed", "warn"], optional: ["Optional", ""] };
