// A small, safe Markdown renderer for lessons, tutor replies and AI text. It returns an HTML string.
// Everything is escaped first, so the AI's text can never add its own HTML or scripts.
// It handles what AI models really write:
//   - code fences of 3+ backticks or tildes, anywhere: indented, inside a list item, after text on the same
//     line ("Example: ```python"), with text after the closing fence, or never closed;
//   - a language label (```python), shown above the code block;
//   - inline code with one or more backticks (``a `b` c``); stray, unmatched backticks are removed;
//   - headings, nested lists, blockquotes, tables, horizontal rules, links (http and https only), bold, italic.

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

const FENCE = /^(\s*)(?:([-*+]|\d+[.)])\s+)?(`{3,}|~{3,})\s*([\w+#.-]*)[^`~]*$/; // opening fence (maybe in a list item)
const LANG_NAMES = { py: "Python", python: "Python", js: "JavaScript", javascript: "JavaScript", ts: "TypeScript", typescript: "TypeScript", sh: "Shell", bash: "Shell", shell: "Shell", zsh: "Shell", console: "Terminal", sql: "SQL", json: "JSON", yaml: "YAML", yml: "YAML", html: "HTML", css: "CSS", c: "C", cpp: "C++", "c++": "C++", java: "Java", go: "Go", rust: "Rust", rs: "Rust", text: "", txt: "", plaintext: "", md: "Markdown", markdown: "Markdown", diff: "Diff", toml: "TOML", dockerfile: "Dockerfile", r: "R", ruby: "Ruby", rb: "Ruby", swift: "Swift", kotlin: "Kotlin", php: "PHP", ini: "INI", xml: "XML" };

// A fence at the end of a line, after some text: "Run this: ```python" → [text, fence, language], or null.
// It gives exactly what /^(.*?\S.*?)\s*(`{3,}|~{3,})([\w+#.-]*)\s*$/ would, but scans from the end of the
// line once, so it stays fast on very long lines (that regex took seconds on one long AI answer and froze
// phones).
const isLangChar = (c) => /[\w+#.-]/.test(c), isSpace = (c) => /\s/.test(c);
const BREAKS = /[\r\u2028\u2029]/; // "." in the regex does not cross these
export function fenceAtEnd(line) {
  if (!line.includes("```") && !line.includes("~~~")) return null;
  let i = line.length;
  while (i > 0 && isSpace(line[i - 1])) i--;
  let j = i;
  while (j > 0 && isLangChar(line[j - 1])) j--;
  const ch = line[j - 1];
  if (ch !== "`" && ch !== "~") return null;
  let k = j;
  while (k > 0 && line[k - 1] === ch) k--;
  let before = line.slice(0, k);
  if (/\S/.test(before)) {
    if (j - k < 3) return null;
    let e = k;
    while (e > 0 && isSpace(line[e - 1])) e--; // not /\s+$/: that is slow on long runs of spaces
    before = line.slice(0, e);
    if (BREAKS.test(before)) return null;
  } else {
    if (j - k < 4 || BREAKS.test(before)) return null;
    before += ch; k++; // the regex takes one fence character as the text
  }
  return [before, line.slice(k, j), line.slice(j, i)];
}

// Step 1: put every fence on its own line, so "text ```python" and "```code```" are understood.
export function splitFences(src) {
  const out = [];
  let open = null; // the fence string while inside a code block
  for (const line of String(src || "").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n")) {
    if (open) {
      const ch = open[0] === "`" ? "`" : "~";
      const start = line.match(new RegExp(`^\\s*(${ch}{${open.length},})(?!${ch})(.*)$`)); // the fence closes the block
      if (start) { out.push(start[1]); if (start[2].trim()) out.push(start[2].trim()); open = null; continue; }
      const end = line.match(new RegExp(`^(.*\\S)\\s*(${ch}{${open.length},})\\s*$`)); // code, then the fence at the end
      if (end) { out.push(end[1]); out.push(end[2]); open = null; continue; }
      out.push(line); continue;
    }
    const f = line.match(FENCE);
    if (f) { open = f[3]; out.push(line); continue; }
    // a fence after some text: "Run this: ```python" (the code follows on the next lines)
    const mid = fenceAtEnd(line);
    if (mid && !/(`{3,}|~{3,})/.test(mid[0])) { out.push(mid[0]); out.push(`${mid[1]}${mid[2]}`); open = mid[1]; continue; }
    out.push(line);
  }
  return out;
}

// Inline code spans in one pass: an opening run of N backticks closes at the next run of exactly N
// (`x`, ``a `b` c``). Same result as /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, whose lazy body got slow on
// lines with many backticks. onSpan(body) gives the text that replaces the whole span.
function codeSpans(s, onSpan) {
  const runs = [];
  for (let i = 0; i < s.length;) {
    if (s[i] !== "`") { i++; continue; }
    let j = i;
    while (j < s.length && s[j] === "`") j++;
    runs.push([i, j - i]);
    i = j;
  }
  if (runs.length < 2) return s;
  const byLen = new Map(), at = new Map();
  for (const [start, len] of runs) { if (!byLen.has(len)) byLen.set(len, []); byLen.get(len).push(start); }
  const nextRun = (len, after) => { // first run of exactly `len` backticks that starts after `after`
    const list = byLen.get(len);
    if (!list) return -1;
    let k = at.get(len) || 0;
    while (k < list.length && list[k] <= after) k++;
    at.set(len, k);
    return k < list.length ? list[k] : -1;
  };
  let out = "", last = 0;
  for (const [start, len] of runs) {
    if (start < last) continue; // inside a span found before
    const end = start + len;
    for (let p = start; p < end; p++) { // the regex may also open later inside the same run, with fewer backticks
      const close = nextRun(end - p, end);
      if (close < 0) continue;
      out += s.slice(last, p) + onSpan(s.slice(end, close));
      last = close + (end - p);
      break;
    }
  }
  return out + s.slice(last);
}

// Step 2: inline text: code spans first (kept exactly), then links, bold and italic.
export function inline(text) {
  const codes = [];
  let s = codeSpans(String(text), (body) => {
    let b = body;
    if (/^ .* $/.test(b) && b.trim()) b = b.slice(1, -1); // one space on each side is padding
    codes.push(`<code>${escapeHtml(b)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = s.replace(/`+/g, ""); // stray backticks: not shown
  s = escapeHtml(s);
  // Link text and bold never run across another "[" or "**", so these stay fast on long lines.
  s = s.replace(/\[([^[\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`);
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?'"])/g, (_, pre, u) => `${pre}<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  s = s.replace(/\*\*(?=\S)((?:(?!\*\*)[\s\S])*?\S)\*\*/g, "<b>$1</b>").replace(/(^|[^\w])__(?=\S)((?:(?!__)[\s\S])*?\S)__(?=[^\w]|$)/g, "$1<b>$2</b>");
  s = s.replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?=[^\w*]|$)/g, "$1<i>$2</i>").replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?=[^\w]|$)/g, "$1<i>$2</i>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

// A table's rule line, like "| --- | :--: |". Checked cell by cell (one regex for the whole line was slow
// on long runs of spaces).
const RULE_CELL = /^\s*:?-{2,}:?\s*$/;
export function isTableRule(l) {
  let t = String(l).trim();
  if (!t.includes("--")) return false;
  const lead = t.startsWith("|");
  if (lead) t = t.slice(1);
  const trail = t.endsWith("|");
  if (trail) t = t.slice(0, -1);
  const parts = t.split("|");
  return (parts.length >= 2 || (lead && trail)) && parts.every((c) => RULE_CELL.test(c));
}
const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

// "## Title ##" → [hashes, text], or null. Same result as /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/, which took
// forever on a heading with a long run of spaces.
export function heading(line) {
  const m = /^\s{0,3}(#{1,6})\s/.exec(line);
  if (!m) return null;
  let s = m[0].length, e = line.length;
  while (s < e && isSpace(line[s])) s++;
  while (e > s && isSpace(line[e - 1])) e--;
  while (e > s && line[e - 1] === "#") e--;
  while (e > s && isSpace(line[e - 1])) e--;
  const text = line.slice(s, e);
  return BREAKS.test(text) ? null : [m[1], text];
}

function codeBlock(lang, lines) {
  let min = 99;
  for (const l of lines) if (l.trim()) min = Math.min(min, l.match(/^ */)[0].length);
  let body = lines.map((l) => l.slice(min === 99 ? 0 : min)).join("\n");
  let a = 0, b = body.length;
  while (a < b && body[a] === "\n") a++;
  while (b > a && body[b - 1] === "\n") b--;
  body = body.slice(a, b);
  const key = lang.toLowerCase(), name = key in LANG_NAMES ? LANG_NAMES[key] : lang;
  return `<pre${key ? ` data-lang="${escapeHtml(key)}"` : ""}>${name ? `<span class="code-lang">${escapeHtml(name)}</span>` : ""}<code${key ? ` class="language-${escapeHtml(key)}"` : ""}>${escapeHtml(body)}</code></pre>`;
}

// Step 3: blocks.
// depth: how many quotes deep (a quote inside a quote renders again; very deep ones become plain text).
export function render(src, depth = 0) {
  const lines = splitFences(src);
  let out = "", para = [];
  const stack = []; // open lists: {indent, tag}
  const flushPara = () => { if (para.length) { out += `<p>${para.map(inline).join("<br>")}</p>`; para = []; } };
  const closeLists = (toIndent = -1) => {
    while (stack.length && stack[stack.length - 1].indent > toIndent) { out += `</li></${stack.pop().tag}>`; }
  };
  const closeAll = () => { flushPara(); closeLists(); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m = line.match(FENCE);
    if (m) {
      const fence = m[3], lang = m[4] || "", body = [];
      const inList = stack.length && (m[2] || m[1].length > stack[stack.length - 1].indent);
      if (m[2]) { // "- ```python": a list item that starts with code
        flushPara();
        handleItem(m[1].length, /\d/.test(m[2]) ? "ol" : "ul", "");
      } else if (!inList) closeAll(); else flushPara();
      i++;
      for (; i < lines.length; i++) {
        const c = lines[i].match(/^\s*(`{3,}|~{3,})\s*$/);
        if (c && c[1][0] === fence[0] && c[1].length >= fence.length) break;
        body.push(lines[i]);
      }
      if (body.some((l) => l.trim())) out += codeBlock(lang, body); // a lone fence shows nothing
      continue;
    }
    if (!line.trim()) { flushPara(); continue; }
    if ((m = heading(line))) { closeAll(); const n = Math.min(6, m[0].length + 1); out += `<h${n}>${inline(m[1])}</h${n}>`; continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { closeAll(); out += "<hr>"; continue; }
    if (/^\s*>/.test(line)) {
      closeAll();
      const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
      i--;
      out += `<blockquote>${depth < 8 ? render(q.join("\n"), depth + 1) : `<p>${q.map((l) => inline(l.replace(/^[\s>]+/, ""))).join("<br>")}</p>`}</blockquote>`;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isTableRule(lines[i + 1])) {
      closeAll();
      const head = cells(line), align = cells(lines[i + 1]).map((c) => c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "");
      const al = (j) => align[j] ? ` style="text-align:${align[j]}"` : "";
      let t = `<div class="table-wrap"><table><thead><tr>${head.map((c, j) => `<th${al(j)}>${inline(c)}</th>`).join("")}</tr></thead><tbody>`;
      i += 2;
      for (; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) t += `<tr>${cells(lines[i]).map((c, j) => `<td${al(j)}>${inline(c)}</td>`).join("")}</tr>`;
      i--;
      out += `${t}</tbody></table></div>`;
      continue;
    }
    if ((m = line.match(LIST))) { flushPara(); handleItem(m[1].length, /\d/.test(m[2]) ? "ol" : "ul", m[3], m[2]); continue; }
    // a line indented under a list item continues it
    if (stack.length && /^\s+\S/.test(line) && line.match(/^\s*/)[0].length > stack[stack.length - 1].indent) { para.push(line.trim()); continue; }
    if (stack.length && !para.length) closeLists();
    para.push(line.trim());
  }
  closeAll();
  return out;

  function handleItem(indent, tag, text, marker = "") {
    flushPara();
    while (stack.length && stack[stack.length - 1].indent > indent) out += `</li></${stack.pop().tag}>`;
    const top = stack[stack.length - 1];
    if (top && top.indent === indent && top.tag !== tag) { out += `</li></${stack.pop().tag}>`; }
    const now = stack[stack.length - 1];
    if (now && now.indent === indent) out += "</li><li>";
    else {
      const start = tag === "ol" && marker && parseInt(marker, 10) > 1 ? ` start="${parseInt(marker, 10)}"` : "";
      out += `<${tag}${start}><li>`; stack.push({ indent, tag });
    }
    if (text) out += inline(text);
  }
}
