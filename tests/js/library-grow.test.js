import { test } from "node:test";
import assert from "node:assert/strict";
import { skillPlaces, duplicates, ENOUGH } from "../../web/js/learn/library-grow.js";

const catalog = { py: { name: "Python", levels: [0, 1, 2, 3, 4].map((level) => ({ level, name: `S${level}` })) } };
const res = (stage, kind, url, extra = {}) => ({ skill: "py", stage, kind, url, title: url, id: url, ...extra });

test("gaps come first, then a missing format, a different one each run", () => {
  const resources = [res(1, "course", "a"), res(1, "docs", "b"), res(2, "course", "c")];
  const places = skillPlaces(resources, [{ id: "py", from: 1, to: 3 }], catalog, {});
  assert.deepEqual(places.map((p) => [p.level, p.n]), [[3, 0], [2, 1], [1, 2]]);
  assert.equal(places[0].format, "", "a gap asks for anything");
  const s1 = places.find((p) => p.level === 1);
  assert.ok(s1.n >= ENOUGH && s1.format === "practice", "enough resources: ask for a format it lacks");
  const next = skillPlaces(resources, [{ id: "py", from: 1, to: 1 }], catalog, { "py:1:round": 1 })[0];
  assert.equal(next.format, "video", "the next run asks for another format");
});

test("places searched in the last day are skipped", () => {
  const now = Date.now();
  assert.equal(skillPlaces([], [{ id: "py", from: 0, to: 0 }], catalog, { "py:0": now - 3600000 }, now).length, 0);
  assert.equal(skillPlaces([], [{ id: "py", from: 0, to: 0 }], catalog, { "py:0": now - 2 * 86400000 }, now).length, 1);
});

test("duplicates: different resources with the same address or title; one resource in two skills is fine", () => {
  const list = [
    { id: "1", skill: "py", url: "https://x.org/a/", title: "Learn Python" },
    { id: "2", skill: "py", url: "http://www.x.org/a", title: "Other" },
    { id: "3", skill: "py", url: "https://y.org", title: "Learn  Python!" },
    { id: "4", skill: "py", url: "https://z.org", title: "Unique" },
    { id: "4", skill: "sql", url: "https://z.org", title: "Unique" },
  ];
  const g = duplicates(list);
  assert.equal(g.length, 2);
  assert.deepEqual(g.map((x) => x.map((r) => r.id).sort()), [["1", "2"], ["1", "3"]]);
});
