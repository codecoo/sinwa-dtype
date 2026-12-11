"""Run the installed browser launcher with the bundled 32-bit interpreter."""
import json
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

with socket.socket() as reservation:
    reservation.bind(("127.0.0.1", 0))
    port = reservation.getsockname()[1]

entry = ("import runpy, struct, sys; assert struct.calcsize('P') == 4; "
         "sys.argv = ['windows/Launch.pyw', 'browser', *sys.argv[1:]]; "
         "runpy.run_path(sys.argv[0], run_name='__main__')")
runtime = Path("windows/runtime-x86/pythonw.exe").resolve()
with subprocess.Popen([str(runtime), "-c", entry, "--no-open", "--port", str(port)]) as app:
    try:
        url = f"http://127.0.0.1:{port}"
        for _ in range(45):
            if app.poll() is not None:
                sys.exit(f"Bundled browser service exited with code {app.returncode}")
            try:
                with urllib.request.urlopen(url + "/api/session", timeout=1) as response:
                    session = json.load(response)
                    assert session["browserASR"] and session["bundledPaxa"]
                break
            except OSError:
                time.sleep(0.2)
        else:
            sys.exit("Bundled browser service did not start")
        with urllib.request.urlopen(url + "/paxa/index.js", timeout=5) as response:
            assert b"Recognizer" in response.read()
        with urllib.request.urlopen(url + "/models/paxa/config.json", timeout=5) as response:
            assert json.load(response)["df"] == 384
        request = urllib.request.Request(url + "/api/browser/close", data=b"",
                                         headers={"X-Sinwa-Token": session["token"]})
        with urllib.request.urlopen(request, timeout=5) as response:
            assert response.status == 200
        assert app.wait(timeout=8) == 0
        print("Installed browser mode serves bundled Paxa using 32-bit Windows Python")
    finally:
        app.terminate()
