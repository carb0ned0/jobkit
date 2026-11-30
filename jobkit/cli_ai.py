"""Run a terminal AI tool (Claude Code, Gemini CLI or OpenAI Codex CLI) for the web app, on this computer.

Each request runs one prompt in non-interactive mode, in an empty temporary folder (so the tool cannot read
your project files), with tools and actions turned off where the tool allows it, and a time limit. The tool
uses your own sign-in (for example your Claude plan). Errors are passed back in the tool's own words.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

TIMEOUT = 300
TOOLS = {
    "claude": {"name": "Claude Code", "bin": "claude", "install": "https://docs.claude.com/en/docs/claude-code", "signin": "Run `claude` once in a terminal and sign in."},
    "gemini": {"name": "Gemini CLI", "bin": "gemini", "install": "https://github.com/google-gemini/gemini-cli", "signin": "Run `gemini` once in a terminal and sign in."},
    "codex": {"name": "Codex CLI", "bin": "codex", "install": "https://github.com/openai/codex", "signin": "Run `codex login` once in a terminal."},
}
LIMIT = re.compile(r"usage limit|rate limit|quota|too many requests|limit reached|exceeded|429|resource_exhausted", re.I)
AUTH = re.compile(r"log ?in|sign ?in|not authenticated|unauthori[sz]ed|invalid api key|api key|credentials|401|authentication|auth method", re.I)


def find(tool):
    meta = TOOLS.get(tool)
    if not meta:
        return None
    return shutil.which(meta["bin"]) or next((str(p) for p in (Path.home() / ".local/bin" / meta["bin"], Path("/opt/homebrew/bin") / meta["bin"], Path("/usr/local/bin") / meta["bin"]) if p.exists()), None)


def status():
    out = {}
    for tool, meta in TOOLS.items():
        path = find(tool)
        version = ""
        if path:
            try:
                version = subprocess.run([path, "--version"], capture_output=True, text=True, timeout=15).stdout.strip().splitlines()[0][:80]
            except Exception:  # a broken install should not stop the page
                version = "installed (version unknown)"
        out[tool] = {"name": meta["name"], "installed": bool(path), "version": version, "install": meta["install"], "signin": meta["signin"]}
    return {"tools": out}


def signin(tool):
    """Is the tool signed in? A free check that runs no prompt. Only yes/no and the kind of plan go back,
    never the account's email or ids. {"ok": True|False|None, "how": "...", "fix": "command to run"}"""
    meta = TOOLS.get(tool)
    path = find(tool) if meta else None
    if not path:
        return {"ok": False, "installed": False, "how": f"{meta['name'] if meta else tool} is not installed.", "fix": ""}
    try:
        if tool == "claude":
            r = subprocess.run([path, "auth", "status", "--json"], capture_output=True, text=True, timeout=20)
            try:
                data = json.loads(r.stdout or "{}")
            except ValueError:
                return {"ok": None, "installed": True, "how": "Could not read the sign-in state. Press Save and test.", "fix": "claude"}
            if data.get("loggedIn"):
                plan = data.get("subscriptionType") or data.get("planTier") or ""
                method = {"claude.ai": "your Claude account", "console": "a Console account"}.get(data.get("authMethod"), "an account")
                return {"ok": True, "installed": True, "how": f"Signed in with {method}{f' ({plan} plan)' if plan else ''}.", "fix": ""}
            return {"ok": False, "installed": True, "how": "Claude Code is not signed in.", "fix": "claude auth login"}
        if tool == "codex":
            r = subprocess.run([path, "login", "status"], capture_output=True, text=True, timeout=20)
            ok = r.returncode == 0 and "not" not in (r.stdout + r.stderr).lower()
            return {"ok": ok, "installed": True, "how": "Signed in." if ok else "Codex CLI is not signed in.", "fix": "" if ok else "codex login"}
        if tool == "gemini":
            home = Path.home() / ".gemini"
            if os.environ.get("GEMINI_API_KEY") or (home / "oauth_creds.json").exists() or (home / "google_accounts.json").exists():
                return {"ok": True, "installed": True, "how": "A Google sign-in or key was found.", "fix": ""}
            return {"ok": False, "installed": True, "how": "Gemini CLI has no sign-in yet.", "fix": "gemini"}
    except (OSError, subprocess.TimeoutExpired):
        pass
    return {"ok": None, "installed": True, "how": "Could not check the sign-in. Press Save and test.", "fix": meta["bin"]}


# Models each tool accepts (Claude Code also takes any full model name). Empty = type a name, or leave the default.
MODELS = {"claude": ["fable", "opus", "sonnet", "haiku"], "gemini": [], "codex": []}
EFFORT = {"off": "low", "low": "low", "medium": "medium", "high": "high"}
CODEX_EFFORT = {"off": "minimal", "low": "low", "medium": "medium", "high": "high"}


def models(tool):
    return {"tool": tool, "models": MODELS.get(tool, []), "free_text": True,
            "thinking": tool in ("claude", "codex"), "note": "Claude Code: an alias picks the newest model of that family." if tool == "claude" else "Leave empty for the tool's default model, or type a model name the tool accepts."}


def command(tool, path, model, outfile, effort=""):
    if tool == "claude":
        cmd = [path, "-p", "--output-format", "json", "--tools", "", "--no-session-persistence"]
        if effort in EFFORT:
            cmd += ["--effort", EFFORT[effort]]
    elif tool == "gemini":
        cmd = [path, "-o", "json"]
    else:
        cmd = [path, "exec", "--skip-git-repo-check", "--sandbox", "read-only", "--output-last-message", outfile]
        if effort in CODEX_EFFORT:
            cmd += ["-c", f"model_reasoning_effort={CODEX_EFFORT[effort]}"]
    if model:
        cmd += ["--model" if tool == "claude" else "-m", model]
    if tool == "codex":
        cmd.append("-")  # read the prompt from standard input
    return cmd


def parse(tool, stdout, outfile):
    """Return (text, error_message)."""
    if tool == "codex":
        text = Path(outfile).read_text(encoding="utf-8", errors="replace").strip() if Path(outfile).exists() else ""
        return (text, None) if text else ("", stdout.strip()[-600:] or "Codex returned no answer.")
    try:
        data = json.loads(stdout.strip().splitlines()[-1] if tool == "claude" else stdout)
    except (ValueError, IndexError):
        return (stdout.strip(), None) if stdout.strip() else ("", "The tool returned no answer.")
    if tool == "claude":
        if data.get("is_error") or data.get("subtype", "success") != "success":
            return "", str(data.get("result") or data.get("subtype") or "Claude Code reported an error.")
        return str(data.get("result") or ""), None
    if data.get("error"):
        err = data["error"]
        return "", err.get("message") if isinstance(err, dict) else str(err)
    return str(data.get("response") or ""), None


def usage_of(tool, stdout):
    """Tokens and (for Claude Code) the cost at API prices, from the tool's JSON answer. {} when unknown."""
    try:
        data = json.loads(stdout.strip().splitlines()[-1] if tool == "claude" else stdout)
    except (ValueError, IndexError):
        return {}, ""
    if tool == "claude":
        u = data.get("usage") or {}
        # Claude Code may use a small model for its own housekeeping: report the one that wrote the answer
        mu = data.get("modelUsage") or {}
        model = max(mu, key=lambda m: (mu[m].get("outputTokens") or 0, mu[m].get("costUSD") or 0), default="")
        inp = sum(int(u.get(k) or 0) for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))
        return {"input": inp, "output": int(u.get("output_tokens") or 0), "cost": float(data.get("total_cost_usd") or 0)}, model
    stats = ((data.get("stats") or {}).get("models") or {})
    inp = out = 0
    for m in stats.values():
        t = m.get("tokens") or {}
        inp += int(t.get("prompt") or 0)
        out += int(t.get("candidates") or 0) + int(t.get("thoughts") or 0)
    return ({"input": inp, "output": out} if inp or out else {}), next(iter(stats), "")


def kind_of(message):
    if LIMIT.search(message or ""):
        return "limited"
    if AUTH.search(message or ""):
        return "invalid"
    return "local"


def run(body):
    tool = str(body.get("tool") or "claude")
    if tool not in TOOLS:
        return {"error": f"Unknown tool '{tool}'. Choose claude, gemini or codex.", "kind": "local"}
    path = find(tool)
    if not path:
        return {"error": f"{TOOLS[tool]['name']} is not installed on this computer. Install it from {TOOLS[tool]['install']}, then sign in.", "kind": "local"}
    model = re.sub(r"[^\w.:/-]", "", str(body.get("model") or ""))[:80]
    prompt = str(body.get("prompt") or "")
    if body.get("system"):
        prompt = f"{body['system']}\n\n{prompt}"
    if body.get("json"):
        prompt += "\n\nAnswer with only the JSON object, no other text."
    if not prompt.strip():
        return {"error": "The prompt is empty.", "kind": "local"}
    with tempfile.TemporaryDirectory(prefix="jobkit-ai-") as work:
        outfile = os.path.join(work, "answer.txt")
        effort = str(body.get("effort") or "")
        cmd = command(tool, path, model, outfile, effort)
        try:
            result = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=TIMEOUT, cwd=work)
        except subprocess.TimeoutExpired:
            return {"error": f"{TOOLS[tool]['name']} took longer than {TIMEOUT // 60} minutes and was stopped.", "kind": "local"}
        except OSError as error:
            return {"error": f"{TOOLS[tool]['name']} could not start: {error}", "kind": "local"}
        text, problem = parse(tool, result.stdout, outfile)
        if not text and not result.stdout.strip() and result.stderr.strip():
            # Gemini CLI writes its JSON error to the error stream, after its start-up log lines
            clean = "\n".join(l for l in result.stderr.splitlines() if not l.startswith("[STARTUP]"))
            try:
                err = json.loads(clean[clean.index("{"):]).get("error", {})
                problem = err.get("message") if isinstance(err, dict) else str(err)
            except ValueError:
                problem = clean.strip()[-600:]
        if result.returncode != 0 and not text:
            problem = problem or (result.stderr.strip() or result.stdout.strip())[-600:] or f"exit code {result.returncode}"
        if problem and not text:
            kind = kind_of(problem)
            hint = f" {TOOLS[tool]['signin']}" if kind == "invalid" else ""
            return {"error": f"{TOOLS[tool]['name']}: {problem[:400]}{hint}", "kind": kind, "detail": problem[:1500]}
        use, real = usage_of(tool, result.stdout)
        return {"text": text, "model": f"{TOOLS[tool]['name']} ({real or model})" if (real or model) else TOOLS[tool]["name"], "usage": use}
