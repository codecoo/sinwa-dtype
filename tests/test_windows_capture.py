import json
import queue
import sys
import threading
import time
import unittest
import numpy as np
from types import SimpleNamespace
from unittest.mock import Mock, patch

from sinwa.windows import (DICTATION_MIC_CHANGED, DICTATION_MIC_RECOVERED, DICTATION_NO_AUDIO,
                           DictationStop, capture_audio, format_shortcut,
                           preset_instruction, shortcut_presets)
from sinwa.dictation_audio import SilenceGate, speech_window


class WindowsCaptureTests(unittest.TestCase):
    def run_capture(self, cancelled=False, mode="raw", blocks=1, overflow=False,
                    final_text="สวัสดี Hello", manual_stop=True, reach_wall_limit=False):
        events, stop, cancel = queue.Queue(), DictationStop(), threading.Event()
        closed = threading.Event()
        if cancelled:
            cancel.set()
        fake_audio = Mock()
        fake_audio.__getitem__ = Mock(return_value=Mock(copy=Mock(return_value="pcm")))
        live = Mock()
        live.feed.return_value = {"text": "สวัสดี"}
        live.finish.return_value = {"text": final_text}
        model = Mock(stream=Mock(return_value=live))
        clock_offset = 0

        class Microphone:
            latency = 0
            def __init__(self, **options):
                self.options = options

            def __enter__(self):
                nonlocal clock_offset
                self.active = True
                for index in range(blocks):
                    status = SimpleNamespace(input_overflow=overflow and index == 0)
                    self.options["callback"](fake_audio, 4800, None, status)
                if manual_stop:
                    stop.set()
                if reach_wall_limit:
                    clock_offset = 121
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
        }), patch("sinwa.windows.asr_model", side_effect=model_while_audio_is_queued), patch(
            "sinwa.windows.time", SimpleNamespace(monotonic=lambda: time.monotonic() + clock_offset, time=time.time),
        ):
            capture_audio(events.put, stop, cancel, ["Sinwa"], 5, (123, 456),
                          shortcut_mode=mode, shortcut_model="qwen:latest", recognition_mode="live")

        return list(events.queue), model, live, resample

    def test_resamples_pending_pcm_and_returns_final_dictation(self):
        events, model, live, resample = self.run_capture()
        model.stream.assert_called_once_with(boost=["Sinwa"])
        resample.assert_called_once_with("pcm", 1, 3)
        live.feed.assert_called_once_with("resampled")
        self.assertEqual(events[-1], ("result", ((123, 456), "สวัสดี Hello")))

    def test_cancels_without_finalizing_or_returning_text(self):
        events, _, live, resample = self.run_capture(cancelled=True, overflow=True)
        resample.assert_not_called()
        live.finish.assert_not_called()
        self.assertEqual(events[-1], ("result", ((123, 456), "")))

    def test_keeps_more_than_twenty_seconds_of_audio_while_model_loads(self):
        events, _, live, resample = self.run_capture(blocks=250)
        self.assertEqual(resample.call_count, 250)
        self.assertEqual(live.feed.call_count, 250)
        self.assertEqual(events[-1], ("result", ((123, 456), "สวัสดี Hello")))

    def test_stops_at_capture_limit_and_drains_buffer(self):
        with patch("sinwa.windows.DICTATION_LIMIT_SECONDS", 1):
            events, _, live, _ = self.run_capture(blocks=15, manual_stop=False)
        self.assertIn(("capture-limit", None), events)
        self.assertEqual(live.feed.call_count, 10)
        self.assertEqual(events[-1], ("result", ((123, 456), "สวัสดี Hello")))

    def test_model_can_finish_loading_after_the_recording_deadline(self):
        events, _, live, _ = self.run_capture(manual_stop=False, reach_wall_limit=True)
        self.assertIn(("capture-limit", None), events)
        live.feed.assert_called_once()
        self.assertEqual(events[-1], ("result", ((123, 456), "สวัสดี Hello")))

    def assert_microphone_closes_during_inference(self, discard):
        events, stop, cancel = queue.Queue(), DictationStop(), threading.Event()
        feeding, release_feed, closed = threading.Event(), threading.Event(), threading.Event()
        live = Mock()
        live.finish.return_value = {"text": "Finished text"}

        def slow_feed(_):
            feeding.set()
            self.assertTrue(release_feed.wait(3))
            return {"text": "Discard this text"}

        live.feed.side_effect = slow_feed

        class Microphone:
            latency = 0
            active = True

            def __init__(self, callback, **options):
                self.callback = callback

            def __enter__(self):
                samples = np.ones((1600, 1), dtype="float32")
                self.callback(samples, 1600, None, SimpleNamespace(input_overflow=False))
                return self

            def __exit__(self, *args):
                closed.set()

        sounddevice = SimpleNamespace(
            query_devices=lambda *args: {"default_samplerate": 16000}, InputStream=Microphone,
        )
        with patch.dict(sys.modules, {
            "sounddevice": sounddevice, "scipy": SimpleNamespace(),
            "scipy.signal": SimpleNamespace(resample_poly=Mock(side_effect=AssertionError("Unexpected resampling"))),
        }), patch(
            "sinwa.windows.asr_model", return_value=Mock(stream=Mock(return_value=live)),
        ):
            capture = threading.Thread(target=capture_audio, args=(events.put, stop, cancel, [], None, None),
                                       kwargs={"recognition_mode": "live"})
            capture.start()
            try:
                self.assertTrue(feeding.wait(2), list(events.queue))
                if discard:
                    cancel.set()
                stop.set()
                self.assertTrue(closed.wait(1))
                self.assertTrue(capture.is_alive())
            finally:
                release_feed.set()
                capture.join(3)
        if discard:
            live.finish.assert_not_called()
        else:
            live.finish.assert_called_once()
        self.assertEqual(list(events.queue)[-1], ("result", (None, "" if discard else "Finished text")))

    def test_cancel_closes_microphone_while_inference_is_blocked(self):
        self.assert_microphone_closes_during_inference(discard=True)

    def test_stop_closes_microphone_while_inference_is_blocked(self):
        self.assert_microphone_closes_during_inference(discard=False)

    def test_stop_keeps_only_the_buffered_samples_captured_before_stop(self):
        events, stop, cancel = queue.Queue(), DictationStop(), threading.Event()
        live = Mock()
        live.feed.return_value = live.finish.return_value = {"text": "Last word"}
        clock = [100.0]

        class Microphone:
            latency = 0.2
            active = True

            def __init__(self, callback, **options):
                self.callback = callback

            def __enter__(self):
                status = SimpleNamespace(input_overflow=False)
                self.callback(np.zeros((1600, 1)), 1600, None, status)
                stop.set()
                clock[0] += 0.125
                # Half this frame precedes Stop. The following frame is entirely after it.
                self.callback(np.ones((1600, 1)), 1600,
                              SimpleNamespace(currentTime=10.125, inputBufferAdcTime=9.95), status)
                self.callback(np.ones((1600, 1)), 1600,
                              SimpleNamespace(currentTime=10.125, inputBufferAdcTime=10.05), status)
                return self

            def __exit__(self, *args):
                pass

        sounddevice = SimpleNamespace(
            query_devices=lambda *args: {"default_samplerate": 16000}, InputStream=Microphone,
        )
        with patch.dict(sys.modules, {
            "sounddevice": sounddevice, "scipy": SimpleNamespace(),
            "scipy.signal": SimpleNamespace(resample_poly=Mock(side_effect=AssertionError("Unexpected resampling"))),
        }), patch(
            "sinwa.windows.asr_model", return_value=Mock(stream=Mock(return_value=live)),
        ), patch("sinwa.windows.time", SimpleNamespace(monotonic=lambda: clock[0], time=time.time)):
            capture_audio(events.put, stop, cancel, [], None, None, recognition_mode="live")
        self.assertEqual(live.feed.call_count, 2, list(events.queue))
        self.assertAlmostEqual(live.feed.call_args.args[0].size, 800, delta=1)
        self.assertEqual(list(events.queue)[-1], ("result", (None, "Last word")))

    def assert_whole_waveform_is_decoded(self, disconnected):
        events, stop, cancel = queue.Queue(), DictationStop(), threading.Event()
        model = Mock()
        model.transcribe.return_value = {"text": "ทดสอบเสียงภาษาไทย"}

        class Microphone:
            latency = 0
            active = True

            def __init__(self, callback, **options):
                self.callback = callback

            def __enter__(self):
                for level in (0.0, 0.1, 0.2):
                    self.callback(np.full((4800, 1), level, dtype="float32"), 4800, None,
                                  SimpleNamespace(input_overflow=False))
                if disconnected:
                    self.active = False
                else:
                    stop.set()
                return self

            def __exit__(self, *args):
                pass

        resample = Mock(return_value=np.array([0.1, 0.2], dtype="float32"))
        sounddevice = SimpleNamespace(
            query_devices=lambda *args: {"default_samplerate": 48000}, InputStream=Microphone,
        )
        with patch.dict(sys.modules, {
            "sounddevice": sounddevice, "scipy": SimpleNamespace(),
            "scipy.signal": SimpleNamespace(resample_poly=resample),
        }), patch("sinwa.windows.asr_model", return_value=model), patch("sinwa.windows.format_shortcut") as format_text:
            capture_audio(events.put, stop, cancel, ["สินวา"], None, None, filter_silence=True,
                          shortcut_mode="polish" if disconnected else "raw")
        format_text.assert_not_called()
        resample.assert_called_once()
        samples, up, down = resample.call_args.args
        np.testing.assert_allclose(samples.reshape(3, 4800)[:, 0], [0.0, 0.1, 0.2])
        self.assertEqual((up, down), (1, 3))
        model.stream.assert_not_called()
        model.transcribe.assert_called_once_with(resample.return_value, boost=["สินวา"])
        self.assertEqual(list(events.queue)[-1], ("result", (None, "ทดสอบเสียงภาษาไทย")))
        if disconnected:
            self.assertIn(("capture-ended", None), list(events.queue))
            self.assertEqual(list(events.queue)[-2], ("audio-gap", DICTATION_MIC_RECOVERED))

    def test_default_dictation_decodes_the_whole_waveform_with_one_resample(self):
        self.assert_whole_waveform_is_decoded(disconnected=False)

    def test_recovers_captured_dictation_when_input_disconnects(self):
        self.assert_whole_waveform_is_decoded(disconnected=True)

    def test_reassigned_microphone_index_does_not_capture_the_wrong_input(self):
        events = queue.Queue()
        input_stream = Mock()
        sounddevice = SimpleNamespace(query_devices=lambda *args: {"name": "Dock microphone"}, InputStream=input_stream)
        with patch.dict(sys.modules, {
            "sounddevice": sounddevice, "scipy": SimpleNamespace(),
            "scipy.signal": SimpleNamespace(resample_poly=Mock()),
        }):
            capture_audio(events.put, DictationStop(), threading.Event(), [], 4, None, expected_device="Headset")
        input_stream.assert_not_called()
        self.assertEqual(list(events.queue), [("error", DICTATION_MIC_CHANGED)])

    def test_reports_input_overflow_and_returns_unedited_recovered_text(self):
        with patch("sinwa.windows.format_shortcut") as edit:
            events, _, live, _ = self.run_capture(blocks=3, overflow=True, mode="polish")
        edit.assert_not_called()
        self.assertEqual(live.feed.call_count, 3)
        self.assertEqual(events[-2:], [("audio-gap", None), ("result", ((123, 456), "สวัสดี Hello"))])

    def test_reports_input_overflow_if_no_text_can_be_recovered(self):
        events, _, _, _ = self.run_capture(overflow=True, final_text=" ")
        self.assertEqual(events[-1], ("error", DICTATION_NO_AUDIO))

    def test_voice_window_rejects_isolated_noise_and_keeps_interior_pauses(self):
        vad = SimpleNamespace(is_speech=lambda block, rate: abs(np.frombuffer(block, dtype="<i2")[0]) > 2000)
        frame = 320
        clip = np.repeat(np.array([0] * 60 + [0.5] + [0] * 60, dtype="float32"), frame)
        self.assertEqual(speech_window(clip, vad).size, 0)
        voice = np.repeat(np.array([0] * 60 + [0.1] * 12 + [0.01] * 50 + [0.2] * 12 + [0] * 60,
                                   dtype="float32"), frame)
        trimmed = speech_window(voice, vad)
        self.assertLess(trimmed.size, voice.size)
        spoken = np.flatnonzero(trimmed > 0.05)
        self.assertEqual(spoken.size, 24 * frame)
        self.assertEqual(np.diff(spoken).max(), 50 * frame + 1)
        self.assertAlmostEqual(float(trimmed[(spoken[0] + spoken[-1]) // 2]), 0.002)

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
        with patch("sinwa.providers.read_json", return_value={"response": "Hello", "done_reason": "stop"}) as request:
            self.assertEqual(format_shortcut("สวัสดี", "en", "qwen:latest"), ("Hello", False))
            endpoint, payload = request.call_args.args
            self.assertEqual(endpoint, "http://127.0.0.1:11434/api/generate")
            self.assertEqual(payload["prompt"], "สวัสดี")
            self.assertEqual(request.call_args.kwargs["timeout"], 8)
        with patch("sinwa.providers.read_json", side_effect=TimeoutError):
            self.assertEqual(format_shortcut("สวัสดี", "en", "qwen:latest"), ("สวัสดี", True))

    def test_shortcut_rejects_cloud_models_and_cancelled_edit_never_delivers(self):
        with patch("sinwa.providers.read_json") as request:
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
        with patch("sinwa.providers.read_json", return_value={"response": "Line 1\nLine 2"}) as request:
            result = format_shortcut("speech", "custom", "qwen:latest", presets[0]["instruction"])
            self.assertEqual(result, ("Line 1\nLine 2", False))
            self.assertIn("Write checklist", request.call_args.args[1]["system"])
            self.assertNotIn("Notepad", str(request.call_args))
