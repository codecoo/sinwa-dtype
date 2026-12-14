"""Force WebView2 to fail, then verify the installed Qt desktop renderer really opens."""

from contextlib import contextmanager
import os
import socket
import sqlite3
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

install = Path.cwd()
launcher = [str(install / "windows/runtime-x64/pythonw.exe"),
            "-X", "utf8", str(install / "windows/Launch.pyw")]


@contextmanager
def recovery_profile():
    temporary = tempfile.TemporaryDirectory(prefix="sinwa-webview-qa-")
    try:
        yield temporary.name
    finally:
        # Qt WebEngine subprocesses can still be releasing profile handles
        # after taskkill and the Python launcher have returned.
        deadline = time.monotonic() + 15
        while True:
            try:
                temporary.cleanup()
                break
            except PermissionError as error:
                if getattr(error, "winerror", None) not in (32, 33) or time.monotonic() >= deadline:
                    raise
                time.sleep(0.25)


with recovery_profile() as folder:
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
            deadline = time.monotonic() + 35
            while time.monotonic() < deadline:
                assert app.poll() is None, app.returncode
                if log.is_file() and '"POST /api/desktop/state HTTP/1.1" 200' in log.read_text(encoding="utf-8"):
                    break
                time.sleep(0.25)
            else:
                details = (storage / "webview.log").read_text(encoding="utf-8", errors="replace")
                raise RuntimeError("Qt desktop did not report ready:\n" + details[-4000:])
            assert not marker.exists(), "The disabled browser was launched"
            failures = (storage / "webview.log").read_text(encoding="utf-8")
            assert "Starting webview\n" in failures and "Starting webview-recovery-6\n" in failures
            assert "Starting webview-qt\n" in failures and failures.count("0x8007139F") == 2, failures
            database = storage / "preferences.db"
            for _ in range(30):
                preferences = sqlite3.connect(database)
                saved = preferences.execute("select value from preferences where name='startup_view'").fetchone()
                preferences.close()
                if saved == ("qt",):
                    break
                time.sleep(0.1)
            else:
                raise RuntimeError("The working desktop renderer was not saved")
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/?view=browser", timeout=3)
            except urllib.error.HTTPError as error:
                assert error.code == 404
            else:
                raise AssertionError("The removed Browser Mode was served")
            print("PASS installed Qt window loaded the desktop UI after two WebView2 failures; Browser Mode disabled")
        finally:
            if app.poll() is None:
                subprocess.run(["taskkill", "/PID", str(app.pid), "/T", "/F"], check=False,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                if app.poll() is None:
                    app.terminate()
