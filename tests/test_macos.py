import json
import platform
import threading
import unittest
import urllib.request

from sinwa.macos import MacHandler
from sinwa.server import SinwaServer


class MacDesktopTests(unittest.TestCase):
    def test_mac_session_uses_the_shared_worker_and_exposes_speaker_support(self):
        with SinwaServer(("127.0.0.1", 0), MacHandler) as app:
            thread = threading.Thread(target=app.serve_forever)
            thread.start()
            try:
                url = f"http://127.0.0.1:{app.server_port}/api/session"
                with urllib.request.urlopen(url, timeout=5) as response:
                    session = json.load(response)
                self.assertEqual(session["platform"], "macos")
                self.assertFalse(session["desktop"])
                self.assertEqual(session["speakerLabels"], platform.machine() == "arm64")
                self.assertIsNotNone(app.file_worker)
            finally:
                app.shutdown()
                thread.join()
