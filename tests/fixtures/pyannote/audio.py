from pathlib import Path
from types import SimpleNamespace


class Pipeline:
    @classmethod
    def from_pretrained(cls, identifier, *, token=None):
        assert identifier == "pyannote/speaker-diarization-community-1" or Path(identifier).name == "community-1"
        return cls()

    def __call__(self, audio, *, num_speakers=None):
        assert num_speakers in (None, 2)
        assert audio["sample_rate"] == 16000
        assert audio["waveform"] == "test tensor"
        return SimpleNamespace(exclusive_speaker_diarization=[
            (SimpleNamespace(start=0.0, end=0.6), "SPEAKER_00"),
            (SimpleNamespace(start=0.6, end=0.9), "SPEAKER_01"),
        ])
