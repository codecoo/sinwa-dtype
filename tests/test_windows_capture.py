import json
import queue
import sys
import threading
import unittest
import numpy as np
from types import SimpleNamespace
from unittest.mock import Mock, patch

from sinwa.windows import capture_audio, format_shortcut, preset_instruction, shortcut_presets
from sinwa.dictation_audio import SilenceGate


class WindowsCaptureTests(unittest.TestCase):
    def run_capture(self, cancelled=False, mode="raw"):
        events, stop, cancel = queue.Queue(), threading.Event(), threading.Event()
        closed = threading.Event()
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
                closed.set()

        sounddevice = SimpleNamespace(
            query_devices=lambda *args: {"default_samplerate": 48000}, InputStream=Microphone,
        )
        resample = Mock(return_value="resampled")
        def model_while_audio_is_queued():
            self.assertEqual(events.queue[0][0], "recording")
            self.assertTrue(closed.wait(1), "The microphone must close on stop even while the model loads")
            return model

        with patch.dict(sys.modules, {
            "sounddevice": sounddevice, "scipy": SimpleNamespace(),
            "scipy.signal": SimpleNamespace(resample_poly=resample),
        }), patch("sinwa.windows.asr_model", side_effect=model_while_audio_is_queued):
            capture_audio(events, stop, cancel, ["Sinwa"], 5, (123, 456),
                          shortcut_mode=mode, shortcut_model="qwen:latest")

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

    def test_silence_gate_preserves_audio_around_each_onset(self):
        gate = SilenceGate()
        quiet = np.zeros(1600, dtype="float32")
        speech = np.full(1600, 0.05, dtype="float32")
        self.assertTrue(all(not gate.feed(quiet) for _ in range(9)))
        onset = gate.feed(speech)
        self.assertEqual(len(onset), 4)
        self.assertIs(onset[-1], speech)
        self.assertTrue(all(len(gate.feed(quiet)) == 1 for _ in range(5)))
        self.assertEqual(gate.feed(quiet), [])
        self.assertEqual(len(gate.feed(speech)), 2)


    def test_shortcut_uses_local_model_and_preserves_original_on_timeout(self):
        with patch("sinwa.windows.read_json", return_value={"response": "Hello", "done_reason": "stop"}) as request:
            self.assertEqual(format_shortcut("สวัสดี", "en", "qwen:latest"), ("Hello", False))
            endpoint, payload = request.call_args.args
            self.assertEqual(endpoint, "http://127.0.0.1:11434/api/generate")
            self.assertEqual(payload["prompt"], "สวัสดี")
            self.assertEqual(request.call_args.kwargs["timeout"], 8)
        with patch("sinwa.windows.read_json", side_effect=TimeoutError):
            self.assertEqual(format_shortcut("สวัสดี", "en", "qwen:latest"), ("สวัสดี", True))

    def test_shortcut_rejects_cloud_models_and_cancelled_edit_never_delivers(self):
        with patch("sinwa.windows.read_json") as request:
            self.assertEqual(format_shortcut("Original", "en", "qwen:cloud"), ("Original", True))
            request.assert_not_called()
        with patch("sinwa.windows.format_shortcut", return_value=("Edited", False)) as edit:
            events, _, _, _ = self.run_capture(cancelled=True, mode="polish")
            edit.assert_not_called()
            self.assertEqual(events[-1], ("result", ((123, 456), "")))

    def test_context_can_select_a_preset_without_sending_the_window_title(self):
        presets = shortcut_presets(json.dumps([
            {"instruction": "Write checklist", "window": "Notepad"},
            {"instruction": "Write a paragraph", "window": ""},
            {"instruction": "", "window": "Browser"},
        ]))
        self.assertEqual(preset_instruction(presets, title="Draft - NOTEPAD"), "Write checklist")
        self.assertEqual(preset_instruction(presets, selected=1, title="Notepad"), "Write a paragraph")
        self.assertEqual(preset_instruction(presets, title="Browser"), "")
        with patch("sinwa.windows.read_json", return_value={"response": "Line 1\nLine 2"}) as request:
            result = format_shortcut("speech", "custom", "qwen:latest", presets[0]["instruction"])
            self.assertEqual(result, ("Line 1\nLine 2", False))
            self.assertIn("Write checklist", request.call_args.args[1]["system"])
            self.assertNotIn("Notepad", str(request.call_args))
