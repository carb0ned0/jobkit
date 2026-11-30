"""Serve web/ on http://127.0.0.1:8766 with caching turned off, for developing the browser version.

    python3 scripts/devserver.py [port]
"""
import functools
import http.server
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8766
    handler = functools.partial(NoCache, directory=str(WEB))
    http.server.ThreadingHTTPServer(("127.0.0.1", port), handler).serve_forever()
