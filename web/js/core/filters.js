// Decide which jobs to show. A port of jobkit/filters.py: same patterns, same rules.
import { daysAgo, hasPhrase, norm, round1 } from "./common.js";

// ---------------------------------------------------------------- years
const WORD_NUMBER = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const YEARS = /(?<![\d.$₹,])(\d{1,2})(?:\.\d)?\s*(\+)?\s*(?:(?:-|–|—|to)\s*(\d{1,2})\s*\+?\s*)?(?:years?|yrs?)\b/gi;
const WORD_YEARS = /\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:\(\d+\)\s*)?(?:\+|or more)?\s*(?:years?|yrs?)\b/gi;
const MONTHS = /(?<![\d.])(\d{1,2})\s*\+?\s*months?\b/gi;
const ABOUT_EXP = /experience|experienced|\bexp\b|hands[- ]on|professional|industry|background|track record|work ex/i;
const NOT_REQ = /combined|collective|our team|founders?|founded|we have|we've|company has|over the (?:last|past)|in the (?:last|past)|years? old|vesting|cliff|warranty/i;
const ENTRY = /freshers?\b|new grad|recent grad|entry[- ]level|early[- ]career|no prior experience|graduate (?:engineer|trainee|program)/i;

export function requiredYears(text) {
  const found = [];
  const win = (m) => text.slice(Math.max(0, m.index - 70), m.index + m[0].length + 90);
  for (const m of text.matchAll(YEARS)) {
    const low = +m[1], high = m[3] ? +m[3] : null;
    if (low > 15 || (high !== null && high < low)) continue;
    const w = win(m);
    if (ABOUT_EXP.test(w) && !NOT_REQ.test(w)) found.push([low, high, m[0].trim()]);
  }
  for (const m of text.matchAll(WORD_YEARS)) {
    const w = win(m);
    if (ABOUT_EXP.test(w) && !NOT_REQ.test(w)) found.push([WORD_NUMBER[m[1].toLowerCase()], null, m[0].trim()]);
  }
  if (found.length) return found.reduce((a, b) => (b[0] > a[0] ? b : a));
  for (const m of text.matchAll(MONTHS)) if (ABOUT_EXP.test(win(m))) return [0, null, m[0].trim()];
  const e = text.match(ENTRY);
  return e ? [0, null, e[0].trim()] : [null, null, ""];
}
export const yearsLabel = (low, high) => (low === null || low === undefined ? "not stated" : high ? `${low}–${high} yrs` : low === 0 ? "entry level" : `${low}+ yrs`);

// ---------------------------------------------------------------- pay
const N = String.raw`(\d{1,3}(?:\.\d{1,2})?)`, RUPEE = String.raw`(?:₹|rs\.?|inr)`;
const LPA_RANGE = new RegExp(String.raw`(${RUPEE})?\s*${N}\s*(?:lpa|l|lakhs?|lacs?)?\s*(?:-|–|—|to)\s*(${RUPEE})?\s*${N}\s*(lpa\b|l\.p\.a\.?|lakhs?\b|lacs?\b|l\b)`, "gi");
const LPA_ONE = new RegExp(String.raw`(${RUPEE})?\s*${N}\s*(?:lpa\b|l\.p\.a\.?|lakhs?\s+per\s+annum)`, "gi");
const INR_FULL = new RegExp(String.raw`${RUPEE}\s*(\d[\d,]{4,11})(?:\s*(?:-|–|—|to)\s*(?:${RUPEE})?\s*(\d[\d,]{4,11}))?`, "gi");
const USD_AMT = String.raw`(\d{1,3}(?:,\d{3})+|\d{2,3}\s*k\b|\d{4,6})`;
const USD = new RegExp(String.raw`\$\s*${USD_AMT}(?:\s*(?:-|–|—|to)\s*\$?\s*${USD_AMT})?`, "gi");
const PAY_WORD = /salary|ctc|compensation|\bpay\b|package|stipend|base|per year|per annum|annual|a year|\/\s*year|\bote\b/i;
const HOURLY = /^\s*(?:\/|per|an|a)\s*(?:hr|hour)/i;
const MONTHLY = /^\s*(?:\/|per|a)\s*(?:month|mo\b)|^\s*p\.?m\.?\b/i;
// Value of one unit of each currency in US dollars. Fixed values are the fallback; live rates replace them
// (web/js/fx.js in the browser, jobkit/fx.py in Python). The same rule is in jobkit/filters.py.
export const FIXED_IN_USD = { USD: 1, EUR: 1.1, GBP: 1.3, CAD: 0.72, AUD: 0.65, SGD: 0.75, AED: 0.27, CHF: 1.15 };
let IN_USD = { ...FIXED_IN_USD };
let LIVE = null;
// usdRates: units of each currency for 1 US dollar, for example {INR: 89.4, EUR: 0.86}. Needs INR.
export function setRates(usdRates, meta = {}) {
  if (!(Number(usdRates?.INR) > 0)) return false;
  IN_USD = { ...FIXED_IN_USD };
  for (const [c, v] of Object.entries(usdRates)) if (Number(v) > 0 && /^[A-Z]{3}$/.test(c)) IN_USD[c] = 1 / Number(v);
  IN_USD.USD = 1;
  LIVE = { usdToInr: Number(usdRates.INR), ...meta };
  return true;
}
export function clearRates() { IN_USD = { ...FIXED_IN_USD }; LIVE = null; }
export const liveRate = () => LIVE;
// Rupees per US dollar: your own number if you chose it, else the live rate, else your saved number (90).
export const usdToInrFor = (prefs) => (prefs?.pay?.fx_manual || !LIVE ? Number(prefs?.pay?.usd_to_inr ?? 90) : LIVE.usdToInr);

export function toLpa(amount, currency, period, usdToInr) {
  if (!amount) return null;
  currency = String(currency || "").toUpperCase();
  const rate = currency === "INR" ? 1 : IN_USD[currency] ? IN_USD[currency] * usdToInr : null;
  period = String(period || "year").toLowerCase();
  if (rate === null || ["hour", "day", "week"].some((w) => period.includes(w))) return null;
  const yearly = period.includes("month") ? amount * 12 : amount;
  return round1((yearly * rate) / 100000);
}
const usdNumber = (t) => { t = t.toLowerCase().replace(/[, ]/g, ""); return t.endsWith("k") ? parseFloat(t) * 1000 : parseFloat(t); };

function payFromText(text, usdToInr) {
  const near = (m, b, a) => text.slice(Math.max(0, m.index - b), m.index + m[0].length + a);
  for (const m of text.matchAll(LPA_RANGE)) {
    const low = parseFloat(m[2]), high = parseFloat(m[4]), unit = m[5].toLowerCase();
    const clear = unit.startsWith("lpa") || unit.startsWith("l.p");
    if (low >= 1 && low <= high && high <= 300 && (clear || m[1] || m[3] || PAY_WORD.test(near(m, 60, 30)))) return [low, high, m[0].trim()];
  }
  for (const m of text.matchAll(LPA_ONE)) { const v = parseFloat(m[2]); if (v >= 1 && v <= 300) return [v, v, m[0].trim()]; }
  for (const m of text.matchAll(INR_FULL)) {
    let low = parseFloat(m[1].replace(/,/g, "")), high = m[2] ? parseFloat(m[2].replace(/,/g, "")) : low;
    if (MONTHLY.test(text.slice(m.index + m[0].length, m.index + m[0].length + 20))) { low *= 12; high *= 12; }
    low /= 1e5; high /= 1e5;
    if (low >= 1 && low <= high && high <= 300 && PAY_WORD.test(near(m, 80, 40))) return [round1(low), round1(high), m[0].trim()];
  }
  for (const m of text.matchAll(USD)) {
    if (HOURLY.test(text.slice(m.index + m[0].length, m.index + m[0].length + 14))) continue;
    const low = usdNumber(m[1]), high = m[2] ? usdNumber(m[2]) : low;
    if (low >= 10000 && low <= high && high <= 1e6 && PAY_WORD.test(near(m, 80, 40))) { const r = usdToInr / 1e5; return [round1(low * r), round1(high * r), m[0].trim()]; }
  }
  return null;
}

export function readPay(job, prefs) {
  const usdToInr = usdToInrFor(prefs);
  const pay = job.pay;
  if (pay) {
    let low = toLpa(pay.min, pay.currency, pay.period, usdToInr), high = toLpa(pay.max, pay.currency, pay.period, usdToInr);
    if (low || high) {
      low = low || high; high = high || low;
      const a = Math.trunc(pay.min || pay.max), b = Math.trunc(pay.max || pay.min);
      return [low, high, `${String(pay.currency || "").toUpperCase()} ${a === b ? a.toLocaleString("en-US") : `${a.toLocaleString("en-US")}–${b.toLocaleString("en-US")}`}`];
    }
  }
  for (const text of [job.pay_text || "", job.description || ""]) { const f = text && payFromText(text, usdToInr); if (f) return f; }
  return [null, null, String(job.pay_text || "").trim().slice(0, 60)];
}

// ---------------------------------------------------------------- place
export const INDIA_WORDS = ["india", "bengaluru", "bangalore", "hyderabad", "pune", "chennai", "mumbai", "navi mumbai", "delhi", "new delhi", "gurgaon", "gurugram", "noida", "ncr", "kolkata", "ahmedabad", "kochi", "cochin", "coimbatore", "jaipur", "indore", "chandigarh", "mohali", "thiruvananthapuram", "trivandrum", "mysuru", "mysore", "visakhapatnam", "vizag", "nagpur", "bhubaneswar", "lucknow", "surat", "vadodara", "goa", "mangaluru", "mangalore", "hubli", "bhopal", "madurai", "manipal", "udupi", "guwahati", "patna", "dehradun", "faridabad", "ghaziabad", "thane", "hosur", "karnataka", "telangana", "maharashtra", "tamil nadu", "kerala", "haryana", "gujarat"];
const REMOTE_WORDS = ["remote", "anywhere", "worldwide", "work from home", "wfh", "distributed", "global"];
const OPEN_REGIONS = ["anywhere", "worldwide", "global", "world", "international", "apac", "asia", "asia pacific", "south asia", "india"];
const ELSEWHERE = ["us", "usa", "u s", "united states", "america", "americas", "north america", "canada", "uk", "u k", "united kingdom", "england", "europe", "eu", "emea", "latam", "latin america", "germany", "france", "spain", "netherlands", "ireland", "poland", "portugal", "italy", "sweden", "switzerland", "australia", "new zealand", "japan", "singapore", "brazil", "mexico", "argentina", "colombia", "israel", "uae", "dubai", "philippines", "indonesia", "vietnam", "nigeria", "south africa", "kenya", "egypt", "turkey", "china", "korea", "taiwan", "est", "pst", "cet"];
const SPONSOR_YES = /visa sponsorship|sponsor(?:s|ing)? (?:your |a |work )?visas?|relocation (?:support|assistance|package|bonus|help)|we (?:can |will |do )?sponsor|work permit support|blue card/i;
const SPONSOR_NO = /(?:not|unable to|cannot|can't|won't|do not|don't|no) (?:be able to )?(?:offer |provide )?(?:visa |work )?sponsor|without (?:visa )?sponsorship|no visa sponsorship|sponsorship is not available/i;
export const anyPhrase = (textNorm, phrases) => phrases.find((p) => hasPhrase(textNorm, p)) || null;

export function readPlace(job) {
  const place = norm(job.location || ""), country = norm(job.country || "");
  if (anyPhrase(place, INDIA_WORDS) || ["in", "ind", "india"].includes(country)) return ["india", ""];
  const regions = job.regions;
  if (regions !== null && regions !== undefined) {
    if (!regions.length) return ["remote", "remote; region not stated, check before applying"];
    if (regions.some((r) => anyPhrase(norm(r), OPEN_REGIONS))) return ["remote", ""];
    return ["remote_limited", regions.join(", ").slice(0, 60)];
  }
  if (job.remote === true || anyPhrase(place, REMOTE_WORDS)) {
    const limited = anyPhrase(place, ELSEWHERE) || (country && country !== "remote" ? country : null);
    if (anyPhrase(place, OPEN_REGIONS) && !limited) return ["remote", ""];
    if (limited) return ["remote_limited", job.location || country];
    return ["remote", "remote; region not stated, check before applying"];
  }
  if (!place && !country) return ["unknown", "place not stated"];
  return ["abroad", job.location || job.country || ""];
}

// ---------------------------------------------------------------- lane
const LANE_TITLE = [["Robotics", ["robotics", "robot", "robots", "ros", "ros2", "autonomy", "autonomous", "perception", "slam", "drone", "uav", "mechatronics", "motion planning", "controls"]], ["Embedded", ["embedded", "firmware", "fpga", "hardware", "rtos", "iot"]], ["Voice AI", ["voice", "speech", "audio", "asr", "tts", "conversational"]], ["Testing", ["sdet", "test", "testing", "qa", "quality"]]];
const LANE_TEXT = [["Robotics", ["robotics", "robot", "robots", "ros", "ros2", "slam", "autonomous", "manipulation", "sensor fusion"]], ["Voice AI", ["voice", "speech", "audio", "asr", "tts", "speech to text", "text to speech", "telephony"]]];
const AI_WORDS = ["ai", "ml", "llm", "llms", "machine learning", "deep learning", "genai", "generative ai", "agents", "agentic", "nlp"];
function readLane(titleNorm, textNorm) {
  for (const [lane, words] of LANE_TITLE) if (anyPhrase(titleNorm, words)) return lane;
  for (const [lane, words] of LANE_TEXT) if (words.filter((w) => hasPhrase(textNorm, w)).length >= 3) return lane;
  if (anyPhrase(titleNorm, AI_WORDS) || AI_WORDS.filter((w) => hasPhrase(textNorm, w)).length >= 2) return "AI engineering";
  return "Software";
}

// ---------------------------------------------------------------- verdict
const BOARD_SOURCES = new Set(["greenhouse", "lever", "ashby", "workable", "smartrecruiters", "manual"]);
const SENIOR = ["senior", "director", "executive", "manager", "principal", "lead"];
const ENTRY_LEVELS = ["entry", "junior", "associate", "graduate"];
const GERMAN = /\b(?:und|mit|für|wir|sind|oder|sowie|deine|unser)\b|\(m\/w\/d\)/gi;

export function titleForRules(title) {
  const words = norm(title).split(" ").map((w) => (w === "c++" || w === "c#" ? w : w.replace(/^[+#]+|[+#]+$/g, ""))).filter(Boolean);
  return words.join(" ").replace("member of technical staff", "mts");
}
// Does the title fit the search scope? engineering (default): a role word such as engineer; chosen: a role
// word or a word of the kinds of job you chose (any field); everything: every title except avoided words.
export const SCOPES = ["engineering", "chosen", "everything"];
export function titleFits(tr, titles) {
  const scope = titles.scope || "engineering";
  if (scope === "everything") return true;
  if (anyPhrase(tr, titles.role_words || [])) return true;
  return scope === "chosen" && !!anyPhrase(tr, titles.focus_words || []);
}
export function titleIsWanted(title, prefs) {
  const t = prefs.titles || {}, tr = titleForRules(title);
  if (anyPhrase(tr, t.avoid || [])) return false;
  return titleFits(tr, t);
}

export function judge(job, prefs, force = false) {
  const titles = prefs.titles || {};
  const titleNorm = norm(job.title || ""), tr = titleForRules(job.title || "");
  const avoid = anyPhrase(tr, titles.avoid || []), role = anyPhrase(tr, titles.role_words || []);
  if (!force && (avoid || !titleFits(tr, titles))) return { keep: false, reason: avoid ? `title has '${avoid}'` : (titles.scope || "engineering") === "chosen" ? "title is not one of your kinds of job" : "title is not an engineering title", score: 0, why: [] };
  const description = job.description || "", textNorm = norm(`${job.title || ""} ${description}`), full = `${job.title || ""}\n${description}`;
  const [low, high, yearsWords] = requiredYears(full);
  const [payMin, payMax, payLabel] = readPay(job, prefs);
  const [placeKind, placeNote] = readPlace(job);
  const facts = { years_min: low, years_max: high, years_label: yearsLabel(low, high), pay_min_lpa: payMin, pay_max_lpa: payMax, pay_label: payLabel, place_kind: placeKind, place_note: placeNote, lane: readLane(titleNorm, textNorm), stretch: false };
  const verdict = (keep, reason = "", score = 0, why = []) => ({ keep: keep || force, reason: keep || force ? "" : reason, score, why, ...facts });

  let hide = null;
  const focus = anyPhrase(tr, titles.focus_words || []);
  const must = (titles.general_must_mention || []).filter((w) => hasPhrase(textNorm, w));
  if (!focus && (titles.scope || "engineering") !== "everything" && must.length < Number(titles.general_needs ?? 2)) hide = "general title and the posting is not about your topics";
  const companyNorm = norm(job.company || "");
  if (!hide && (prefs.skip_companies || []).some((c) => norm(c) === companyNorm)) hide = "company is on your skip list";
  const level = norm(job.level || "");
  if (!hide && level && !level.includes("mid") && SENIOR.some((w) => level.startsWith(w) || ` ${level}`.includes(` ${w}`))) hide = `level is '${job.level}'`;
  const never = (prefs.never || []).find((p) => hasPhrase(textNorm, p));
  if (!hide && never) hide = `posting says '${never}'`;
  const exp = prefs.experience || {}, maxYears = Number(exp.max_years ?? 2), stretchYears = Number(exp.stretch_years ?? maxYears);
  if (!hide && low !== null && low > maxYears) { if (low <= stretchYears) facts.stretch = true; else hide = `asks for ${yearsWords || low}`; }
  const floor = Number(prefs.pay?.floor_lpa ?? 0), ceiling = Number(prefs.pay?.senior_above_lpa ?? 0);
  if (!hide && payMax !== null && payMax < floor) hide = `pay tops out at ${payMax} LPA (${payLabel})`;
  else if (!hide && ceiling && payMin !== null && payMin > ceiling) hide = `pay starts at ${payMin} LPA, so it is a senior job (${payLabel})`;
  const places = prefs.places || {}, skipList = places.skip_countries || [];
  let skipCountry = null;
  if (job.regions?.length) { const blocked = job.regions.filter((r) => anyPhrase(norm(r), skipList)); skipCountry = blocked.length === job.regions.length ? blocked[0] : null; }
  else skipCountry = anyPhrase(norm(`${job.location || ""} ${job.country || ""}`), skipList);
  if (!hide) {
    if (skipCountry) hide = `place is on your skip list (${skipCountry})`;
    else if (placeKind === "india" && places.india === false) hide = "in India (switched off)";
    else if (placeKind === "remote" && places.remote === false) hide = "remote (switched off)";
    else if (placeKind === "remote_limited") hide = `remote, but only for people in: ${placeNote}`;
    else if (placeKind === "abroad") {
      const mode = String(places.abroad ?? "sponsorship").toLowerCase();
      const sponsors = job.visa || (SPONSOR_YES.test(description) && !SPONSOR_NO.test(description));
      if (mode === "no" || mode === "false") hide = `abroad (${placeNote})`;
      else if (mode === "sponsorship" && !sponsors) hide = `abroad with no word about visa help (${placeNote})`;
    }
  }
  if (!hide && job.source === "arbeitnow" && (description.slice(0, 3000).match(GERMAN) || []).length >= 6) hide = "posting is written in German";
  const age = daysAgo(job.posted), maxAge = Number(prefs.freshness?.max_age_days ?? 60);
  if (!hide && !BOARD_SOURCES.has(job.source) && age !== null && age > maxAge) hide = `posted ${age} days ago`;
  if (hide && !force) return verdict(false, hide);

  const why = focus ? [`title has '${focus}'${role ? ` and '${role}'` : ""}`] : must.length ? [`general title; the posting mentions ${must.slice(0, 5).join(", ")}`] : [force ? "added by you" : "any kind of job (your search covers everything)"];
  let score = focus ? 40 : 26;
  const hits = Object.entries(prefs.topics || {}).filter(([w]) => hasPhrase(textNorm, w)).map(([w, v]) => [w, Number(v)]).sort((a, b) => b[1] - a[1]);
  score += Math.min(24, hits.reduce((s, [, v]) => s + v, 0));
  if (hits.length) why.push("mentions: " + hits.slice(0, 7).map(([w]) => w).join(", "));
  if (low === null) { if (ENTRY_LEVELS.some((w) => level.includes(w))) { score += 10; why.push(`level: ${job.level}`); } else why.push("experience: not stated"); }
  else { score += { 0: 15, 1: 12, 2: 6 }[low] ?? -8; why.push(`experience: ${facts.years_label}${facts.stretch ? " (stretch)" : ""}`); }
  if (payMin !== null) { score += payMin >= floor ? 10 : 4; why.push(`pay: ${payLabel} (about ${payMin}–${payMax} LPA)`); } else why.push("pay: not printed");
  if (placeKind === "india") score += anyPhrase(norm(job.location || ""), places.india_cities_first || []) ? 5 : 3;
  else if (placeKind === "remote") score += 3;
  else if (placeKind === "abroad") { score -= 8; why.push(`abroad (${placeNote}); the posting talks about visa or relocation help`); }
  if (placeNote && placeKind !== "abroad") why.push(placeNote);
  if (job.visa) why.push("feed says visa sponsorship is offered");
  if (age !== null) { score += age <= 7 ? 8 : age <= 14 ? 5 : age <= 30 ? 2 : age > 180 ? -5 : 0; why.push(age <= 0 ? "posted today" : `posted ${age} days ago`); }
  return verdict(true, "", Math.max(0, Math.min(100, score)), why);
}
