"""Render the local Sinwa interface in a Windows WebView2 window."""

import logging
import os
import sys
from contextlib import ExitStack


WEBVIEW_INIT_FAILED = 73


class InitializationFailure(logging.Filter):
    def filter(self, record):
        if record.levelno >= logging.ERROR and record.getMessage().startswith("WebView2 initialization failed"):
            # pywebview logs this callback error and leaves the WinForms window running.
            # This process owns only the UI; the parent keeps the local service alive.
            print(record.getMessage(), file=sys.stderr, flush=True)
            os._exit(WEBVIEW_INIT_FAILED)
        return True


def main():
    import webview

    with ExitStack() as stack:
        if sys.platform == "win32":
            logger = logging.getLogger("pywebview")
            failure_filter = InitializationFailure()
            logger.addFilter(failure_filter)
            stack.callback(logger.removeFilter, failure_filter)
        if sys.platform == "darwin" and len(sys.argv) == 1:
            from pathlib import Path
            from threading import Thread
            from http.server import ThreadingHTTPServer
            from .server import Handler

            server = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", 8765), Handler))
            Thread(target=server.serve_forever, daemon=True).start()
            stack.callback(server.shutdown)
            url = f"http://127.0.0.1:{server.server_port}/"
            profile = str(Path.home() / "Library" / "Application Support" / "SinwaDtype" / "webview")
        else:
            url, profile = sys.argv[1:]
        webview.settings["ALLOW_DOWNLOADS"] = True
        webview.create_window("Sinwa Dtype", url, width=1080, height=760, min_size=(520, 480))
        webview.start(gui="edgechromium" if sys.platform == "win32" else None,
                      private_mode=False, storage_path=profile)


if __name__ == "__main__":
    main()
