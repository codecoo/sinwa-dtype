"""Short-lived Google Meet tab signals from a locally paired browser extension."""

import re
import secrets
import threading
import time


def extension_origin(value):
    return bool(re.fullmatch(r"chrome-extension://[a-p]{32}", value or ""))


class MeetCompanion:
    ttl = 75

    def __init__(self):
        self.token = secrets.token_urlsafe(32)
        self.links = {}
        self.lock = threading.Lock()

    def pair(self):
        with self.lock:
            self.links.clear()
            self.token = secrets.token_urlsafe(32)
            return self.token

    def _prune(self):
        now = time.monotonic()
        self.links = {key: value for key, value in self.links.items() if now - value[0] < self.ttl}

    def accept(self, origin, token, payload):
        if not extension_origin(origin) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
            return False
        with self.lock:
            if not secrets.compare_digest(token, self.token):
                return False
            if not isinstance(payload, dict) or set(payload) != {"tab", "joined"}:
                raise ValueError("Invalid Meet signal.")
            tab, joined = payload["tab"], payload["joined"]
            if type(tab) is not int or not 0 <= tab < 2**32 or not isinstance(joined, bool):
                raise ValueError("Invalid Meet signal.")
            self._prune()
            key = (origin, tab)
            if joined:
                if len(self.links) >= 64 and key not in self.links:
                    raise ValueError("Too many meeting tabs.")
                session = self.links[key][1] if key in self.links else secrets.token_hex(8)
                self.links[key] = (time.monotonic(), session)
            else:
                self.links.pop(key, None)
            return True

    def meetings(self):
        with self.lock:
            self._prune()
            return [{"id": f"meet:{session}:{tab}", "app": "Google Meet", "confirmed": True}
                    for (_, tab), (_, session) in self.links.items()]
