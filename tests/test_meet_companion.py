import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import patch

from sinwa import server
from sinwa.meet_companion import MeetCompanion


EXTENSION = "chrome-extension://" + "a" * 32


class MeetCompanionTests(unittest.TestCase):
    def test_tracks_multiple_tabs_and_expires_silent_clients(self):
        companion = MeetCompanion()
        token = companion.pair()
        with patch("sinwa.meet_companion.time.monotonic", return_value=1) as clock:
            self.assertFalse(companion.accept("https://example.com", token, {"tab": 1, "joined": True}))
            for tab in (1, 2):
                self.assertTrue(companion.accept(EXTENSION, token, {"tab": tab, "joined": True}))
            self.assertEqual(len(companion.meetings()), 2)
            companion.accept(EXTENSION, token, {"tab": 1, "joined": False})
            self.assertTrue(companion.meetings()[0]["id"].endswith(":2"))
            clock.return_value = 80
            self.assertFalse(companion.meetings())
        companion.pair()
        self.assertFalse(companion.accept(EXTENSION, token, {"tab": 2, "joined": True}))

    def test_http_link_cannot_access_main_api_or_be_paired_by_other_origins(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as http:
            thread = threading.Thread(target=http.serve_forever)
            thread.start()
            base = f"http://127.0.0.1:{http.server_port}"

            def post(path, headers=None, data=None, method="POST"):
                request = Request(base + path, headers=headers or {}, data=data, method=method)
                return urlopen(request, timeout=3)

            try:
                with post("/api/meet/pair", {"X-Sinwa-Token": server.TOKEN}) as response:
                    pairing = json.load(response)
                with post("/api/meet/heartbeat", {"Origin": EXTENSION, "Access-Control-Request-Method": "POST"},
                          method="OPTIONS") as response:
                    self.assertEqual(response.status, 204)
                    self.assertEqual(response.headers["Access-Control-Allow-Origin"], EXTENSION)
                with self.assertRaises(HTTPError):
                    post("/api/meet/pair", {"Origin": EXTENSION, "X-Sinwa-Token": server.TOKEN})
                headers = {"Origin": EXTENSION, "X-Sinwa-Meet-Token": pairing["token"]}
                payload = b'{"tab":12,"joined":true}'
                with self.assertRaises(HTTPError):
                    post("/api/asr/cache/clear", headers, data=payload)
                with post("/api/meet/heartbeat", headers, data=payload) as response:
                    self.assertEqual(response.status, 200)
                with post("/api/meet/status", {"X-Sinwa-Token": server.TOKEN}) as response:
                    self.assertEqual(len(json.load(response)["meetings"]), 1)
            finally:
                server.MEET_LINK.pair()
                http.shutdown()
                thread.join()
