"""Tests for JobKit. They use a temporary data folder and never touch the network.

Run from the project folder:  python3 -m unittest discover -s tests -v
"""
from __future__ import annotations

import json
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jobkit import api, filters, learn, market, resume, sources, store, tailor  # noqa: E402
from jobkit.common import EXAMPLES, JobKitError, P, load_yaml  # noqa: E402

POSTING = """About us
We build voice agents for banks.

What you'll do
- Build LLM-powered agents with Python and RAG pipelines

Requirements
- 1-2 years of experience in backend engineering
- Strong in Python and SQL
- Experience with Docker

Nice to have
- Kubernetes experience
- Familiarity with PyTorch

Benefits
- Health insurance
"""


class DataFolder(unittest.TestCase):
    """Each test gets a fresh data folder with the example files."""

    def setUp(self):
        self.old_root = P.root
        self.temp = Path(tempfile.mkdtemp(prefix="jobkit-test-"))
        P.set(self.temp)
        shutil.copy(EXAMPLES / "master_cv.example.yaml", P.master_cv)
        shutil.copy(EXAMPLES / "job_preferences.example.yaml", P.preferences)

    def tearDown(self):
        P.set(self.old_root)
        shutil.rmtree(self.temp, ignore_errors=True)

    def job(self, **fields):
        base = sources.new_job(source="manual", company="Acme AI", ext_id="1", title="AI Engineer", location="Bengaluru, India",
                               url="https://example.com/job", description=POSTING)
        base.update(fields)
        return base


def setUpModule():
    # tests use the fixed currency table, never today's live rate saved on this computer
    from jobkit import fx

    global _real_cached
    _real_cached = fx.cached
    fx.cached = lambda: None


def tearDownModule():
    from jobkit import fx

    fx.cached = _real_cached


class FxTests(unittest.TestCase):
    def test_live_rates_are_used_and_fixed_ones_are_the_fallback(self):
        from jobkit import fx

        live = {"rates": {"INR": 93.0, "EUR": 0.8, "USD": 1.0}, "source": "test", "date": "2026-11-27", "at": 0}
        fx.cached = lambda: live
        try:
            self.assertEqual(fx.usd_to_inr({"pay": {"usd_to_inr": 90}}), 93.0)
            self.assertEqual(fx.usd_to_inr({"pay": {"usd_to_inr": 90, "fx_manual": True}}), 90.0, "your own rate wins")
            self.assertEqual(filters.to_lpa(100000, "EUR", "year", 93.0), round(100000 / 0.8 * 93 / 100000, 1))
            self.assertEqual(filters.to_lpa(100000, "AED", "year", 93.0), round(100000 * 0.27 * 93 / 100000, 1), "missing from live: fixed value")
        finally:
            fx.cached = lambda: None
        self.assertEqual(fx.usd_to_inr({"pay": {"usd_to_inr": 90}}), 90.0, "no live rate: your saved number")

    def test_refresh_falls_back_to_the_second_source_and_never_raises(self):
        from jobkit import fx

        def fetcher(url, **_):
            if "frankfurter" in url:
                raise OSError("offline")
            return {"result": "success", "rates": {"INR": 92.5, "EUR": 0.86}, "time_last_update_unix": 1764201600}
        tmp = Path(tempfile.mkdtemp())
        real_path = fx._path
        fx._path, fx.cached = (lambda: tmp / "fx.json"), _real_cached  # the real reader, on a temporary file
        try:
            got = fx.refresh(force=True, fetcher=fetcher)
            self.assertEqual(got["source"], "open.er-api.com")
            self.assertEqual(json.loads((tmp / "fx.json").read_text())["rates"]["INR"], 92.5)
            self.assertIsNotNone(fx.refresh(force=True, fetcher=lambda *a, **k: (_ for _ in ()).throw(OSError("down"))), "keeps the saved rates")
        finally:
            fx._path, fx.cached = real_path, (lambda: None)
            shutil.rmtree(tmp, ignore_errors=True)


class FilterTests(unittest.TestCase):
    def test_years(self):
        self.assertEqual(filters.required_years("We need 3+ years of experience with Python")[0], 3)
        self.assertEqual(filters.required_years("1-2 years of professional experience")[:2], (1, 2))
        self.assertIsNone(filters.required_years("Our founders have 20 years combined")[0])
        self.assertEqual(filters.required_years("Freshers welcome")[0], 0)

    def test_pay(self):
        prefs = {"pay": {"usd_to_inr": 90}}
        low, high, _ = filters.read_pay({"description": "CTC: ₹12-18 LPA"}, prefs)
        self.assertEqual((low, high), (12, 18))
        low, _, _ = filters.read_pay({"pay": {"min": 100000, "max": 120000, "currency": "USD", "period": "year"}}, prefs)
        self.assertEqual(low, 90.0)

    def test_place(self):
        self.assertEqual(filters.read_place({"location": "Bengaluru, Karnataka"})[0], "india")
        self.assertEqual(filters.read_place({"location": "Remote", "regions": ["USA", "Canada"]})[0], "remote_limited")
        self.assertEqual(filters.read_place({"location": "Remote", "regions": ["Worldwide"]})[0], "remote")


class MarketTests(unittest.TestCase):
    def test_classify(self):
        self.assertEqual(market.classify("Robotics Software Engineer - I"), "robotics-software")
        self.assertEqual(market.classify("Platform Engineer - AI Infrastructure"), "mlops-platform")
        self.assertEqual(market.classify("AI Engineer"), "ai-engineer")
        self.assertEqual(market.classify("Account Executive"), "sales")

    def test_sections(self):
        kinds, aliases = market.posting_skills(POSTING)
        self.assertEqual(kinds["python"], "req")
        self.assertEqual(kinds["docker"], "req")
        self.assertEqual(kinds["deep-learning"], "pref")  # PyTorch under "Nice to have"
        self.assertIn("rag", kinds)

    def test_catalog_is_consistent(self):
        ids = {s["id"] for s in market.catalog_skills()}
        for role in market.roles():
            for skill in role["required"] + role["preferred"]:
                self.assertIn(skill, ids, f"{role['id']} names unknown skill {skill}")
        for skill in market.catalog_skills():
            self.assertTrue(set(skill.get("needs") or []) <= ids)
            for stage in skill["levels"]:
                for r in stage.get("resources") or []:
                    self.assertTrue(r["url"].startswith(("https://", "http://")))
                    self.assertIn(r["trust"], {"official", "university", "expert", "platform", "community"})


class ResumeTests(DataFolder):
    def plan(self, text=None):
        bullet = {"id": "intern-api"} if text is None else {"id": "intern-api", "text": text}
        return {"job": {"keywords": ["Python"]}, "summary": "", "experience": [{"id": "intern", "bullets": [bullet]}],
                "projects": ["doc-qa"], "skills": [{"group": "Languages", "items": ["Python"]}], "certifications": [], "publications": []}

    def test_clean_plan_passes(self):
        self.assertTrue(resume.check_report(self.plan())["ok"])

    def test_new_number_is_refused(self):
        report = resume.check_report(self.plan("Built a reporting API with 95 automated tests."))
        self.assertFalse(report["ok"])
        self.assertTrue(any("95" in p for p in report["problems"]))

    def test_new_tool_is_refused(self):
        report = resume.check_report(self.plan("Built a reporting API in Kubernetes with 60 automated tests."))
        self.assertTrue(any("Kubernetes" in p for p in report["problems"]))

    def test_blocked_lines_are_refused(self):
        plan = self.plan()
        plan["experience"][0]["bullets"].append("intern-users")
        self.assertTrue(any("waiting for facts" in p for p in resume.check_report(plan)["problems"]))

    def test_unknown_skill_is_refused(self):
        plan = self.plan()
        plan["skills"][0]["items"].append("Rust")
        self.assertFalse(resume.check_report(plan)["ok"])


class TailorAndLearnTests(DataFolder):
    def test_draft_passes_the_fact_check(self):
        record = {**self.job(), "number": 1}
        drafted = tailor.draft(record)
        self.assertTrue(resume.check_report(drafted)["ok"], resume.check_report(drafted)["problems"])
        self.assertIn("intern-api", drafted["experience"][0]["bullets"])
        self.assertNotIn("intern-users", drafted["experience"][0]["bullets"])  # needs-input lines stay out

    def test_fit(self):
        fit = tailor.fit({**self.job(), "number": 1})
        self.assertEqual(fit["basis"], "requirements section")
        self.assertTrue(any(r["id"] == "python" and r["have"] for r in fit["required"]))

    def test_plan_and_levels(self):
        levels = learn.cv_levels()
        self.assertEqual(levels.get("python"), 3)  # "used" in the example master CV
        plan = learn.plan()
        self.assertTrue(plan["steps"])
        first = plan["steps"][0]
        self.assertIn(first["need"], ("required", "preferred", "foundation"))
        learn.set_proof("python", 3, True)
        self.assertEqual(learn.my_levels()["python"], 4)

    def test_custom_resource_and_hide(self):
        learn.add_resource("python", 1, "https://example.org/learn-python", title="Example", kind="course", cost="free")
        page = learn.skill_page("python")
        self.assertTrue(any(r["url"] == "https://example.org/learn-python" for st in page["stages"] for r in st["resources"]))
        with self.assertRaises(JobKitError):
            learn.add_resource("python", 1, "javascript:alert(1)")


class TerminalAITests(unittest.TestCase):
    """The web app's "AI tool on this computer": fake claude and gemini programs stand in for the real ones."""

    def setUp(self):
        import os
        from jobkit import cli_ai

        self.cli = cli_ai
        self.bin = Path(tempfile.mkdtemp(prefix="jobkit-bin-"))
        self.old_path, self.old_timeout = os.environ.get("PATH", ""), cli_ai.TIMEOUT
        os.environ["PATH"] = f"{self.bin}{os.pathsep}{self.old_path}"

    def tearDown(self):
        import os

        os.environ["PATH"] = self.old_path
        self.cli.TIMEOUT = self.old_timeout
        shutil.rmtree(self.bin, ignore_errors=True)

    def fake(self, name, script):
        path = self.bin / name
        path.write_text("#!/bin/sh\n" + script)
        path.chmod(0o755)

    def test_claude_answer_and_cwd_is_empty(self):
        self.fake("claude", 'cat > /dev/null; if [ -n "$(ls -A)" ]; then echo \'{"is_error":true,"result":"folder not empty"}\'; else echo \'{"type":"result","subtype":"success","is_error":false,"result":"ready"}\'; fi')
        self.assertEqual(self.cli.run({"tool": "claude", "prompt": "hi"})["text"], "ready")

    def test_effort_flag_model_and_usage(self):
        # the fake tool echoes its arguments into the answer, and reports usage like Claude Code does
        self.fake("claude", 'cat > /dev/null; printf \'{"type":"result","subtype":"success","is_error":false,"result":"%s","usage":{"input_tokens":5,"cache_read_input_tokens":100,"output_tokens":7},"total_cost_usd":0.002,"modelUsage":{"claude-haiku-5-5":{}}}\' "$*"')
        r = self.cli.run({"tool": "claude", "prompt": "hi", "model": "haiku", "effort": "off"})
        self.assertIn("--effort low", r["text"])
        self.assertIn("--model haiku", r["text"])
        self.assertEqual(r["usage"], {"input": 105, "output": 7, "cost": 0.002})
        self.assertEqual(r["model"], "Claude Code (claude-haiku-5-5)")
        self.assertIn("haiku", self.cli.models("claude")["models"])

    def test_usage_limit_and_sign_in_are_reported_in_the_tools_words(self):
        self.fake("claude", 'cat > /dev/null; echo \'{"type":"result","subtype":"success","is_error":true,"result":"Claude AI usage limit reached|1764000000"}\'')
        r = self.cli.run({"tool": "claude", "prompt": "hi"})
        self.assertEqual(r["kind"], "limited")
        self.assertIn("usage limit reached", r["error"])
        self.fake("gemini", 'cat > /dev/null; echo "[STARTUP] x" >&2; echo \'{"error":{"type":"Error","message":"Please set an Auth method","code":41}}\' >&2; exit 41')
        r = self.cli.run({"tool": "gemini", "prompt": "hi"})
        self.assertEqual(r["kind"], "invalid")
        self.assertIn("Please set an Auth method", r["error"])

    def test_timeout_and_unknown_tool(self):
        self.fake("claude", "sleep 5")
        self.cli.TIMEOUT = 1
        self.assertIn("longer than", self.cli.run({"tool": "claude", "prompt": "hi"})["error"])
        self.assertIn("Unknown tool", self.cli.run({"tool": "bash", "prompt": "hi"})["error"])

    def test_status_lists_every_tool(self):
        self.fake("gemini", 'echo "0.99.0"')
        st = self.cli.status()["tools"]
        self.assertEqual(set(st), {"claude", "gemini", "codex"})
        self.assertTrue(st["gemini"]["installed"])


class StoreTests(DataFolder):
    def test_merge_and_status(self):
        db = store.load()
        job = self.job(source="greenhouse")
        verdict = filters.judge(job, load_yaml(P.preferences), force=True)
        new = store.merge(db, [(job, verdict)], {}, set())
        self.assertEqual(len(new), 1)
        record = store.find(db, 1)
        store.set_status(record, "applied")
        self.assertEqual(record["applied_on"][:4], str(__import__("datetime").date.today().year))
        self.assertEqual(store.merge(db, [(job, verdict)], {}, set()), [])  # the same job is not added twice


class ServerTests(DataFolder):
    def setUp(self):
        super().setUp()
        from jobkit import server

        self.server, self.app = server.make_server("127.0.0.1", 0)
        self.port = self.app.port
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def request(self, path, method="GET", body=None, token=True, headers=None):
        all_headers = {"Host": f"127.0.0.1:{self.port}"}
        if token:
            all_headers["X-JobKit-Token"] = self.app.token
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            all_headers["Content-Type"] = "application/json"
        all_headers.update(headers or {})
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, method=method, headers=all_headers)
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                return response.status, response.read(), dict(response.headers)
        except urllib.error.HTTPError as error:
            return error.code, error.read(), dict(error.headers)

    def test_root_goes_to_the_app_and_hello_is_public_but_empty(self):
        import http.client

        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.request("GET", "/", headers={"Host": f"127.0.0.1:{self.port}"})
        reply = conn.getresponse()
        self.assertEqual(reply.status, 303)
        self.assertEqual(reply.getheader("Location"), "/web/")
        conn.close()
        status, body, headers = self.request("/api/hello", token=False, headers={"Origin": "https://someone.github.io", "Host": f"127.0.0.1:{self.port}"})
        self.assertEqual(status, 200)
        data = json.loads(body)
        self.assertEqual(data["app"], "jobkit")
        self.assertEqual(set(data), {"app", "version", "web", "port", "started"}, "no personal data in the public check")
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")
        status, _, headers = self.request("/api/overview", token=False, headers={"Origin": "https://someone.github.io"})
        self.assertEqual(status, 403, "every other route still refuses other websites")

    def test_handoff_works_once_and_needs_the_token_to_collect(self):
        backup = {"app": "jobkit", "version": 1, "data": {"jobs": {"a": 1}}}
        status, body, headers = self.request("/api/handoff", "POST", backup, token=False, headers={"Origin": "https://someone.github.io", "Content-Type": "text/plain"})
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")
        code = json.loads(body)["code"]
        status, _, _ = self.request("/api/handoff", "POST", {"app": "other"}, token=False)
        self.assertEqual(status, 400, "only a JobKit backup is kept")
        status, _, _ = self.request(f"/api/handoff/{code}", token=False)
        self.assertEqual(status, 403, "collecting needs this page's token")
        status, body, _ = self.request(f"/api/handoff/{code}")
        self.assertEqual(status, 200)
        data = json.loads(body)
        self.assertEqual(data["origin"], "https://someone.github.io")
        self.assertEqual(data["backup"]["data"], {"jobs": {"a": 1}})
        status, _, _ = self.request(f"/api/handoff/{code}")
        self.assertEqual(status, 404, "each handoff works once")

    def test_next_port_is_tried_when_busy(self):
        from jobkit import server

        other, other_app = server.make_server("127.0.0.1", 0)
        try:
            with self.assertRaises(JobKitError):
                server.make_server("127.0.0.1", other_app.port)
        finally:
            other.server_close()

    def test_page_carries_token_and_security_headers(self):
        status, body, headers = self.request("/classic/", token=False)
        self.assertEqual(status, 200)
        self.assertIn(self.app.token.encode(), body)
        self.assertIn("default-src 'self'", headers.get("Content-Security-Policy", ""))

    def test_api_needs_token(self):
        self.assertEqual(self.request("/api/overview", token=False)[0], 403)
        self.assertEqual(self.request("/api/overview")[0], 200)

    def test_wrong_host_and_other_sites_are_refused(self):
        self.assertEqual(self.request("/api/overview", headers={"Host": "evil.example:80"})[0], 421)
        self.assertEqual(self.request("/api/overview", headers={"Origin": "https://evil.example"})[0], 403)

    def test_files_cannot_escape(self):
        for path in ("/static/../api.py", "/static/..%2Fapi.py", "/files/master_cv.yaml", "/files/../../etc/passwd"):
            status = self.request(path, headers={"Cookie": f"jobkit_t={self.app.token}"})[0]
            self.assertIn(status, (403, 404), path)

    def test_browser_version_is_served_without_personal_files(self):
        status, body, headers = self.request("/web/", token=False)
        self.assertEqual(status, 200)
        self.assertIn(self.app.token.encode(), body)  # the page can use this computer's AI tools
        self.assertEqual(self.request("/api/ai/cli/status", token=False)[0], 403)
        self.assertEqual(self.request("/api/ai/cli/status")[0], 200)
        self.assertIn(b"js/app.js", body)
        self.assertIn("cdn.jsdelivr.net", headers.get("Content-Security-Policy", ""))
        self.assertEqual(self.request("/web/js/core/filters.js", token=False)[0], 200)
        for path in ("/web/../master_cv.yaml", "/web/..%2Fmaster_cv.yaml", "/web/../jobkit/api.py"):
            self.assertEqual(self.request(path, token=False)[0], 404, path)

    def test_settings_are_checked_before_saving(self):
        status, body, _ = self.request("/api/settings", "PUT", {"raw": "pay: [not: valid"})
        self.assertEqual(status, 400)
        status, _, _ = self.request("/api/settings", "PUT", {"data": {"titles": {"role_words": []}}})
        self.assertEqual(status, 400)
        self.assertIn(b"EXAMPLE", P.preferences.read_bytes())  # the file was not changed

    def test_profile_round_trip_keeps_a_version(self):
        status, body, _ = self.request("/api/profile")
        data = json.loads(body)["data"]
        data["person"]["city"] = "Mumbai, India"
        self.assertEqual(self.request("/api/profile", "PUT", {"data": data})[0], 200)
        self.assertEqual(load_yaml(P.master_cv)["person"]["city"], "Mumbai, India")
        status, body, _ = self.request("/api/profile")
        self.assertTrue(json.loads(body)["versions"])

    def test_learning_pages_answer(self):
        for path in ("/api/learn/market", "/api/learn/skills", "/api/learn/skills/python", "/api/learn/plan",
                     "/api/learn/library", "/api/learn/roles/ai-engineer"):
            self.assertEqual(self.request(path)[0], 200, path)
        self.assertEqual(self.request("/api/learn/skills/not-a-skill")[0], 400)


class RouteTests(unittest.TestCase):
    def test_no_duplicate_routes(self):
        self.assertGreater(api.check_routes(), 30)


class EveryJobTests(unittest.TestCase):
    """v4: job families outside engineering, the search scope, and the safety rules of the local helpers."""

    def test_families(self):
        for title, role in {"Customer Success Manager": "customer-support", "Staff Nurse": "healthcare", "Senior Accountant": "finance", "Software Engineer": "software-engineer"}.items():
            self.assertEqual(market.classify(title), role, title)

    def test_scope(self):
        prefs = load_yaml(EXAMPLES / "job_preferences.example.yaml")
        prefs["titles"]["avoid"], prefs["never"] = [], []
        job = sources.new_job(source="greenhouse", company="City Hospital", ext_id="9", title="Staff Nurse", location="Pune, India", description="Care for patients. 1 year of experience.")
        self.assertFalse(filters.judge(job, prefs)["keep"])
        prefs["titles"]["scope"], prefs["titles"]["focus_words"] = "chosen", ["nurse"]
        self.assertTrue(filters.judge(job, prefs)["keep"])
        prefs["titles"]["scope"], prefs["titles"]["focus_words"] = "everything", []
        verdict = filters.judge(job, prefs)
        self.assertTrue(verdict["keep"], verdict.get("reason"))

    def test_proxy_and_page_reader_refuse_unsafe_addresses(self):
        from jobkit import netproxy

        self.assertIn("error", netproxy.proxy({"url": "https://example.com/x"}))
        self.assertIn("error", netproxy.proxy({"url": "http://api.adzuna.com/v1"}))  # https only
        for url in ("http://127.0.0.1:8765/api/profile", "http://localhost/", "http://192.168.1.1/", "file:///etc/passwd", "ftp://example.com/"):
            out = netproxy.fetch_text({"url": url})
            self.assertIn("error", out, url)
            self.assertNotIn("text", out, url)


class DataStoreTests(DataFolder):
    """v5: the data folder, its history, secrets, the inbox, AI access and pairing."""

    def test_atomic_writes_history_and_secrets(self):
        from jobkit import datastore

        for i in range(25):
            datastore.put("learning", {"n": i}, at=1000 + i)
        self.assertEqual(datastore.get("learning"), {"at": 1024, "value": {"n": 24}})
        history = list((datastore.root() / "app" / ".history").glob("learning.*.json"))
        self.assertEqual(len(history), datastore.HISTORY)
        datastore.put("ai", {"conns": {"gemini": {"key": "secret"}}})
        self.assertFalse((datastore.root() / "app" / "ai.json").exists(), "keys never go into app/")
        self.assertEqual(oct((datastore.root() / "secrets.json").stat().st_mode & 0o777), "0o600")
        self.assertNotIn("ai", datastore.all_values())
        with self.assertRaises(JobKitError):
            datastore.put("../evil", {})

    def test_inbox_export_and_ai_access(self):
        from jobkit import datastore

        datastore.folders()
        (datastore.root() / "inbox" / "backup.json").write_text('{"app": "jobkit"}')
        self.assertEqual([f["name"] for f in datastore.inbox()], ["backup.json"])
        self.assertIn("jobkit", datastore.read_inbox("backup.json")["text"])
        with self.assertRaises(JobKitError):
            datastore.read_inbox("../secrets.json")
        out = datastore.export({"data": {}}, "my backup")
        self.assertTrue(out["name"].endswith(".json"))
        datastore.set_access({"contact": False, "cv": False, "jobs": True})
        self.assertFalse(datastore.readable("profile"))
        self.assertTrue(datastore.readable("jobs"))
        self.assertFalse(datastore.readable("ai"))
        hidden = datastore.strip_contact({"data": {"person": {"name": "Asha Rao", "email": "a@b.c"}}, "raw": "name: Asha Rao"})
        self.assertEqual(hidden["data"]["person"]["name"], "[hidden]")
        self.assertNotIn("Asha", json.dumps(hidden))

    def test_pairing_codes_expire_work_once_and_can_be_revoked(self):
        from jobkit import devices

        code = devices.new_code(now=1000)["code"]
        with self.assertRaises(ValueError):
            devices.pair(code, now=1000 + 11 * 60)  # expired
        code = devices.new_code()["code"]
        device_id, key = devices.pair(code, "Phone")
        self.assertEqual(devices.check(key), device_id)
        self.assertNotIn(key, devices.dumps_for_tests(), "only a hash of the key is stored")
        with self.assertRaises(ValueError):
            devices.pair(code)  # one use only
        self.assertTrue(devices.remove(device_id))
        self.assertIsNone(devices.check(key))


class WithdrawnTests(unittest.TestCase):
    def test_withdrawn_status_and_cli(self):
        record = {"status": "interview", "history": []}
        store.set_status(record, "withdrawn", "took another job")
        self.assertEqual(record["status"], "withdrawn")
        self.assertEqual(record["history"][-1]["note"], "took another job")
        self.assertIn("withdrawn", store.STATUSES)


class ShareModeTests(DataFolder):
    def setUp(self):
        super().setUp()
        from jobkit import server

        self.server, self.app = server.make_server("127.0.0.1", 0, share=True)
        self.port = self.app.port
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def get(self, path, host=None, cookie=None, method="GET", body=None):
        headers = {"Host": host or f"127.0.0.1:{self.port}", "X-JobKit-Token": self.app.token}
        if cookie:
            headers["Cookie"] = cookie
        data = None
        if body is not None:
            data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, method=method, headers=headers)
        opener = urllib.request.build_opener(type("NoRedirect", (urllib.request.HTTPRedirectHandler,), {"redirect_request": lambda *a, **k: None}))
        try:
            with opener.open(request, timeout=20) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as error:
            return error.code, error.read()

    def test_this_computer_works_and_a_borrowed_address_must_pair(self):
        self.assertEqual(self.get("/api/store")[0], 200)
        status, _ = self.get("/api/store", host="evil.example:8765")  # DNS rebinding to this computer
        self.assertEqual(status, 401)
        self.assertEqual(self.get("/web/", host="evil.example:8765")[0], 303)  # sent to /pair

    def test_pairing_lets_a_device_in_and_codes_only_come_from_this_computer(self):
        from jobkit import devices

        status, body = self.get("/api/devices/code", method="POST", body={})
        self.assertEqual(status, 200)
        code = json.loads(body)["code"]
        _, key = devices.pair(code, "Phone")
        self.assertEqual(self.get("/api/store", host="192.168.1.20:8765", cookie=f"jobkit_d={key}")[0], 200)
        status, _ = self.get("/api/devices/code", host="192.168.1.20:8765", cookie=f"jobkit_d={key}", method="POST", body={})
        self.assertEqual(status, 403, "a paired phone cannot make new codes")


if __name__ == "__main__":
    unittest.main()
