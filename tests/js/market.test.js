// Job market page filters and preset matching (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import yaml from "../../web/vendor/js-yaml.mjs";
import { setCatalog } from "../../web/js/core/market.js";

const catalog = JSON.parse(fs.readFileSync(new URL("../../web/data/catalog.json", import.meta.url)));
setCatalog(catalog);
const PREFS = yaml.load(fs.readFileSync(new URL("../../jobkit/examples/job_preferences.example.yaml", import.meta.url), "utf8"));

test("postings filter by preset, kind of job, place, years and text", async () => {
  const { filterPostings, presetMatch } = await import("../../web/js/market-filter.js");
  const items = [
    { k: "1", title: "AI Engineer", company: "Acme", location: "Bengaluru", place: "india", role: "ai-engineer", years: 1, pay_min: 10, pay_max: 18, posted: new Date().toISOString().slice(0, 10) },
    { k: "2", title: "Senior AI Engineer", company: "Beta", location: "Remote", place: "remote", role: "ai-engineer", years: 6 },
    { k: "3", title: "Account Executive", company: "Gamma", location: "Pune", place: "india", role: "non-tech", years: null },
  ];
  assert.equal(presetMatch(items[0], PREFS), true);
  assert.equal(presetMatch(items[1], PREFS), false);
  const base = { preset: false, role: "", group: "", place: "", years: "", pay: "", days: "", company: "", q: "" };
  assert.equal(filterPostings(items, base, PREFS).length, 3);
  assert.equal(filterPostings(items, { ...base, preset: true }, PREFS).length, 1);
  assert.equal(filterPostings(items, { ...base, role: "non-tech" }, PREFS).length, 1);
  assert.equal(filterPostings(items, { ...base, years: 2 }, PREFS).length, 2);
  assert.equal(filterPostings(items, { ...base, pay: 15 }, PREFS).length, 1);
  assert.equal(filterPostings(items, { ...base, q: "gamma" }, PREFS).length, 1);
});

test("a preset with kinds of job keeps only postings of those kinds (or with its focus words)", async () => {
  const { presetMatch } = await import("../../web/js/market-filter.js");
  const prefs = { titles: { role_words: ["engineer"], avoid: [], focus_words: ["ros"] }, places: {}, experience: { max_years: 3 }, ui: { roles: ["robotics-software"] } };
  assert.equal(presetMatch({ title: "Robotics Software Engineer", place: "india", years: 1 }, prefs), true);
  assert.equal(presetMatch({ title: "ROS Platform Engineer", place: "india", years: 1 }, prefs), true);
  assert.equal(presetMatch({ title: "Frontend Engineer", place: "india", years: 1 }, prefs), false);
  assert.equal(presetMatch({ title: "Frontend Engineer", place: "india", years: 1 }, { ...prefs, ui: {} }), true);
});

test("v5: boards pasted as CSV or JSON are checked line by line", async () => {
  const { parseBoards } = await import("../../web/js/market-filter.js");
  const r = parseBoards("name, service, slug\nAcme, Greenhouse, acme\nBad line\nZed Bank; lever; zed-bank\nEvil, ftp, x/../y");
  assert.deepEqual(r.boards, [{ name: "Acme", ats: "greenhouse", slug: "acme" }, { name: "Zed Bank", ats: "lever", slug: "zed-bank" }]);
  assert.equal(r.bad.length, 2);
  const j = parseBoards('[{"name":"A","ats":"ashby","slug":"a"},{"name":"B","ats":"x","slug":"b"}]');
  assert.equal(j.boards.length, 1); assert.equal(j.bad.length, 1);
});

test("v5: switched-off sources are skipped by the search", async () => {
  const sources = await import("../../web/js/core/sources.js");
  const prefs = { company_boards: [{ name: "A", ats: "greenhouse", slug: "a" }], sources: { off: ["greenhouse|a", "remotive", "remoteok", "jobicy", "himalayas", "workingnomads", "arbeitnow", "hn"], remote_feeds: true } };
  const r = await sources.collect(prefs, {});
  assert.equal(r.jobs.length, 0); assert.equal(r.runs.length, 0, "nothing was fetched");
});
