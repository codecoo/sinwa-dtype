import struct
import threading
import unittest
from unittest.mock import Mock, patch

from sinwa.live_caption import CHUNK_BYTES, CaptionService
from sinwa.live_speakers import BUSY


class LiveCaptionTests(unittest.TestCase):
    def test_finalizes_a_bounded_window_and_restarts_the_stream(self):
        service = CaptionService()
        stream = Mock()
        stream.feed.return_value = {"text": "partial"}
        stream.finish.return_value = {"text": "completed"}
        model = Mock(stream=Mock(return_value=stream))

        with patch("sinwa.live_caption.WINDOW_SAMPLES", 32_000), patch(
            "sinwa.live_caption.asr_model", return_value=model,
        ):
            identifier = service.start(["Sinwa"])
            chunk = bytes(CHUNK_BYTES)
            self.assertEqual(service.feed(identifier, chunk), {"text": "partial", "final": False, "start": 0})
            self.assertEqual(service.feed(identifier, chunk), {"text": "completed", "final": True, "start": 0})
            self.assertEqual(service.feed(identifier, chunk), {"text": "partial", "final": False, "start": 2})
            self.assertEqual(model.stream.call_count, 2)
            model.stream.assert_called_with(boost=["Sinwa"])
            stream.finish.assert_called_once()

    def test_finishes_partial_seconds_and_releases_session(self):
        service = CaptionService()
        stream = Mock()
        stream.feed.return_value = {"text": "preview"}
        stream.finish.return_value = {"text": "final short caption"}
        with patch("sinwa.live_caption.asr_model", return_value=Mock(stream=Mock(return_value=stream))):
            identifier = service.start([], translate=True)
            result = service.feed(identifier, bytes(CHUNK_BYTES // 2))
            self.assertFalse(result["final"])
            self.assertEqual(service.finish(identifier), {"text": "final short caption", "final": True, "start": 0})
            self.assertIsNone(service.session)

    def test_stop_returns_speaker_labels_for_a_short_final_caption(self):
        service = CaptionService()
        stream = Mock()
        stream.feed.return_value = {"text": "preview"}
        stream.finish.return_value = {"text": "final short caption"}
        release = threading.Event()
        self.addCleanup(release.set)

        def identify(speakers, prior, pcm, words, start):
            try:
                if not release.wait(timeout=3):
                    return
                speakers.pending.append({"start": start, "status": "ready", "rows": [{"speaker": "SPEAKER_00"}]})
            finally:
                BUSY.release()

        with patch("sinwa.live_caption.asr_model", return_value=Mock(stream=Mock(return_value=stream))), patch(
            "sinwa.live_speakers.LiveSpeakers.process", new=identify,
        ):
            identifier = service.start([], speakers=True)
            self.assertEqual(service.feed(identifier, bytes(CHUNK_BYTES // 2))["speakerUpdates"], [])
            speakers = service.session.speakers
            result = service.finish(identifier)
            self.assertEqual(result["text"], "final short caption")
            self.assertTrue(result["speakersPending"])
            self.assertEqual(result["speakerUpdates"], [])
            self.assertIsNone(service.session)
            release.set()
            speakers.worker.join(timeout=3)
        self.assertEqual(service.speaker_updates(identifier), {"speakersPending": False, "speakerUpdates": [
            {"start": 0, "status": "ready", "rows": [{"speaker": "SPEAKER_00"}]},
        ]})
        self.assertNotIn(identifier, service.finished)

    def test_rejects_invalid_pcm_and_keeps_a_new_session_safe_from_old_close(self):
        service = CaptionService()
        first = service.start([])
        with self.assertRaisesRegex(ValueError, "already running"):
            service.start([])
        with self.assertRaisesRegex(ValueError, "Invalid live caption audio"):
            service.feed(first, b"\x00")
        with self.assertRaisesRegex(ValueError, "Invalid live caption audio"):
            service.feed(first, struct.pack("<f", float("nan")) + bytes(CHUNK_BYTES - 4))
        service.close(first)
        next_session = service.start([])
        service.close(first)
        self.assertEqual(service.session.id, next_session)
        with self.assertRaisesRegex(ValueError, "has ended"):
            service.feed(first, bytes(CHUNK_BYTES))

    def test_expired_session_does_not_block_a_new_recording(self):
        service = CaptionService()
        with patch("sinwa.live_caption.time.monotonic", side_effect=[0, 40, 40]):
            old = service.start([])
            self.assertNotEqual(service.start([]), old)
