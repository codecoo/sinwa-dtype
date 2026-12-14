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
FINAL_SPEAKER_RETENTION_SECONDS = 90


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

        if not 0 < len(pcm) <= CHUNK_BYTES or len(pcm) % 4:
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
                result = self.finish_window(start)
            response = {"text": result["text"], "final": final, "start": start}
            if self.speakers:
                response["speakerUpdates"] = self.speakers.updates()
            return response
        finally:
            self.running.release()

    def finish_window(self, start, *, final_window=False):
        result = self.stream.finish()
        self.stream = None
        self.offset += self.samples
        self.samples = 0
        if self.speakers:
            if result["text"].strip():
                self.speakers.submit(bytes(self.pcm), result.get("words", []), start, final=final_window)
            self.pcm.clear()
        return result

    def finish(self):
        with self.running:
            start = self.offset / RATE
            text = self.finish_window(start, final_window=True)["text"] if self.stream else ""
            response = {"text": text, "final": True, "start": start}
            if self.speakers:
                response.update(self.speaker_updates())
            return response

    def speaker_updates(self):
        # Sample thread state before draining, so a result published just after
        # draining always has a follow-up request.
        return {"speakersPending": self.speakers.processing(), "speakerUpdates": self.speakers.updates()}


class CaptionService:
    def __init__(self):
        self.lock = threading.Lock()
        self.session = None
        self.finished = {}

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

    def finish(self, identifier):
        with self.lock:
            session = self.session
            if not session or session.id != identifier:
                raise ValueError("This live caption session has ended.")
            self.session = None
        response = session.finish()
        if response.get("speakersPending"):
            with self.lock:
                now = time.monotonic()
                self.finished = {key: value for key, value in self.finished.items() if value[0] > now}
                if len(self.finished) >= 8:
                    self.finished.pop(next(iter(self.finished)))
                self.finished[identifier] = (now + FINAL_SPEAKER_RETENTION_SECONDS, session)
        return response

    def speaker_updates(self, identifier):
        with self.lock:
            expiry, session = self.finished.get(identifier, (0, None))
            if session is None or expiry <= time.monotonic():
                self.finished.pop(identifier, None)
                return {"speakersPending": False, "speakerUpdates": []}
            response = session.speaker_updates()
            if not response["speakersPending"]:
                self.finished.pop(identifier)
            return response

    def close(self, identifier):
        with self.lock:
            self.finished.pop(identifier, None)
            if self.session and self.session.id == identifier:
                self.session = None
