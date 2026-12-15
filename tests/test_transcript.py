import unittest

from sinwa.transcript import make_rows


class TranscriptTests(unittest.TestCase):
    def test_mandarin_rows_join_han_and_punctuation_and_keep_english_spaces(self):
        words = [
            {"start": index / 2, "end": (index + 1) / 2, "text": token}
            for index, token in enumerate(("今天", "开会", "，", "请", "Alex", "Lee", "确认", "。"))
        ]
        rows = make_rows(words, [(0, 4, "SPEAKER_00")])
        self.assertEqual(rows, [{"start": 0, "end": 4, "speaker": "SPEAKER_00", "text": "今天开会，请 Alex Lee 确认。"}])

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
