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
