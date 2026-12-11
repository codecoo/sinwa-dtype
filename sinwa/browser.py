"""Serve browser-only Sinwa on loopback using the Python standard library."""

import argparse
import json
import urllib.request
import re
import threading
import webbrowser
from http.server import ThreadingHTTPServer

from .health import startup_health
from .models import bundled_model
from .providers import NoRedirect
from .server import Handler, TOKEN, WEB

BROWSER_POLICY = (
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; "
    "connect-src 'self' https://weights.paxalabs.com; "
    "media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'"
)


class BrowserHandler(Handler):
    content_policy = BROWSER_POLICY
    browser_asr = True

    def do_GET(self):
        if self.allowed_host() and self.path == "/api/session":
            return self.respond(200, {"browserASR": True, "token": TOKEN,
                                      "bundledPaxa": bool(bundled_model("paxa"))})
        if self.allowed_host() and self.path in {"/models/paxa/config.json", "/models/paxa/model.int8.safetensors"}:
            directory = bundled_model("paxa")
            if directory:
                return self.respond(200, (directory / self.path.rsplit("/", 1)[-1]).read_bytes(),
                                    "application/octet-stream")
        if self.allowed_host() and re.fullmatch(r"/paxa/[a-zA-Z0-9_-]+\.js", self.path):
            script = WEB / "paxa" / self.path.removeprefix("/paxa/")
            if script.is_file():
                return self.respond(200, script.read_bytes(), "text/javascript; charset=utf-8")
        super().do_GET()

    def do_POST(self):
        if not self.allowed_command():
            return self.respond(403, {"error": "Invalid session"})
        if self.path == "/api/health":
            return self.respond(200, startup_health(browser=True))
        if self.path == "/api/browser/close":
            self.respond(200, {})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        self.respond(405, {"error": "Browser mode processes audio on this device."})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.port}/"
    if not args.no_open:
        try:
            client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
            with client.open(url + "api/session", timeout=1) as response:
                session = json.load(response)
            if session.get("desktop"):
                webbrowser.open(url + "?view=browser")
                return
            if session.get("browserASR"):
                webbrowser.open(url)
                return
        except (OSError, ValueError, AttributeError):
            pass
    health = startup_health(browser=True)
    if not health["ready"]:
        parser.exit(1, "Browser setup failed its startup checks. Reinstall Sinwa Dtype.\n")
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), BrowserHandler)
    except OSError:
        parser.exit(1, "Cannot open Sinwa Browser. Close any running Sinwa window first.\n")
    with server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Sinwa Browser: {url}\nKeep this window open while transcribing.", flush=True)
        if not args.no_open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
