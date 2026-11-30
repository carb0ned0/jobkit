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
