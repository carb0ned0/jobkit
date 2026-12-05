// Connect any AI model. Your key stays in this browser and goes only to the provider you choose.
// Every answer and every error updates the live AI status (health.js), with the provider's exact words.
import * as state from "../state.js";
import * as health from "./health.js";
import { AIError, parseGemini, parseAnthropic, parseOpenAI, network, retryable, switchable, withTimeout, timedOut } from "./errors.js";
import * as usage from "./usage.js";

const ANTHROPIC_SDK = "https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.7.0/+esm";

// Gemini model names change over time; "Load the list of models" on the AI page reads the current ones.
export const PROVIDERS = {
  gemini: { name: "Google Gemini", needsKey: true, search: true, keyUrl: "https://aistudio.google.com/apikey", models: ["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-pro-latest"], about: "Google AI Studio gives a free API key with daily limits. Can search Google for resources and research." },
  local: { name: "AI tool on this computer", needsKey: false, search: false, local: true, about: "Claude Code, Gemini CLI or Codex CLI, signed in with your own plan. Works only when you run JobKit on your computer (python3 -m jobkit serve).", tools: { claude: "Claude Code", gemini: "Gemini CLI", codex: "Codex CLI" } },
  anthropic: { name: "Claude (Anthropic API)", needsKey: true, search: true, keyUrl: "https://platform.claude.com/settings/keys", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], about: "An API key from the Claude Console, billed separately from a Claude Pro plan. Can search and read web pages." },
  openai: { name: "OpenAI", needsKey: true, search: false, keyUrl: "https://platform.openai.com/api-keys", models: ["gpt-5-mini", "gpt-5"], about: "An OpenAI API key, billed separately from ChatGPT Plus." },
  compatible: { name: "OpenRouter, Groq, Ollama or another OpenAI-style service", needsKey: false, search: false, about: "Any service that speaks the OpenAI chat format. OpenRouter has free models; Ollama runs models on your own computer.",
    presets: [["https://openrouter.ai/api/v1", "OpenRouter"], ["https://api.groq.com/openai/v1", "Groq"], ["http://localhost:11434/v1", "Ollama (on this computer)"], ["http://localhost:1234/v1", "LM Studio (on this computer)"], ["https://api.mistral.ai/v1", "Mistral"], ["https://api.deepseek.com/v1", "DeepSeek"], ["https://api.x.ai/v1", "xAI (Grok)"], ["https://api.together.xyz/v1", "Together"], ["https://api.fireworks.ai/inference/v1", "Fireworks"], ["http://localhost:8080/v1", "llama.cpp server (on this computer)"]] },
  paste: { name: "No key: copy and paste", needsKey: false, search: false, about: "Works with any chat app. The app shows a prompt; you paste it into the chat and paste the answer back." },
  demo: { name: "Demo AI (sample answers)", needsKey: false, search: false, demo: true, about: "Ready-made sample answers so you can try every button without a key. Not real AI." },
};

// What the AI may see. Contact details are off by default: they are replaced by placeholders before sending.
export const SHARE_KINDS = { contact: "Your name, email and phone", cv: "Master CV facts (experience, projects, skills)", jobs: "Job postings and your applications", learning: "Learning: levels, courses and progress", notes: "Your notes and standard form answers" };
export const DEFAULT_SHARE = { contact: false, cv: true, jobs: true, learning: true, notes: true };
export const DEFAULT_AI = { provider: "paste", key: "", model: "", base_url: "https://openrouter.ai/api/v1", search: true, max_tokens: 6000, tool: "claude", fallback: true };
const CONN_FIELDS = ["key", "model", "light_model", "thinking", "budget", "base_url", "tool"];
// Thinking levels shown to you; each provider gets its own setting (or the provider default).
export const THINKING = { default: "Provider default", off: "Lowest (fastest, cheapest)", low: "Low", medium: "Medium", high: "High (best, slowest)" };
// What each level really sends, in plain words (shown under the setting).
export const THINKING_HELP = {
  anthropic: "Claude always thinks; this sets its effort (low, medium or high). Lowest = low.",
  gemini: "Gemini 3 models get a thinking level; Gemini 2.5 models get a thinking budget (Lowest = no thinking on Flash).",
  openai: "Sets reasoning effort on GPT-5 and o-series models (Lowest = minimal). Other models ignore it.",
  compatible: "Sent only to GPT-5 and o-series models; most other services ignore it.",
  claude: "Claude Code gets --effort low, medium or high.",
  codex: "Codex gets model_reasoning_effort (Lowest = minimal).",
  gemini_cli: "Gemini CLI has no setting for this; it chooses for itself.",
};
// The Claude API effort for a level ("" = send nothing and let Claude choose).
export const claudeEffort = (level) => ({ off: "low", low: "low", medium: "medium", high: "high" })[level] || "";
// Gemini: Gemini 3 (and the "-latest" names, which point to it) take thinkingLevel; 2.5 takes a token budget.
const GEMINI_LEVEL_OFF = new Set(); // models that refused thinkingLevel (older ones behind an alias)
const GEMINI_NO_MINIMAL = new Set(); // models that refused the "minimal" level (they get "low")
export function geminiThinking(model, level) {
  if (!level || level === "default") return null;
  const pro = /pro/.test(model);
  if ((/gemini-3/.test(model) || /-latest$/.test(model)) && !GEMINI_LEVEL_OFF.has(model)) {
    const map = pro ? { off: "low", low: "low", medium: "high", high: "high" } : { off: GEMINI_NO_MINIMAL.has(model) ? "low" : "minimal", low: "low", medium: "medium", high: "high" };
    return { thinkingLevel: map[level] };
  }
  const budget = { off: 0, low: 1024, medium: 4096, high: 16384 }[level];
  return budget === undefined ? null : { thinkingBudget: pro ? Math.max(128, budget) : budget }; // Pro models cannot switch thinking off
}
const pickConn = (x) => Object.fromEntries(CONN_FIELDS.filter((k) => x?.[k] !== undefined).map((k) => [k, x[k]]));

// Saved data: {active, order, conns: {gemini: {key, model}, local: {tool, model}, …}, share, search, max_tokens, fallback}.
// Older versions saved one flat provider; that is read as a single saved connection.
export function store() {
  const raw = state.get("ai") || {};
  const base = { search: raw.search ?? true, max_tokens: Number(raw.max_tokens) || 6000, fallback: raw.fallback ?? true, share: { ...DEFAULT_SHARE, ...(raw.share || {}) } };
  if (raw.conns) return { ...base, active: PROVIDERS[raw.active] ? raw.active : "paste", order: (raw.order || []).filter((id) => PROVIDERS[id]), conns: { ...raw.conns } };
  const p = PROVIDERS[raw.provider] ? raw.provider : "paste";
  return { ...base, active: p, order: p === "paste" ? [] : [p], conns: p === "paste" ? {} : { [p]: pickConn(raw) } };
}
async function writeStore(st) { await state.set("ai", { active: st.active, order: st.order, conns: st.conns, share: st.share, search: st.search, max_tokens: st.max_tokens, fallback: st.fallback }); }

// The settings of one connection (the active one by default), flat, as older code expects.
export function settings(id) {
  const st = store(), pid = id || st.active;
  return { ...DEFAULT_AI, ...(st.conns[pid] || {}), provider: pid, search: st.search, max_tokens: st.max_tokens, fallback: st.fallback, share: st.share };
}
// Save a connection's fields and make it the active one (the old single-provider call still works).
export async function saveSettings(s) {
  const st = store(), id = PROVIDERS[s.provider] ? s.provider : st.active;
  if (id !== "paste") { st.conns[id] = { ...(st.conns[id] || {}), ...pickConn(s) }; if (!st.order.includes(id)) st.order.push(id); }
  st.active = id;
  for (const k of ["search", "max_tokens", "fallback"]) if (s[k] !== undefined) st[k] = s[k];
  if (s.share) st.share = { ...st.share, ...s.share };
  await writeStore(st); health.reset(baseState());
}
export async function saveConn(id, fields, { activate = false } = {}) {
  const st = store();
  if (id !== "paste") { st.conns[id] = { ...(st.conns[id] || {}), ...pickConn(fields) }; if (!st.order.includes(id)) st.order.push(id); }
  if (activate) st.active = id;
  await writeStore(st); health.reset(baseState());
}
export async function setActive(id) { const st = store(); st.active = id; if (id !== "paste" && !st.order.includes(id)) st.order.push(id); await writeStore(st); health.reset(baseState()); }
export async function removeConn(id) { const st = store(); delete st.conns[id]; st.order = st.order.filter((x) => x !== id); if (st.active === id) st.active = st.order[0] || "paste"; await writeStore(st); health.forget(id); health.reset(baseState()); }
export async function setOrder(order) { const st = store(); st.order = order.filter((id) => st.conns[id]); await writeStore(st); }
export async function setGlobal(patch) { const st = store(); Object.assign(st, patch.share ? { ...patch, share: { ...st.share, ...patch.share } } : patch); await writeStore(st); }
export const share = () => store().share;

export function connName(id, s = settings(id)) {
  if (id === "local") return PROVIDERS.local.tools[s.tool] || "Terminal tool";
  return (PROVIDERS[id]?.name || id).replace(/ \(.*\)/, "");
}
export function ready(id) {
  const s = settings(id), p = PROVIDERS[s.provider];
  if (!p) return false;
  if (["paste", "demo"].includes(s.provider)) return true;
  if (s.provider === "local") return localAvailable() && !!s.tool;
  if (p.needsKey && !s.key) return false;
  if (s.provider === "compatible" && !/^https?:\/\//.test(s.base_url || "")) return false;
  return !!(s.model || p.models?.[0]);
}
// Saved connections, in fallback order, with their last known state.
export function connections() {
  const st = store();
  const ids = [...new Set([st.active, ...st.order, ...Object.keys(st.conns)])].filter((id) => PROVIDERS[id] && id !== "paste");
  return ids.map((id) => ({ id, name: connName(id), active: id === st.active, ready: ready(id), state: health.connState(id), model: settings(id).model || PROVIDERS[id].models?.[0] || "" }));
}
// Who would answer if the active connection cannot: tested-looking saved connections, in order.
const FALLBACK_KINDS = new Set(["limited", "busy", "offline", "local", "missing", "invalid"]);
export function fallbackOrder(from = store().active) {
  const st = store();
  return st.order.filter((id) => id !== from && id !== "paste" && (id !== "demo" || from === "demo") && ready(id) && !health.unusable(id));
}
export const canSearch = (id) => { const s = settings(id); return !!(PROVIDERS[s.provider]?.search && s.search); };
export const isPaste = () => store().active === "paste";
export const isAuto = () => ready() && !isPaste();
export const baseState = () => { const s = settings(); return s.provider === "paste" ? "paste" : s.provider === "demo" ? "demo" : !ready() ? "off" : "connected"; };
// Why AI buttons should wait (no other connection can step in), or "".
export function blockedReason() {
  const why = health.blockedReason(store().active);
  return why && !(store().fallback && fallbackOrder().length) ? why : "";
}

let pasteHandler = null;
export const setPasteHandler = (fn) => { pasteHandler = fn; };
let onRetry = null;
let onUsage = null;
let onCall = null;
export const setUsageListener = (fn) => { onUsage = fn; };
// Told just before each call: which connection, model and thinking level answer this step.
export const setCallListener = (fn) => { onCall = fn; };
export const setRetryListener = (fn) => { onRetry = fn; };
// Per-call listeners: ask({onNote, onCall, onUse}) wins over the ones set above, so several calls can run at once
// and each logs into its own Activity task. Notes from deep inside a provider call find their listener through
// the call's stop signal.
const noteFor = new WeakMap();
const note = (m, signal) => ((signal && noteFor.get(signal)) || onRetry)?.(m);
const session = { calls: 0 };
export const usageCount = () => session.calls;

// Ask the model. Returns the text of its answer. Updates the live AI status either way.
//   use: answer with this saved connection (no fallback). Otherwise the active one, then the fallbacks.
export async function ask(opts = {}) {
  const st = store(), first = opts.use || st.active;
  if (opts.onNote && opts.signal) noteFor.set(opts.signal, opts.onNote);
  try { return await askOne(first, opts); }
  catch (e) {
    if (opts.use || opts.noFallback || !st.fallback || !FALLBACK_KINDS.has(e.kind) || opts.signal?.aborted) throw e;
    const tried = [{ id: first, name: connName(first), message: e.message }];
    for (const id of fallbackOrder(first)) {
      note(`${connName(first)}: ${e.message} Trying ${connName(id)} instead.`, opts.signal);
      try { const text = await askOne(id, opts); health.usedFallback(first, id); note(`Answered by ${connName(id)}.`, opts.signal); return text; }
      catch (e2) { if (e2.kind === "stopped") throw e2; tried.push({ id, name: connName(id), message: e2.message }); }
    }
    e.tried = tried;
    throw e;
  }
}
// Which model a task uses: the light model for light work when one is set, else the main model.
export function modelFor(id, tier = "heavy") { const s = settings(id); return (tier === "light" && s.light_model) || s.model || PROVIDERS[s.provider]?.models?.[0] || ""; }
async function askOne(id, { system = "", prompt, search = false, title = "AI step", maxTokens, json = false, signal, tier = "heavy", thinking, onUse, onCall: callListener } = {}) {
  const s = thinking ? { ...settings(id), thinking } : settings(id);
  maxTokens = maxTokens || Number(s.max_tokens) || 6000;
  session.calls++;
  if (s.provider === "paste") {
    if (!pasteHandler) throw new AIError("Copy-and-paste mode needs the app window open.");
    const text = await pasteHandler({ system, prompt, title, search, json, signal });
    if (!text || !text.trim()) throw new AIError("No answer was pasted.", { kind: "stopped" });
    return text;
  }
  if (s.provider === "demo") { const demo = await import("./demo.js"); const text = await demo.answer({ system, prompt, json, title, signal }); health.ok({ provider: "demo", model: "sample answers" }); return text; }
  if (!ready(id)) throw new AIError(s.provider === "local" && !localAvailable() ? "AI tools on this computer work only when you open JobKit with “python3 -m jobkit serve” and go to /web/." : `${connName(id)} is not set up yet. Finish it on the AI page.`, { kind: s.provider === "local" ? "local" : "invalid", provider: s.provider });
  const model = modelFor(id, tier);
  const wantSearch = search && canSearch(id);
  health.checking(s.provider, model);
  (callListener || onCall)?.({ conn: id, name: connName(id), provider: s.provider, model: s.provider === "local" ? ((tier === "light" && s.light_model) || s.model || "default model") : model, tool: s.provider === "local" ? s.tool : "", thinking: s.thinking || "default" });
  try {
    let out;
    if (s.provider === "anthropic") out = await askAnthropic(s, model, system, prompt, wantSearch, maxTokens, signal);
    else if (s.provider === "gemini") out = await askGemini(s, model, system, prompt, wantSearch, maxTokens, json, signal);
    else if (s.provider === "local") out = await askLocal(s, system, prompt, json, signal, (tier === "light" && s.light_model) || s.model || "");
    else out = await askOpenAI(s, model, system, prompt, maxTokens, signal);
    health.ok({ provider: s.provider, model: out.model || model, asked: model, fallback: out.model && out.model !== model ? out.model : null });
    const use = { conn: id, model: out.model || model, ...(out.usage || {}) };
    usage.record(use).catch(() => {});
    (onUse || onUsage)?.(use);
    return out.text;
  } catch (e) {
    const err = e instanceof AIError ? e : network(e, s.provider);
    if (!err.provider) err.provider = s.provider;
    if (err.limit) usage.learnLimit(id, err.model || model, err.limit, err.daily ? "day" : "minute").catch(() => {});
    health.fail(err, { provider: s.provider, model: err.model || model });
    throw err;
  }
}

// Wait, unless stopped.
const wait = (sec, signal) => new Promise((res, rej) => { const t = setTimeout(res, sec * 1000); signal?.addEventListener("abort", () => { clearTimeout(t); rej(new AIError("Stopped.", { kind: "stopped" })); }, { once: true }); });

async function request(url, body, headers, signal, parse, model) {
  let r;
  const t = withTimeout(signal);
  try { r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: t.signal }); }
  catch (e) { throw t.timedOut() ? timedOut() : network(e); }
  const data = await r.json().catch(() => ({}));
  if (r.ok) return data;
  throw parse(r.status, data, r.headers, model);
}
// Retry the same model when the provider says so (busy, or a short rate limit), then give up with the real error.
async function withRetry(fn, signal, label) {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); }
    catch (e) {
      if (e.kind === "stopped" || !retryable(e, attempt)) throw e;
      const sec = e.retryAfter || (e.kind === "busy" ? 4 * (attempt + 1) : 10);
      note(`${label}: ${e.kind === "busy" ? "overloaded" : "rate limit"} (${e.status} ${e.code || ""}); waiting ${sec} s as ${e.retryAfter ? "the provider asked" : "a pause"}, then trying again`, signal);
      await wait(sec, signal);
    }
  }
}

let anthropicMod = null;
async function askAnthropic(s, model, system, prompt, search, maxTokens, signal) {
  anthropicMod ||= await import(ANTHROPIC_SDK).catch(() => { throw new AIError("Could not load the Claude library from the internet. Check your connection.", { kind: "offline" }); });
  const Anthropic = anthropicMod.default || anthropicMod.Anthropic;
  // The key belongs to the person using this page and stays in their browser. Retries are done here, with real errors.
  const client = new Anthropic({ apiKey: s.key, dangerouslyAllowBrowser: true, maxRetries: 0 });
  const params = { model, max_tokens: Math.max(maxTokens, 2000), messages: [{ role: "user", content: prompt }] };
  params.thinking = { type: "adaptive" };
  const effort = claudeEffort(s.thinking);
  if (effort) params.output_config = { effort };
  if (system) params.system = system;
  if (search) params.tools = [{ type: "web_search_20260209", name: "web_search", max_uses: 6 }, { type: "web_fetch_20260209", name: "web_fetch", max_uses: 4 }];
  let timer = null;
  const response = await withRetry(async function call() {
    try {
      let res;
      const t = withTimeout(signal);
      timer = t;
      for (let turn = 0; turn < 6; turn++) {
        res = await client.messages.stream(params, { signal: t.signal }).finalMessage();
        if (res.stop_reason !== "pause_turn") break;
        params.messages = [...params.messages, { role: "assistant", content: res.content }];
      }
      return res;
    } catch (e) {
      if (timer?.timedOut()) throw timedOut("anthropic");
      if (e?.name === "AbortError" || signal?.aborted) throw new AIError("Stopped.", { kind: "stopped" });
      if (e?.status === 400 && params.output_config && /effort|output_config/i.test(JSON.stringify(e.error || e.message || ""))) { delete params.output_config; note(`${model} does not take an effort setting; asked again without it`, signal); return call(); }
      if (e?.status) throw parseAnthropic(e.status, e.error, e.headers, model);
      throw network(e, "anthropic");
    }
  }, signal, model);
  if (response.stop_reason === "refusal") throw new AIError("Claude declined this request.", { kind: "refused", provider: "anthropic", model });
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  if (!text.trim()) throw new AIError("", { kind: response.stop_reason === "max_tokens" ? "cutoff" : "other", providerMessage: `stop_reason: ${response.stop_reason}`, provider: "anthropic", model, message: "Claude returned no text." });
  return { text, model: response.model || model, usage: { input: response.usage?.input_tokens || 0, output: response.usage?.output_tokens || 0 } };
}

// Gemini can be told to answer in JSON only (not together with web search, which Google does not allow).
// If the chosen model is busy, over its limit, or retired, the next model in this list is tried.
const GEMINI_FALLBACKS = ["gemini-flash-latest", "gemini-flash-lite-latest"];
async function askGemini(s, model, system, prompt, search, maxTokens, json, signal) {
  const body = { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: Math.min(65536, maxTokens + 8192), ...(json && !search ? { responseMimeType: "application/json" } : {}) } };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  if (search) body.tools = [{ google_search: {} }];
  const chain = [model, ...GEMINI_FALLBACKS.filter((m) => m !== model)];
  let lastError;
  for (const [i, m] of chain.entries()) {
    try {
      const tc = geminiThinking(m, s.thinking);
      if (tc) body.generationConfig.thinkingConfig = tc; else delete body.generationConfig.thinkingConfig;
      let data;
      try { data = await withRetry(() => request(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, body, { "x-goog-api-key": s.key }, signal, parseGemini, m), signal, m); }
      catch (e) {
        const said = String(e.providerMessage || e.message);
        if (!tc?.thinkingLevel || !/thinking.?level/i.test(said)) throw e;
        if (tc.thinkingLevel === "minimal" && /minimal/i.test(said)) { GEMINI_NO_MINIMAL.add(m); note(`${m} has no "minimal" thinking; asked again with "low"`, signal); }
        else { GEMINI_LEVEL_OFF.add(m); note(`${m} takes a thinking budget, not a level; asked again`, signal); }
        body.generationConfig.thinkingConfig = geminiThinking(m, s.thinking);
        data = await withRetry(() => request(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, body, { "x-goog-api-key": s.key }, signal, parseGemini, m), signal, m);
      }
      const cand = data.candidates?.[0];
      const text = (cand?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
      if (!text.trim()) {
        const reason = cand?.finishReason || data.promptFeedback?.blockReason || "no text";
        throw new AIError(reason === "MAX_TOKENS" ? "The answer was cut off. Raise “Longest answer” on the AI page." : `Gemini returned no answer (${reason}).`, { kind: reason === "MAX_TOKENS" ? "cutoff" : /SAFETY|BLOCK|PROHIBITED/.test(reason) ? "refused" : "other", providerMessage: reason, provider: "gemini", model: m });
      }
      if (i > 0) note(`Answered by ${m}, because ${model} was not available`, signal);
      const um = data.usageMetadata || {};
      return { text, model: data.modelVersion || m, usage: { input: um.promptTokenCount || 0, output: (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0), thinking: um.thoughtsTokenCount || 0 } };
    } catch (e) {
      lastError = e;
      if (e.kind === "stopped" || e.kind === "invalid" || !switchable(e) || i === chain.length - 1) throw e;
      note(`${m}: ${e.message} Provider said: “${String(e.providerMessage).slice(0, 140)}”. Trying ${chain[i + 1]}.`, signal);
    }
  }
  throw lastError;
}

async function askOpenAI(s, model, system, prompt, maxTokens, signal) {
  const base = s.provider === "openai" ? "https://api.openai.com/v1" : String(s.base_url || "").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) throw new AIError("Set the service address on the AI page.", { kind: "bad-request" });
  const messages = [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }];
  const headers = s.key ? { Authorization: `Bearer ${s.key}` } : {};
  if (base.includes("openrouter.ai")) { headers["HTTP-Referer"] = location.origin; headers["X-Title"] = "JobKit"; }
  const parse = (st, d, h, m) => parseOpenAI(st, d, h, m, s.provider);
  const body = { model, messages, max_tokens: maxTokens };
  if (/^(gpt-5|o\d)/.test(model) && s.thinking && s.thinking !== "default") { body.reasoning_effort = s.thinking === "off" ? "minimal" : s.thinking; delete body.max_tokens; body.max_completion_tokens = maxTokens; }
  const data = await withRetry(() => request(`${base}/chat/completions`, body, headers, signal, parse, model), signal, model);
  const text = data.choices?.[0]?.message?.content || "";
  if (!text.trim()) throw new AIError("The model returned no text.", { kind: data.choices?.[0]?.finish_reason === "length" ? "cutoff" : "other", provider: s.provider, model });
  return { text, model: data.model || model, usage: { input: data.usage?.prompt_tokens || 0, output: data.usage?.completion_tokens || 0, thinking: data.usage?.completion_tokens_details?.reasoning_tokens || 0 } };
}

// A terminal AI tool (Claude Code, Gemini CLI, Codex CLI) run by the JobKit server on this computer.
export const localToken = () => typeof document === "undefined" ? "" : document.querySelector('meta[name="jobkit-token"]')?.content || "";
export const localAvailable = () => !!localToken() && !localToken().startsWith("__");
async function askLocal(s, system, prompt, json, signal, model = s.model) {
  if (!localAvailable()) throw new AIError("AI tools on this computer work only when you open JobKit with “python3 -m jobkit serve” and go to /web/.", { kind: "local", provider: "local" });
  let r;
  try { r = await fetch("/api/ai/cli", { method: "POST", headers: { "Content-Type": "application/json", "X-JobKit-Token": localToken() }, body: JSON.stringify({ tool: s.tool, model: model || "", effort: s.thinking && s.thinking !== "default" ? s.thinking : "", system, prompt, json }), signal }); }
  catch (e) { throw network(e, "local"); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) throw new AIError(data.error || `The JobKit server answered ${r.status}.`, { kind: data.kind || "local", status: r.status, providerMessage: data.detail || data.error || "", provider: "local", model: s.tool });
  return { text: data.text || "", model: data.model || s.tool, usage: data.usage || {} };
}
export async function localStatus() {
  if (!localAvailable()) return null;
  try { const r = await fetch("/api/ai/cli/status", { headers: { "X-JobKit-Token": localToken() } }); return r.ok ? await r.json() : null; } catch { return null; }
}

// Is the terminal tool signed in? A free check (no prompt is run). {ok: true|false|null, how, fix}
export async function localSignin(tool) {
  if (!localAvailable()) return null;
  try { const r = await fetch(`/api/ai/cli/signin?tool=${encodeURIComponent(tool)}`, { headers: { "X-JobKit-Token": localToken() } }); return r.ok ? await r.json() : null; } catch { return null; }
}
// Look for JobKit running on this computer (ports 8765 to 8775). Its public /api/hello answers with no data.
export const PORTS = Array.from({ length: 11 }, (_, i) => 8765 + i);
export async function findJobKit({ ports = PORTS, timeout = 1500, fetcher = fetch } = {}) {
  const own = typeof location !== "undefined" && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname) ? Number(location.port) : 0;
  const tries = ports.filter((p) => p !== own).map(async (port) => {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
    try {
      const r = await fetcher(`http://127.0.0.1:${port}/api/hello`, { signal: ctl.signal, targetAddressSpace: "loopback" });
      const d = await r.json();
      if (d?.app === "jobkit") return { port, version: d.version || "", url: `http://127.0.0.1:${port}${d.web || "/web/"}` };
    } catch { /* nothing there */ } finally { clearTimeout(t); }
    return null;
  });
  return (await Promise.all(tries)).filter(Boolean)[0] || null;
}

// The models a provider offers, read live where the provider allows it.
export async function listModels(s = settings()) {
  try {
    if (s.provider === "gemini") {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": s.key } });
      const d = await r.json();
      if (!r.ok) throw parseGemini(r.status, d, r.headers);
      return (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
    }
    if (s.provider === "anthropic") {
      anthropicMod ||= await import(ANTHROPIC_SDK);
      const Anthropic = anthropicMod.default || anthropicMod.Anthropic;
      const page = await new Anthropic({ apiKey: s.key, dangerouslyAllowBrowser: true }).models.list({ limit: 50 });
      return (page.data || []).map((m) => m.id);
    }
    if (s.provider === "local") { const r = await fetch(`/api/ai/cli/models?tool=${encodeURIComponent(s.tool || "claude")}`, { headers: { "X-JobKit-Token": localToken() } }); return r.ok ? (await r.json()).models || [] : []; }
    const base = s.provider === "openai" ? "https://api.openai.com/v1" : String(s.base_url || "").replace(/\/+$/, "");
    const r = await fetch(`${base}/models`, { headers: s.key ? { Authorization: `Bearer ${s.key}` } : {} });
    const d = await r.json();
    return (d.data || []).map((m) => m.id).sort();
  } catch (e) { if (e instanceof AIError) health.fail(e, { provider: s.provider }); return PROVIDERS[s.provider]?.models || []; }
}

export async function test(id) {
  const text = await ask({ prompt: "Reply with exactly the word: ready", maxTokens: 50, title: "Test the connection", use: id || store().active, noFallback: true });
  return text.trim().slice(0, 80);
}

// Pull JSON out of a model's answer (it may wrap it in ``` fences or add a sentence).
// Read the JSON in a model's answer. Tried in this order: the whole answer (when it starts with { or [), blocks
// fenced as ```json, the first {...} in the text (several starts are tried), then any other fenced block. A JSON
// object wins over a bare list: a code example inside a string value (a lesson's "[1, 2, 3]") is never taken
// for the answer.
function balanced(c, start) {
  const open = c[start], close = open === "{" ? "}" : "]";
  let depth = 0, inStr = false, escp = false;
  for (let i = start; i < c.length; i++) {
    const ch = c[i];
    if (inStr) { if (escp) escp = false; else if (ch === "\\") escp = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) { try { return { value: JSON.parse(c.slice(start, i + 1)) }; } catch { return null; } }
  }
  return null;
}
export function parseJson(text) {
  const s = String(text || ""), t = s.trim();
  const fences = [...s.matchAll(/```(json)?\s*([\s\S]*?)```/gi)];
  const candidates = [...(/^[[{]/.test(t) ? [[t, 1]] : []), ...fences.filter((f) => f[1]).map((f) => [f[2], 1]), [s, 30], ...fences.filter((f) => !f[1]).map((f) => [f[2], 1])];
  let list = null;
  for (const [c, tries] of candidates) {
    let from = 0;
    for (let n = 0; n < tries; n++) {
      const start = c.slice(from).search(/[[{]/);
      if (start < 0) break;
      const r = balanced(c, from + start);
      if (r && r.value && typeof r.value === "object") { if (!Array.isArray(r.value)) return r.value; list ??= r.value; }
      from += start + 1;
    }
  }
  if (list) return list;
  throw new AIError("The answer was not in the expected format (JSON). Try again, or paste only the JSON part.", { kind: "other" });
}

// Which mode the app is in, in words for the top bar and dialogs (from the live health state).
export function status() {
  const s = settings(), p = PROVIDERS[s.provider] || {}, h = health.get(), name = connName(s.provider, s);
  if (s.provider === "paste") return { mode: "paste", state: "paste", text: "No AI connected", long: "Copy-and-paste mode: the app shows a prompt for your chat app" };
  if (s.provider === "demo") return { mode: "ok", state: "demo", text: "Demo AI", long: "Sample answers, not real AI" };
  if (!ready()) return { mode: "off", state: "off", text: s.provider === "local" && !localAvailable() ? `${name}: not available here` : `${name}: not set up`, long: s.provider === "local" ? "Open JobKit with python3 -m jobkit serve, or choose another connection" : "Finish the setup on the AI page" };
  const c = health.connState(s.provider);
  const st = c?.state && c.state !== "off" ? c.state : "connected";
  const via = h.via && h.via.from === s.provider && Date.now() - h.via.at < 30 * 60000 ? connName(h.via.to) : "";
  const text = st === "connected" ? `${name} connected` : `${name}: ${health.LABEL[st] || st}${via ? ` · using ${via}` : ""}`;
  return { mode: "ok", state: via && st !== "connected" ? "busy" : st, text, long: c?.lastError?.plain || `${name}, model ${s.model || p.models?.[0] || "default"}`, via };
}
export { AIError };

// "Check thinking works": the same small puzzle at the lowest and the highest level. Returns both results.
export async function thinkingCheck(id, signal) {
  const prompt = "A bat and a ball cost 1.10 in total. The bat costs 1.00 more than the ball. A second ball costs the same. How much do the bat and two balls cost together? Answer with the number only.";
  const out = [];
  for (const level of ["off", "high"]) {
    const t0 = Date.now(); let use = {};
    const text = await ask({ use: id, prompt, maxTokens: 400, tier: "light", thinking: level, noFallback: true, signal, onUse: (u) => { use = u; } });
    out.push({ level, text: String(text).trim().slice(0, 40), seconds: Math.round((Date.now() - t0) / 100) / 10, output: use.output || 0, thinking: use.thinking || 0, model: use.model || "" });
  }
  return out;
}
