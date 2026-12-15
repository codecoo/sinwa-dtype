from array import array
from contextlib import nullcontext
from importlib.util import find_spec
import math
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import Mock, patch
import wave

from sinwa.live_speakers import match_speakers
from sinwa.meeting_detection import MeetingWindows, meeting_candidates
from sinwa.server import Handler, SinwaServer, TOKEN
from sinwa.windows_clipboard import ClipboardHistory, CF_DIB, CF_HDROP, CF_UNICODETEXT, WindowsClipboard
from sinwa.windows_loopback import OutputRecording, SILENT_OUTPUT, WindowsLoopback, mix_filter


class FeatureBacklogTests(unittest.TestCase):
    def test_meet_confirmation_links_only_an_unambiguous_title_hint(self):
        hint = {"id": "42", "app": "Google Meet"}
        joined = {"id": "meet:extension:1", "app": "Google Meet", "confirmed": True}
        self.assertEqual(meeting_candidates([hint], []), [{**hint, "confirmed": False}])
        self.assertEqual(meeting_candidates([hint], [joined]), [{**joined, "replaces": "42"}])
        self.assertEqual(meeting_candidates([hint, {**hint, "id": "43"}], [joined]), [joined])
        self.assertNotIn("replaces", meeting_candidates([hint], [joined, {**joined, "id": "meet:extension:2"}])[0])

    def test_tracks_each_window_and_debounces_the_recording_target(self):
        observations = MeetingWindows()
        one = {"42": "Zoom"}
        both = {**one, "90": "Google Meet"}
        self.assertEqual(observations.update(one), [])
        self.assertEqual(observations.update(both), [{"id": "42", "app": "Zoom"}])
        self.assertEqual(len(observations.update(both)), 2)
        for _ in range(3):
            self.assertEqual(len(observations.update({"90": "Google Meet"})), 2)
        self.assertEqual(observations.update({"90": "Google Meet"}), [{"id": "90", "app": "Google Meet"}])

    def test_live_speaker_matching_recovers_ids_from_overlapping_turns(self):
        previous = [(15, 17, "SPEAKER_00"), (17, 19, "SPEAKER_01")]
        current = [(15, 17.1, "new_b"), (17.2, 21, "new_a"), (21, 23, "new_c")]
        rows, count = match_speakers(current, previous, 2)
        self.assertEqual([row[2] for row in rows], ["SPEAKER_00", "SPEAKER_01", "SPEAKER_02"])
        self.assertEqual(count, 3)
        self.assertEqual(match_speakers([(30, 32, "a")], previous, 3)[0], [(30, 32, "SPEAKER_03")])

    def test_clipboard_retains_all_three_formats_within_the_session_budget(self):
        history = ClipboardHistory(capacity=8, limit=2)
        history.add(CF_UNICODETEXT, b"text", "sample")
        history.add(CF_DIB, b"djib", "")
        self.assertEqual([item.kind for item in history.items], ["image", "text"])
        history.add(CF_HDROP, b"path", "meeting.wav")
        self.assertEqual([item.kind for item in history.items], ["files", "image"])
        history.add(CF_DIB, b"djib", "")
        self.assertEqual([item.kind for item in history.items], ["image", "files"])
        self.assertEqual(history.size, 8)
        history.remove(history.items[0].identifier)
        self.assertEqual(history.size, 4)

    def test_output_alignment_uses_a_delay_or_trims_an_early_track(self):
        self.assertIn("adelay=360:all=1", mix_filter(360))
        self.assertIn("atrim=start=0.400", mix_filter(-400))
        self.assertTrue(mix_filter(0).endswith("duration=first"))

    def test_windows_capture_distinguishes_silent_and_audible_system_tracks(self):
        if not find_spec("scipy"):
            self.skipTest("Loopback resampling requires the audio dependencies.")
        import numpy as np

        loopback = WindowsLoopback()
        self.addCleanup(loopback.close)
        for signal in (False, True):
            with self.subTest(signal=signal):
                recording = OutputRecording(str(signal), Path(loopback.folder.name) / f"{signal}.wav")
                loopback.recordings[recording.name] = recording
                block = np.full((4800, 2), 0.1 if signal else 0.0)

                def record_blocks():
                    for frames in (np.empty((0, 2)), block):
                        yield frames
                    recording.stopped.set()
                    yield block

                # WASAPI can return frames containing only silence if the meeting plays on another device.
                blocks = record_blocks()
                source = SimpleNamespace(record=lambda **options: next(blocks))
                device = SimpleNamespace(recorder=lambda **options: nullcontext(source))
                soundcard = SimpleNamespace(default_speaker=lambda: SimpleNamespace(id="output"),
                                            get_microphone=lambda **options: device)
                with patch.dict(sys.modules, {"soundcard": soundcard}):
                    loopback.capture(recording)
                self.assertEqual(recording.frames, 1600)
                self.assertEqual(loopback.stop(recording.name), {"available": signal, "error": "" if signal else SILENT_OUTPUT})
                if signal:
                    self.assertEqual(loopback.track(recording.name).path, recording.path)
                else:
                    with self.assertRaises(ValueError):
                        loopback.track(recording.name)

    @unittest.skipUnless(shutil.which("ffmpeg"), "FFmpeg is required to test meeting audio")
    def test_desktop_mix_returns_both_aligned_tracks_in_a_playable_file(self):
        class DesktopHandler(Handler):
            desktop = True

        rate = 16000
        with tempfile.TemporaryDirectory() as directory, SinwaServer(("127.0.0.1", 0), DesktopHandler) as app:
            root = Path(directory)
            for filename, frequency in (("microphone.wav", 440), ("system.wav", 660)):
                with wave.open(str(root / filename), "wb") as output:
                    output.setparams((1, 2, rate, 0, "NONE", "not compressed"))
                    output.writeframes(array("h", (round(12000 * math.sin(math.tau * frequency * i / rate))
                                                   for i in range(rate))).tobytes())
            app.loopback = Mock()
            app.loopback.track.return_value = SimpleNamespace(path=root / "system.wav", started=1200)
            thread = threading.Thread(target=app.serve_forever, daemon=True)
            thread.start()
            try:
                url = f"http://127.0.0.1:{app.server_port}/api/desktop/loopback-mix"
                microphone = (root / "microphone.wav").read_bytes()
                with self.assertRaises(HTTPError) as unauthorized:
                    urlopen(Request(url, data=microphone), timeout=5)
                self.assertEqual(unauthorized.exception.code, 403)
                with urlopen(Request(url, data=microphone, headers={
                    "X-Sinwa-Token": TOKEN, "X-Loopback-Id": "windows-test", "X-Recording-Start": "1000",
                }), timeout=15) as response:
                    self.assertEqual(response.headers["Content-Type"], "audio/webm")
                    decoded = subprocess.check_output(
                        ["ffmpeg", "-v", "error", "-i", "pipe:0", "-f", "s16le", "-ar", str(rate), "pipe:1"],
                        input=response.read(),
                    )
            finally:
                app.shutdown()
                thread.join()
        samples = array("h", decoded)

        def amplitude(frequency, start_ms):
            window = samples[rate * start_ms // 1000:rate * (start_ms + 100) // 1000]
            return 2 * abs(sum(sample * math.sin(math.tau * frequency * i / rate)
                               for i, sample in enumerate(window))) / len(window)

        self.assertGreater(amplitude(440, 400), 4000)
        self.assertLess(amplitude(660, 50), 500)
        self.assertGreater(amplitude(660, 400), 4000)
        self.assertAlmostEqual(len(samples) / rate, 1, delta=0.05)

    def test_temporary_paste_restores_unchanged_clipboard_and_respects_new_copy(self):
        clipboard = WindowsClipboard.__new__(WindowsClipboard)
        clipboard.handle, clipboard.excluded, clipboard.history_policy = 10, 100, 101
        clipboard.paste_restore = None
        clipboard.user, clipboard.kernel = Mock(), Mock()
        clipboard.kernel.GetLastError.return_value = 0
        clipboard._read = Mock(return_value=b"original")
        clipboard._allocate = Mock(side_effect=lambda data: data)
        for current_sequence in (20, 21):
            clipboard.user.reset_mock()
            clipboard.user.EnumClipboardFormats.side_effect = [CF_UNICODETEXT, 0]
            clipboard.user.GetClipboardSequenceNumber.side_effect = [20, current_sequence, 22]
            self.assertTrue(clipboard.begin_paste("ไทย\nEnglish"))
            clipboard._allocate.assert_any_call("ไทย\r\nEnglish\0".encode("utf-16-le"))
            self.assertTrue(clipboard.finish_paste())
            if current_sequence == 20:
                clipboard.user.SetClipboardData.assert_called_with(CF_UNICODETEXT, b"original")
            else:
                self.assertEqual(clipboard.user.EmptyClipboard.call_count, 1)

        clipboard.user.reset_mock()
        clipboard.user.EnumClipboardFormats.side_effect = [1000]
        self.assertFalse(clipboard.begin_paste("leave rich clipboard alone"))
        clipboard.user.EmptyClipboard.assert_not_called()
