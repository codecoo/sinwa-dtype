import unittest

from sinwa.diarization_benchmark import score


class DiarizationBenchmarkTests(unittest.TestCase):
    def test_score_counts_overlapping_speech_and_maps_labels(self):
        from importlib.util import find_spec

        if not find_spec("pyannote") or not find_spec("pyannote.metrics"):
            self.skipTest("Diarization metrics require the meeting dependencies.")
        from pyannote.core import Annotation, Segment

        reference = Annotation()
        reference[Segment(0, 2)] = "Alice"
        reference[Segment(1, 3)] = "Bob"
        hypothesis = Annotation()
        hypothesis[Segment(0, 2)] = "Speaker 2"
        hypothesis[Segment(2, 3)] = "Speaker 1"
        metrics = score(reference, hypothesis, 0, 3)
        self.assertEqual(metrics["reference_speaker_seconds"], 4.0)
        self.assertEqual(metrics["missed_seconds"], 1.0)
        self.assertEqual(metrics["confusion_seconds"], 0.0)
        self.assertEqual(metrics["der"], 0.25)
