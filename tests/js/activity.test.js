import test from "node:test";
import assert from "node:assert/strict";
import * as activity from "../../web/js/ai/activity.js";

test("running tasks come first, oldest running at the top", async () => {
  const a = activity.begin("first");
  await new Promise((r) => setTimeout(r, 5));
  const b = activity.begin("second");
  const c = activity.begin("third");
  b.done("ok");
  const order = activity.ordered().map((t) => t.title);
  assert.deepEqual(order.slice(0, 2), ["first", "third"]);
  assert.equal(order[2], "second");
  a.done(); c.done();
});

test("calling() shows the model and records a switch", () => {
  const t = activity.begin("call test");
  t.calling({ conn: "gemini", name: "Google Gemini", model: "gemini-flash-latest", thinking: "high" });
  t.calling({ conn: "local", name: "AI tool on this computer", model: "opus", thinking: "off" });
  const task = activity.list().find((x) => x.id === t.id);
  assert.equal(activity.callText(task.call), "AI tool on this computer · opus · effort lowest");
  assert.ok(task.steps.some((s) => s.text.includes("Switched to")));
  t.addUse({ input: 10, output: 20, thinking: 15, model: "Claude Code (claude-opus-5-5)" });
  assert.equal(task.use.thinking, 15);
  assert.equal(activity.callText(task.call), "AI tool on this computer · claude-opus-5-5 · effort lowest");
  t.done();
});

test("clearFinished keeps running tasks", () => {
  const t = activity.begin("still going");
  activity.clearFinished();
  assert.deepEqual(activity.list().map((x) => x.title), ["still going"]);
  t.done();
});
