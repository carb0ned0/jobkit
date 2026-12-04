import { test } from "node:test";
import assert from "node:assert/strict";
import { render, inline, splitFences } from "../../web/js/ui/markdown.js";

const noTicks = (h) => assert.ok(!h.replace(/<code[^>]*>[\s\S]*?<\/code>/g, "").includes("`"), `a backtick is visible in: ${h}`);

test("a normal fence becomes a code block with a language label", () => {
  const h = render("Look:\n\n```python\nprint('hi')\n```\n\nDone.");
  assert.match(h, /<pre data-lang="python"><span class="code-lang">Python<\/span><code class="language-python">print\(&#39;hi&#39;\)<\/code><\/pre>/);
  assert.match(h, /<p>Done.<\/p>/);
  noTicks(h);
});

test("fences after text, indented, in a list, with tildes, with text after the close, or never closed", () => {
  for (const src of [
    "Run this: ```python\nx = 1\n```",
    "   ```js\n   let a = 1;\n   ```",
    "1. Do this:\n   ```bash\n   ls -la\n   ```\n2. Then that.",
    "- ```sql\n  SELECT 1;\n  ```",
    "~~~\nplain\n~~~",
    "````md\n```inner```\n````",
    "```\nx = 2\n``` and more text",
    "```python\nopen = True",
  ]) { const h = render(src); assert.match(h, /<pre/, src); noTicks(h); }
  const list = render("1. Do this:\n   ```bash\n   ls -la\n   ```\n2. Then that.");
  assert.match(list, /<ol><li>Do this:<pre data-lang="bash">.*ls -la<\/code><\/pre><\/li><li>Then that.<\/li><\/ol>/);
  assert.match(render("````md\n```inner```\n````"), /```inner```/, "a longer fence keeps shorter ones as code");
});

test("inline code: single, double, padded, and stray backticks removed", () => {
  assert.equal(inline("use `pip install x` now"), "use <code>pip install x</code> now");
  assert.equal(inline("``a `b` c``"), "<code>a `b` c</code>");
  assert.equal(inline("`` `x` ``"), "<code>`x`</code>");
  assert.equal(inline("```print(1)```"), "<code>print(1)</code>");
  assert.equal(inline("a stray ` tick"), "a stray  tick");
  assert.equal(inline("`<b>` is a tag"), "<code>&lt;b&gt;</code> is a tag");
  assert.equal(inline("**bold** and *it* and snake_case_name"), "<b>bold</b> and <i>it</i> and snake_case_name");
  assert.equal(inline("`**not bold**`"), "<code>**not bold**</code>");
});

test("HTML is escaped and only http links work", () => {
  const h = render("<script>alert(1)</script> [ok](https://example.com) [bad](javascript:alert(1))");
  assert.ok(!h.includes("<script>"));
  assert.match(h, /<a href="https:\/\/example.com" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.ok(!h.includes('href="javascript'));
});

test("headings, nested lists, quotes, tables and rules", () => {
  const h = render("# Title\n\n- a\n  - b\n- c\n\n> quote `x`\n\n| A | B |\n|---|--:|\n| 1 | `2` |\n\n---");
  assert.match(h, /<h2>Title<\/h2>/);
  assert.match(h, /<ul><li>a<ul><li>b<\/li><\/ul><\/li><li>c<\/li><\/ul>/);
  assert.match(h, /<blockquote><p>quote <code>x<\/code><\/p><\/blockquote>/);
  assert.match(h, /<th>A<\/th><th style="text-align:right">B<\/th>/);
  assert.match(h, /<td style="text-align:right"><code>2<\/code><\/td>/);
  assert.match(h, /<hr>/);
});

test("a lone closing fence shows nothing", () => {
  const h = render("x = [1, 2]\nprint(x)```");
  assert.ok(!h.includes("<pre"));
  noTicks(h);
});

test("splitFences puts each fence on its own line", () => {
  assert.deepEqual(splitFences("Example: ```py\nx\n```"), ["Example:", "```py", "x", "```"]);
});

// Long AI answers used to freeze phones: some patterns took seconds (or crashed) on one long line.
test("very long or unusual text renders fast (no freeze on phones)", async () => {
  const { render: md } = await import("../../web/js/ui/markdown.js");
  const N = 100000, S = " ".repeat(N);
  const cases = {
    "a long line": "word ".repeat(N / 5),
    "a fence after a long line": "x ".repeat(N / 2) + "```python\nprint(1)\n```",
    "many backticks": "`".repeat(N) + "x" + "`".repeat(N - 1),
    "a ladder of backtick runs": Array.from({ length: 440 }, (_, i) => "`".repeat(i + 1) + "a").join(""),
    "many spaces before a fence": "a" + S + "b ```py\nx\n```",
    "a heading with many spaces": "# x" + S + "y",
    "a heading with many hashes": "# " + "#".repeat(N) + "x",
    "a table rule line of spaces": "a | b\n" + S + "x",
    "many unclosed brackets": "[".repeat(N),
    "many unclosed bold marks": "**a ".repeat(N / 4),
    "many unclosed underscores": "__a ".repeat(N / 4),
    "quotes nested very deep": ">".repeat(N) + "x",
    "quote marks with spaces": "> ".repeat(N / 2) + "x",
    "blank lines inside code": "```\na" + "\n".repeat(N) + "b\n```",
    "a code line of spaces": "```\na" + S + "``" + S + "x\n```",
    "a very long code block": "```\n" + "x = 1\n".repeat(150000) + "```",
  };
  for (const [name, src] of Object.entries(cases)) {
    const t = performance.now();
    const h = md(src);
    const ms = performance.now() - t;
    assert.equal(typeof h, "string");
    assert.ok(ms < 400, `${name} took ${Math.round(ms)} ms`);
  }
});

test("the fast scans give exactly what the old patterns gave", async () => {
  const { fenceAtEnd, heading, isTableRule } = await import("../../web/js/ui/markdown.js");
  const MID = /^(.*?\S.*?)\s*(`{3,}|~{3,})([\w+#.-]*)\s*$/;
  const HEAD = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  const RULE = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(l) || /^\s*\|\s*:?-{2,}:?\s*\|\s*$/.test(l);
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const gen = (alpha, max) => Array.from({ length: Math.floor(rnd() * max) }, () => alpha[Math.floor(rnd() * alpha.length)]).join("");
  for (let n = 0; n < 20000; n++) {
    const a = gen(["`", "`", "~", " ", "a", "p", "#", ".", "-", "\u2028", "\u00a0"], 16), m = a.match(MID);
    assert.deepEqual(fenceAtEnd(a), m ? [m[1], m[2], m[3]] : null, JSON.stringify(a));
    const b = gen(["#", "#", " ", "a", "\u2028", "\u00a0"], 14), h = b.match(HEAD);
    assert.deepEqual(heading(b), h ? [h[1], h[2]] : null, JSON.stringify(b));
    const c = gen(["|", "-", "-", ":", " ", "x"], 14);
    assert.equal(isTableRule(c), RULE(c), JSON.stringify(c));
  }
  for (const [line, want] of [["Run this: ```python", ["Run this:", "```", "python"]], ["````", ["`", "```", ""]], ["a ``", null], ["no fence", null]]) assert.deepEqual(fenceAtEnd(line), want, line);
  assert.deepEqual(heading("## Title ##"), ["##", "Title"]);
  assert.equal(heading("####### seven"), null);
  assert.ok(isTableRule("| --- | :--: |") && isTableRule("|--|") && !isTableRule("|--") && !isTableRule("--|"));
});

test("code spans, deep quotes, bold and links on tricky input", () => {
  assert.equal(inline("``a`b`` and `c`"), "<code>a`b</code> and <code>c</code>");
  assert.equal(inline("```x`` y`"), "<code>x</code> y", "a run may open with fewer backticks; stray ones disappear");
  const deep = render(">".repeat(20) + " hello");
  assert.equal((deep.match(/<blockquote>/g) || []).length, 9, "quotes stop nesting after 9 levels");
  assert.match(deep, /hello/);
  // bold never runs across another "**", and link text never across another "[" (as CommonMark does)
  assert.equal(inline("**a **b**"), "**a <b>b</b>");
  assert.equal(inline("**bold** and **more**"), "<b>bold</b> and <b>more</b>");
  assert.match(inline("[x[y](https://a.b)"), /^\[x<a href="https:\/\/a.b"[^>]*>y<\/a>$/);
});
