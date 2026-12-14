"""Render the local Sinwa interface in an embedded desktop window."""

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
    if sys.platform == "darwin" and len(sys.argv) == 1:
        from .macos import main as macos_main

        return macos_main()
    import webview

    with ExitStack() as stack:
        if sys.platform == "win32":
            logger = logging.getLogger("pywebview")
            failure_filter = InitializationFailure()
            logger.addFilter(failure_filter)
            stack.callback(logger.removeFilter, failure_filter)
        url, profile = sys.argv[1:]
        webview.settings["ALLOW_DOWNLOADS"] = True
        webview.create_window("Sinwa Dtype", url, width=1080, height=760, min_size=(520, 480))
        webview.start(gui="edgechromium" if sys.platform == "win32" else None,
                      private_mode=False, storage_path=profile)


if __name__ == "__main__":
    main()
