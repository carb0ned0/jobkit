// The AI chat apps you may already pay for: one tap copies JobKit's prompt and opens the app or site, with the
// prompt already in the box where the site supports it (ChatGPT, Claude, Perplexity) and the prompt is short
// enough for a link. Otherwise it is on the clipboard: paste it into the chat (long-press, then Paste).
// These prompt-in-link features are not official APIs, so the prompt is always copied as well.
const enc = encodeURIComponent;
export const CHAT_APPS = [
  { id: "chatgpt", name: "ChatGPT", home: "https://chatgpt.com/", link: (q) => `https://chatgpt.com/?q=${enc(q)}` },
  { id: "claude", name: "Claude", home: "https://claude.ai/new", link: (q) => `https://claude.ai/new?q=${enc(q)}` },
  { id: "gemini", name: "Gemini", home: "https://gemini.google.com/app", link: null },
  { id: "perplexity", name: "Perplexity", home: "https://www.perplexity.ai/", link: (q) => `https://www.perplexity.ai/search?q=${enc(q)}` },
  { id: "copilot", name: "Copilot", home: "https://copilot.microsoft.com/", link: null },
];
// A link longer than this is cut or refused by some browsers and servers.
export const MAX_LINK = 7000;
// {url, prefilled}: the link for this prompt, or the app's home page when the prompt does not fit in a link.
export function chatLink(appId, prompt) {
  const app = CHAT_APPS.find((a) => a.id === appId) || CHAT_APPS[0];
  const text = String(prompt || "");
  if (app.link && text.trim()) {
    const url = app.link(text);
    if (url.length <= MAX_LINK) return { url, prefilled: true, app };
  }
  return { url: app.home, prefilled: false, app };
}
// The apps in the order to show them: the one used last first.
export function ordered(lastId) {
  const last = CHAT_APPS.find((a) => a.id === lastId);
  return last ? [last, ...CHAT_APPS.filter((a) => a !== last)] : CHAT_APPS.slice();
}
const KEY = "jobkit-chat-app";
export const lastApp = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
export const rememberApp = (id) => { try { localStorage.setItem(KEY, id); } catch { /* storage blocked */ } };
