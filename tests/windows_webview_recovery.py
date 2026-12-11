"""Verify desktop profile retry and that it never launches the removed Browser Mode."""

import os
import socket
import sqlite3
import subprocess
import tempfile
import time
from pathlib import Path

install = Path.cwd()
launcher = [str(install / "windows/runtime-x64/pythonw.exe"),
            "-X", "utf8", str(install / "windows/Launch.pyw")]

with tempfile.TemporaryDirectory(prefix="sinwa-webview-qa-") as folder:
    data = Path(folder)
    storage = data / "SinwaDtype"
    storage.mkdir()
    preferences = sqlite3.connect(storage / "preferences.db")
    preferences.execute("create table preferences (name text primary key, value text)")
    preferences.execute("insert into preferences values ('startup_view', 'browser-webview6')")
    preferences.commit()
    preferences.close()
    (data / "webview.py").write_text("""
import logging
settings = {}
def create_window(*args, **kwargs):
    pass
def start(*args, **kwargs):
    logging.getLogger('pywebview').error(
        'WebView2 initialization failed with exception:\\n (0x8007139F) CreateCoreWebView2ControllerAsync')
    raise AssertionError('Initialization failure must terminate the view process immediately')
""", encoding="utf-8")
    marker = data / "browser-opened"
    trap = data / "webbrowser.py"
    trap.write_text("import os\nfrom pathlib import Path\n"
                    "def open(*args, **kwargs):\n    Path(os.environ['SINWA_BROWSER_TRAP']).touch()\n",
                    encoding="utf-8")
    with socket.socket() as reserve:
        reserve.bind(("127.0.0.1", 0))
        port = reserve.getsockname()[1]
    env = {**os.environ, "LOCALAPPDATA": str(data), "PYTHONPATH": str(data), "SINWA_PORT": str(port),
           "SINWA_BROWSER_TRAP": str(marker)}
    with subprocess.Popen(launcher, env=env) as app:
        try:
            log = storage / "desktop.log"
            deadline = time.monotonic() + 20
            while time.monotonic() < deadline:
                assert app.poll() is None, app.returncode
                if log.is_file() and "Both WebView2 profile attempts failed." in log.read_text(encoding="utf-8"):
                    break
                time.sleep(0.25)
            else:
                raise RuntimeError("Desktop did not finish both WebView2 attempts")
            assert not marker.exists(), "The disabled browser was launched"
            failures = (storage / "webview.log").read_text(encoding="utf-8")
            assert "Starting webview\n" in failures and "Starting webview-recovery-6\n" in failures
            assert failures.count("0x8007139F") == 2, failures
            print("PASS WebView2 profile retry with legacy Browser Mode preference and no browser fallback")
        finally:
            if app.poll() is None:
                subprocess.run(["taskkill", "/PID", str(app.pid), "/T", "/F"], check=False,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                if app.poll() is None:
                    app.terminate()
