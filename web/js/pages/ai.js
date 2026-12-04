// AI page: the connection in use, your saved connections (switch, test, remove, fallback order), what the AI
// may see, the AI's notes for next time, and recent tasks. Adding or changing a connection opens the guide.
import { html, raw, setMain, on, toast, withBusy, icon, when, listen, S } from "../ui/dom.js";
import { card, badge, pageHead, notice, empty, tip, iconTitle } from "../ui/components.js";
import { refreshChip, openActivity } from "../ui/ai-ui.js";
import { openConnect, mountConnect, whatToDo, TYPES } from "../ui/connect.js";
import { explain } from "../ai/errors.js";
import * as ai from "../ai/providers.js";
import * as state from "../state.js";
import * as health from "../ai/health.js";
import * as usage from "../ai/usage.js";
import * as charts from "../ui/charts.js";
import * as memory from "../ai/memory.js";
import * as activity from "../ai/activity.js";
import { configs, TOOLS_TEXT } from "../ai/mcp-setup.js";

export async function viewAI() {
  const draw = () => {
    const st = ai.status(), store = ai.store(), list = ai.connections();
    const order = [...store.order.filter((id) => list.some((c) => c.id === id)), ...list.map((c) => c.id).filter((id) => !store.order.includes(id))];
    const byId = Object.fromEntries(list.map((c) => [c.id, c]));
    const mem = memory.all(), areas = Object.keys(mem).filter((a) => mem[a]?.length);
    const stateText = (c) => {
      if (!c.ready) return badge(c.id === "local" && !ai.localAvailable() ? "not available here" : "not set up", "warn");
      if (!c.state) return badge("not tested", "");
      const s = c.state, good = s.state === "connected" || s.state === "demo";
      return html`${badge(`${health.LABEL[s.state] || s.state}${s.until && s.until > Date.now() ? ` until ${new Date(s.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`, good ? "good" : "warn")}${!good && s.lastError ? html` <span class="faint small">${s.lastError.message}</span>` : ""}`;
    };
    setMain(html`${pageHead("AI", "Choose how the AI runs, keep several connections, and decide what it may see. Keys stay in this browser.", html`<button data-act="activity">${icon("clock")} Activity</button><button class="primary" data-act="add">${icon("plus")} Add or change a connection</button>`)}
      ${st.mode === "ok" ? notice(html`<strong>${st.text}.</strong> ${st.via ? `The connection you chose cannot answer now, so ${st.via} is answering instead.` : "AI buttons run directly; watch each step in Activity."}`, st.state === "connected" || st.state === "demo" ? "good" : "warn", st.state === "connected" || st.state === "demo" ? "check" : "warn")
        : st.mode === "paste" ? notice(html`<strong>No AI connected.</strong> AI buttons show a prompt for you to paste into a chat app. Add a connection to let the app do the work.`, "warn")
        : notice(html`<strong>${st.text}.</strong> ${st.long}`, "bad", "warn")}
      ${list.length ? card(iconTitle("plug", "Your connections", "ai"), html`<p class="faint small">The one marked <strong>in use</strong> answers first. If it is out of its limit, busy or offline, the next one down steps in by itself.</p>
        <ul class="list conn-rows">${order.map((id, i) => { const c = byId[id], cs = ai.settings(id), t = usage.today(id); return html`<li><div class="spread"><div><strong>${c.name}</strong> ${c.active ? badge("in use", "good") : ""}<div class="mt-xs">${stateText(c)}</div>
            <div class="faint small mt-xs">Heavy work: ${cs.model || "default model"} · light work: ${cs.light_model || "same"} · thinking: ${(ai.THINKING[cs.thinking || "default"] || "").split(" (")[0]} · today: ${t.calls} call${t.calls === 1 ? "" : "s"}${cs.budget ? ` of ${cs.budget}` : ""}</div></div>
          <div class="row">${c.active ? "" : html`<button class="small primary" data-act="use" data-id="${id}" ${c.ready ? "" : raw("disabled")}>Use this</button>`}<button class="small" data-act="test" data-id="${id}" ${c.ready ? "" : raw("disabled")}>Test</button><button class="small" data-act="models" data-id="${id}">${icon("sliders")} Model and thinking</button><button class="small ghost" data-act="edit" data-id="${id}">Change</button>
          <button class="small ghost icon" data-act="up" data-id="${id}" aria-label="Move up" ${i ? "" : raw("disabled")}>↑</button><button class="small ghost danger" data-act="remove" data-id="${id}">Remove</button></div></div><div class="cn-test" data-for="${id}"></div></li>`; })}</ul>
        <label class="check mt"><input type="checkbox" id="fallback" ${store.fallback ? raw("checked") : ""}> When the connection in use cannot answer, try the next one by itself</label>`)
        : card(iconTitle("plug", "Connect an AI", "ai"), html`<div id="cn-inline"></div>`)}
      ${list.length ? usageCard(list) : ""}
      ${card(iconTitle("compass", "What the AI may see", "ai"), html`<p class="faint small">Only what you allow is put in prompts. An AI step that needs something you switched off stops and tells you.</p>
        <div class="stack">${Object.entries(ai.SHARE_KINDS).map(([k, label]) => html`<label class="check"><input type="checkbox" data-share="${k}" ${store.share[k] ? raw("checked") : ""}> ${label}${k === "contact" ? html` <span class="faint small">(off: replaced by placeholders like [NAME] and put back in the answer)</span>` : ""}</label>`)}</div>`)}
      ${toolsCard()}
      ${card(iconTitle("sliders", "Answer settings", "ai"), html`<div class="form-grid"><div><label for="ai-max">Longest answer ${tip("The most words (tokens) one answer may use. Courses and long research need more.")}</label><input id="ai-max" type="number" min="1000" max="60000" step="1000" value="${store.max_tokens}"></div>
        <div><label class="check mt"><input type="checkbox" id="ai-search" ${store.search ? raw("checked") : ""}> Let the AI search the web (Gemini and Claude API)</label></div></div>`)}
      ${card(iconTitle("book", "What the AI remembers", "ai"), areas.length ? html`<p class="faint small">After each task the AI writes a short note: what worked, what did not, what to try next. The next task in the same area reads it.</p>
        ${areas.map((a) => html`<details><summary>${memory.areaName(a)} <span class="faint small">(${mem[a].length})</span></summary><ul class="list small">${mem[a].slice(-5).reverse().map((n) => html`<li><strong>${n.date}</strong> ${n.did}${n.next ? html`<br><span class="faint">Next: ${n.next}</span>` : ""}</li>`)}</ul><button class="small ghost danger" data-act="forgetarea" data-a="${a}">Clear these notes</button></details>`)}
        <button class="small ghost danger mt" data-act="forgetall">Clear all notes</button>` : empty("No notes yet", "They appear after the first AI tasks."))}
      ${card(iconTitle("clock", "Recent AI tasks", "ai"), activity.list().length ? html`<ul class="list">${activity.list().slice(0, 6).map((t) => html`<li class="spread"><span>${t.status === "done" ? "✓" : t.status === "running" ? raw('<span class="spin"></span>') : "✗"} ${t.title}${t.status === "failed" && t.result ? html`<br><span class="faint small">${t.result}</span>` : ""}</span><span class="faint small">${when(new Date(t.started).toISOString())}</span></li>`)}</ul>` : empty("No AI tasks yet"), html`<button class="small" data-act="activity">Open Activity</button>`)}`);
    fillTools();
    const inline = document.getElementById("cn-inline");
    if (inline) mountConnect(inline, { onSaved: () => { refreshChip(); draw(); } });
  };
  draw();
  const after = () => { refreshChip(); draw(); };
  on({
    activity: () => openActivity(),
    add: async () => { await openConnect(); after(); },
    models: async (el) => { await openConnect({ start: el.dataset.id, stage: "model", title: `${ai.connName(el.dataset.id)}: model and thinking` }); after(); },
    edit: async (el) => { await openConnect({ start: el.dataset.id, title: `Change ${ai.connName(el.dataset.id)}` }); after(); },
    use: async (el) => { await ai.setActive(el.dataset.id); toast(`${ai.connName(el.dataset.id)} is now in use`); after(); },
    up: async (el) => { const o = ai.connections().map((c) => c.id), st = ai.store(); const order = [...st.order.filter((x) => o.includes(x)), ...o.filter((x) => !st.order.includes(x))]; const i = order.indexOf(el.dataset.id); if (i > 0) { [order[i - 1], order[i]] = [order[i], order[i - 1]]; await ai.setOrder(order); draw(); } },
    remove: async (el) => { if (!confirm(`Remove ${ai.connName(el.dataset.id)} and its key from this browser?`)) return; await ai.removeConn(el.dataset.id); toast("Removed"); after(); },
    test: async (el) => {
      const id = el.dataset.id, box = document.querySelector(`.cn-test[data-for="${id}"]`);
      try { const w = await withBusy(el, () => ai.test(id), "Testing…"); box.innerHTML = String(notice(html`It works: ${ai.connName(id)} answered “${w}”.`, "good", "check")); }
      catch (e) { box.innerHTML = String(notice(html`<strong>${explain(e)}</strong><br><span class="small">What to do: ${whatToDo(e, id)}</span>${e.providerMessage ? html`<br><span class="mono small">${e.providerMessage}</span>` : ""}`, "bad")); }
      refreshChip();
    },
    copycfg: async (el) => { const pre = document.getElementById(`mcp-${el.dataset.id}`); try { await navigator.clipboard.writeText(pre.textContent); toast("Copied"); } catch { toast("Select the text and copy it.", "bad"); } },
    forgetarea: async (el) => { await memory.clear(el.dataset.a); toast("Notes cleared"); draw(); },
    forgetall: async () => { if (!confirm("Clear everything the AI remembers?")) return; await memory.clear(); draw(); },
  });
  if (S.params.get("tab") === "tools") setTimeout(() => document.getElementById("ai-tools")?.scrollIntoView({ block: "start" }), 60);
  const ask = S.params.get("connect");
  if (TYPES.some((t) => t.id === ask)) setTimeout(async () => { history.replaceState(null, "", "#/ai"); await openConnect({ start: ask }); after(); }, 50);
  listen("change", async (e) => {
    const t = e.target;
    if (t.dataset.share) {
      await ai.setGlobal({ share: { [t.dataset.share]: t.checked } });
      // the data folder's ai-access.json follows it, so `jobkit data` (for AI tools in the terminal) obeys too
      if (state.sync.mode === "folder") await state.serverCall("PUT", "/api/store-access", { share: ai.share() }).catch(() => {});
      toast(t.checked ? "The AI may see this now" : "The AI will not see this"); return;
    }
    if (t.id === "fallback") { await ai.setGlobal({ fallback: t.checked }); toast("Saved"); return; }
    if (t.id === "ai-max") { await ai.setGlobal({ max_tokens: Math.max(1000, Number(t.value) || 6000) }); toast("Saved"); return; }
    if (t.id === "ai-search") { await ai.setGlobal({ search: t.checked }); toast("Saved"); }
  });
}

// How much AI JobKit used, per connection: today, the last 7 days, a 14-day chart, your budget and any limit a
// provider reported. Providers do not tell apps what is left on a free key or a plan.
function usageCard(list) {
  const lim = usage.limits();
  return card(iconTitle("chart", "Usage", "ai"), html`<p class="faint small">What JobKit used, counted from each answer. Costs are what the provider reports (Claude Code reports a cost at API prices, which is not what a plan charges).</p>
    ${list.map((c) => { const t = usage.today(c.id), w = usage.lastDays(c.id, 7), b = Number(ai.settings(c.id).budget) || 0, learned = Object.entries(lim).filter(([k]) => k.startsWith(`${c.id}:`));
      return html`<div class="meter mt"><div class="meter-row"><strong>${c.name}</strong><span class="faint small">today ${t.calls}${b ? ` of ${b}` : ""} calls · ${usage.fmtTokens(t.input + t.output)} tokens${t.cost ? ` · ${usage.fmtCost(t.cost)}` : ""} · last 7 days ${w.calls} calls${w.cost ? ` · ${usage.fmtCost(w.cost)}` : ""}</span>${b ? raw(`<span class="bar"><span class="bar-fill ${t.calls > b ? "warn" : "good"}" data-w="${Math.min(100, (100 * t.calls) / b)}"></span></span>`) : ""}</div>
        ${charts.bars(usage.series(c.id, 14).filter((p) => p.y).map((p) => ({ label: p.x, value: p.y })), { color: "var(--c-ai)" })}
        ${learned.length ? html`<p class="small">Limits the provider reported: ${learned.map(([k, v]) => `${k.split(":")[1] === "*" ? "" : `${k.split(":")[1]}: `}${v.limit} per ${k.split(":")[2]}`).join(" · ")}</p>` : ""}
        ${c.id === "gemini" ? html`<p class="faint small">Your exact free limits: ${raw('<a href="https://aistudio.google.com/rate-limit" target="_blank" rel="noopener noreferrer">AI Studio → Rate limits ↗</a>')} (they reset at midnight US Pacific time).</p>` : ""}</div>`; })}`);
}

// Use JobKit from your AI tools (MCP). With the local server the settings carry this computer's real paths.
let mcpSetup = null;
function toolsCard() {
  const local = state.hasServer() && !state.isDemo();
  return html`<div id="ai-tools" class="tools-anchor">${card(iconTitle("terminal", "Use JobKit from your AI tools", "ai"), html`<p class="faint small">Claude Code, Gemini CLI, Codex, Claude Desktop and other apps that take MCP servers can ${TOOLS_TEXT}. They follow <strong>What the AI may see</strong> above, and every change keeps the version before it.</p>
    ${local ? "" : notice(html`This needs JobKit running on your computer: <span class="mono">python3 -m jobkit serve</span>, with your data in the data folder. Open the app from there to get settings with the right paths.`, "warn")}
    <div class="mcp-cfgs" id="mcp-cfgs">${cfgList(mcpSetup)}</div>
    <details class="mt"><summary>ChatGPT and other websites</summary><p class="small">ChatGPT's connectors reach only servers on the public internet, so they cannot reach JobKit on your computer. Use the copy-and-paste buttons in any AI step instead: they open ChatGPT, Claude, Gemini or Perplexity with the prompt ready, and you paste (or share) the answer back.</p></details>
    <details><summary>Ways to use an AI plan you already pay for</summary><ul class="small"><li><strong>Copy and paste:</strong> every AI step offers Open in ChatGPT, Claude, Gemini or Perplexity. No key needed, works on phones.</li><li><strong>AI tools on this computer:</strong> add Claude Code, Gemini CLI or Codex as a connection above, so JobKit's buttons use your plan.</li><li><strong>Your phone, through this computer:</strong> pair it from the Data page (serve --share), and it uses the same tools.</li><li><strong>The other way round:</strong> the settings above let those tools use JobKit.</li></ul></details>`)}</div>`;
}
function cfgList(setup) {
  return configs(setup).map((c) => html`<div class="mcp-cfg"><div class="spread"><strong>${c.name}</strong><button type="button" class="small" data-act="copycfg" data-id="${c.id}" aria-label="Copy the ${c.name} settings">${icon("copy")} Copy</button></div><p class="faint small">${c.where}</p><pre class="paste-prompt" id="mcp-${c.id}" tabindex="0">${c.text}</pre></div>`);
}
async function fillTools() {
  if (mcpSetup || !state.hasServer() || state.isDemo()) return;
  try { mcpSetup = await state.serverCall("GET", "/api/mcp"); } catch { return; }
  const box = document.getElementById("mcp-cfgs");
  if (box) box.innerHTML = String(html`${cfgList(mcpSetup)}`);
}
