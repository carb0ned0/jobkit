"""One-click updates: check and install against a temporary 'GitHub' (a bare git repository) and a clone."""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from jobkit import updater
from jobkit.common import JobKitError


def git(cwd, *args):
    return subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True, check=True).stdout


@unittest.skipUnless(shutil.which("git"), "git is not installed")
class UpdaterTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.hub = self.tmp / "hub.git"
        subprocess.run(["git", "init", "--bare", "-b", "main", str(self.hub)], capture_output=True, check=True)
        self.dev = self.tmp / "dev"  # the owner's public copy
        subprocess.run(["git", "clone", "-q", str(self.hub), str(self.dev)], capture_output=True, check=True)
        for repo in (self.dev,):
            git(repo, "config", "user.email", "t@example.com"); git(repo, "config", "user.name", "T")
        self.write(self.dev, "5.2.0", "first")
        (self.dev / "requirements.txt").write_text("pyyaml\n")
        (self.dev / ".gitignore").write_text("/data/\n")
        git(self.dev, "add", "-A"); git(self.dev, "commit", "-qm", "v5.2.0"); git(self.dev, "push", "-q", "origin", "main")
        self.user = self.tmp / "user"  # someone who cloned it
        subprocess.run(["git", "clone", "-q", str(self.hub), str(self.user)], capture_output=True, check=True)
        git(self.user, "config", "user.email", "u@example.com"); git(self.user, "config", "user.name", "U")
        updater._cache["result"] = None

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def write(self, repo, version, note):
        (repo / "web").mkdir(exist_ok=True)
        (repo / "web" / "version.json").write_text(json.dumps({"version": version, "date": "2026-12-01", "notes": [note]}))

    def release(self, version, note, requirements=None):
        self.write(self.dev, version, note)
        if requirements:
            (self.dev / "requirements.txt").write_text(requirements)
        git(self.dev, "commit", "-qam", f"v{version}"); git(self.dev, "push", "-q", "origin", "main")

    def test_up_to_date(self):
        info = updater.check(force=True, root=self.user)
        self.assertTrue(info["git"]); self.assertFalse(info["available"]); self.assertEqual(info["current"], "5.2.0")
        self.assertEqual(updater.apply(root=self.user)["updated"], False)

    def test_update_found_and_installed_and_data_kept(self):
        (self.user / "data").mkdir(); (self.user / "data" / "mine.json").write_text("{}")  # private data, ignored by git
        self.release("5.3.0", "Better activity panel", requirements="pyyaml\nrequests\n")
        info = updater.check(force=True, root=self.user)
        self.assertTrue(info["available"]); self.assertEqual(info["latest"], "5.3.0"); self.assertEqual(info["notes"], ["Better activity panel"]); self.assertEqual(info["blocked"], "")
        out = updater.apply(root=self.user)
        self.assertTrue(out["updated"]); self.assertEqual(out["version"], "5.3.0"); self.assertTrue(out["requirements_changed"])
        self.assertEqual(updater.local_version(self.user)["version"], "5.3.0")
        self.assertTrue((self.user / "data" / "mine.json").exists())

    def test_local_changes_block_the_update(self):
        self.release("5.3.0", "x")
        (self.user / "requirements.txt").write_text("changed by hand\n")
        info = updater.check(force=True, root=self.user)
        self.assertTrue(info["available"]); self.assertIn("requirements.txt", info["blocked"])
        with self.assertRaises(JobKitError):
            updater.apply(root=self.user)
        self.assertEqual((self.user / "requirements.txt").read_text(), "changed by hand\n")  # nothing overwritten

    def test_own_commits_block_the_update(self):
        self.release("5.3.0", "x")
        (self.user / "extra.txt").write_text("mine"); git(self.user, "add", "extra.txt"); git(self.user, "commit", "-qm", "mine")
        info = updater.check(force=True, root=self.user)
        self.assertIn("git pull", info["blocked"])

    def test_not_a_clone(self):
        plain = self.tmp / "zip"; (plain / "web").mkdir(parents=True)
        info = updater.check(force=True, root=plain)
        self.assertFalse(info["git"]); self.assertIn("git clone", info["how"])
        with self.assertRaises(JobKitError):
            updater.apply(root=plain)

    def test_check_is_cached_unless_forced(self):
        first = updater.check(force=True, root=self.user)
        self.release("5.3.0", "x")
        self.assertFalse(updater.check(root=self.user)["available"])  # cached answer
        self.assertTrue(updater.check(force=True, root=self.user)["available"])
        self.assertFalse(first.get("cached"))

    def test_restart_command_keeps_settings(self):
        cmd = updater.restart_command(["serve", "--share"], port=8770)
        self.assertEqual(cmd[1:4], ["-m", "jobkit", "serve"])
        self.assertIn("--share", cmd); self.assertIn("--no-open", cmd)
        self.assertEqual(cmd[cmd.index("--port") + 1], "8770")
        cmd = updater.restart_command(["serve", "--port", "8765", "--no-open"], port=8766)
        self.assertEqual(cmd.count("--no-open"), 1); self.assertEqual(cmd[cmd.index("--port") + 1], "8766")


if __name__ == "__main__":
    unittest.main()
