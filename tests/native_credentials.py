"""Check an installed app's native key store across three server processes."""

import contextlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid


APPLICATION = """
import faulthandler
import sys
from pathlib import Path
faulthandler.dump_traceback_later(35)
from sinwa import server

server.SERVICE, ready = sys.argv[1:]
def verify(provider, key, payload):
    if key != 'fixture-' + server.SERVICE.rsplit(' ', 1)[-1]:
        raise ValueError('Synthetic key was not recovered from the OS credential store.')
    return 'Synthetic credential verified.'
server.remote_generate = verify
with server.SinwaServer(('127.0.0.1', 0), server.Handler) as app:
    Path(ready).write_text(str(app.server_port), encoding='ascii')
    faulthandler.cancel_dump_traceback_later()
    app.serve_forever()
"""


@contextlib.contextmanager
def app_process(service):
    with tempfile.TemporaryDirectory(prefix="sinwa-key-check-") as temporary:
        ready = Path(temporary) / "port"
        with subprocess.Popen([sys.executable, "-c", APPLICATION, service, str(ready)]) as child:
            try:
                deadline = time.monotonic() + 50
                while time.monotonic() < deadline:
                    if child.poll() is not None:
                        raise RuntimeError(f"The test server exited with status {child.returncode}.")
                    if ready.is_file() and (port := ready.read_text(encoding="ascii")):
                        break
                    time.sleep(0.1)
                else:
                    raise RuntimeError("The test server did not start.")
                base = f"http://127.0.0.1:{int(port)}"
                with urllib.request.urlopen(base + "/api/session", timeout=10) as response:
                    token = json.load(response)["token"]

                def post(path, payload=None):
                    request = urllib.request.Request(base + path, data=json.dumps(payload).encode(),
                                                     headers={"X-Sinwa-Token": token})
                    with urllib.request.urlopen(request, timeout=30) as response:
                        return json.load(response)

                yield post
            finally:
                child.terminate()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()


def main():
    suffix = uuid.uuid4().hex
    service = f"Sinwa Dtype CI {suffix}"
    provider = "/api/provider-key/openai"
    try:
        with app_process(service) as first:
            assert first("/api/provider-keys") == {"configured": [], "remembered": [], "canRemember": True}
            assert first(provider, {"key": f"fixture-{suffix}", "remember": True}) == {
                "configured": True, "remembered": True,
            }
        with app_process(service) as restarted:
            assert restarted("/api/provider-keys") == {
                "configured": ["openai"], "remembered": ["openai"], "canRemember": True,
            }
            result = restarted("/api/text", {"provider": "openai", "allowRemote": True,
                                             "model": "fixture", "task": "polish", "text": "Synthetic input."})
            assert result == {"text": "Synthetic credential verified."}
            assert restarted(provider, {"key": None}) == {"configured": False, "remembered": False}
        with app_process(service) as third:
            assert third("/api/provider-keys") == {"configured": [], "remembered": [], "canRemember": True}
    finally:
        # Clean only this uniquely named test item, even on failure between restarts.
        subprocess.run([sys.executable, "-c", """
import sys
from sinwa.credentials import system_store
store = system_store()
if store is not None and store.get_password(sys.argv[1], 'openai') is not None:
    store.delete_password(sys.argv[1], 'openai')
""", service], timeout=30, check=True)
    print("PASS native credential persistence, retrieval, and removal across process restarts")


if __name__ == "__main__":
    main()
