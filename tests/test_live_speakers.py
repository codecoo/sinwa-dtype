import unittest
from types import SimpleNamespace
from unittest.mock import patch

from sinwa.live_speakers import BUSY, LiveSpeakers, match_speakers


class LiveSpeakerTests(unittest.TestCase):
    def test_preserves_both_labels_when_greedy_matching_would_lose_one(self):
        previous = [(0, 2.25, "SPEAKER_00"), (2.25, 4, "SPEAKER_01"), (4, 6, "SPEAKER_00")]
        turns = [(0, 4, "X"), (4, 6, "Y")]
        mapped, next_id = match_speakers(turns, previous, 2)
        self.assertEqual(mapped, [(0, 4, "SPEAKER_01"), (4, 6, "SPEAKER_00")])
        self.assertEqual(next_id, 2)

    def test_short_overlap_does_not_reuse_a_label(self):
        mapped, next_id = match_speakers([(0.9, 2, "X")], [(0, 1, "SPEAKER_00")], 1)
        self.assertEqual(mapped, [(0.9, 2, "SPEAKER_01")])
        self.assertEqual(next_id, 2)

    def test_expected_count_is_a_maximum_in_a_short_live_window(self):
        with patch("sinwa.live_speakers.speaker_model") as model:
            pipeline = model.return_value
            pipeline.return_value = SimpleNamespace(exclusive_speaker_diarization=[
                (SimpleNamespace(start=0, end=1), "X"),
            ])
            live = LiveSpeakers(expected=4)
            BUSY.acquire()
            live.process(b"", b"\x00" * (16000 * 4), [{"start": 0, "end": 1, "text": "Hello"}], 0)

        self.assertEqual(pipeline.call_args.kwargs, {"max_speakers": 4})
        self.assertEqual(live.updates()[0]["rows"][0]["speaker"], "SPEAKER_00")
