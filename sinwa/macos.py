"""Run the installed macOS app with the shared local transcription service."""

import argparse
import os
import subprocess
import sys
import webbrowser
from importlib import import_module
from pathlib import Path
from platform import machine
from threading import Thread

from .health import startup_health
from .mac_meetings import MacMeetingObserver
from .models import bundled_model
from .server import Handler, SinwaServer


class MacHandler(Handler):
    platform = "macos"
    speaker_labels = machine() == "arm64"
    asr_installation = {"python": sys.executable, "unavailable": [] if speaker_labels else ["gemma", "lomasub"]}


def check_setup(support, *, deep=False):
    support.mkdir(parents=True, exist_ok=True)
    health = startup_health(support)
    ready = {entry["name"] for entry in health["checks"] if entry["ready"]}
    necessary = {"ui", "ffmpeg", "storage", "paxa"}
    if MacHandler.speaker_labels:
        necessary.add("community-1")
    missing = necessary - ready
    for model in {"paxa", "community-1"} & necessary:
        if bundled_model(model) is None:
            missing.add(model)
    if missing:
        raise SystemExit("Sinwa setup is incomplete. Run the installer again. Missing: " + ", ".join(sorted(missing)))
    import webview

    # Installation and --check validate the native imports. Normal launches
    # leave the heavy inference libraries in the isolated worker process.
    if deep:
        import_module("poopeyasr")
        if MacHandler.speaker_labels:
            import_module("pyannote.audio")

    return webview


def main():
    if sys.platform != "darwin":
        raise SystemExit("The Sinwa Mac launcher requires macOS.")
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--check", action="store_true", help="Verify the installed runtime without opening the app.")
    modes.add_argument("--browser", action="store_true", help="Open the local app in the default browser.")
    args = parser.parse_args()
    support = Path(os.environ.get("SINWA_MAC_SUPPORT", Path.home() / "Library/Application Support/SinwaDtype"))
    webview = check_setup(support, deep=args.check)
    if args.check:
        print(f"Sinwa macOS setup is ready ({machine()}).")
        return
    try:
        server = SinwaServer(("127.0.0.1", 8765), MacHandler)
    except OSError as error:
        raise SystemExit(f"Could not start Sinwa on port 8765. Close the other app using it. ({error})") from None
    with server:
        url = f"http://127.0.0.1:{server.server_port}/"
        if args.browser:
            if not webbrowser.open(url):
                raise SystemExit(f"Could not open the browser. Open {url} manually after starting Sinwa.")
            print(f"Sinwa Dtype at {url}. Press Ctrl+C to quit.", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
            return
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            webview.settings["ALLOW_DOWNLOADS"] = True
            window = webview.create_window("Sinwa Dtype", url, width=1080, height=760, min_size=(520, 480))
            server.meeting_observer = MacMeetingObserver(window)
            webview.start(private_mode=False)
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    try:
        main()
    except (Exception, SystemExit) as error:
        failed = not isinstance(error, SystemExit) or error.code not in (None, 0)
        if failed and os.environ.get("SINWA_MAC_FINDER") == "1":
            subprocess.run([
                "/usr/bin/osascript", "-e",
                'display alert "Sinwa Dtype could not start" message "Quit any other Sinwa window. '
                'If the problem continues, see sinwa.log in Library/Application Support/SinwaDtype."',
            ], check=False)
        raise
