import queue
import sys
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from sinwa.windows import capture_audio


class WindowsCaptureTests(unittest.TestCase):
    def run_capture(self, cancelled=False):
        events, stop, cancel = queue.Queue(), threading.Event(), threading.Event()
        if cancelled:
            cancel.set()
        fake_audio = Mock()
        fake_audio.__getitem__ = Mock(return_value=Mock(copy=Mock(return_value="pcm")))
        live = Mock()
        live.feed.return_value = {"text": "สวัสดี"}
        live.finish.return_value = {"text": "สวัสดี Hello"}
        model = Mock(stream=Mock(return_value=live))

        class Microphone:
            def __init__(self, **options):
                self.options = options

            def __enter__(self):
                self.options["callback"](fake_audio, 4800, None, SimpleNamespace(input_overflow=False))
                stop.set()
                return self

            def __exit__(self, *args):
                pass

        sounddevice = SimpleNamespace(
            query_devices=lambda *args: {"default_samplerate": 48000}, InputStream=Microphone,
        )
        resample = Mock(return_value="resampled")
        with patch.dict(sys.modules, {
            "sounddevice": sounddevice, "scipy": SimpleNamespace(),
            "scipy.signal": SimpleNamespace(resample_poly=resample),
        }), patch("sinwa.windows.asr_model", return_value=model):
            capture_audio(events, stop, cancel, ["Sinwa"], 5, (123, 456))

        return list(events.queue), model, live, resample

    def test_resamples_pending_pcm_and_returns_final_dictation(self):
        events, model, live, resample = self.run_capture()
        model.stream.assert_called_once_with(boost=["Sinwa"])
        resample.assert_called_once_with("pcm", 1, 3)
        live.feed.assert_called_once_with("resampled")
        self.assertEqual(events[-1], ("result", ((123, 456), "สวัสดี Hello")))

    def test_cancels_without_finalizing_or_returning_text(self):
        events, _, live, resample = self.run_capture(cancelled=True)
        resample.assert_not_called()
        live.finish.assert_not_called()
        self.assertEqual(events[-1], ("result", ((123, 456), "")))
