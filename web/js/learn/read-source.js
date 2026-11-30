// Read the text of a learning resource so a lesson can be built from what it actually says.
// In order: Wikipedia and GitHub READMEs (open to web pages), the JobKit server on your computer
// (python3 -m jobkit serve) for any public page, then the page itself if it allows it. Returns
// {title, text, url, how} or {url, error}. Texts are kept for a month so lessons do not read them twice.
import * as state from "../state.js";
import { localAvailable, localToken } from "../ai/providers.js";

const MAX = 12000, KEEP_DAYS = 30;
const strip = (h) => String(h || "").replace(/<(script|style|nav|header|footer)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();

async function wikipedia(url) {
  const m = url.match(/^https?:\/\/(\w+)\.wikipedia\.org\/wiki\/([^?#]+)/);
  if (!m) return null;
  const r = await fetch(`https://${m[1]}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&origin=*&titles=${m[2]}`);
  const d = await r.json(), page = Object.values(d.query?.pages || {})[0];
  return page?.extract ? { title: page.title, text: page.extract, how: "Wikipedia" } : null;
}
async function github(url) {
  const m = url.match(/^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/?(?:$|[?#])/);
  if (!m) return null;
  for (const branch of ["HEAD", "main", "master"]) {
    const r = await fetch(`https://raw.githubusercontent.com/${m[1]}/${m[2]}/${branch}/README.md`);
    if (r.ok) return { title: `${m[1]}/${m[2]}`, text: await r.text(), how: "GitHub README" };
  }
  return null;
}
async function viaServer(url) {
  if (!localAvailable()) return null;
  const r = await fetch("/api/fetch-text", { method: "POST", headers: { "Content-Type": "application/json", "X-JobKit-Token": localToken() }, body: JSON.stringify({ url }) });
  const d = await r.json().catch(() => ({}));
  if (d.error) throw new Error(d.error);
  return d.text ? { title: d.title, text: d.text, how: "read by JobKit on your computer" } : null;
}
async function direct(url) {
  const r = await fetch(url, { mode: "cors" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const type = r.headers.get("content-type") || "";
  if (!/text|json|xml|markdown/.test(type)) throw new Error("not a text page");
  const raw = await r.text();
  const title = (raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").trim();
  const main = raw.match(/<(main|article)[^>]*>([\s\S]*?)<\/\1>/i)?.[2];
  return { title, text: /html/.test(type) ? strip(main || raw) : raw, how: "read from the page" };
}

export async function read(url) {
  if (!/^https?:\/\//.test(url || "")) return { url, error: "no link" };
  const cache = state.get("source_texts") || {};
  const hit = cache[url];
  if (hit && Date.now() - hit.at < KEEP_DAYS * 86400000) return hit;
  let out = null, lastError = "";
  for (const f of [wikipedia, github, viaServer, direct]) {
    try { out = await f(url); if (out?.text) break; } catch (e) { lastError = e.message; }
  }
  if (!out?.text) return { url, error: lastError || "the page does not let a web page read it" };
  const rec = { url, title: String(out.title || "").slice(0, 200), text: out.text.slice(0, MAX), how: out.how, at: Date.now() };
  const keys = Object.keys(cache);
  if (keys.length > 150) for (const k of keys.sort((a, b) => cache[a].at - cache[b].at).slice(0, keys.length - 150)) delete cache[k];
  await state.set("source_texts", { ...cache, [url]: rec });
  return rec;
}
// Read several (up to 3), in parallel. Never throws.
export async function readAll(resources, limit = 3) {
  const list = resources.filter((r) => /^https?:\/\//.test(r.url || "")).slice(0, limit);
  return Promise.all(list.map((r) => read(r.url).then((x) => ({ ...x, title: x.title || r.title })).catch((e) => ({ url: r.url, title: r.title, error: e.message }))));
}
