// Run practice code in the page. Python runs in a worker (see pyworker.js); a program that runs too
// long is stopped and the worker is started again. SQL exercises are written as Python using sqlite3.
let worker = null, readyPromise = null, counter = 0;
const pending = new Map();

function start() {
  worker = new Worker(new URL("./pyworker.js", import.meta.url));
  readyPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Python took too long to load. Check your internet connection and try again.")), 90000);
    worker.addEventListener("message", function boot(e) { if (e.data?.id === "boot") { clearTimeout(timer); worker.removeEventListener("message", boot); resolve(); } });
    worker.addEventListener("error", (e) => { clearTimeout(timer); reject(new Error(`Python could not start: ${e.message || "blocked by the browser"}`)); });
  });
  worker.onmessage = (e) => { const p = pending.get(e.data?.id); if (p) { pending.delete(e.data.id); p.resolve(e.data); } };
}
export const isLoaded = () => !!worker;

// run(code, tests) -> { stdout, error, tests: [{test, ok, msg}], timedOut }
export async function run(code, tests = [], { timeout = 5000, onStatus = () => {} } = {}) {
  if (!worker) { onStatus("Loading Python (first time only, about 10 MB)…"); start(); }
  try { await readyPromise; } catch (e) { worker?.terminate(); worker = null; throw e; }
  onStatus("Running…");
  const id = `r${counter++}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      worker.terminate(); worker = null; // a stuck loop: throw the worker away; the next run starts a fresh one
      resolve({ stdout: "", error: `Stopped after ${timeout / 1000} seconds. Is there a loop that never ends?`, tests: [], timedOut: true });
    }, timeout + 1500);
    pending.set(id, { resolve: (r) => { clearTimeout(timer); resolve(r); } });
    worker.postMessage({ id, code, tests });
  });
}

// Tests may arrive as one block of text: keep only lines that are assert statements.
export function parseTests(tests) {
  const lines = Array.isArray(tests) ? tests : String(tests || "").split("\n");
  return lines.map((t) => String(t).trim()).filter((t) => /^assert\b/.test(t));
}
export function summary(result) {
  if (result.error) return { ok: false, text: result.error };
  const passed = result.tests.filter((t) => t.ok).length;
  return { ok: result.tests.length > 0 && passed === result.tests.length, text: `${passed} of ${result.tests.length} checks passed` };
}
