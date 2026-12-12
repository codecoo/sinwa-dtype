"""Bounded Paxa streams for optional live meeting captions."""

import secrets
import threading
import time

from .live_speakers import LiveSpeakers
from .worker import asr_model

RATE = 16_000
CHUNK_BYTES = RATE * 4
WINDOW_SAMPLES = 20 * RATE
IDLE_SECONDS = 30


class CaptionSession:
    def __init__(self, vocabulary, *, speakers=False, translate=False, expected=None):
        self.id = secrets.token_urlsafe(24)
        self.vocabulary = vocabulary
        self.running = threading.Lock()
        self.touched = time.monotonic()
        self.stream = None
        self.samples = 0
        self.offset = 0
        self.window_samples = min(WINDOW_SAMPLES, 10 * RATE) if translate else WINDOW_SAMPLES
        self.speakers = LiveSpeakers(expected) if speakers else None
        self.pcm = bytearray()

    def feed(self, pcm):
        import numpy as np

        if len(pcm) != CHUNK_BYTES:
            raise ValueError("Invalid live caption audio.")
        samples = np.frombuffer(pcm, dtype="<f4")
        if not np.isfinite(samples).all():
            raise ValueError("Invalid live caption audio.")
        if not self.running.acquire(blocking=False):
            raise ValueError("A live caption chunk is already processing.")
        try:
            if self.stream is None:
                self.stream = asr_model().stream(boost=self.vocabulary or None)
            result = self.stream.feed(samples)
            self.samples += samples.size
            final = self.samples >= self.window_samples
            if self.speakers:
                self.pcm.extend(pcm)
            start = self.offset / RATE
            if final:
                result = self.stream.finish()
                self.stream = None
                self.offset += self.samples
                self.samples = 0
                if self.speakers:
                    self.speakers.submit(bytes(self.pcm), result.get("words", []), start)
                    self.pcm.clear()
            response = {"text": result["text"], "final": final, "start": start}
            if self.speakers:
                response["speakerUpdates"] = self.speakers.updates()
            return response
        finally:
            self.running.release()


class CaptionService:
    def __init__(self):
        self.lock = threading.Lock()
        self.session = None

    def start(self, vocabulary, *, speakers=False, translate=False, expected=None):
        with self.lock:
            if self.session and time.monotonic() - self.session.touched < IDLE_SECONDS:
                raise ValueError("Live captions are already running.")
            self.session = CaptionSession(vocabulary, speakers=speakers, translate=translate, expected=expected)
            return self.session.id

    def feed(self, identifier, pcm):
        with self.lock:
            session = self.session
            if not session or session.id != identifier:
                raise ValueError("This live caption session has ended.")
            session.touched = time.monotonic()
        return session.feed(pcm)

    def close(self, identifier):
        with self.lock:
            if self.session and self.session.id == identifier:
                self.session = None
