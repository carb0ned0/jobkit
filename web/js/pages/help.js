// Help: the routine, what JobKit will and will not do, AI without a key, privacy, sources.
import { html, setMain } from "../ui/dom.js";
import { card, pageHead } from "../ui/components.js";

export function viewHelp() {
  setMain(html`${pageHead("Help", "How JobKit works, and how to keep it safe.")}
    <div class="grid-2">
      ${card("Your routine", html`<ol class="bullets">
        <li>Give your <strong>facts</strong> once on the Master CV page. The AI writes the lines and summaries from them.</li>
        <li>Open <strong>Workflow</strong> and press <strong>Run</strong>. It finds jobs, picks the best, drafts and rewords each resume, builds it and writes notes. Steps set to “Wait for me” pause for you.</li>
        <li>Read each resume, press <strong>Save as PDF</strong>, apply on the company's site, then press <strong>I applied</strong>.</li>
        <li>Spend your learning time on the next lesson in <strong>Learning</strong>. Practise in the page and finish each unit's Prove-it project.</li></ol>`)}
      ${card("What JobKit will and will not do", html`<ul class="bullets">
        <li>It reads company job boards and public job feeds that allow programs.</li>
        <li>It never sends applications. You read every resume and apply yourself.</li>
        <li>It does not read LinkedIn, Naukri, Wellfound or Indeed, because they forbid scripts. Paste a posting and the AI reads it.</li>
        <li>Every resume line comes from your master CV. The fact check refuses new tools, numbers or skills, also in AI text.</li></ul>`)}
    </div>
    <div class="grid-2">
      ${card("AI, with or without a key", html`<p>With a key (a free Gemini key works), AI buttons do the work and you can watch each step in <strong>Activity</strong>. The AI keeps short notes of what worked, so the next try is better. Without a key, the app shows a prompt to paste into any chat app.</p>`)}
      ${card("Safety and privacy", html`<ul class="bullets">
        <li>Your data is saved only in this browser. Download a backup now and then.</li>
        <li>Your AI key stays in this browser, goes only to the AI company you chose, and is never put in backups.</li>
        <li>Job searches send only search words to job sites, never your name or details.</li>
        <li>Python practice runs inside your browser, in a separate sandbox.</li></ul>`)}
    </div>
    ${card("Sources and licences", html`<p class="faint">Job data comes from employers' own boards and public feeds, each credited with a link back. Skill data includes information from O*NET OnLine by the U.S. Department of Labor, Employment and Training Administration (CC BY 4.0), ESCO by the European Commission, and the Indeed Hiring Lab job postings tracker (CC BY 4.0). Research data comes from OpenAlex. Python in the browser is Pyodide (MPL 2.0).</p>`)}`);
}
