import unittest

from sinwa.transcript import make_rows


class TranscriptTests(unittest.TestCase):
    def test_compares_overlap_and_joins_thai(self):
        words = [
            {"start": 0.0, "end": 0.5, "text": "สวัสดี"},
            {"start": 0.5, "end": 1.0, "text": "ครับ"},
            {"start": 1.0, "end": 1.5, "text": "Hello"},
        ]
        turns = [(0, 1.1, "A"), (1.1, 1.5, "B")]
        self.assertEqual(make_rows(words, turns), [
            {"start": 0, "end": 1, "speaker": "A", "text": "สวัสดีครับ"},
            {"start": 1, "end": 1.5, "speaker": "B", "text": "Hello"},
        ])

    def test_pauses_split_rows_without_speaker_labels(self):
        words = [
            {"start": 0.0, "end": 0.4, "text": "One"},
            {"start": 2.0, "end": 2.4, "text": "Two"},
        ]
        self.assertEqual([row["text"] for row in make_rows(words, [])], ["One", "Two"])
        self.assertEqual(make_rows([], []), [])
