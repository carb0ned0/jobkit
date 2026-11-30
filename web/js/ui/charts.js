// Small SVG charts drawn with the theme colours: line (trends), bars (comparisons), donut (shares).
// Each chart has a text label for screen readers and handles empty data with a plain message.
import { esc, raw } from "./dom.js";

const PALETTE = ["var(--c-jobs)", "var(--c-learn)", "var(--c-market)", "var(--c-ai)", "var(--c-apps)", "var(--c-home)", "var(--c-you)"];
const fmt = (n) => (n == null ? "–" : Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(Math.round(n * 10) / 10));
const emptyChart = (label) => raw(`<div class="chart-empty faint small">${esc(label)}</div>`);

// series: [{name, points: [{x: label, y: number}]}]
export function line(series, { height = 180, label = "Trend", unit = "" } = {}) {
  const all = series.flatMap((s) => s.points);
  if (all.length < 2) return emptyChart("Trends appear after a few searches on different days.");
  const xs = [...new Set(all.map((p) => p.x))];
  const maxY = Math.max(1, ...all.map((p) => p.y));
  const W = 600, H = height, L = 36, B = 22, T = 8, R = 8;
  const X = (i) => L + (i * (W - L - R)) / Math.max(1, xs.length - 1), Y = (v) => T + (H - T - B) * (1 - v / maxY);
  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(label)}">`;
  for (const f of [0, 0.5, 1]) svg += `<line x1="${L}" x2="${W - R}" y1="${Y(maxY * f)}" y2="${Y(maxY * f)}" class="grid"/><text x="${L - 6}" y="${Y(maxY * f) + 4}" class="ax" text-anchor="end">${fmt(maxY * f)}${unit}</text>`;
  const step = Math.ceil(xs.length / 6);
  xs.forEach((x, i) => { if (i % step === 0 || i === xs.length - 1) svg += `<text x="${X(i)}" y="${H - 6}" class="ax" text-anchor="middle">${esc(String(x).slice(5))}</text>`; });
  series.forEach((s, si) => {
    const pts = s.points.map((p) => [X(xs.indexOf(p.x)), Y(p.y)]);
    svg += `<polyline points="${pts.map((p) => p.join(",")).join(" ")}" fill="none" stroke="${PALETTE[si % PALETTE.length]}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" class="draw"/>`;
    const last = pts.at(-1);
    if (last) svg += `<circle cx="${last[0]}" cy="${last[1]}" r="3.5" fill="${PALETTE[si % PALETTE.length]}"><title>${esc(s.name)}: ${fmt(s.points.at(-1).y)}${unit}</title></circle>`;
  });
  svg += "</svg>";
  const legend = series.length > 1 ? `<div class="legend">${series.map((s, i) => `<span><i style="background:${PALETTE[i % PALETTE.length]}"></i>${esc(s.name)}</span>`).join("")}</div>` : "";
  return raw(svg + legend);
}

// items: [{label, value, href?, sub?}] as horizontal bars
export function bars(items, { max = null, unit = "", label = "Comparison", color = "var(--area, var(--accent))" } = {}) {
  if (!items.length) return emptyChart("No data yet.");
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  return raw(`<div class="hbars" role="list" aria-label="${esc(label)}">${items.map((i) => `<div class="hbar" role="listitem"><span class="hl">${i.href ? `<a href="${esc(i.href)}">${esc(i.label)}</a>` : esc(i.label)}${i.sub ? ` <span class="faint">${esc(i.sub)}</span>` : ""}</span><span class="ht"><span class="hf" data-w="${(100 * i.value) / top}" style="background:${color}"></span></span><span class="hv">${fmt(i.value)}${unit}</span></div>`).join("")}</div>`);
}

// parts: [{label, value}] as a donut with a legend
export function donut(parts, { size = 140, label = "Share", center = "" } = {}) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (!total) return emptyChart("No data yet.");
  const r = 52, c = 2 * Math.PI * r;
  let off = 0, svg = `<svg viewBox="0 0 140 140" width="${size}" height="${size}" class="chart" role="img" aria-label="${esc(label)}"><circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="18"/>`;
  parts.forEach((p, i) => { const len = (c * p.value) / total; svg += `<circle cx="70" cy="70" r="${r}" fill="none" stroke="${PALETTE[i % PALETTE.length]}" stroke-width="18" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"><title>${esc(p.label)}: ${Math.round((100 * p.value) / total)}%</title></circle>`; off += len; });
  svg += `<text x="70" y="75" text-anchor="middle" class="dc">${esc(center)}</text></svg>`;
  return raw(`<div class="donut">${svg}<div class="legend col">${parts.map((p, i) => `<span><i style="background:${PALETTE[i % PALETTE.length]}"></i>${esc(p.label)} <strong>${Math.round((100 * p.value) / total)}%</strong></span>`).join("")}</div></div>`);
}

// A funnel of stages with conversion rates between them.
export function funnel(stages) {
  const top = Math.max(1, stages[0]?.value || 0);
  return raw(`<div class="funnel">${stages.map((s, i) => {
    const prev = stages[i - 1]?.value;
    const conv = i && prev ? ` <span class="faint small">${Math.round((100 * s.value) / prev)}%</span>` : "";
    return `<div class="fs"><span class="fl">${esc(s.label)}</span><span class="ft"><span class="ff" data-w="${(100 * s.value) / top}" style="background:${PALETTE[i % PALETTE.length]}"></span></span><span class="fv">${s.value}${conv}</span></div>`;
  }).join("")}</div>`);
}

// A map of steps joined by arrows, in rows (a "snake" when it wraps), for the workflow and the journey.
//   nodes: [{id, label, icon, state: "done|running|waiting|failed|next|off|", sub: "small line", tag: "small chip", act}]
//   act:  the data-act name for clicking a node (empty = not clickable)
// Split a label into lines of whole words, each at most n characters.
const wrap = (text, n) => String(text).split(/\s+/).reduce((lines, w) => { const last = lines[lines.length - 1]; if (last && (last + " " + w).length <= n) lines[lines.length - 1] = `${last} ${w}`; else lines.push(w.slice(0, n)); return lines; }, []);
export function flow(nodes, { perRow = 4, label = "Steps", act = "" } = {}) {
  if (!nodes.length) return emptyChart("Nothing to show yet.");
  const W = 190, H = 96, GX = 34, GY = 46, PAD = 8;
  const rows = Math.ceil(nodes.length / perRow), cols = Math.min(perRow, nodes.length);
  const width = PAD * 2 + cols * W + (cols - 1) * GX, height = PAD * 2 + rows * H + (rows - 1) * GY;
  const pos = nodes.map((_, i) => { const r = Math.floor(i / perRow), c = i % perRow, cc = r % 2 ? perRow - 1 - c : c; return { x: PAD + cc * (W + GX), y: PAD + r * (H + GY), r }; });
  const COLOR = { done: "var(--c-learn)", running: "var(--accent)", waiting: "var(--c-ai)", failed: "var(--bad, #c62828)", next: "var(--accent)", off: "var(--ink-3)" };
  let edges = "";
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = pos[i], b = pos[i + 1], st = nodes[i].state, live = nodes[i + 1].state === "running";
    const color = st === "done" ? COLOR.done : "var(--line-strong, var(--ink-3))";
    let d;
    if (a.r === b.r) { const ltr = b.x > a.x; const x1 = ltr ? a.x + W : a.x, x2 = ltr ? b.x : b.x + W, y = a.y + H / 2; d = `M${x1},${y} L${x2 + (ltr ? -6 : 6)},${y}`; }
    else { const x = a.x + W / 2, y1 = a.y + H, y2 = b.y; d = `M${x},${y1} L${x},${y2 - 6}`; }
    edges += `<path d="${d}" class="fl-edge ${live ? "live" : ""}" stroke="${color}" marker-end="url(#fl-arrow)"/>`;
  }
  const body = nodes.map((n, i) => {
    const p = pos[i], color = COLOR[n.state] || "var(--ink-3)", click = n.act ?? act;
    const attrs = click ? ` data-act="${esc(click)}" data-id="${esc(n.id)}" role="button" tabindex="0" aria-label="${esc(`${n.label}${n.tag ? `: ${n.tag}` : ""}`)}"` : "";
    const mark = n.state === "done" ? "✓" : n.state === "failed" ? "!" : n.state === "waiting" ? "…" : String(i + 1);
    return `<g class="fl-node ${esc(n.state || "")}${click ? " click" : ""}" transform="translate(${p.x},${p.y})"${attrs}>
      <rect width="${W}" height="${H}" rx="16" class="fl-box" style="stroke:${color}"/>
      <circle cx="26" cy="28" r="15" class="fl-ic" style="fill:${color}"/>
      ${n.icon ? `<svg x="17" y="19" width="18" height="18" class="fl-icon"><use href="#i-${esc(n.icon)}"/></svg>` : `<text x="26" y="33" text-anchor="middle" class="fl-mark">${mark}</text>`}
      <text x="50" y="25" class="fl-step">${esc({ done: "Done", failed: "Stopped", waiting: "Waiting for you", running: "Working…", next: "Next", off: "Off" }[n.state] || `Step ${i + 1}`)}</text>
      ${wrap(n.label, 20).slice(0, 2).map((t, k) => `<text x="50" y="${42 + k * 15}" class="fl-label">${esc(t)}</text>`).join("")}
      ${n.sub ? `<text x="14" y="${H - 14}" class="fl-sub">${esc(String(n.sub).slice(0, 30))}</text>` : ""}
      ${n.tag ? `<g transform="translate(${W - 12},${H - 26})"><rect x="${-n.tag.length * 6.6 - 14}" width="${n.tag.length * 6.6 + 14}" height="18" rx="9" class="fl-tag"/><text x="-7" y="13" text-anchor="end" class="fl-tagt">${esc(n.tag)}</text></g>` : ""}
      ${n.state === "running" ? `<circle cx="${W - 18}" cy="18" r="5" class="fl-pulse" style="fill:${color}"/>` : ""}
    </g>`;
  }).join("");
  return raw(`<div class="flow-wrap"><svg viewBox="0 0 ${width} ${height}" class="flow" role="img" aria-label="${esc(label)}"><defs><marker id="fl-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--ink-3)"/></marker></defs>${edges}${body}</svg></div>`);
}
