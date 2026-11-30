import { test } from "node:test";
import assert from "node:assert/strict";
import { trends, parseQuery, matches, titleSuggestions } from "../../web/js/job-trends.js";

const now = Date.parse("2026-11-30T12:00:00Z");
const days = (n) => new Date(now - n * 86400000).toISOString().slice(0, 10);
const items = [
  { title: "Airline Pilot", company: "SkyCo", place: "india", posted: days(2), years: 0, role: "non-tech", pay_min: 20, pay_max: 30 },
  { title: "Senior Pilot", company: "SkyCo", place: "abroad", posted: days(10), years: 8, role: "non-tech" },
  { title: "Drone pilot (UAV)", company: "Aero", place: "india", posted: days(40), role: "robotics", pay_min: 6, pay_max: 8 },
  { title: "Data Analyst", company: "Shop", place: "remote", posted: days(3), years: 1, role: "data" },
  { title: "Software Engineer", company: "X", place: "india", posted: days(1), role: "swe" },
];

test("query words match title words, commas mean either one", () => {
  assert.deepEqual(parseQuery("data analyst, BI analyst"), [["data", "analyst"], ["bi", "analyst"]]);
  assert.ok(matches("Senior Data Analyst II", parseQuery("data analyst")));
  assert.ok(matches("Software Engineering Intern", parseQuery("software engineer")), "a word may be a prefix");
  assert.ok(!matches("Data Engineer", parseQuery("data analyst")));
  assert.ok(matches("Airline Pilot", parseQuery("captain, pilot")));
});

test("trends count postings, weeks, companies, entry-level and pay", () => {
  const t = trends(items, "pilot", { now });
  assert.equal(t.n, 3);
  assert.equal(t.companies[0].label, "SkyCo");
  assert.equal(t.companies[0].value, 2);
  assert.equal(t.entry, 1); assert.equal(t.withYears, 2);
  assert.equal(t.weeks.length, 8);
  assert.equal(t.weeks.reduce((a, w) => a + w.y, 0), 3);
  assert.equal(t.weeks.at(-1).y, 1, "this week has the posting from 2 days ago");
  assert.equal(t.pay, null, "fewer than 3 printed pay");
  assert.equal(trends(items, "bakery", { now }).n, 0);
});

test("typing suggestions come from titles you have", () => {
  assert.deepEqual(titleSuggestions(items, "pil").sort(), ["Airline Pilot", "Drone pilot (UAV)", "Senior Pilot"]);
  assert.deepEqual(titleSuggestions(items, "p"), [], "needs 2 letters");
});
