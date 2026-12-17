import json
import platform
import threading
import unittest
import urllib.request

from sinwa.mac_meetings import mac_window_hints
from sinwa.meeting_detection import app_window
from sinwa.macos import MacHandler
from sinwa.server import SinwaServer


class MacDesktopTests(unittest.TestCase):
    def test_native_hints_require_a_matching_application_and_drop_window_titles(self):
        self.assertEqual(app_window("ms-teams.exe", "Daily stand-up"), "Microsoft Teams")
        self.assertEqual(app_window("msedge.exe", "Meet - abc-defg-hij"), "Google Meet")
        self.assertEqual(app_window("notepad.exe", "Google Meet"), "")
        self.assertEqual(app_window("chrome.exe", "Google Meet - Google Search - Google Chrome"), "")
        entries = [{"kCGWindowNumber": 42, "kCGWindowLayer": 0, "kCGWindowOwnerName": "Microsoft Teams",
                    "kCGWindowName": "Meeting | Project review | Microsoft Teams"},
                   {"kCGWindowNumber": 50, "kCGWindowLayer": 0, "kCGWindowOwnerName": "Safari",
                    "kCGWindowName": "Meet - abc-defg-hij"},
                   {"kCGWindowNumber": 51, "kCGWindowLayer": 2, "kCGWindowOwnerName": "Microsoft Teams"},
                   {"kCGWindowNumber": 52, "kCGWindowLayer": 0, "kCGWindowOwnerName": "Notes",
                    "kCGWindowName": "Google Meet"}]
        self.assertEqual(mac_window_hints(entries), {"42": "Microsoft Teams", "50": "Google Meet"})

    def test_mac_teams_owner_or_chat_is_not_a_call(self):
        for owner in ("Microsoft Teams", "Microsoft Teams (work or school)", "Safari"):
            for title in ("", "General | Microsoft Teams", "Chat | Project | Microsoft Teams", "Microsoft Teams"):
                self.assertFalse(app_window(owner, title))
        self.assertEqual(app_window("Microsoft Teams", "Call with Alex"), "Microsoft Teams")
        self.assertEqual(app_window("ms-teams.exe", "Weekly sync", check_controls=True), "Microsoft Teams")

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
