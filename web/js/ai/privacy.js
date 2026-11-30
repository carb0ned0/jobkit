// What the AI may see. Contact details are swapped for placeholders before a prompt leaves the browser and
// swapped back in the answer, so resumes and notes still show your real name. Kinds of data that are
// switched off make the AI step stop with a clear message instead of sending them.

// The values to hide: name (full and first name), email, phone and profile links.
export function contactMap(person = {}) {
  const pairs = [];
  const add = (value, token) => { const v = String(value || "").trim(); if (v.length >= 3 && !pairs.some(([x]) => x === v)) pairs.push([v, token]); };
  add(person.email, "[EMAIL]");
  add(person.phone, "[PHONE]");
  for (const [i, l] of (person.links || []).entries()) add(typeof l === "string" ? l : l?.url, `[LINK${i + 1}]`);
  for (const k of ["linkedin", "github", "website"]) add(person[k], `[${k.toUpperCase()}]`);
  add(person.name, "[NAME]");
  const first = String(person.name || "").trim().split(/\s+/)[0];
  if (first && first.length >= 3 && first !== String(person.name || "").trim()) add(first, "[FIRST_NAME]");
  // the phone without spaces or dashes, too
  const digits = String(person.phone || "").replace(/[^\d+]/g, "");
  if (digits.length >= 7) add(digits, "[PHONE]");
  return pairs.sort((a, b) => b[0].length - a[0].length); // longest first, so the full name goes before the first name
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function redact(text, pairs) {
  let out = String(text ?? "");
  for (const [value, token] of pairs) out = out.replace(new RegExp(`(?<![\\w@])${escapeRe(value)}(?![\\w@])`, "gi"), token);
  return out;
}
// Put the real values back in the AI's answer (a string, or every string inside a JSON object).
export function restore(value, pairs) {
  if (!pairs.length) return value;
  const back = new Map(pairs.map(([v, t]) => [t, v]).reverse()); // the first value wins for a token used twice
  const fix = (s) => s.replace(/\[(?:NAME|FIRST_NAME|EMAIL|PHONE|LINKEDIN|GITHUB|WEBSITE|LINK\d+)\]/g, (m) => back.get(m) ?? m);
  const walk = (x) => (typeof x === "string" ? fix(x) : Array.isArray(x) ? x.map(walk) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v)])) : x);
  return walk(value);
}
// Which needed kinds are switched off.
export function blocked(uses = [], share = {}) { return uses.filter((k) => k !== "contact" && share[k] === false); }
