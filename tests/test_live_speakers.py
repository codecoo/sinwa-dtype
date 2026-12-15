import unittest

from sinwa.live_speakers import match_speakers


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
