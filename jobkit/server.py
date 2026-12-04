"""The web app's server. Start it with:  python3 -m jobkit serve

Safety. Any website you visit can try to send requests to a server on your own computer, so:
  - The app listens only on this computer (127.0.0.1) unless you choose otherwise.
  - Every API request must carry a secret token that only the app's own page knows. Other
    websites cannot read the page, so they cannot learn the token.
  - Requests whose Host header is not this computer are refused (stops "DNS rebinding").
  - Requests that say they come from another website (Origin header) are refused.
  - To open the app to other computers you must set a password (JOBKIT_PASSWORD), and you should
    put it behind HTTPS. Files are only served from your applications folder.
  - Or use  serve --share : other devices on your network pair once with a 6-digit code shown on this
    computer (see devices.py). Requests from this computer must still be addressed to it by name.
"""
from __future__ import annotations

import errno
import hmac
import http.server
import json
import secrets
import threading
import time
import traceback
import urllib.parse
import webbrowser
from http.cookies import SimpleCookie

from . import api
from .common import P, WEB, JobKitError
from .tasks import Scheduler, Tasks

MAX_BODY = 3_000_000
MAX_STORE_BODY = 40_000_000  # the data folder: job postings and courses can be large
HANDOFF_SECONDS = 600  # a data handoff from another JobKit page waits 10 minutes, then is dropped
LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1")
CSP = ("default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-src 'self'; "
       "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
# The browser version (web/) talks to AI services and job boards itself, so its policy allows those.
WEB_APP = WEB.parent.parent / "web"
WEB_APP_CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
               "frame-src 'self' blob: about:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; object-src 'none'; "
               "base-uri 'self'; form-action 'none'; frame-ancestors 'none'")
WEB_TYPES = {".html": "text/html; charset=utf-8", ".json": "application/json; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
             ".yaml": "text/plain; charset=utf-8"}
TYPES = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
         ".jpg": "image/jpeg", ".webmanifest": "application/manifest+json", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8"}

LOGIN_PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>JobKit sign in</title><link rel="stylesheet" href="/static/app.css"></head><body class="login-page"><main class="login-box">
<h1>JobKit</h1><p>This app is protected. Enter the password set by its owner.</p>
<form method="post" action="/login"><label>Password <input type="password" name="password" autocomplete="current-password" required autofocus></label>
<button class="primary" type="submit">Sign in</button></form>__MESSAGE__</main></body></html>"""


PAIR_PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pair with JobKit</title><link rel="icon" href="/web/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/web/app.css"></head><body><main class="welcome" style="max-width:460px;padding-top:12vh">
<div class="card"><img src="/web/favicon.svg" alt="" width="44" height="44"><h1>Pair this device</h1><p class="muted">On the computer running JobKit, open <strong>Your data → Devices</strong> and press <strong>Make a pairing code</strong>. Type the 6 digits here.</p>
<form method="post" action="/pair"><label for="code">Pairing code</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" required autofocus>
<label for="name">Name for this device (optional)</label><input id="name" name="name" placeholder="My phone">
<p class="mt"><button class="primary" type="submit">Pair</button></p></form>__MESSAGE__</div></main></body></html>"""


class App:
    def __init__(self, host="127.0.0.1", port=8765, password=None, share=False):
        self.host, self.port, self.password, self.share = host, port, password, share
        self.local = host in LOCAL_HOSTS and not share
        self.token = secrets.token_urlsafe(32)
        self.started = secrets.token_hex(4)  # changes on every start (the app waits for it after an update)
        self.sessions = {}
        self.failures = {}
        self.tasks = Tasks()
        self.handoffs = {}  # one-time data handoffs from another JobKit page: code -> {at, origin, body}
        self.scheduler = Scheduler(self.start_search)

    def start_search(self, deep=False):
        from . import search

        return self.tasks.start("search", "Deep search" if deep else "Job search", lambda log: search.run(deep=deep, log=log))

    def allowed_hosts(self):
        port = self.port
        return {f"127.0.0.1:{port}", f"localhost:{port}", f"[::1]:{port}"}


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "JobKit"
    sys_version = ""
    app: App = None

    def log_message(self, fmt, *args):
        pass  # quiet; real errors are printed with a traceback

    def do_OPTIONS(self):
        # only the public "is JobKit here?" check may be asked from another page (and from a website to this computer)
        path = urllib.parse.urlsplit(self.path).path
        if path in ("/api/hello", "/api/handoff"):
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET" if path == "/api/hello" else "POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(405)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self.handle_request("GET")

    def do_POST(self):
        self.handle_request("POST")

    def do_PUT(self):
        self.handle_request("PUT")

    def do_DELETE(self):
        self.handle_request("DELETE")

    # ------------------------------------------------------------ dispatch

    def handle_request(self, method):
        try:
            url = urllib.parse.urlsplit(self.path)
            path = urllib.parse.unquote(url.path)
            if self.app.local and self.headers.get("Host", "") not in self.app.allowed_hosts():
                return self.send_text(421, "This server only answers requests addressed to it on this computer.")
            if path == "/api/hello" and method == "GET":
                return self.hello()  # public and empty: lets the app find JobKit on this computer
            if path == "/api/handoff" and method == "POST":
                return self.handoff_in()  # another JobKit page on this computer hands over a backup (no keys)
            origin = self.headers.get("Origin")
            if origin and origin != "null" and urllib.parse.urlsplit(origin).netloc != self.headers.get("Host"):
                return self.send_json(403, {"error": "Requests from other websites are refused."})
            if path == "/login":
                return self.login(method)
            if self.app.share:
                if path == "/pair":
                    return self.pair(method)
                if not self.trusted_local() and not self.device_ok():
                    if path.startswith("/api/"):
                        return self.send_json(401, {"error": "This device is not paired. Open /pair and type a code from the computer running JobKit."})
                    if path in ("/web/app.css", "/web/favicon.svg"):
                        return self.serve_web_app(path[len("/web/"):])
                    return self.redirect("/pair")
            if self.app.password and not self.logged_in():
                if path.startswith("/api/"):
                    return self.send_json(401, {"error": "Please sign in again."})
                if path.startswith("/static/app.css"):
                    return self.serve_static("app.css")
                return self.redirect("/login")
            if path.startswith("/api/"):
                return self.api(method, path, url.query)
            if method != "GET":
                return self.send_json(405, {"error": "Method not allowed."})
            if path.startswith("/files/"):
                return self.serve_file(path[len("/files/"):])
            if path.startswith("/static/"):
                return self.serve_static(path[len("/static/"):])
            if path in ("/", "/index.html"):
                return self.redirect("/web/")  # the app; the first version is kept at /classic/
            if path in ("/classic", "/classic/", "/classic/index.html"):
                return self.serve_index()
            if path == "/web":
                return self.redirect("/web/")
            if path.startswith("/web/"):
                return self.serve_web_app(path[len("/web/"):])
            return self.send_text(404, "Not found")
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            traceback.print_exc()
            try:
                self.send_json(500, {"error": "Something went wrong inside the app. The terminal shows the details."})
            except Exception:
                pass

    def api(self, method, path, query):
        if not hmac.compare_digest(self.headers.get("X-JobKit-Token", ""), self.app.token):
            return self.send_json(403, {"error": "The page token is missing or old. Reload the page."})
        body = {}
        if method in ("POST", "PUT", "DELETE"):
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                return self.send_json(400, {"error": "Bad request length."})
            if length > (MAX_STORE_BODY if path.startswith("/api/store") else MAX_BODY):
                return self.send_json(413, {"error": "That is too large to send."})
            raw = self.rfile.read(length) if length else b""
            if raw:
                if "application/json" not in (self.headers.get("Content-Type") or ""):
                    return self.send_json(415, {"error": "Send JSON."})
                try:
                    body = json.loads(raw.decode("utf-8"))
                except ValueError:
                    return self.send_json(400, {"error": "The request was not valid JSON."})
                if not isinstance(body, dict):
                    return self.send_json(400, {"error": "Send a JSON object."})
        params = {k: v[-1] for k, v in urllib.parse.parse_qs(query).items()}
        for route_method, pattern, function in api.ROUTES:
            if route_method != method:
                continue
            match = pattern.match(path)
            if not match:
                continue
            try:
                request = api.Request(self.app, match.groups(), params, body)
                request.local = self.trusted_local()  # pairing codes and the device list: this computer only
                result = function(request)
            except api.ApiError as error:
                return self.send_json(error.status, {"error": error.message})
            except JobKitError as error:
                return self.send_json(400, {"error": str(error)})
            return self.send_json(200, result if result is not None else {"ok": True})
        return self.send_json(404, {"error": "Unknown address."})

    def hello(self):
        """Public and harmless: tells the app (even one opened from the website) that JobKit runs here, and where.
        No token, no data. Everything else still needs the page token."""
        try:
            version = json.loads((WEB_APP / "version.json").read_text(encoding="utf-8")).get("version", "")
        except (OSError, ValueError):
            version = ""
        payload = json.dumps({"app": "jobkit", "version": version, "web": "/web/", "port": self.app.port, "started": getattr(self.app, "started", "")}).encode()
        self.send_bytes(200, payload, "application/json; charset=utf-8", {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Private-Network": "true", "Cache-Control": "no-store"}, html=False)

    # ------------------------------------------------------------ pages and files

    def handoff_in(self):
        cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Private-Network": "true", "Cache-Control": "no-store"}
        def reply(status, data):
            self.send_bytes(status, json.dumps(data).encode(), "application/json; charset=utf-8", cors, html=False)
        if not (self.app.local or self.trusted_local()):
            return reply(403, {"error": "Only pages on this computer can hand data over."})
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return reply(400, {"error": "Bad request length."})
        if not length or length > MAX_STORE_BODY:
            return reply(413, {"error": "That is empty or too large."})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except ValueError:
            return reply(400, {"error": "That is not a JobKit backup."})
        if not isinstance(body, dict) or body.get("app") != "jobkit" or not isinstance(body.get("data"), dict):
            return reply(400, {"error": "That is not a JobKit backup."})
        now = time.time()
        self.app.handoffs = {k: v for k, v in self.app.handoffs.items() if now - v["at"] < HANDOFF_SECONDS}
        while len(self.app.handoffs) >= 3:  # keep memory small: drop the oldest
            self.app.handoffs.pop(min(self.app.handoffs, key=lambda k: self.app.handoffs[k]["at"]))
        code = secrets.token_urlsafe(18)
        self.app.handoffs[code] = {"at": now, "origin": (self.headers.get("Origin") or "")[:200], "body": body}
        return reply(200, {"code": code, "web": "/web/"})

    def serve_index(self):
        page = (WEB / "index.html").read_text(encoding="utf-8").replace("__TOKEN__", self.app.token)
        cookie = f"jobkit_t={self.app.token}; Path=/; HttpOnly; SameSite=Strict"
        self.send_bytes(200, page.encode("utf-8"), "text/html; charset=utf-8", {"Set-Cookie": cookie, "Cache-Control": "no-store"})

    def serve_static(self, name):
        target = (WEB / name).resolve()
        if not target.is_file() or target.parent != WEB.resolve() or target.suffix not in TYPES:
            return self.send_text(404, "Not found")
        self.send_bytes(200, target.read_bytes(), TYPES[target.suffix], {"Cache-Control": "no-cache"})

    def serve_web_app(self, relative):
        """The browser version of JobKit (the same files that run on GitHub Pages). Its data stays in the browser."""
        root = WEB_APP.resolve()
        target = (root / (relative or "index.html")).resolve()
        kinds = {**TYPES, **WEB_TYPES}
        if not root.exists() or not target.is_file() or not target.is_relative_to(root) or target.suffix not in kinds:
            return self.send_text(404, "Not found")
        headers = {"Cache-Control": "no-cache", "Content-Security-Policy": WEB_APP_CSP, "X-Frame-Options": "DENY"}
        payload = target.read_bytes()
        if target.name == "index.html":  # lets the page use this computer's AI tools through /api/ai/cli
            payload = payload.replace(b"__TOKEN__", self.app.token.encode())
            headers["Cache-Control"] = "no-store"
        self.send_bytes(200, payload, kinds[target.suffix], headers, html=False)

    def serve_file(self, relative):
        if not hmac.compare_digest(self.cookie("jobkit_t") or "", self.app.token):
            return self.send_text(403, "Open this file from the app.")
        target = (P.root / relative).resolve()
        allowed = target.is_file() and target.suffix.lower() in (".pdf", ".txt", ".md") and (
            target == P.review_pdf.resolve() or target.is_relative_to(P.applications.resolve()))
        if not allowed:
            return self.send_text(404, "Not found")
        headers = {"Cache-Control": "no-store", "X-Frame-Options": "SAMEORIGIN",
                   "Content-Security-Policy": "default-src 'none'; frame-ancestors 'self'",
                   "Content-Disposition": f"inline; filename=\"{target.name}\""}
        self.send_bytes(200, target.read_bytes(), TYPES[target.suffix.lower()], headers, html=False)

    # ------------------------------------------------------------ share mode: this computer, or a paired device

    def trusted_local(self):
        """A request from this computer, addressed to it by name (stops a hostile site borrowing the address)."""
        return self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1") and self.headers.get("Host", "") in self.app.allowed_hosts()

    def device_ok(self):
        from . import devices

        return bool(devices.check(self.cookie("jobkit_d")))

    def pair(self, method):
        from . import devices

        page = lambda msg="": PAIR_PAGE.replace("__MESSAGE__", msg).encode()  # noqa: E731
        if method == "GET":
            return self.send_bytes(200, page(), "text/html; charset=utf-8", {"Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"})
        ip = self.client_address[0]
        recent = [t for t in self.app.failures.get(ip, []) if time.time() - t < 600]
        if len(recent) >= 8:
            return self.send_bytes(429, page("<p class='fail'>Too many tries. Wait ten minutes.</p>"), "text/html; charset=utf-8")
        length = min(int(self.headers.get("Content-Length") or 0), 4096)
        fields = urllib.parse.parse_qs(self.rfile.read(length).decode("utf-8", "replace"))
        try:
            _, key = devices.pair((fields.get("code") or [""])[0], (fields.get("name") or [""])[0] or self.headers.get("User-Agent", "")[:40])
        except ValueError as error:
            self.app.failures[ip] = recent + [time.time()]
            time.sleep(1)
            return self.send_bytes(401, page(f"<p class='fail'>{error}</p>"), "text/html; charset=utf-8")
        secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
        self.send_response(303)
        self.send_header("Location", "/web/")
        self.send_header("Set-Cookie", f"jobkit_d={key}; Path=/; HttpOnly; SameSite=Strict; Max-Age={devices.DAYS * 86400}{secure}")
        self.send_header("Content-Length", "0")
        self.end_headers()

    # ------------------------------------------------------------ password mode

    def cookie(self, name):
        jar = SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except Exception:
            return None
        return jar[name].value if name in jar else None

    def logged_in(self):
        session = self.cookie("jobkit_s")
        expiry = self.app.sessions.get(session or "")
        return bool(expiry and expiry > time.time())

    def login(self, method):
        if not self.app.password:
            return self.redirect("/")
        if method == "GET":
            return self.send_bytes(200, LOGIN_PAGE.replace("__MESSAGE__", "").encode(), "text/html; charset=utf-8")
        ip = self.client_address[0]
        recent = [t for t in self.app.failures.get(ip, []) if time.time() - t < 600]
        if len(recent) >= 8:
            return self.send_bytes(429, LOGIN_PAGE.replace("__MESSAGE__", "<p class='bad'>Too many tries. Wait ten minutes.</p>").encode(),
                                   "text/html; charset=utf-8")
        length = min(int(self.headers.get("Content-Length") or 0), 4096)
        fields = urllib.parse.parse_qs(self.rfile.read(length).decode("utf-8", "replace"))
        given = (fields.get("password") or [""])[0]
        if not hmac.compare_digest(given.encode(), self.app.password.encode()):
            self.app.failures[ip] = recent + [time.time()]
            time.sleep(1)
            return self.send_bytes(401, LOGIN_PAGE.replace("__MESSAGE__", "<p class='bad'>Wrong password.</p>").encode(), "text/html; charset=utf-8")
        session = secrets.token_urlsafe(32)
        self.app.sessions[session] = time.time() + 7 * 24 * 3600
        secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
        self.send_response(303)
        self.send_header("Location", "/")
        self.send_header("Set-Cookie", f"jobkit_s={session}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800{secure}")
        self.send_header("Content-Length", "0")
        self.end_headers()

    # ------------------------------------------------------------ responses

    def redirect(self, where):
        self.send_response(303)
        self.send_header("Location", where)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def send_bytes(self, status, payload, content_type, headers=None, html=True):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        headers = dict(headers or {})
        if html:
            headers.setdefault("Content-Security-Policy", CSP)
            headers.setdefault("X-Frame-Options", "DENY")
        # A refused request may leave its body unread; close the connection so that body is never read as the next request.
        if status >= 400 and int(self.headers.get("Content-Length") or 0) > 0:
            headers["Connection"] = "close"
            self.close_connection = True
        for key, value in headers.items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def send_json(self, status, data):
        payload = json.dumps(data, ensure_ascii=False, default=str).encode("utf-8")
        self.send_bytes(status, payload, "application/json; charset=utf-8", {"Cache-Control": "no-store"})

    def send_text(self, status, text):
        self.send_bytes(status, text.encode("utf-8"), "text/plain; charset=utf-8")


def make_server(host="127.0.0.1", port=8765, password=None, share=False):
    if share and host in LOCAL_HOSTS:
        host = "0.0.0.0"
    if host not in LOCAL_HOSTS and not password and not share:
        raise JobKitError("To open the app to other computers, set a password first, for example:\n"
                          "  JOBKIT_PASSWORD='a long secret' python3 -m jobkit serve --host 0.0.0.0\n"
                          "and put it behind HTTPS (a reverse proxy) before using it over the internet.")
    if password and len(password) < 10:
        raise JobKitError("Use a password of at least 10 characters.")
    app = App(host, port, password, share)
    handler = type("BoundHandler", (Handler,), {"app": app})
    try:
        server = http.server.ThreadingHTTPServer((host, port), handler)
    except OSError as error:
        if error.errno in (errno.EADDRINUSE, 48, 98):
            raise JobKitError(f"Port {port} is already in use. Is JobKit already running? Try:  python3 -m jobkit serve --port {port + 1}") from error
        raise
    server.daemon_threads = True
    if port == 0:
        app.port = server.server_address[1]
    return server, app


def lan_addresses():
    import socket

    found = set()
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("10.255.255.255", 1))  # no packet is sent; this picks the address used on the network
            found.add(sock.getsockname()[0])
    except OSError:
        pass
    return sorted(a for a in found if not a.startswith("127."))


def port_answers(port):
    import socket

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.3)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def serve(host="127.0.0.1", port=8765, open_browser=True, password=None, share=False):
    # If the port is taken (JobKit already running, or another program), try the next ones.
    server = app = None
    for candidate in range(port, port + 11):
        if port_answers(candidate):  # another program already answers there (it may listen on all addresses)
            print(f"Port {candidate} is busy; trying {candidate + 1}...")
            continue
        try:
            server, app = make_server(host, candidate, password, share)
            break
        except JobKitError as error:
            if "already in use" not in str(error):
                raise
            print(f"Port {candidate} is busy; trying {candidate + 1}...")
    if not server:
        raise JobKitError(f"Ports {port} to {port + 10} are all busy. Close the other JobKit window, or choose one:  python3 -m jobkit serve --port 9000")
    app.scheduler.start()
    base = f"http://127.0.0.1:{app.port}" if app.local or share else f"http://{host}:{app.port}"
    url = f"{base}/web/"
    from . import datastore

    print(f"\nJobKit is running. Open this address in your browser:\n\n    {url}\n\nYour data folder: {datastore.root()}\nPress Ctrl+C to stop.")
    if share:
        others = ", ".join(f"http://{a}:{app.port}/web/" for a in lan_addresses()) or "this computer's network address"
        print(f"Sharing with your other devices is ON. On a phone on the same network, open {others}\n"
              f"and pair it with a code from Your data -> Devices. Use it only on networks you trust (or with Tailscale).")
    if open_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()
