import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

from sinwa import asr_addons as asr


class LomasubTests(unittest.TestCase):
    def test_incomplete_and_corrupt_models_do_not_load(self):
        with tempfile.TemporaryDirectory() as base, patch.dict(os.environ, SINWA_ASR_DIR=base):
            root = Path(base) / "lomasub"
            self.assertIn(asr.LOMASUB_MODEL, asr.status("lomasub")["missing"])
            for file in (asr.LOMASUB_MODEL, "packages/pywhispercpp/__init__.py"):
                path = root / file
                path.parent.mkdir(parents=True)
                path.write_bytes(b"partial")
            self.assertTrue(asr.status("lomasub")["invalid"])
            with self.assertRaises(ValueError):
                asr.transcribe_file("lomasub", "missing.wav", [], lambda _: None)

    def test_only_changes_of_voice_split_short_clips(self):
        import numpy as np
        import soundfile

        turns = [(1, 2, "A"), (4, 5, "A"), (7, 8, "B"), (9, 10, "B")]
        with tempfile.TemporaryDirectory() as base:
            wav = Path(base) / "meeting.wav"
            soundfile.write(wav, np.full(12 * 16000, 0.1), 16000)
            model = Mock()
            model.transcribe.return_value = [Mock(text="ทดสอบ")]
            rows = list(asr.segment_transcript("lomasub", model, wav, turns))
            self.assertEqual([(row["start"], row["end"]) for row in rows], [(0, 6), (6, 12)])
            self.assertEqual(model.transcribe.call_count, 2)
            rows = list(asr.segment_transcript("lomasub", model, wav, turns[:2]))
            self.assertEqual(len(rows), 1)

    def test_thai_cpu_decode_uses_window_boundaries(self):
        import numpy as np
        import soundfile

        module = Mock()
        module.Model.return_value.transcribe.return_value = [Mock(text="ทด"), Mock(text="สอบ")]
        with tempfile.TemporaryDirectory() as base, patch.dict(sys.modules, {"pywhispercpp.model": module}), \
                patch.object(asr, "status", return_value={"ready": True}):
            wav = Path(base) / "meeting.wav"
            soundfile.write(wav, np.full(32 * 16000, 0.1), 16000)
            result = asr.transcribe_file("lomasub", wav, [], lambda _: None)
            options = module.Model.call_args.kwargs
            self.assertEqual(options["language"], "th")
            self.assertTrue(options["no_timestamps"] and options["no_context"])
            self.assertEqual(options["n_max_text_ctx"], 0)
            self.assertFalse(options["context_params"]["use_gpu"])
            self.assertEqual(result["language"], "th")
            self.assertEqual(result["text"], "ทดสอบ ทดสอบ")
            first, last = result["words"]
            self.assertEqual(first["start"], 0)
            self.assertEqual(first["end"], last["start"])
            self.assertEqual(last["end"], 32)
