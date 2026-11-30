"""Two small helpers the web app uses when it runs on your own computer (python3 -m jobkit serve).

proxy(body)       fetch a job source that a web page may not read directly (Adzuna, Jooble).
                  Only those hosts are allowed.
fetch_text(body)  read the text of a public web page (a course resource), so the AI can summarise it.
                  Public http(s) addresses only (never this computer or a private network), a size cap,
                  and a time limit. Only the readable text is returned.

Both need the page token, like every /api route.
"""
from __future__ import annotations

import ipaddress
import json
import re
import socket
import ssl
import urllib.error
import urllib.parse
import urllib.request

from .common import SSL_CONTEXT, USER_AGENT, html_to_text

PROXY_HOSTS = {"api.adzuna.com", "jooble.org"}
MAX_BYTES = 600_000
MAX_TEXT = 60_000
TIMEOUT = 20


class Refused(Exception):
    pass


def _check_public(url):
    parts = urllib.parse.urlsplit(str(url or ""))
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise Refused("Only http and https addresses can be read.")
    if parts.username or parts.password:
        raise Refused("Addresses with a user name or password are not read.")
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80))
    except socket.gaierror as error:
        raise Refused(f"Could not find the site {parts.hostname}.") from error
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise Refused("Addresses on this computer or a private network are not read.")
    return parts


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Follow a redirect only after checking that the new address is public too."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _check_public(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open(url, data=None, headers=None):
    opener = urllib.request.build_opener(_NoRedirect, urllib.request.HTTPSHandler(context=SSL_CONTEXT))
    request = urllib.request.Request(url, data=data, headers={"User-Agent": USER_AGENT, **(headers or {})})
    return opener.open(request, timeout=TIMEOUT)


def proxy(body):
    url, method = str(body.get("url") or ""), str(body.get("method") or "GET").upper()
    host = urllib.parse.urlsplit(url).hostname or ""
    if host not in PROXY_HOSTS or not url.startswith("https://"):
        return {"error": "This address is not one of the job sources the app may fetch for you.", "status": 400}
    if method not in ("GET", "POST"):
        return {"error": "Only GET and POST are allowed.", "status": 400}
    data = json.dumps(body.get("body") or {}).encode() if method == "POST" else None
    try:
        with _open(url, data, {"Content-Type": "application/json", "Accept": "application/json"}) as response:
            raw = response.read(MAX_BYTES * 4)
        return {"data": json.loads(raw.decode("utf-8", "replace"))}
    except urllib.error.HTTPError as error:
        return {"error": f"{host} answered {error.code}", "status": error.code}
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        return {"error": f"{host} could not be read: {error}", "status": 502}


_TITLE = re.compile(r"<title[^>]*>(.*?)</title>", re.I | re.S)
_MAIN = re.compile(r"<(main|article)[^>]*>(.*?)</\1>", re.I | re.S)


def fetch_text(body):
    url = str(body.get("url") or "")
    try:
        _check_public(url)
        with _open(url, headers={"Accept": "text/html, text/plain, text/markdown;q=0.9, */*;q=0.1"}) as response:
            kind = response.headers.get("Content-Type", "")
            if not re.search(r"text/|markdown|json|xml", kind):
                return {"error": f"Not a text page ({kind or 'unknown type'}).", "status": 415}
            raw = response.read(MAX_BYTES + 1)
    except Refused as error:
        return {"error": str(error), "status": 400}
    except urllib.error.HTTPError as error:
        return {"error": f"The page answered {error.code}.", "status": error.code}
    except (urllib.error.URLError, TimeoutError, ConnectionError, ssl.SSLError) as error:
        return {"error": f"The page could not be read: {error}", "status": 502}
    page = raw[:MAX_BYTES].decode("utf-8", "replace")
    title = html_to_text(_TITLE.search(page).group(1)).strip() if _TITLE.search(page) else ""
    if "html" in kind:
        main = _MAIN.search(page)
        text = html_to_text(main.group(2) if main else page)
    else:
        text = page
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return {"title": title[:200], "text": text[:MAX_TEXT], "cut": len(text) > MAX_TEXT or len(raw) > MAX_BYTES, "url": url}
