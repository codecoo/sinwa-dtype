"""Identify speakers on short live windows without delaying the ASR stream."""

from collections import deque
import threading

from .transcript import make_rows
from .worker import speaker_model

RATE = 16_000
OVERLAP = 6
BUSY = threading.Lock()
FINAL_QUEUE_SECONDS = 30


def match_speakers(turns, previous, next_id):
    """Keep a label when a speaker overlaps a label in the preceding window."""
    scores = {}
    for start, end, name in turns:
        for old_start, old_end, old_name in previous:
            overlap = min(end, old_end) - max(start, old_start)
            if overlap > 0:
                key = (name, old_name)
                scores[key] = scores.get(key, 0) + overlap
    assigned = {}
    scores = {pair: seconds for pair, seconds in scores.items() if seconds >= 0.35}
    if scores:
        from scipy.optimize import linear_sum_assignment

        names = sorted({name for name, _ in scores})
        old_names = sorted({name for _, name in scores})
        weights = [[scores.get((name, old_name), 0) for old_name in old_names] for name in names]
        rows, columns = linear_sum_assignment(weights, maximize=True)
        for row, column in zip(rows, columns):
            if weights[row][column] > 0:
                assigned[names[row]] = old_names[column]
    result = []
    for start, end, name in turns:
        if name not in assigned:
            assigned[name] = f"SPEAKER_{next_id:02d}"
            next_id += 1
        result.append((start, end, assigned[name]))
    return result, next_id


class LiveSpeakers:
    def __init__(self, expected=None):
        self.expected = expected
        self.audio = b""
        self.previous = []
        self.next_id = 0
        self.pending = deque(maxlen=4)
        self.worker = None

    def submit(self, pcm, words, start, *, final=False):
        prior_audio = self.audio
        self.audio = pcm[-OVERLAP * RATE * 4:]
        acquired = BUSY.acquire(blocking=False)
        if not acquired and not final:
            self.pending.append({"start": start, "status": "busy"})
            return
        target = self.process if acquired else self.process_final
        worker = threading.Thread(target=target, args=(prior_audio, pcm, words, start), daemon=True)
        try:
            worker.start()
            self.worker = worker
        except RuntimeError:
            if acquired:
                BUSY.release()
            self.pending.append({"start": start, "status": "unavailable"})

    def process_final(self, prior_audio, pcm, words, start):
        if BUSY.acquire(timeout=FINAL_QUEUE_SECONDS):
            self.process(prior_audio, pcm, words, start)
        else:
            self.pending.append({"start": start, "status": "busy"})

    def process(self, prior_audio, pcm, words, start):
        try:
            import numpy as np
            import torch

            overlap = len(prior_audio) / (RATE * 4)
            absolute = start - overlap
            # Skip label carry-over if a window was skipped or silence broke continuity.
            previous = [turn for turn in self.previous if turn[1] > absolute and turn[0] < start]
            data = np.frombuffer(prior_audio + pcm, dtype="<f4").copy()
            # A short window can contain only some of the meeting's participants.
            options = {"max_speakers": self.expected} if self.expected is not None else {}
            result = speaker_model()({"waveform": torch.from_numpy(data).unsqueeze(0), "sample_rate": RATE},
                                     **options)
            turns = [(absolute + turn.start, absolute + turn.end, name)
                     for turn, name in result.exclusive_speaker_diarization]
            mapped, self.next_id = match_speakers(turns, previous, self.next_id)
            self.previous = mapped
            shifted = [{**word, "start": start + word["start"], "end": start + word["end"]}
                       for word in words]
            rows = make_rows(shifted, mapped)
            self.pending.append({"start": start, "rows": rows, "status": "ready"})
        except Exception:
            self.pending.append({"start": start, "status": "unavailable"})
        finally:
            BUSY.release()

    def processing(self):
        return self.worker is not None and self.worker.is_alive()

    def updates(self):
        result = []
        while True:
            try:
                result.append(self.pending.popleft())
            except IndexError:
                return result
