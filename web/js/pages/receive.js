// #/receive: another JobKit page on this computer (often the website) is sending your data here.
// With ?code=…, the backup waits on this computer's JobKit server for one pickup. Otherwise (?from=… only)
// we tell the other page we are ready and accept a backup only from that exact address. We always ask first.
import * as state from "../state.js";
import { html, setMain, on, toast, icon, S } from "../ui/dom.js";
import { card, pageHead, notice } from "../ui/components.js";
import * as handoff from "../handoff.js";

let waiting = null;
const got = new Map(); // code -> {backup, origin}: the page may be drawn again (for example after choosing where data lives)
export async function viewReceive() {
  const from = S.params.get("from") || "", code = S.params.get("code") || "";
  const ask = (backup, origin) => {
    const sum = handoff.summary(backup), box = document.getElementById("rc");
    if (!box) return;
    const has = !!(state.profile() || state.prefs());
    box.innerHTML = String(card("", html`<p><strong>${origin || "Another JobKit page"}</strong> sent: ${sum.parts.join(", ") || `${sum.keys} kinds of data`}.</p>
      <p class="faint small">Keys for AI services are never sent. Paste them again on the AI page, or use “AI tool on this computer”, which needs no key.</p>
      ${has ? notice("This app already has data. Importing replaces each kind of data that the other page sent.", "warn") : ""}
      <div class="row mt"><button class="primary" data-act="take">${icon("check")} Import it</button><a class="btn ghost" href="#/">No, keep this app as it is</a></div>`));
    on({ take: async (b) => {
      b.disabled = true;
      try { await state.restore(backup); got.clear(); toast("Your data is here. Next: connect the AI."); history.replaceState(null, "", "#/"); location.hash = "#/ai?connect=local"; }
      catch (err) { toast(err.message, "bad"); b.disabled = false; }
    } });
  };
  if (code && state.hasServer()) {
    setMain(html`${pageHead("Bring your data here")}<div id="rc">${card("", html`<p class="faint"><span class="spin"></span> Collecting your data…</p>`)}</div>`);
    try {
      const r = got.get(code) || await state.serverCall("GET", `/api/handoff/${encodeURIComponent(code)}`);
      got.set(code, r);
      if (!r?.backup || r.backup.app !== "jobkit") throw new Error("That is not a JobKit backup.");
      ask(r.backup, r.origin);
    } catch (err) {
      document.getElementById("rc").innerHTML = String(card("", html`${notice(err.message || "Could not collect the data.", "bad")}<p class="mt">Press the button on the other page again, or use <strong>Your data → Download backup</strong> there and load the file on <a href="#/data">Your data</a> here.</p>`));
    }
    return;
  }
  if (!handoff.validOrigin(from) || !window.opener) {
    setMain(html`${pageHead("Bring your data here")}${card("", html`${notice("This page only works when another JobKit page opens it (press “Open it there and bring my data” on the other page).", "warn")}
      <p class="mt">Or move it by hand: on the other page use <strong>Your data → Download backup</strong>, then load the file on <a href="#/data">Your data</a> here.</p>`)}`);
    return;
  }
  setMain(html`${pageHead("Bring your data here", `From ${from}`)}<div id="rc">${card("", html`<p class="faint"><span class="spin"></span> Waiting for the other page to send your data…</p>`)}</div>`);
  if (waiting) window.removeEventListener("message", waiting);
  waiting = (e) => {
    const backup = handoff.acceptData(e, from);
    if (!backup) return;
    window.removeEventListener("message", waiting); waiting = null;
    ask(backup, from);
  };
  window.addEventListener("message", waiting);
  try { window.opener.postMessage({ type: handoff.READY }, from); } catch { /* the other page was closed */ }
}
