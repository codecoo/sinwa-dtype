"""Render the local Sinwa interface in a Windows WebView2 window."""

import sys
from contextlib import ExitStack


def main():
    import webview

    with ExitStack() as stack:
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
