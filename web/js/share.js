// JobKit with your other apps.
//   In: the installed app is a share target on Android and computers. Share a job link, a posting or an AI
//   chat's answer from any app to JobKit: a waiting copy-and-paste step takes it as the answer; otherwise you
//   choose: add it as a job, add it to your library, or copy it.
//   Out: shareOrCopy() opens the phone's or computer's share sheet (Messages, Mail, WhatsApp, Drive…) where
//   there is one, and copies to the clipboard where there is not.
const MAX_TEXT = 60000, MAX_TITLE = 300, MAX_URL = 2000;
const URL_RE = /\bhttps?:\/\/[^\s<>"']+/i;
const clean = (s, n) => String(s || "").replace(/\u0000/g, "").trim().slice(0, n);
const okUrl = (u) => { try { const x = new URL(u); return ["http:", "https:"].includes(x.protocol) ? x.href : ""; } catch { return ""; } };

// What was shared, from the page address (?share_title=…&share_text=…&share_url=…), or null.
export function parseShare(search) {
  const p = new URLSearchParams(String(search || "").replace(/^\?/, ""));
  if (!["share_title", "share_text", "share_url"].some((k) => p.has(k))) return null;
  const title = clean(p.get("share_title"), MAX_TITLE);
  let text = clean(p.get("share_text"), MAX_TEXT);
  let url = okUrl(clean(p.get("share_url"), MAX_URL));
  // Android apps often put the link inside the text
  if (!url) { const m = text.match(URL_RE); if (m) { url = okUrl(m[0].replace(/[).,;!?]+$/, "")); if (url && text.trim() === m[0]) text = ""; } }
  if (!title && !text && !url) return null;
  return { title, text, url };
}

// Share out. data: {title, text, url, files}. Resolves "shared", "copied" or "cancelled".
export async function shareOrCopy({ title = "", text = "", url = "", files = [] } = {}) {
  const data = { title, text, url: url || undefined };
  if (files.length && navigator.canShare?.({ files })) data.files = files;
  if (navigator.share && (!navigator.canShare || navigator.canShare(data))) {
    try { await navigator.share(data); return "shared"; } catch (e) { if (e?.name === "AbortError") return "cancelled"; }
  }
  const { toast } = await import("./ui/dom.js");
  try { await navigator.clipboard.writeText([title, text, url].filter(Boolean).join("\n\n")); toast("Copied. Paste it wherever you like."); return "copied"; } catch { toast("This browser cannot share or copy here. Select the text and copy it.", "bad"); return "cancelled"; }
}

// Something arrived. A waiting copy-and-paste step takes it; otherwise the choices.
export async function received(item) {
  if (!item) return;
  const answer = document.getElementById("paste-answer");
  const body = [item.text, item.url].filter(Boolean).join("\n");
  const { toast, html } = await import("./ui/dom.js");
  if (answer) { answer.value = body; answer.dispatchEvent(new Event("input", { bubbles: true })); answer.focus(); toast("The shared answer is in the box. Check it, then press Use this answer."); return; }
  const { openModal, closeModal } = await import("./ui/components.js");
  const preview = (item.title || item.text || item.url).slice(0, 400);
  openModal("Shared with JobKit", html`<p class="shared-preview">${preview}${(item.title || item.text || item.url).length > 400 ? "…" : ""}</p>
    ${item.url ? html`<p class="faint small mono">${item.url}</p>` : ""}
    <div class="stack mt">
      <button type="button" class="kpi" data-sh="job"><span class="l">Add it as a job</span><span class="s">A job link or the posting text</span></button>
      ${item.url ? html`<button type="button" class="kpi" data-sh="library"><span class="l">Add it to my library</span><span class="s">A course, article, video or book to learn from</span></button>` : ""}
      <button type="button" class="kpi" data-sh="copy"><span class="l">Copy it</span><span class="s">To paste somewhere in JobKit</span></button>
    </div>`, () => {}, "", { cancel: "Close" });
  document.getElementById("modal").addEventListener("click", async (e) => {
    const what = e.target.closest("[data-sh]")?.dataset.sh;
    if (!what) return;
    closeModal();
    if (what === "job") { location.hash = "#/jobs"; const { addJobModal } = await import("./pages/jobs.js"); setTimeout(() => addJobModal({ url: item.url, text: item.text, title: item.title && item.title !== item.url ? item.title : "" }), 700); }
    if (what === "library") { location.hash = "#/learn/library"; const { addResourceFlow } = await import("./learn/add-resource.js"); setTimeout(() => { addResourceFlow(); const u = document.getElementById("nr-url"), t = document.getElementById("nr-title"); if (u) u.value = item.url; if (t && item.title) t.value = item.title; }, 700); }
    if (what === "copy") { await navigator.clipboard.writeText(body || item.title).catch(() => {}); toast("Copied."); }
  });
}

export function setup() {
  const item = parseShare(location.search);
  if (item) {
    history.replaceState(null, "", location.pathname + (location.hash || "#/"));
    setTimeout(() => received(item), 900); // after the first page is drawn
  }
  // An installed app that is already open gets the share (or a shortcut) without reloading, where supported.
  window.launchQueue?.setConsumer?.((params) => {
    if (!params?.targetURL) return;
    const u = new URL(params.targetURL);
    const shared = parseShare(u.search);
    if (shared) return received(shared);
    if (u.hash && u.hash !== location.hash) location.hash = u.hash;
  });
}
