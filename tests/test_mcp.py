"""Tests for the MCP server (python3 -m jobkit mcp). A temporary data folder; no network.

Run from the project folder:  python3 -m unittest discover -s tests -v
"""
from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jobkit import datastore, mcp  # noqa: E402

COURSE = {"python": {"version": 1, "units": [{"id": "u1", "stage": "basics", "title": "Basics", "goal": "Start", "lessons": [
    {"id": "l1", "title": "Variables", "goal": "Name things", "minutes": 20, "done": True, "content": {"explain": "A variable names a value."}},
    {"id": "l2", "title": "Loops", "goal": "Repeat", "minutes": 25}]}]}}
PROFILE = {"data": {"person": {"name": "Asha Rao", "email": "asha@example.com", "phone": "+91 99999", "city": "Pune", "links": ["https://x.example"]}}, "raw": "Asha Rao asha@example.com"}


class McpTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.old = os.environ.get("JOBKIT_DATA_DIR")
        os.environ["JOBKIT_DATA_DIR"] = self.dir
        self.next_id = 0
        datastore.put("courses", COURSE)
        datastore.put("profile", PROFILE)
        datastore.put("learning", {"targets": ["python"], "hours_per_week": 6, "levels": {"python": 2}, "proofs": {"x": 1}})
        datastore.put("apps", {"1": {"tailored": {"job": {"title": "Data Analyst", "company": "Acme"}}}})

    def tearDown(self):
        if self.old is None:
            os.environ.pop("JOBKIT_DATA_DIR", None)
        else:
            os.environ["JOBKIT_DATA_DIR"] = self.old
        shutil.rmtree(self.dir, ignore_errors=True)

    # helpers
    def rpc(self, method, params=None, note=False):
        msg = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            msg["params"] = params
        if not note:
            self.next_id += 1
            msg["id"] = self.next_id
        out = mcp.handle_line(json.dumps(msg))
        return json.loads(out) if out else None

    def call(self, name, **args):
        answer = self.rpc("tools/call", {"name": name, "arguments": args})
        self.assertIn("result", answer, answer)
        return answer["result"]

    def ok(self, name, **args):
        result = self.call(name, **args)
        self.assertFalse(result.get("isError"), result)
        data = json.loads(result["content"][0]["text"])
        self.assertEqual(data, result.get("structuredContent", data))
        return data

    def error_text(self, name, **args):
        result = self.call(name, **args)
        self.assertTrue(result.get("isError"), result)
        return result["content"][0]["text"]

    def share(self, **kinds):
        datastore.set_access({"contact": False, "cv": True, "jobs": True, "learning": True, "notes": True, **kinds})

    # protocol
    def test_initialize_and_list(self):
        r = self.rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})["result"]
        self.assertEqual(r["protocolVersion"], "2025-06-18")
        self.assertEqual(r["serverInfo"]["name"], "jobkit")
        self.assertIn("tools", r["capabilities"])
        r2 = self.rpc("initialize", {"protocolVersion": "1999-01-01"})["result"]
        self.assertEqual(r2["protocolVersion"], mcp.PROTOCOLS[0])
        self.assertIsNone(self.rpc("notifications/initialized", note=True))
        tools = self.rpc("tools/list")["result"]["tools"]
        names = {t["name"] for t in tools}
        self.assertEqual(names, set(mcp.TOOLS))
        for t in tools:
            self.assertEqual(t["inputSchema"]["type"], "object")
            self.assertIn("readOnlyHint", t["annotations"])
            self.assertTrue(t["description"])
        self.assertEqual(self.rpc("ping")["result"], {})
        self.assertEqual(self.rpc("resources/list")["result"], {"resources": []})
        self.assertEqual(self.rpc("prompts/list")["result"], {"prompts": []})

    def test_bad_messages(self):
        self.assertEqual(json.loads(mcp.handle_line("not json"))["error"]["code"], -32700)
        self.assertEqual(json.loads(mcp.handle_line('{"id":1,"method":"ping"}'))["error"]["code"], -32600)
        self.assertEqual(json.loads(mcp.handle_line("[]"))[0]["error"]["code"], -32600)
        self.assertEqual(json.loads(mcp.handle_line("42"))["error"]["code"], -32600)
        self.assertEqual(self.rpc("nope/nothing")["error"]["code"], -32601)
        self.assertEqual(self.rpc("tools/call", {"name": "drop_tables"})["error"]["code"], -32602)
        self.assertEqual(json.loads(mcp.handle_line('{"jsonrpc":"2.0","id":3,"method":"tools/list","params":[1]}'))["error"]["code"], -32602)
        self.assertIsNone(mcp.handle_line("   "))
        batch = json.loads(mcp.handle_line(json.dumps([{"jsonrpc": "2.0", "id": 1, "method": "ping"}, {"jsonrpc": "2.0", "method": "notifications/x"}])))
        self.assertEqual(batch, [{"jsonrpc": "2.0", "id": 1, "result": {}}])
        # arguments that do not fit the tool are a tool error, not a crash
        self.assertIn("Missing: number", self.error_text("get_job"))
        self.assertIn("Unknown arguments: evil", self.error_text("list_courses", evil=1))
        self.assertIn("number", self.error_text("get_job", number="abc"))

    # jobs
    def test_jobs_add_search_status(self):
        self.assertEqual(self.ok("search_jobs")["total"], 0)
        a = self.ok("add_job", title="Data Analyst", company="Acme", url="https://acme.example/jobs/1", location="Remote", description="Python and SQL, 2+ years.")
        self.assertTrue(a["created"])
        self.assertEqual(a["job"]["number"], 1)
        self.assertEqual(a["job"]["status"], "shortlisted")
        again = self.ok("add_job", title="Data Analyst", company="Acme", url="https://acme.example/jobs/1")
        self.assertFalse(again["created"])
        b = self.ok("add_job", title="ML Engineer", company="Beta")
        self.assertEqual(b["job"]["number"], 2)
        self.assertIn("https://", self.error_text("add_job", title="X", company="Y", url="javascript:alert(1)"))
        self.assertIn("title and a company", self.error_text("add_job", title=" ", company="Y"))
        # same key as the web app and the Python CLI
        from jobkit import sources, store
        db = datastore.get("jobs")["value"]
        key = store.key_of(sources.new_job(source="manual", company="Acme", ext_id="https://acme.example/jobs/1"))
        self.assertIn(key, db["jobs"])
        self.assertEqual(db["next_number"], 3)
        self.assertIsNotNone(db["jobs"][key]["score"])

        found = self.ok("search_jobs", query="sql remote")
        self.assertEqual([j["number"] for j in found["jobs"]], [1])
        self.assertEqual(self.ok("search_jobs", limit=1)["total"], 2)
        self.assertEqual(len(self.ok("search_jobs", limit=1)["jobs"]), 1)
        self.assertIn("Unknown status", self.error_text("search_jobs", status="maybe"))

        job = self.ok("get_job", number=1)
        self.assertEqual(job["company"], "Acme")
        self.assertIn("Python", job["description"])
        self.assertIn("no job number 99", self.error_text("get_job", number=99))

        s = self.ok("set_job_status", number=1, status="applied", note="sent")
        self.assertTrue(s["changed"])
        self.assertFalse(self.ok("set_job_status", number=1, status="applied")["changed"])
        rec = datastore.get("jobs")["value"]["jobs"][key]
        self.assertEqual(rec["history"][-1]["to"], "applied")
        self.assertTrue(rec["applied_on"])
        self.assertIn("Unknown status", self.error_text("set_job_status", number=1, status="won"))
        # hidden jobs are left out unless asked for
        self.ok("set_job_status", number=2, status="hidden")
        self.assertEqual(self.ok("search_jobs")["total"], 1)
        self.assertEqual(self.ok("search_jobs", status="hidden")["total"], 1)
        self.assertEqual(self.ok("search_jobs", status="all")["total"], 2)

    def test_long_description_is_clipped(self):
        self.ok("add_job", title="T", company="C", description="x" * 50000)
        job = self.ok("get_job", number=1)
        self.assertLess(len(job["description"]), mcp.MAX_TEXT + 100)
        self.assertIn("more characters", job["description"])

    def test_writes_keep_history(self):
        self.ok("add_job", title="A", company="B")
        self.ok("set_job_status", number=1, status="skipped")
        hist = list((Path(self.dir) / "app" / ".history").glob("jobs.*.json"))
        self.assertGreaterEqual(len(hist), 1)

    # CV and privacy
    def test_master_cv_hides_contact_unless_shared(self):
        cv = self.ok("get_master_cv")
        person = cv["data"]["person"]
        self.assertEqual(person["email"], "[hidden]")
        self.assertEqual(person["name"], "[hidden]")
        self.assertEqual(person["city"], "Pune")
        self.assertNotIn("asha@example.com", json.dumps(cv))
        self.share(contact=True)
        self.assertEqual(self.ok("get_master_cv")["data"]["person"]["email"], "asha@example.com")

    def test_hidden_kinds_are_refused(self):
        self.share(cv=False, jobs=False, learning=False)
        self.assertIn("does not share", self.error_text("get_master_cv"))
        self.assertIn("does not share", self.error_text("search_jobs"))
        self.assertIn("does not share", self.error_text("add_job", title="A", company="B"))
        self.assertIn("does not share", self.error_text("list_courses"))
        self.assertIn("does not share", self.error_text("save_lesson", skill="python", lesson_id="l2", explain="x" * 80))
        self.assertIsNone((datastore.get("jobs") or {}).get("value"))
        self.assertNotIn("content", datastore.get("courses")["value"]["python"]["units"][0]["lessons"][1])

    def test_secrets_never_reachable(self):
        datastore.put("ai", {"gemini": {"key": "SECRET-KEY"}})
        out = "".join(json.dumps(self.call(name)) for name in ("list_courses", "get_learning_plan", "list_applications", "get_master_cv"))
        self.assertNotIn("SECRET-KEY", out)

    # learning
    def test_learning_and_courses(self):
        plan = self.ok("get_learning_plan")
        self.assertEqual(plan["learning"]["targets"], ["python"])
        self.assertNotIn("proofs", plan["learning"])
        self.assertEqual(self.ok("list_courses")["courses"], [{"skill": "python", "units": 1, "lessons": 2, "done": 1, "written": 1}])
        course = self.ok("get_course", skill="Python")
        self.assertEqual([l["id"] for l in course["units"][0]["lessons"]], ["l1", "l2"])
        self.assertIn("no course for 'rust'", self.error_text("get_course", skill="rust"))
        self.assertEqual(self.ok("get_lesson", skill="python", lesson_id="l1")["content"]["explain"], "A variable names a value.")
        self.assertIn("no lesson", self.error_text("get_lesson", skill="python", lesson_id="zz"))
        self.assertIn("at least", self.error_text("save_lesson", skill="python", lesson_id="l2", explain="short"))
        saved = self.ok("save_lesson", skill="python", lesson_id="l2", explain="A loop repeats a block of code for each item in a list. " * 3,
                        key_ideas=["for walks a list", "", "while repeats until false"], example="for x in xs: print(x)", mistakes=["off by one"], next="Functions")
        self.assertTrue(saved["saved"])
        lesson = datastore.get("courses")["value"]["python"]["units"][0]["lessons"][1]
        self.assertEqual(lesson["content"]["key_ideas"], ["for walks a list", "while repeats until false"])
        self.assertEqual(lesson["content"]["by"], "mcp")
        self.assertEqual(lesson["title"], "Loops")  # the rest of the lesson is kept

    def test_applications(self):
        self.ok("add_job", title="Data Analyst", company="Acme")
        apps = self.ok("list_applications")["applications"]
        self.assertEqual(apps[0]["number"], 1)
        self.assertEqual(apps[0]["status"], "shortlisted")
        self.assertTrue(apps[0]["has_tailored_resume"])

    def test_empty_folder(self):
        shutil.rmtree(self.dir)
        self.assertEqual(self.ok("search_jobs")["total"], 0)
        self.assertIn("no master CV", self.error_text("get_master_cv"))
        self.assertIn("no courses", self.error_text("get_course", skill="python"))

    # the real command, over stdin/stdout
    def test_stdio_command(self):
        lines = [json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}}),
                 json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
                 "{broken",
                 json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "list_courses", "arguments": {}}})]
        env = {**os.environ, "JOBKIT_DATA_DIR": self.dir, "PYTHONPATH": str(ROOT)}
        proc = subprocess.run([sys.executable, "-m", "jobkit", "mcp"], input="\n".join(lines) + "\n", capture_output=True, text=True, env=env, cwd=tempfile.gettempdir(), timeout=60)
        out = [json.loads(l) for l in proc.stdout.splitlines()]
        self.assertEqual([o.get("id") for o in out], [1, None, 2])
        self.assertEqual(out[1]["error"]["code"], -32700)
        self.assertEqual(out[2]["result"]["structuredContent"]["courses"][0]["skill"], "python")
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_serve_loop(self):
        stdin = io.StringIO('{"jsonrpc":"2.0","id":7,"method":"ping"}\n\n')
        stdout = io.StringIO()
        mcp.serve(stdin, stdout)
        self.assertEqual(json.loads(stdout.getvalue()), {"jsonrpc": "2.0", "id": 7, "result": {}})


if __name__ == "__main__":
    unittest.main()
