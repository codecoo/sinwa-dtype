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
