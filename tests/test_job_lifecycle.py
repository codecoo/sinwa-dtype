import http.client
import json
import threading
import time
import unittest
import uuid
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from sinwa import server


class JobLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.app = server.SinwaServer(("127.0.0.1", 0), server.Handler)
        runner = threading.Thread(target=self.app.serve_forever)
        runner.start()
        self.addCleanup(self.app.server_close)
        self.addCleanup(runner.join)
        self.addCleanup(self.app.shutdown)
        self.headers = {"X-Sinwa-Token": server.TOKEN}

    def request(self, path, body=None, headers=None):
        with self.connection() as client:
            client.request("POST", path, body, {**self.headers, **(headers or {})})
            response = client.getresponse()
            return response.status, json.load(response)

    def connection(self):
        return closing(http.client.HTTPConnection("127.0.0.1", self.app.server_port, timeout=3))

    def test_cancelled_partial_upload_releases_the_slot_and_clears_progress(self):
        for endpoint in ("transcribe", "text"):
            with self.subTest(endpoint=endpoint):
                identifier = str(uuid.uuid4())
                progress_path = "/api/progress/" + identifier
                with self.connection() as upload:
                    upload.putrequest("POST", "/api/" + endpoint)
                    upload.putheader("X-Sinwa-Token", self.headers["X-Sinwa-Token"])
                    upload.putheader("X-Job", identifier)
                    upload.putheader("Content-Length", "32")
                    upload.endheaders(b"part")
                    deadline = time.monotonic() + 3
                    while True:
                        status, progress = self.request(progress_path)
                        if progress.get("receivedBytes") == 4:
                            break
                        if time.monotonic() >= deadline:
                            self.fail(f"Upload never reported progress: {progress}")
                        time.sleep(0.02)
                    self.assertEqual((status, progress["totalBytes"]), (200, 32))
                    self.assertEqual(self.request("/api/cancel/" + identifier), (200, {}))
                    with self.assertRaises(ConnectionError):
                        upload.getresponse()
                deadline = time.monotonic() + 3
                while (result := self.request(progress_path)) != (200, {"stage": None}):
                    if time.monotonic() >= deadline:
                        self.fail(f"Cancelled upload still occupied the slot: {result}")
                    time.sleep(0.02)

    def test_decode_limit_rejects_partial_pcm_before_speech_recognition(self):
        def decode(state, command, stderr, timeout):
            self.assertIn("-protocol_whitelist", command)
            self.assertEqual(command[command.index("-protocol_whitelist") + 1], "file")
            self.assertIn("-format_whitelist", command)
            self.assertEqual(command[command.index("-fs") + 1], "64")
            Path(command[-1]).write_bytes(bytes(64))

        identifier = str(uuid.uuid4())
        with patch.object(server, "MAX_AUDIO", 64), patch.object(server.Handler, "run_job", side_effect=decode), \
                patch.object(self.app.file_worker, "run") as recognize:
            status, data = self.request("/api/transcribe", b"audio", {"X-Job": identifier, "X-ASR-Cache": "0"})
        self.assertEqual(status, 400)
        self.assertIn("decoded audio exceeds", data["error"])
        recognize.assert_not_called()
        self.assertEqual(self.request("/api/progress/" + identifier), (200, {"stage": None}))
