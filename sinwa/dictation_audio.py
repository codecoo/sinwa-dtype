"""Conservative, optional silence filtering for short dictation."""

from collections import deque


class SilenceGate:
    """Process 100 ms audio blocks and keep audio around the detected onset."""

    def __init__(self):
        self.lead = deque(maxlen=3)
        self.tail = 0
        self.noise = 0.001

    def feed(self, samples):
        rms = float((samples @ samples / samples.size) ** 0.5)
        if rms >= max(0.003, min(0.012, self.noise * 3)):
            self.tail = 5
            output = [*self.lead, samples]
            self.lead.clear()
            return output
        if self.tail:
            self.tail -= 1
            return [samples]
        self.noise = self.noise * 0.9 + rms * 0.1
        self.lead.append(samples)
        return []


def speech_window(samples, vad=None):
    """Trim the ends and soften long non-speech passages without shortening pauses."""
    import numpy as np

    if vad is None:
        try:
            import webrtcvad
        except ImportError:
            return samples
        vad = webrtcvad.Vad(2)
    frame = 320
    if samples.size < frame * 15:
        return samples
    pcm = np.rint(np.clip(samples, -1, 1) * 32767).astype("<i2")
    recent = deque(maxlen=8)
    quiet_runs = []
    quiet_start = None
    first = last = None
    for start in range(0, pcm.size, frame):
        block = pcm[start:start + frame]
        if block.size < frame:
            block = np.pad(block, (0, frame - block.size))
        active = vad.is_speech(block.tobytes(), 16000)
        if not active and quiet_start is None:
            quiet_start = start
        elif active and quiet_start is not None:
            if start - quiet_start >= 11200:
                quiet_runs.append((quiet_start, start))
            quiet_start = None
        recent.append(active)
        if sum(recent) >= 6:
            if first is None:
                first = start - (len(recent) - 1) * frame
            if active:
                last = start + frame
    if first is None:
        return samples[:0]
    lower, upper = max(0, first - 4800), min(samples.size, last + 6400)
    trimmed = samples[lower:upper]
    if not quiet_runs:
        return trimmed
    trimmed = trimmed.copy()
    fade = np.linspace(1.0, 0.2, 960, dtype=trimmed.dtype)
    for start, end in quiet_runs:
        if not first < start < end < last:
            continue
        # Keep the speech edges and soften only the center of a long pause.
        start, end = start - lower + 2560, end - lower - 2560
        trimmed[start:start + fade.size] *= fade
        trimmed[start + fade.size:end - fade.size] *= 0.2
        trimmed[end - fade.size:end] *= fade[::-1]
    return trimmed
