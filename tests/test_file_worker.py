import json
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from sinwa.asr_process import FileWorker


class FileWorkerTests(unittest.TestCase):
    def test_reuses_process_restarts_after_cancellation_and_expires_when_idle(self):
        lock = threading.Lock()
        client = FileWorker(lock, idle_seconds=0.5)
        fixtures = str(Path(__file__).resolve().parent / "fixtures")
        self.addCleanup(client.close)
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {"PYTHONPATH": fixtures}):
            destination = Path(directory) / "result.json"
            options = {"boost": [], "separate": False}
            for _ in range(2):
                client.run({"cancelled": False}, "fixture.wav", destination, options, "assets")
                self.assertEqual(json.loads(destination.read_text(encoding="utf-8"))["text"], "สวัสดีครับ Hello")
                if _ == 0:
                    warmed = client.process
                else:
                    self.assertIs(client.process, warmed)

            state = {"cancelled": False}

            def cancel():
                deadline = time.monotonic() + 4
                while time.monotonic() < deadline:
                    with lock:
                        if process := state.get("process"):
                            state["cancelled"] = True
                            process.kill()
                            return
                    time.sleep(0.01)

            canceller = threading.Thread(target=cancel)
            canceller.start()
            try:
                with self.assertRaisesRegex(ValueError, "ยกเลิก"):
                    client.run(state, "fixture.wav", destination, {**options, "boost": ["delay"]}, "assets", timeout=5)
            finally:
                canceller.join()
            self.assertIsNotNone(warmed.poll())
            client.run({"cancelled": False}, "fixture.wav", destination, options, "assets")
            replacement = client.process
            self.assertIsNot(replacement, warmed)
            replacement.wait(timeout=4)
            self.assertIsNotNone(replacement.poll())
