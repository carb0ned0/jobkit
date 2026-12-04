// The guided "connect an AI" steps: pick a kind of connection, follow numbered steps, test, and use it.
// Used inline on the Welcome page and as a dialog from the AI page, the status panel and the recovery
// dialog. Choosing and testing saves at once, so the top bar always shows what is really in use.
import { $, html, raw, toast, icon, num } from "./dom.js";
import { extLink, badge, notice } from "./components.js";
import * as ai from "../ai/providers.js";
import * as health from "../ai/health.js";
import { explain } from "../ai/errors.js";
import * as handoff from "../handoff.js";
import { backup } from "../state.js";

export const TYPES = [
  { id: "gemini", icon: "spark", title: "Google Gemini", cost: "Free key, daily limits", about: "The easiest start. Can search the web for research." },
  { id: "local", icon: "plug", title: "AI tool on this computer", cost: "Your own plan", about: "Claude Code, Gemini CLI or Codex CLI, signed in with your account." },
  { id: "anthropic", icon: "spark", title: "Claude API", cost: "Paid per use", about: "A key from the Claude Console. Can search and read web pages." },
  { id: "openai", icon: "spark", title: "OpenAI API", cost: "Paid per use", about: "A key from the OpenAI platform." },
  { id: "compatible", icon: "layers", title: "OpenRouter, Groq, Ollama…", cost: "Free options exist", about: "Any service that speaks the OpenAI chat format." },
  { id: "paste", icon: "file", title: "Copy and paste", cost: "Free, no key", about: "You paste each prompt into any chat app yourself." },
  { id: "demo", icon: "play", title: "Demo AI", cost: "Sample answers", about: "Not real AI. For trying buttons." },
];
const TOOL_HELP = {
  claude: { install: "https://docs.claude.com/en/docs/claude-code", signin: "claude", how: "Type /login if it asks, and sign in with your Claude account. Then close it with /exit." },
  gemini: { install: "https://github.com/google-gemini/gemini-cli", signin: "gemini", how: "Choose “Login with Google” and finish in the browser. Then close it with /quit." },
  codex: { install: "https://github.com/openai/codex", signin: "codex login", how: "Sign in with your ChatGPT account in the browser." },
};
// What to do about an error, in plain words, by kind.
export function whatToDo(e, id) {
  const name = ai.connName(id);
  return {
    invalid: `${name} refused the key or sign-in. Copy the key again (or sign in again) and test.`,
    limited: e.daily ? `The limit of this ${name} key is used up for today. Choose another connection, or wait until it resets.` : `${name} says: slow down. Wait a minute and test again, or choose another connection.`,
    busy: `${name} is overloaded right now. Test again in a few minutes, or choose another connection.`,
    offline: "Check your internet connection (and any ad blocker), then test again.",
    missing: "That model is not available to you. Choose another model and test again.",
    local: id === "local" ? "Open a terminal and run the tool once to sign in, then press Re-check and Test." : "Check the settings and test again.",
  }[e.kind] || "Check the settings and test again.";
}
function stateBadge(id) {
  const c = health.connState(id), saved = ai.store().conns[id] || id === "paste";
  if (ai.store().active === id) return badge("in use", "good");
  if (!c) return saved && id !== "paste" ? badge("saved", "") : "";
  return badge(c.state === "connected" || c.state === "demo" ? "works" : health.LABEL[c.state] || c.state, c.state === "connected" || c.state === "demo" ? "good" : "warn");
}

// Draw the steps into `root`. onSaved(id) runs after a connection is tested and made active.
// What each tier of work is, so you know where your credits go.
export const TIER_TEXT = { heavy: "Heavy work: designing courses, writing lessons and exercises, unit tests, skill and market research, rewording resumes, cover notes.", light: "Light work: sorting resources, short descriptions, checking answers, tutor replies, suggestions, weekly reviews." };

export function mountConnect(root, { onSaved = () => {}, start = null, stage: startStage = "setup" } = {}) {
  let type = start, local = null, out = "", models = [], stage = start ? startStage : "setup", loadingModels = false;
  let found, scanning = false, sign = {}, timer = null; // local tool: JobKit found on this computer, sign-in checks
  const s = (id) => ai.settings(id);
  const draw = () => { root.innerHTML = String(!type ? pick() : stage === "model" ? modelStep() : setup()); if (stage === "model" && modelsFor !== type && !loadingModels) loadModels(); };
  let modelsFor = null; // the list is read once per kind of connection
  const loadModels = async () => { loadingModels = true; modelsFor = type; try { models = await ai.listModels(ai.settings(type)); } catch { models = []; } loadingModels = false; draw(); };
  // Step 3 and 4: choose model and thinking, then what it is used for (and a daily budget).
  function modelStep() {
    const c = s(type), p = ai.PROVIDERS[type], list = [...new Set([...(p.models || []), ...models, c.model, c.light_model].filter(Boolean))];
    const thinkingOk = type !== "local" || ["claude", "codex"].includes(c.tool || "claude");
    const thinkHelp = ai.THINKING_HELP[type === "local" ? (c.tool || "claude") : type] || "";
    const opt = (v, cur) => html`<option value="${v}" ${v === cur ? raw("selected") : ""}>${v}</option>`;
    const mainModel = c.model || (type === "local" ? "" : p.models?.[0] || "");
    return html`<button type="button" class="ghost small" data-c="back">← All kinds of connection</button>
      ${notice(html`<strong>${ai.connName(type)} is connected.</strong> Now choose how it should work. You can change this any time on the AI page.`, "good", "check")}
      <h3>Model</h3>
      <div class="form-grid"><div><label for="cn-main">For heavy work</label>${list.length ? html`<select id="cn-main">${type === "local" ? html`<option value="" ${!mainModel ? raw("selected") : ""}>The tool's default</option>` : ""}${list.map((m) => opt(m, mainModel))}</select>` : html`<input id="cn-main" value="${mainModel}" placeholder="the tool's default">`}</div>
        <div><label for="cn-light">For light work</label><select id="cn-light"><option value="">Same as heavy work</option>${list.map((m) => opt(m, c.light_model))}</select></div></div>
      <p class="faint small">${loadingModels ? raw('<span class="spin"></span> Reading the list of models…') : type === "local" && (c.tool || "claude") === "claude" ? "Aliases (opus, sonnet, haiku, fable) always mean the newest model of that family. A smaller model for light work saves your plan." : "A lighter, cheaper model for light work makes your free limit or credits last much longer."}</p>
      <h3>Thinking effort</h3>
      ${thinkingOk ? html`<div class="seg" role="group" aria-label="Thinking effort">${Object.entries(ai.THINKING).map(([k, v]) => html`<button type="button" data-c="think" data-v="${k}" class="${(c.thinking || "default") === k ? "on" : ""}">${v.split(" (")[0]}</button>`)}</div>
        <p class="faint small">${thinkHelp} More effort gives better courses and research but takes longer and uses more of your limit. Medium is a good start.</p>
        <div class="row"><button type="button" class="small" data-c="thinkcheck">Check thinking works</button><span class="faint small">Two tiny calls: lowest and high.</span></div><div id="cn-thinkcheck"></div>` : html`<p class="faint small">${ai.THINKING_HELP.gemini_cli}</p>`}
      <h3>What it will be used for</h3>
      <ul class="bullets small"><li>${TIER_TEXT.heavy}</li><li>${TIER_TEXT.light}</li></ul>
      <div class="form-grid"><div><label for="cn-budget">Daily budget (AI calls, optional)</label><input id="cn-budget" type="number" min="0" max="10000" value="${c.budget || ""}" placeholder="no budget"></div></div>
      <p class="faint small">${{ gemini: "Free Gemini keys have daily limits that Google shows only in AI Studio (aistudio.google.com/rate-limit). They reset at midnight US Pacific time.", local: "Your plan's limits are not shared with apps. JobKit counts what it uses on the AI page.", anthropic: "You pay per use from your Console credit; set a budget so a big job does not surprise you.", openai: "You pay per use; set a budget so a big job does not surprise you." }[type] || "JobKit counts what it uses on the AI page."} JobKit warns before big jobs.</p>
      <div class="row mt"><button type="button" class="primary" data-c="finish">Save and finish</button><button type="button" data-c="retest">Test with these settings</button></div><div id="cn-out" class="mt">${raw(out)}</div>`;
  }
  const readModel = () => ({ model: $("#cn-main", root)?.value.trim() ?? s(type).model, light_model: $("#cn-light", root)?.value || "", budget: Number($("#cn-budget", root)?.value) || 0 });
  const pick = () => html`<p class="faint">Choose how the AI should run. You can save several and switch any time; if one is out of its limit, the next one steps in.</p>
    <div class="connect-grid mt">${TYPES.map((t) => html`<button type="button" class="connect-card" data-c="type" data-id="${t.id}" ${t.id === "local" && !ai.localAvailable() ? raw('data-away="1"') : ""}>
      <span class="ic" data-area="ai">${icon(t.icon)}</span><span class="t"><strong>${t.title}</strong> ${stateBadge(t.id)}<span class="faint small">${t.cost}</span><span class="small">${t.about}</span>
      ${t.id === "local" && !ai.localAvailable() ? html`<span class="small warn-text">Needs JobKit running on your computer</span>` : ""}</span></button>`)}</div>`;
  const steps = (...items) => html`<ol class="steps-list">${items.map((x) => html`<li>${x}</li>`)}</ol>`;
  const field = (id, label, value = "", attrs = "") => html`<div><label for="${id}">${label}</label><input id="${id}" ${raw(attrs)} value="${value}"></div>`;
  const back = html`<button type="button" class="ghost small" data-c="back">← All kinds of connection</button>`;
  const testRow = (label = "Save and test") => html`<div class="row mt"><button type="button" class="primary" data-c="test">${label}</button></div><div id="cn-out" class="mt">${raw(out)}</div>`;
  function setup() {
    const t = TYPES.find((x) => x.id === type), c = s(type);
    const head = html`${back}<h3 class="mt">${t.title}</h3><p class="faint small">${t.cost}. ${t.about}</p>`;
    if (type === "gemini") return html`${head}${steps(html`Open ${extLink("https://aistudio.google.com/apikey", "Google AI Studio")} and sign in with a Google account.`, html`Press <strong>Create API key</strong> and copy it.`, html`Paste it here and press <strong>Save and test</strong>.`)}
      <div class="form-grid">${field("cn-key", "Gemini API key", c.key, 'type="password" autocomplete="off" placeholder="Paste your key"')}<div><label for="cn-model">Model</label><select id="cn-model">${[...new Set([...ai.PROVIDERS.gemini.models, ...models, c.model].filter(Boolean))].map((m) => html`<option ${m === (c.model || "gemini-flash-latest") ? raw("selected") : ""}>${m}</option>`)}</select></div></div>
      <p class="faint small mt">Free keys have daily limits (they reset about midnight US Pacific time). If “flash” is busy, the app uses the lighter model by itself.</p>${testRow()}`;
    if (type === "local") return localStep(head);
    if (type === "anthropic" || type === "openai") {
      const p = ai.PROVIDERS[type];
      return html`${head}${steps(html`Open ${extLink(p.keyUrl, type === "anthropic" ? "the Claude Console" : "the OpenAI platform")} and sign in.`, html`Add a little credit under Billing (this is separate from a ${type === "anthropic" ? "Claude Pro" : "ChatGPT Plus"} plan).`, html`Create an API key, copy it, paste it here.`)}
        <div class="form-grid">${field("cn-key", "API key", c.key, 'type="password" autocomplete="off"')}<div><label for="cn-model">Model</label><select id="cn-model">${[...new Set([...p.models, ...models, c.model].filter(Boolean))].map((m) => html`<option ${m === (c.model || p.models[0]) ? raw("selected") : ""}>${m}</option>`)}</select></div></div>${testRow()}`;
    }
    if (type === "compatible") return html`${head}${steps("Choose the service, or type its address.", "Paste a key if the service needs one (Ollama and LM Studio do not).", "Type a model name, or load the list, then test.")}
      <div class="chips">${ai.PROVIDERS.compatible.presets.map(([u, n]) => html`<button type="button" class="chip ${c.base_url === u ? "on" : ""}" data-c="preset" data-u="${u}">${n}</button>`)}</div>
      <div class="form-grid mt">${field("cn-base", "Service address", c.base_url)}${field("cn-key", "API key (if needed)", c.key, 'type="password" autocomplete="off"')}${field("cn-model", "Model", c.model, 'list="cn-models"')}</div><datalist id="cn-models">${models.map((m) => html`<option value="${m}">`)}</datalist>
      <div class="row mt"><button type="button" data-c="models">Load models</button></div>${testRow()}`;
    if (type === "paste") return html`${head}${steps("When the app needs the AI, it shows a prompt.", "You copy it into any chat app (Claude, ChatGPT, Gemini) and send it.", "You paste the answer back. Nothing is sent by the app itself.")}<div class="row mt"><button type="button" class="primary" data-c="use">Use copy and paste</button></div>`;
    return html`${head}<p>Sample answers so every button works without a key. Not real AI.</p><div class="row mt"><button type="button" class="primary" data-c="use">Use the demo AI</button></div>`;
  }
  // A command with a copy button.
  const cmd = (text) => html`<span class="cmd"><code>${text}</code><button type="button" class="ghost small" data-c="copy" data-t="${text}" aria-label="Copy ${text}">${icon("copy")} Copy</button></span>`;
  // Look again by itself every few seconds while this step is open (JobKit starting, or the tool signing in).
  const again = (fn, ms = 5000) => { clearTimeout(timer); timer = setTimeout(() => { if (root.isConnected && type === "local" && stage === "setup") fn(); }, ms); };
  const scan = async () => {
    scanning = true;
    const r = await ai.findJobKit().catch(() => null);
    scanning = false;
    const changed = !!r !== !!found || r?.port !== found?.port;
    found = r;
    if (changed || found === null) draw();
    if (!found) again(scan);
  };
  const checkSign = async (tool) => {
    const r = await ai.localSignin(tool);
    const before = JSON.stringify(sign[tool]);
    sign[tool] = r || { ok: null, how: "Could not check the sign-in. Press Save and test." };
    if (JSON.stringify(sign[tool]) !== before) draw();
    if (sign[tool].ok === false && sign[tool].installed !== false) again(() => checkSign(tool));
  };
  function localStep(head) {
    if (!ai.localAvailable()) {
      if (found === undefined) { if (!scanning) scan(); return html`${head}<p class="faint"><span class="spin"></span> Looking for JobKit on this computer…</p>`; }
      if (found) return html`${head}${notice(html`<strong>JobKit is running on your computer</strong> (port ${found.port}). The AI tool works from there, because that page can start the tool for you.`, "good", "check")}
        <div class="row mt"><button type="button" class="primary" data-c="handoff">${icon("arrow")} Open it there and bring my data</button><a class="btn" href="${found.url}" target="_blank" rel="noopener">Just open it</a></div>
        <p class="faint small mt">Your data is copied to the new tab after you say yes there. Keys for AI services are never copied. This page keeps its own copy.</p><div id="cn-out" class="mt">${raw(out)}</div>`;
      return html`${head}${notice("This works when JobKit runs on your own computer, because the app has to start the tool for you. JobKit is not running now.", "warn")}
        ${steps(html`Open the Terminal app.`, html`Go to the JobKit folder: ${cmd("cd path/to/jobkit")} (type your folder's path).`, html`Start JobKit: ${cmd("python3 -m jobkit serve")}`, html`Leave the terminal open. This page finds it by itself in a few seconds.`)}
        <p class="faint small"><span class="spin"></span> Looking again every 5 seconds… <button type="button" class="ghost small" data-c="rescan">Look now</button></p>`;
    }
    if (!local) { ai.localStatus().then((r) => { local = r || { tools: {} }; draw(); }); return html`${head}<p class="faint"><span class="spin"></span> Looking for AI tools on this computer…</p>`; }
    const c = s("local"), tool = c.tool || "claude", h = TOOL_HELP[tool], info = local.tools?.[tool], si = sign[tool];
    if (info?.installed && si === undefined) { sign[tool] = null; checkSign(tool); }
    const signLine = !info?.installed ? html`Install ${info?.name || tool}: ${extLink(h.install, "how to install")}. Then press <strong>Look again</strong>.`
      : !si ? html`<span class="spin"></span> Checking the sign-in…`
      : si.ok ? html`<span class="good-text">${icon("check")} ${si.how}</span>`
      : si.ok === false ? html`<span class="warn-text">${si.how}</span> Open the Terminal app and run ${cmd(si.fix || h.signin)} ${h.how} <span class="faint small">This turns green by itself when you are signed in.</span>`
      : html`${si.how}`;
    return html`${head}<div class="connect-grid three">${Object.entries(local.tools || {}).map(([id, x]) => html`<button type="button" class="connect-card ${tool === id ? "on" : ""}" data-c="tool" data-id="${id}" aria-pressed="${String(!!(tool === id))}"><span class="ic" data-area="ai">${icon("plug")}</span><span class="t"><strong>${x.name}</strong><span class="small ${x.installed ? "" : "warn-text"}">${x.installed ? x.version : "Not installed"}</span></span></button>`)}</div>
      ${steps(info?.installed ? html`<span class="good-text">${icon("check")} ${info.name} is installed</span> <span class="faint small">(${info.version})</span>` : html`<span class="warn-text">${info?.name || tool} is not installed.</span>`, signLine, html`Press <strong>Save and test</strong>. Each answer runs in an empty folder with the tool's actions turned off.`)}
      <div class="row mt"><button type="button" class="primary" data-c="test" ${info?.installed ? "" : raw("disabled")}>Save and test</button><button type="button" data-c="recheck">${icon("refresh")} Look again</button></div><div id="cn-out" class="mt">${raw(out)}</div>`;
  }
  const read = () => {
    const f = {}, v = (id) => $(`#${id}`, root)?.value.trim();
    if (v("cn-key") !== undefined) f.key = v("cn-key");
    if (v("cn-model") !== undefined) f.model = v("cn-model");
    if (v("cn-base") !== undefined) f.base_url = v("cn-base");
    return f;
  };
  const show = (h) => { out = String(h); const box = $("#cn-out", root); if (box) box.innerHTML = out; };
  root.onclick = async (e) => {
    const b = e.target.closest("[data-c]");
    if (!b || !root.contains(b)) return;
    const c = b.dataset.c;
    if (c === "type") { type = b.dataset.id; out = ""; models = []; modelsFor = null; return draw(); }
    if (c === "back") { type = null; out = ""; stage = "setup"; return draw(); }
    if (c === "thinkcheck") {
      const box = $("#cn-thinkcheck");
      b.disabled = true; box.innerHTML = '<p class="faint small"><span class="spin"></span> Asking twice…</p>';
      try {
        await ai.saveConn(type, readModel());
        const r = await ai.thinkingCheck(type);
        const [lo, hi] = r, by = (x) => x.thinking || x.output;
        const works = by(hi) > by(lo) * 1.2 || hi.seconds > lo.seconds * 1.5;
        box.innerHTML = String(html`<div class="table-wrap mt-xs"><table class="small"><thead><tr><th>Level</th><th>Answer</th><th>Time</th><th>${lo.thinking || hi.thinking ? "Thinking tokens" : "Tokens out"}</th></tr></thead><tbody>${r.map((x) => html`<tr><td>${x.level === "off" ? "Lowest" : "High"}</td><td>${x.text}</td><td>${x.seconds} s</td><td>${num(x.thinking || x.output)}</td></tr>`)}</tbody></table></div>
          <p class="small ${works ? "good-text" : "faint"}">${works ? "Yes: high effort thought more." : "No clear difference on this small puzzle. That can happen; long tasks show it more."}${hi.model ? ` Model: ${hi.model}.` : ""}</p>`);
      } catch (e) { box.innerHTML = String(html`<p class="small bad-text">${e.message}</p>`); }
      finally { b.disabled = false; }
      return;
    }
    if (c === "think") { await ai.saveConn(type, { ...readModel(), thinking: b.dataset.v }); return draw(); }
    if (c === "finish") { await ai.saveConn(type, readModel(), { activate: true }); toast("Saved"); return onSaved(type); }
    if (c === "retest") {
      await ai.saveConn(type, readModel());
      b.disabled = true; show(html`<p class="faint"><span class="spin"></span> Testing…</p>`);
      try { const w = await ai.test(type); show(notice(html`It works with these settings: ${ai.connName(type)} answered “${w}”.`, "good", "check")); }
      catch (err) { show(notice(html`<strong>${explain(err)}</strong><br><span class="small">What to do: ${whatToDo(err, type)}</span>`, "bad")); }
      finally { if (b.isConnected) b.disabled = false; }
      return;
    }
    if (c === "tool") { await ai.saveConn("local", { ...read(), tool: b.dataset.id }); out = ""; clearTimeout(timer); return draw(); }
    if (c === "recheck") { local = null; sign = {}; return draw(); }
    if (c === "rescan") { found = undefined; return draw(); }
    if (c === "copy") { try { await navigator.clipboard.writeText(b.dataset.t); toast("Copied"); } catch { toast("Select the text and copy it"); } return; }
    if (c === "handoff") {
      show(html`<p class="faint"><span class="spin"></span> A new tab opened. Say yes there to bring your data.</p>`);
      handoff.sendTo(found.url, backup, { onDone: () => show(notice("Your data was sent. Carry on in the new tab: it has the AI tool.", "good", "check")), onFail: (err) => show(notice(err.message, "bad")) });
      return;
    }
    if (c === "preset") { await ai.saveConn("compatible", { ...read(), base_url: b.dataset.u }); return draw(); }
    if (c === "models") { const f = read(); await ai.saveConn(type, f); b.disabled = true; models = await ai.listModels(ai.settings(type)); b.disabled = false; toast(`${models.length} models found`); return draw(); }
    if (c === "use") { await ai.setActive(type); toast(`${ai.connName(type)} is now in use`); return onSaved(type); }
    if (c === "test") {
      const f = read();
      if ((type === "gemini" || type === "anthropic" || type === "openai") && !f.key) return show(notice("Paste the key first.", "bad"));
      await ai.saveConn(type, f);
      b.disabled = true; show(html`<p class="faint"><span class="spin"></span> Testing ${ai.connName(type)}…</p>`);
      try {
        const word = await ai.test(type);
        await ai.setActive(type);
        toast(`${ai.connName(type)} connected and in use`);
        out = ""; stage = "model"; models = []; modelsFor = null; draw();
        void word;
      } catch (err) {
        show(notice(html`<strong>${explain(err)}</strong><br><span class="small">What to do: ${whatToDo(err, type)}</span>${err.providerMessage ? html`<details class="mt"><summary class="small">The provider's exact words</summary><p class="mono small">${err.providerMessage}</p></details>` : ""}`, "bad"));
      } finally { if (b.isConnected) b.disabled = false; }
    }
  };
  draw();
}

// The same steps in a dialog. Resolves with the id now in use, or null if closed.
export function openConnect({ start = null, title = "Connect an AI", stage = "setup" } = {}) {
  return new Promise((resolve) => {
    const box = document.createElement("div");
    box.className = "modal connect-modal";
    box.innerHTML = String(html`<div class="modal-box wide" role="dialog" aria-modal="true" aria-label="${title}"><div class="spread mb"><h2>${title}</h2><button type="button" class="ghost icon" data-x="close" aria-label="Close">✕</button></div><div class="cn-root"></div></div>`);
    document.body.append(box);
    const done = (v) => { window.removeEventListener("hashchange", gone); box.remove(); resolve(v); };
    const gone = () => done(null); // going to another page closes the dialog
    window.addEventListener("hashchange", gone);
    box.addEventListener("click", (e) => { if (e.target === box || e.target.closest("[data-x=close]")) done(null); });
    box.addEventListener("keydown", (e) => { if (e.key === "Escape") done(null); });
    mountConnect(box.querySelector(".cn-root"), { start, stage, onSaved: (id) => done(id) });
    box.querySelector("button")?.focus();
  });
}
