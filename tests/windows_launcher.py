"""Start the installed Windows launcher and check its embedded loopback UI."""
import ctypes
import io
import json
import os
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
import uuid
import wave

with socket.socket() as reservation:
    reservation.bind(("127.0.0.1", 0))
    port = reservation.getsockname()[1]

ui_started = threading.Event()

from pathlib import Path

install = Path.cwd()
log_path = Path(os.environ["LOCALAPPDATA"]) / "SinwaDtype" / "desktop.log"
previous_size = log_path.stat().st_size if log_path.is_file() else 0
launcher = [str(install / "windows/runtime-x64/pythonw.exe"),
            "-X", "utf8", str(install / "windows/Launch.pyw")]
env = {**os.environ, "SINWA_PORT": str(port)}
started = time.monotonic()
with subprocess.Popen(launcher, env=env) as app:
    def read_output():
        while app.poll() is None and not ui_started.is_set():
            if log_path.is_file():
                with log_path.open("rb") as log:
                    log.seek(previous_size)
                    if b'"POST /api/desktop/state HTTP/1.1" 200' in log.read():
                        print(f"Time to authenticated desktop UI: {time.monotonic() - started:.3f}s")
                        ui_started.set()
            time.sleep(0.15)

    threading.Thread(target=read_output, daemon=True).start()
    try:
        for _ in range(60):
            if app.poll() is not None:
                raise RuntimeError(f"Desktop launcher exited with code {app.returncode}")
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2) as response:
                    assert b"Sinwa Dtype" in response.read()
                break
            except OSError:
                time.sleep(0.25)
        else:
            raise RuntimeError("Desktop launcher did not serve the local UI")
        # Make sure Tk and the tray can initialize after the server starts.
        time.sleep(3)
        if app.poll() is not None:
            raise RuntimeError(f"Desktop initialization failed with code {app.returncode}")
        from ctypes import wintypes
        user = ctypes.windll.user32
        user.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
        user.FindWindowW.restype = wintypes.HWND
        for _ in range(60):
            if user.FindWindowW(None, "Sinwa Dtype"):
                break
            time.sleep(0.25)
        else:
            raise RuntimeError("The Sinwa WebView2 window did not open")
        if not ui_started.wait(timeout=30):
            raise RuntimeError("Installed WebView2 did not make an authenticated desktop UI request")
        url = f"http://127.0.0.1:{port}"
        try:
            urllib.request.urlopen(url + "/?view=browser", timeout=5)
        except urllib.error.HTTPError as error:
            assert error.code == 404
        else:
            raise AssertionError("Browser Mode should be disabled")
        with urllib.request.urlopen(url + "/api/session", timeout=5) as response:
            session = json.load(response)
        assert session["desktop"] and "browserASR" not in session
        request = urllib.request.Request(url + "/api/health", data=b"",
                                         headers={"X-Sinwa-Token": session["token"]})
        with urllib.request.urlopen(request, timeout=12) as response:
            report = json.load(response)
        assert report["ready"], report
        assert {"desktop", "storage", "ffmpeg", "paxa", "community-1", "microphone"} <= {
            check["name"] for check in report["checks"]
        }
        config = (install / "models/paxa/config.json").read_bytes()
        try:
            config.decode("cp1252")
        except UnicodeDecodeError as error:
            assert error.start == 383 and config[error.start] == 0x81
        else:
            raise AssertionError("Bundled config must reproduce the original Windows code-page failure")
        audio = io.BytesIO()
        with wave.open(audio, "wb") as wav:
            wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
            wav.writeframes(bytes(32000))
        request = urllib.request.Request(url + "/api/transcribe", data=audio.getvalue(), headers={
            "X-Sinwa-Token": session["token"], "X-Job": str(uuid.uuid4()),
        })
        with urllib.request.urlopen(request, timeout=75) as response:
            result = json.load(response)
        assert isinstance(result["text"], str) and isinstance(result["rows"], list)
        print("PASS installed real Paxa transcription with PYTHONUTF8=0 and original cp1252 failure reproduced")
        reopened = time.monotonic()
        second = subprocess.run(launcher, env=env, timeout=15)
        print(f"Repeat start: {time.monotonic() - reopened:.3f}s")
        assert second.returncode == 0 and app.poll() is None, "Second Start must reuse the desktop process"
        assert log_path.is_file()
        print("PASS installed pythonw startup, repeat Start and file logging")
        print("Windows installed desktop health and disabled Browser Mode passed")
        print("Windows desktop launcher opened WebView2 and synchronized authenticated desktop state")
    finally:
        if app.poll() is None:
            subprocess.run(["taskkill", "/PID", str(app.pid), "/T", "/F"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if app.poll() is None:
                app.terminate()
