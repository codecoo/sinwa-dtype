import json
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

from sinwa.benchmark import characters, edit_distance, measure


class BenchmarkTests(unittest.TestCase):
    def test_cer_normalization_preserves_numbers_and_thai_diacritics(self):
        self.assertEqual(characters(" 100 บาท, A."), characters("100บาทa"))
        self.assertEqual(edit_distance(characters("ราคา 100 บาท"), characters("ราคา 200 บาท")), 1)
        self.assertEqual(edit_distance(characters("ป่า"), characters("ปา")), 1)

    def test_alternate_engine_measures_the_same_cases_and_can_omit_text(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with wave.open(str(root / "audio.wav"), "wb") as audio:
                audio.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                audio.writeframes(bytes(16000 * 2))
            manifest = root / "cases.json"
            manifest.write_text(json.dumps([
                {"id": "short", "file": "audio.wav", "reference": "a", "expected_speakers": 2},
                {"id": "long", "file": "audio.wav", "reference": "abcdefghi"},
            ]), encoding="utf-8")
            with patch("sinwa.benchmark.asr_model") as paxa, patch(
                "sinwa.benchmark.transcribe", side_effect=[
                    {"text": "b", "rows": [{"speaker": "SPEAKER_00"}], "language": "en"},
                    {"text": "abcdefghi", "rows": [], "language": "en"},
                ],
            ) as transcribe:
                report = measure(manifest, engine="whisper", language="en", metrics_only=True)
            paxa.assert_not_called()
            first_call = transcribe.call_args_list[0].kwargs
            self.assertEqual((first_call["engine"], first_call["language"], first_call["expected_speakers"]),
                             ("whisper", "en", 2))
            self.assertTrue(first_call["separate"])
            self.assertEqual(report["aggregate"]["cer"], 0.1)
            self.assertEqual(report["cases"][0]["speaker_count"], 1)
            self.assertEqual(report["cases"][0]["recognized_language"], "en")
            self.assertNotIn("reference", report["cases"][0])
            self.assertNotIn("transcript", report["cases"][0])
