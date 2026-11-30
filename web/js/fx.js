// Live exchange rates for reading pay in other currencies. Each time the app runs it uses rates that are
// at most 12 hours old: European Central Bank rates from Frankfurter (api.frankfurter.dev), with
// open.er-api.com as the backup. The last good rates are kept, so it works offline. Nothing about you is sent.
import * as state from "./state.js";
import { setRates, liveRate } from "./core/filters.js";

export const MAX_AGE_H = 12;
const SOURCES = [
  { name: "European Central Bank (via Frankfurter)", url: "https://api.frankfurter.dev/v1/latest?from=USD", read: (d) => d?.rates && { rates: { ...d.rates, USD: 1 }, date: d.date } },
  { name: "open.er-api.com", url: "https://open.er-api.com/v6/latest/USD", read: (d) => d?.result === "success" && d.rates && { rates: d.rates, date: new Date((d.time_last_update_unix || 0) * 1000).toISOString().slice(0, 10) } },
];

// Use the saved rates now; fetch new ones when they are older than 12 hours.
export async function refresh({ force = false, fetcher = fetch, now = Date.now() } = {}) {
  const saved = state.get("fx");
  if (saved?.rates) setRates(saved.rates, { source: saved.source, date: saved.date, at: saved.at });
  const age = saved?.at ? (now - new Date(saved.at).getTime()) / 3600000 : Infinity;
  if (!force && age < MAX_AGE_H) return liveRate();
  for (const src of SOURCES) {
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
      const r = await fetcher(src.url, { signal: ctl.signal }).finally(() => clearTimeout(t));
      const got = r.ok && src.read(await r.json());
      if (got && setRates(got.rates, { source: src.name, date: got.date, at: new Date(now).toISOString() })) {
        const keep = Object.fromEntries(Object.entries(got.rates).filter(([c]) => /^[A-Z]{3}$/.test(c)));
        await state.set("fx", { rates: keep, source: src.name, date: got.date, at: new Date(now).toISOString() });
        return liveRate();
      }
    } catch { /* offline or blocked: try the next source */ }
  }
  return liveRate(); // the saved rates (or none: the fixed table is used)
}

// "1 USD = ₹89.4 (European Central Bank, 28 Nov)"
export function describe(r = liveRate()) {
  if (!r) return "Fixed rates (no live rate yet)";
  const d = r.date ? new Date(`${r.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "";
  return `1 USD = ₹${r.usdToInr.toFixed(1)} (${r.source}${d ? `, ${d}` : ""})`;
}
