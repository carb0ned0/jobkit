// Theme: Material-style tonal colours from one seed colour, light/dark/system, density, text size,
// reduced motion, sidebar rail. Saved in meta.ui and applied as CSS variables on <html>.
import * as state from "../state.js";

export const SEEDS = [["#4f46e5", "Indigo"], ["#0b57d0", "Blue"], ["#00796b", "Teal"], ["#2e7d32", "Green"], ["#b3261e", "Red"], ["#c2185b", "Pink"], ["#7b1fa2", "Purple"], ["#e65100", "Orange"]];
export const DEFAULT_UI = { seed: "#4f46e5", mode: "system", density: "comfortable", text: 100, motion: "system", rail: false, start: "#/", widgets: ["setup", "today", "funnel", "learning", "jobs", "week"] };
export const ui = () => ({ ...DEFAULT_UI, ...(state.get("meta")?.ui || {}) });
export async function save(patch) { const meta = state.get("meta") || {}; await state.set("meta", { ...meta, ui: { ...ui(), ...patch } }); apply(); }

function hexToHsl(hex) {
  const m = String(hex).replace("#", "").match(/.{2}/g);
  if (!m || m.length < 3) return [245, 75, 59];
  const [r, g, b] = m.slice(0, 3).map((x) => parseInt(x, 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}
const hsl = (h, s, l) => `hsl(${h} ${Math.max(0, Math.min(100, s))}% ${Math.max(0, Math.min(100, l))}%)`;
export const isDark = () => { const m = ui().mode; return m === "dark" || (m === "system" && matchMedia("(prefers-color-scheme: dark)").matches); };

// Relative luminance (WCAG) of hsl(h s% l%).
export function luminance(h, s, l) {
  s /= 100; l /= 100;
  const a = s * Math.min(l, 1 - l), f = (n) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(f(0)) + 0.7152 * lin(f(8)) + 0.0722 * lin(f(4));
}
export const contrast = (y1, y2) => (Math.max(y1, y2) + 0.05) / (Math.min(y1, y2) + 0.05);
// The lightness for accent text in light mode: 42% where that is dark enough (indigo, blue, red, purple), darker
// for colours that look light at the same lightness (teal, green, orange), so links, badges and scores keep at
// least 4.5:1 on white and on the tinted surfaces (contrast 5.4 on white leaves room for the tints).
export function accentLightness(h, s, start = 42, minContrast = 5.4) {
  let l = start;
  while (l > 18 && contrast(luminance(h, s, l), 1) < minContrast) l -= 1;
  return l;
}

// Tonal roles in the spirit of Material 3: primary, on-primary, container, on-container, tinted surfaces.
export function palette(seed, dark) {
  const [h, s0] = hexToHsl(seed), s = Math.max(35, Math.min(85, s0));
  const al = accentLightness(h, s);
  return dark ? {
    "--accent": hsl(h, s - 10, 76), "--accent-2": hsl(h, s - 10, 84), "--accent-ink": hsl(h, s, 16), "--accent-soft": hsl(h, s * 0.45, 22), "--accent-line": hsl(h, s * 0.4, 34), "--on-accent-soft": hsl(h, s - 15, 88),
    "--bg": hsl(h, 10, 7), "--surface": hsl(h, 10, 10), "--surface-2": hsl(h, 10, 13), "--surface-3": hsl(h, 9, 18), "--line": hsl(h, 8, 19), "--line-2": hsl(h, 8, 26),
  } : {
    "--accent": hsl(h, s, al), "--accent-2": hsl(h, s, al - 7), "--accent-ink": "#ffffff", "--accent-soft": hsl(h, s, 94), "--accent-line": hsl(h, s - 10, 84), "--on-accent-soft": hsl(h, s, accentLightness(h, s, 22, 9)),
    "--bg": hsl(h, 25, 98), "--surface": "#ffffff", "--surface-2": hsl(h, 20, 96), "--surface-3": hsl(h, 16, 92), "--line": hsl(h, 14, 90), "--line-2": hsl(h, 12, 83),
  };
}

export function apply() {
  const u = ui(), root = document.documentElement, dark = isDark();
  root.dataset.theme = dark ? "dark" : "light";
  root.dataset.density = u.density;
  root.classList.toggle("reduce-motion", u.motion === "reduce" || (u.motion === "system" && matchMedia("(prefers-reduced-motion: reduce)").matches));
  root.classList.toggle("rail", !!u.rail || medium()); // tablets and small windows always get the rail
  const rb = typeof document !== "undefined" && document.getElementById("rail");
  if (rb) { rb.setAttribute("aria-label", u.rail ? "Expand the menu" : "Collapse the menu"); rb.setAttribute("aria-expanded", String(!u.rail)); }
  root.style.fontSize = `${Math.max(85, Math.min(125, Number(u.text) || 100))}%`;
  for (const [k, v] of Object.entries(palette(u.seed, dark))) root.style.setProperty(k, v);
  // the browser and phone status bar take the top bar's colour (both metas: the media one that matches wins)
  const bar = getComputedStyle(root).getPropertyValue("--bg").trim() || (dark ? "#121318" : "#fafaff");
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", bar));
}
// Window size classes: compact (phones) < 600 px, medium 600 to 1023 px (rail), expanded from 1024 px.
const MEDIUM = "(min-width: 600px) and (max-width: 1023px)";
const medium = () => typeof matchMedia !== "undefined" && matchMedia(MEDIUM).matches;
if (typeof matchMedia !== "undefined") matchMedia(MEDIUM).addEventListener("change", () => apply());
if (typeof matchMedia !== "undefined") matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (ui().mode === "system") apply(); });
