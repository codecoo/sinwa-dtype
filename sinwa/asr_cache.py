"""Bounded, in-memory cache of successful transcripts for this app session."""

from collections import OrderedDict
import threading
import time


class TranscriptCache:
    def __init__(self, *, max_bytes=8 * 1024 * 1024, ttl=1800):
        self.max_bytes = max_bytes
        self.ttl = ttl
        self.items = OrderedDict()
        self.size = 0
        self.generation = 0
        self.lock = threading.Lock()

    def get(self, key):
        with self.lock:
            item = self.items.pop(key, None)
            if item is None:
                return None
            timestamp, data = item
            if time.monotonic() - timestamp < self.ttl:
                self.items[key] = item
                return data
            self.size -= len(data)
            return None

    def put(self, key, data, generation):
        with self.lock:
            if generation != self.generation or len(data) > self.max_bytes:
                return
            old = self.items.pop(key, None)
            if old:
                self.size -= len(old[1])
            while self.size + len(data) > self.max_bytes:
                self.size -= len(self.items.popitem(last=False)[1][1])
            self.items[key] = (time.monotonic(), data)
            self.size += len(data)

    def clear(self):
        with self.lock:
            self.items.clear()
            self.size = 0
            self.generation += 1
            return {"entries": 0, "bytes": 0}

    def stats(self):
        with self.lock:
            now = time.monotonic()
            expired = [key for key, (timestamp, _) in self.items.items() if now - timestamp >= self.ttl]
            for key in expired:
                self.size -= len(self.items.pop(key)[1])
            return {"entries": len(self.items), "bytes": self.size}
