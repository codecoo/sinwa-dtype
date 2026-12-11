"""Exercise the installed launcher when pywebview reports controller initialization failure."""

import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

install = Path.cwd()
launcher = [str(install / "windows/runtime-x64/pythonw.exe"),
            str(install / "windows/Launch.pyw"), "desktop"]


def launch(env, address, *args):
    with subprocess.Popen([*launcher, *args], env=env) as app:
        try:
            for _ in range(48):
                assert app.poll() is None, app.returncode
                if address.is_file():
                    return address.read_text(encoding="ascii")
                time.sleep(0.25)
            raise RuntimeError("Expected browser fallback within 12 seconds")
        finally:
            if app.poll() is None:
                subprocess.run(["taskkill", "/PID", str(app.pid), "/T", "/F"], check=False,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                if app.poll() is None:
                    app.terminate()


with tempfile.TemporaryDirectory(prefix="sinwa-webview-qa-") as folder:
    data = Path(folder)
    storage = data / "SinwaDtype"
    address = data / "address.txt"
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
    capture = data / "capture.py"
    capture.write_text("""
import os, sys, urllib.request
from pathlib import Path
from urllib.parse import urlsplit
url = sys.argv[1]
assert urlsplit(url).query == 'view=browser'
with urllib.request.urlopen(url, timeout=5) as response:
    assert b'Sinwa Dtype' in response.read()
target = Path(os.environ['SINWA_TEST_ADDRESS'])
scratch = target.with_suffix('.tmp')
scratch.write_text(url, encoding='ascii')
scratch.replace(target)
""", encoding="utf-8")
    with socket.socket() as reserve:
        reserve.bind(("127.0.0.1", 0))
        port = reserve.getsockname()[1]
    env = {**os.environ, "LOCALAPPDATA": str(data), "PYTHONPATH": str(data), "SINWA_PORT": str(port),
           "SINWA_TEST_ADDRESS": str(address),
           "BROWSER": f'"{Path(sys.executable).as_posix()}" "{capture.as_posix()}" %s'}
    url = f"http://127.0.0.1:{port}/?view=browser"
    assert launch(env, address) == url
    log = storage / "webview.log"
    failures = log.read_text(encoding="utf-8")
    assert "Starting webview\n" in failures and "Starting webview-recovery-6\n" in failures
    assert failures.count("0x8007139F") == 2, failures
    database = storage / "preferences.db"
    with sqlite3.connect(database) as preferences:
        assert preferences.execute("select value from preferences where name='startup_view'").fetchone() == (
            "browser-webview6",
        )
    preferences.close()
    saved_log = log.read_bytes()
    address.unlink()
    assert launch(env, address) == url
    assert log.read_bytes() == saved_log, "Second startup should skip WebView2"
    address.unlink()
    with sqlite3.connect(database) as preferences:
        preferences.execute("update preferences set value='browser' where name='startup_view'")
    preferences.close()
    assert launch(env, address) == url
    upgraded_log = log.read_bytes()
    assert len(upgraded_log) > len(saved_log), "Upgrading from 0.1.9 should retry WebView2"
    address.unlink()
    database.unlink()
    assert launch(env, address, "--browser") == url
    assert log.read_bytes() == upgraded_log, "Browser shortcut should skip WebView2"
    print("PASS WebView2 profile retry, 0x8007139F fallback, 0.1.9 migration and browser shortcut")
