// Runs learner Python code in a separate worker, so a stuck program can be stopped without freezing
// the page. Python itself (Pyodide) is downloaded from jsDelivr the first time (about 10 MB, then cached).
/* global importScripts, loadPyodide */
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/";
importScripts(PYODIDE + "pyodide.js");
const ready = loadPyodide({ indexURL: PYODIDE });

const RUNNER = `
import ast, io, json, contextlib, traceback
ns = {"__name__": "__main__"}
out = io.StringIO()
res = {"stdout": "", "error": None, "tests": []}
def _short_tb():
    lines = traceback.format_exc().strip().splitlines()
    keep = [l for l in lines if "<exec>" not in l and "pyodide" not in l and "_pyodide" not in l]
    return "\\n".join(keep[-4:])
try:
    with contextlib.redirect_stdout(out):
        exec(compile(__code, "your_code.py", "exec"), ns)
except Exception:
    res["error"] = _short_tb()
if res["error"] is None:
    for t in __tests:
        item = {"test": t, "ok": False}
        try:
            node = ast.parse(t).body[0]
            with contextlib.redirect_stdout(out):
                if isinstance(node, ast.Assert) and isinstance(node.test, ast.Compare) and len(node.test.ops) == 1 and isinstance(node.test.ops[0], ast.Eq):
                    got = eval(compile(ast.Expression(node.test.left), "test", "eval"), ns)
                    want = eval(compile(ast.Expression(node.test.comparators[0]), "test", "eval"), ns)
                    item["ok"] = got == want
                    if not item["ok"]:
                        item["msg"] = "expected " + repr(want)[:200] + ", got " + repr(got)[:200]
                else:
                    exec(compile(t, "test", "exec"), ns)
                    item["ok"] = True
        except AssertionError as e:
            item["msg"] = str(e) or "the check was false"
        except Exception as e:
            item["msg"] = type(e).__name__ + ": " + str(e)[:300]
        res["tests"].append(item)
res["stdout"] = out.getvalue()[-4000:]
json.dumps(res)
`;

self.onmessage = async (e) => {
  const { id, code, tests } = e.data;
  try {
    const py = await ready;
    // sqlite3 is a separate package in Pyodide: load it only when the code uses it
    if (/\bsqlite3\b/.test(code + (tests || []).join("\n")) && !self.__sqlite) { await py.loadPackage("sqlite3"); self.__sqlite = true; }
    py.globals.set("__code", code);
    py.globals.set("__tests", py.toPy(tests || []));
    const text = await py.runPythonAsync(RUNNER);
    self.postMessage({ id, ...JSON.parse(text) });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err).slice(-1500), tests: [], stdout: "" });
  }
};
self.postMessage({ id: "boot" });
