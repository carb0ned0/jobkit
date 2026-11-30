// Background work inside the page (searches, builds, AI calls). Same shape as jobkit/tasks.py,
// so the interface can show progress the same way. Work stops if you close the tab.
const items = new Map();
let counter = 0;

export function start(kind, label, work) {
  const running = [...items.values()].find((t) => t.kind === kind && t.status === "running");
  if (running) return running;
  const task = { id: `t${Date.now().toString(36)}${counter++}`, kind, label, status: "running", log: [], result: null, error: null, started: new Date().toISOString(), finished: null, progress: null };
  items.set(task.id, task);
  const log = (line, progress) => { task.log.push(String(line)); if (task.log.length > 400) task.log.splice(0, task.log.length - 400); if (progress != null) task.progress = progress; };
  Promise.resolve().then(() => work(log, task)).then(
    (r) => { task.result = r; task.status = "done"; },
    (e) => { console.error(e); task.error = e?.message || String(e); task.status = "failed"; },
  ).finally(() => { task.finished = new Date().toISOString(); });
  const done = [...items.values()].filter((t) => t.status !== "running").sort((a, b) => a.started.localeCompare(b.started));
  for (const old of done.slice(0, -40)) items.delete(old.id);
  return task;
}
export const get = (id) => items.get(id);
export const recent = () => [...items.values()].sort((a, b) => b.started.localeCompare(a.started)).slice(0, 20);
export const pub = (t) => (t ? { ...t, log: [...t.log] } : null);
export function wait(task) {
  return new Promise((resolve) => { const tick = () => (task.status === "running" ? setTimeout(tick, 300) : resolve(task)); tick(); });
}
