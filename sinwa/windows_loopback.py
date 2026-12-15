"""Optional Windows output-device capture with a short renderer lease."""

from dataclasses import dataclass, field
import secrets
import tempfile
import threading
import time
import wave
from pathlib import Path


RATE = 16_000
LEASE_SECONDS = 12
SILENT_OUTPUT = "Windows system audio was silent. Check the meeting app's speaker device. The microphone recording is still available."


@dataclass
class OutputRecording:
    name: str
    path: Path
    stopped: threading.Event = field(default_factory=threading.Event)
    finished: threading.Event = field(default_factory=threading.Event)
    heartbeat: float = field(default_factory=time.monotonic)
    started: int = 0
    frames: int = 0
    has_signal: bool = False
    error: str = ""


class WindowsLoopback:
    def __init__(self):
        self.folder = tempfile.TemporaryDirectory(prefix="sinwa-output-")
        self.lock = threading.Lock()
        self.active = None
        self.recordings = {}

    def start(self):
        with self.lock:
            if self.active and not self.active.finished.is_set():
                raise ValueError("Windows system audio is already recording.")
            # A new capture supersedes the preceding completed output track.
            name = secrets.token_urlsafe(24)
            recording = OutputRecording(name, Path(self.folder.name) / (name + ".wav"))
            self.active = recording
            self.recordings[name] = recording
            while len(self.recordings) > 2:
                previous = next(iter(self.recordings))
                self.recordings[previous].path.unlink(missing_ok=True)
                self.recordings.pop(previous)
        threading.Thread(target=self.capture, args=(recording,), daemon=True).start()
        return name

    def capture(self, recording):
        try:
            import numpy as np
            import soundcard as sc
            from scipy.signal import resample_poly

            speaker = sc.default_speaker()
            if speaker is None:
                raise RuntimeError("No default Windows output device.")
            device = sc.get_microphone(id=speaker.id, include_loopback=True)
            with device.recorder(samplerate=48_000, blocksize=4800) as source, wave.open(str(recording.path), "wb") as stream:
                stream.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
                while (not recording.stopped.is_set() and time.monotonic() - recording.heartbeat < LEASE_SECONDS
                       and recording.frames < RATE * 90 * 60):
                    block = source.record(numframes=4800)
                    if recording.stopped.is_set() or time.monotonic() - recording.heartbeat >= LEASE_SECONDS:
                        break
                    if not len(block):
                        continue
                    if not recording.started:
                        recording.started = int(time.time() * 1000 - len(block) / 48)
                    mono = resample_poly(np.asarray(block).mean(axis=1), 1, 3)
                    pcm = (np.clip(np.nan_to_num(mono), -1, 1) * 32767).astype("<i2")
                    stream.writeframesraw(pcm.tobytes())
                    if not recording.has_signal:
                        recording.has_signal = bool(np.any(pcm))
                    recording.frames += pcm.size
        except Exception:
            recording.error = "Windows system audio stopped. The microphone recording is still available."
        finally:
            recording.finished.set()

    def heartbeat(self, identifier):
        with self.lock:
            recording = self.recordings.get(identifier)
            if recording and not recording.stopped.is_set() and not recording.finished.is_set():
                recording.heartbeat = time.monotonic()

    def stop(self, identifier, discard=False):
        with self.lock:
            recording = self.recordings.get(identifier)
        if not recording:
            return {"available": False}
        recording.stopped.set()
        if not recording.finished.wait(3):
            return {"available": False, "error": "Windows system audio did not finish in time."}
        if discard:
            recording.path.unlink(missing_ok=True)
            with self.lock:
                self.recordings.pop(identifier, None)
            return {"available": False}
        error = recording.error or (SILENT_OUTPUT if recording.frames and not recording.has_signal else "")
        return {"available": recording.has_signal, "error": error}

    def track(self, identifier):
        with self.lock:
            recording = self.recordings.get(identifier)
            if not recording or not recording.finished.is_set() or not recording.has_signal or not recording.path.is_file():
                raise ValueError("The Windows audio track is no longer available.")
            return recording

    def close(self):
        if self.active:
            self.active.stopped.set()
            if not self.active.finished.wait(3):
                return
        self.folder.cleanup()


def mix_filter(offset_ms):
    """Offset is positive when the system track started after the microphone."""
    if offset_ms >= 0:
        alignment = f"adelay={offset_ms}:all=1"
    else:
        alignment = f"atrim=start={-offset_ms / 1000:.3f},asetpts=PTS-STARTPTS"
    return f"[1:a]{alignment}[system];[0:a][system]amix=inputs=2:duration=first"
