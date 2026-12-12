import unittest
from urllib.parse import parse_qs, urlsplit
from unittest.mock import Mock

from sinwa.live_speakers import match_speakers
from sinwa.meeting_actions import draft_email
from sinwa.meeting_detection import MeetingWindows
from sinwa.windows_clipboard import ClipboardHistory, CF_DIB, CF_HDROP, CF_UNICODETEXT, WindowsClipboard
from sinwa.windows_loopback import mix_filter


class FeatureBacklogTests(unittest.TestCase):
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

    def test_email_handoff_only_accepts_a_draft_and_encodes_query_delimiters(self):
        draft = {"recipient": "a@example.com,b@example.org", "subject": "Agenda & follow-up",
                 "body": "Discuss at 10.\r\nNext step: A?B#C"}
        uri = urlsplit(draft_email(draft))
        self.assertEqual(uri.scheme, "mailto")
        self.assertEqual(uri.path, draft["recipient"])
        self.assertEqual(parse_qs(uri.query), {"subject": [draft["subject"]], "body": [draft["body"]]})
        with self.assertRaises(ValueError):
            draft_email({**draft, "recipient": "someone@example.com?bcc=other@example.com"})
        with self.assertRaises(ValueError):
            draft_email({**draft, "subject": "Hello\nBcc: someone@example.com"})
