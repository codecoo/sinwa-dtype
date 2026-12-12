import struct
import unittest
from unittest.mock import Mock, patch

from sinwa.live_caption import CHUNK_BYTES, CaptionService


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
