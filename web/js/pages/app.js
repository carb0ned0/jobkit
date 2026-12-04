// Settings and tests: check every part of the app, with what is wrong, why it matters, and a Fix-it link.
import * as state from "../state.js";
import { html, raw, setMain, on, toast, listen } from "../ui/dom.js";
import { card, badge, pageHead, kpi, measure, printHtml } from "../ui/components.js";
import { needAI } from "../ui/ai-ui.js";
import * as ai from "../ai/providers.js";
import * as selftest from "../selftest.js";
import { setupList } from "./home.js";
import { checkForUpdate, showWhatsNew, installUpdate } from "../app.js";
import * as updates from "../updates.js";
import * as theme from "../ui/theme.js";
import * as install from "../install.js";
import { segmented, iconTitle } from "../ui/components.js";

const STATUS = { ok: ["✓", "good", "Works"], warn: ["!", "warn", "Needs a fix"], bad: ["✗", "bad", "Not working"], info: ["i", "", "Note"], wait: ["…", "", "Running"] };
let results = new Map();

// Install as an app: the browser's own sheet where there is one, else the steps for this browser.
function installCard() {
  const how = install.howHere();
  if (how.kind === "installed") return card(iconTitle("check", "Installed app", "you"), html`<p class="faint">You are using JobKit as an installed app. It opens from its icon and works offline.</p>`);
  return card(iconTitle("plus", "Install the app", "you"), html`<p class="faint">JobKit installs from the browser on Android, iPhone, iPad, Windows, macOS, Linux and ChromeOS: full screen, its own icon, works offline, no store and no account. Your data stays on this device.</p>
    ${how.kind === "prompt" ? "" : html`<ol class="install-steps">${how.steps.map((x) => html`<li>${x}</li>`)}</ol>`}
    <div class="row mt">${raw(install.button("primary"))}</div>`);
}
function appearanceCard() {
  const u = theme.ui();
  const starts = [["#/", "Home"], ["#/workflow", "Workflow"], ["#/jobs", "Jobs"], ["#/learn", "Learning"], ["#/learn/market", "Job market"]];
  return card(iconTitle("palette", "Appearance", "you"), html`<div class="form-grid">
    <div><label>Theme colour</label><div class="row">${theme.SEEDS.map(([c, n]) => html`<button type="button" class="swatch ${u.seed === c ? "on" : ""}" data-act="seed" data-v="${c}" title="${n}" aria-label="${n}" style="background:${c}"></button>`)}<label class="btn small" title="Pick any colour">Custom<input type="color" id="seed-pick" value="${u.seed}" class="visually-hidden"></label></div></div>
    <div><label>Light or dark</label>${segmented("mode", [["system", "Follow system"], ["light", "Light"], ["dark", "Dark"]], u.mode, "Light or dark")}</div>
    <div><label>Density</label>${segmented("density", [["comfortable", "Comfortable"], ["compact", "Compact"]], u.density, "Density")}</div>
    <div><label for="text-size">Text size: <strong id="text-size-v">${u.text}%</strong></label><input type="range" id="text-size" min="85" max="125" step="5" value="${u.text}"></div>
    <div><label>Motion</label>${segmented("motion", [["system", "Follow system"], ["full", "Full"], ["reduce", "Reduced"]], u.motion, "Motion")}</div>
    <div><label>Menu</label>${segmented("rail", [["false", "Full menu"], ["true", "Icons only"]], String(!!u.rail), "Menu")}</div>
    <div><label for="start-page">Start page</label><select id="start-page">${starts.map(([v, t]) => html`<option value="${v}" ${u.start === v ? raw("selected") : ""}>${t}</option>`)}</select></div>
  </div>`, html`<button class="small ghost" data-act="theme-reset">Reset</button>`, "Saved in this browser and applied right away.");
}

function updatesBody(meta, v) {
  const info = meta.update_info, self = updates.canSelfUpdate();
  const d = self && info ? updates.describe(info, v?.version) : null;
  const tone = { ready: "good", blocked: "warn", error: "bad", manual: "warn" }[d?.state] || "";
  return html`<p>You have version <strong>${v?.version || "?"}</strong>${v?.date ? ` from ${v.date}` : ""}.</p>
    ${d ? html`<div class="notice ${tone}"><svg aria-hidden="true"><use href="#i-${d.state === "ready" ? "refresh" : d.state === "current" ? "check" : "info"}"/></svg><div>${d.text}${info?.at ? html`<div class="faint small">Checked ${new Date(info.at).toLocaleString()}</div>` : ""}</div></div>` : ""}
    <label class="check mt"><input type="checkbox" id="upd-auto" ${meta.update_check !== false ? raw("checked") : ""}> Check for new versions by itself and tell me</label>
    <p class="faint small">${self ? "JobKit runs on this computer: Update downloads the new files from GitHub and restarts JobKit. Your data is never touched. If you changed program files yourself, JobKit tells you instead of overwriting them." : "New versions arrive when you open or reload the page. Your data is never touched."}</p>
    <div class="row"><button class="small" data-act="checkupd">Check now</button>${d?.state === "ready" ? html`<button class="small primary" data-act="doupd">Update now</button>` : ""}<button class="small ghost" data-act="news">What's new</button></div>
    <div id="upd-progress" class="small mt" aria-live="polite"></div>`;
}

export async function viewApp() {
  const meta = state.get("meta") || {};
  const all = selftest.tests(measure);
  const counts = () => { const c = { ok: 0, warn: 0, bad: 0, info: 0 }; for (const r of results.values()) if (c[r.status] != null) c[r.status]++; return c; };
  const row = (t) => {
    const r = results.get(t.name), [ic, tone, label] = STATUS[r?.status] || ["–", "", "Not run"];
    return html`<tr><td class="nowrap">${badge(`${ic} ${label}`, tone)}</td>
      <td><strong>${t.name}</strong>${r ? html`<div class="small mt-0">${r.detail}</div>${r.fix ? html`<div class="faint small">${r.status === "info" ? "Tip" : "What to do"}: ${r.fix}</div>` : ""}` : ""}</td>
      <td class="nowrap">${r?.href ? html`<a class="btn small ${r.status === "bad" || r.status === "warn" ? "primary" : ""}" href="${r.href}">Fix it</a>` : ""} <button class="small ghost" data-act="one" data-t="${t.name}">Test</button></td></tr>`;
  };
  const draw = () => {
    const c = counts(), v = state.DATA.version;
    setMain(html`${pageHead("Settings and tests", "Check that every part of JobKit works on this computer. Anything that needs you has a Fix-it button.", html`<button data-act="quick">Quick test</button><button class="primary" data-act="all">Test everything</button>`)}
      ${results.size ? html`<div class="kpis stagger">${kpi("Works", c.ok, "tests passed", "#/app")}${kpi("Needs a fix", c.warn + c.bad, c.bad ? `${c.bad} not working` : "small things", "#/app")}${kpi("Notes", c.info, "for your information", "#/app")}</div>` : ""}
      ${selftest.GROUPS.map((g) => card(g.name, html`<div class="table-wrap"><table><tbody>${all.filter((t) => t.group === g.id).map(row)}</tbody></table></div>
        ${g.id === "you" ? html`<div class="row mt"><button class="small" data-act="ai">Test the AI now</button><button class="small" data-act="print">Test Save as PDF</button></div>` : ""}`))}
      ${installCard()}
      ${appearanceCard()}
      <div class="grid-2">
        ${card("Setup steps", setupList())}
        ${card(iconTitle("refresh", "App version and updates", "you"), updatesBody(state.get("meta") || {}, v))}
      </div>
      ${card(iconTitle("play", "Demo", "ai"), state.isDemo() ? html`<p>You are in the <strong>demo</strong>: sample data and sample AI answers. Your real data is safe in its own space.</p><div class="row"><button data-act="demo-reset">Reset demo</button><button class="primary" data-act="demo-leave">Leave demo</button></div>` : html`<p>Try every function with a sample person, jobs, applications, a course and sample AI answers. It uses a separate space: your data is not touched.</p><button class="primary" data-act="demo-enter">Try the demo</button>`)}
      ${card("If something breaks", html`<ol class="bullets"><li>Press “Test everything” and use the Fix-it buttons.</li><li>Reload the page (your data is kept).</li><li>Download a backup, try another browser, and load the backup there.</li><li>Still stuck? Copy the results below and send them to the site owner. They contain no personal data.</li></ol><button class="small" data-act="copyres">Copy the test results</button>`)}`);
  };
  const runSome = async (list) => {
    for (const t of list) results.set(t.name, { status: "wait", detail: "Running…" });
    draw();
    for (const t of list) { results.set(t.name, await selftest.run(t, measure)); draw(); }
    const c = counts();
    toast(c.bad ? `${c.bad} things are not working. Use the Fix-it buttons.` : c.warn ? `Done. ${c.warn} things need a fix.` : "Everything works.", c.bad ? "bad" : "ok");
  };
  draw();
  const main = document.getElementById("main");
  main.oninput = (e) => { if (e.target.id === "text-size") { document.getElementById("text-size-v").textContent = `${e.target.value}%`; theme.save({ text: Number(e.target.value) }); } };
  listen("click", (e) => {
    const b = e.target.closest("[data-seg]");
    if (!b || !["mode", "density", "motion", "rail"].includes(b.dataset.seg)) return;
    theme.save({ [b.dataset.seg]: b.dataset.seg === "rail" ? b.dataset.v === "true" : b.dataset.v }).then(draw);
  });
  main.onchange = async (e) => {
    if (e.target.id === "seed-pick") { await theme.save({ seed: e.target.value }); draw(); return; }
    if (e.target.id === "start-page") { await theme.save({ start: e.target.value }); toast("Saved"); return; }
    if (e.target.id === "upd-auto") { await state.set("meta", { ...(state.get("meta") || {}), update_check: e.target.checked }); toast("Saved"); } };
  on({
    "demo-enter": () => state.enterDemo(),
    "demo-leave": () => state.leaveDemo(),
    "demo-reset": () => { if (confirm("Start the demo again from the sample data?")) state.resetDemo(); },
    seed: async (el) => { await theme.save({ seed: el.dataset.v }); draw(); },
    "theme-reset": async () => { await theme.save({ ...theme.DEFAULT_UI }); draw(); },
    quick: () => runSome(all.filter((t) => !t.network)),
    all: () => runSome(all),
    one: (el) => runSome(all.filter((t) => t.name === el.dataset.t)),
    ai: async () => {
      if (!needAI()) return;
      results.set("AI model", { status: "wait", detail: "Asking the model…" }); draw();
      try { const t = await ai.test(); results.set("AI model", { status: "ok", detail: `It works. The model answered “${t}”.` }); }
      catch (error) { results.set("AI model", { status: "bad", detail: error.message, fix: "Check the key and model on the AI page.", href: "#/ai" }); }
      draw();
    },
    print: () => printHtml('<!doctype html><html><head><meta charset="utf-8"><title>JobKit print test</title></head><body style="font-family:sans-serif;padding:20mm"><h1>Print test</h1><p>If you see this in a print window, “Save as PDF” works. Choose “Save as PDF” as the printer, or press Cancel.</p></body></html>', "JobKit_print_test"),
    checkupd: async (el) => {
      el.disabled = true;
      try {
        const latest = await checkForUpdate(true);
        if (latest?.server) { const dsc = updates.describe(latest.info, state.DATA.version?.version); toast(dsc.text, dsc.state === "ready" ? "" : dsc.state === "current" ? "" : "bad"); return draw(); }
        toast(latest?.version && latest.version !== state.DATA.version?.version ? `Version ${latest.version} is ready: press “Update now”.` : latest ? "You have the newest version." : "Could not check right now.");
      } finally { if (el.isConnected) el.disabled = false; }
    },
    doupd: async (el) => {
      const box = document.getElementById("upd-progress");
      el.disabled = true;
      const fake = { querySelector: () => box, querySelectorAll: () => [el], remove: () => draw() };
      try { await installUpdate(fake); } catch { el.disabled = false; }
    },
    news: () => { if (state.DATA.version) showWhatsNew(state.DATA.version); },
    copyres: async () => { const text = [...results.entries()].map(([n, r]) => `${r.status.toUpperCase()}  ${n}: ${r.detail}`).join("\n") || "No tests run yet."; await navigator.clipboard.writeText(`JobKit ${state.DATA.version?.version || "?"} on ${navigator.userAgent}\n${text}`); toast("Copied"); },
  });
}
