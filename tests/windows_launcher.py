"""Start the installed Windows launcher and check its embedded loopback UI."""
import ctypes
import os
import socket
import subprocess
import sys
import time
import urllib.request

with socket.socket() as reservation:
    reservation.bind(("127.0.0.1", 0))
    port = reservation.getsockname()[1]

with subprocess.Popen([sys.executable, "-m", "sinwa.windows"],
                      env={**os.environ, "SINWA_PORT": str(port)}) as app:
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
        print("Windows desktop launcher opened the installed Sinwa WebView2 window")
    finally:
        app.terminate()
