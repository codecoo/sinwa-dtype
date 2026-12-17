import tempfile
import unittest
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

import numpy as np

from sinwa.asr_addons import ADDONS, audio_windows, status, transcribe_file
from sinwa.asr_cache import TranscriptCache
from sinwa.worker import transcribe


class ASRSettingsTests(unittest.TestCase):
    def test_cache_eviction_expiry_and_clear_during_processing(self):
        cache = TranscriptCache(max_bytes=6, ttl=5)
        with patch("sinwa.asr_cache.time.monotonic", return_value=1) as now:
            cache.put("a", b"one", 0)
            cache.put("b", b"two", 0)
            self.assertEqual(cache.get("a"), b"one")
            cache.put("c", b"new", 0)
            self.assertIsNone(cache.get("b"))
            now.return_value = 9
            self.assertEqual(cache.stats(), {"entries": 0, "bytes": 0})
            self.assertIsNone(cache.get("a"))
            self.assertIsNone(cache.get("c"))
            self.assertEqual(cache.clear(), {"entries": 0, "bytes": 0})
            cache.put("old", b"old", 0)
            self.assertIsNone(cache.get("old"))
            cache.put("new", b"new", cache.generation)
            self.assertEqual(cache.get("new"), b"new")
            self.assertEqual(cache.stats(), {"entries": 1, "bytes": 3})

    def test_optional_whisper_round_trip_with_pinned_local_files(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict("os.environ", {"SINWA_ASR_DIR": folder}):
            root = Path(folder) / "whisper"
            package, assets = ADDONS["whisper"]
            for asset in (*assets, f"packages/{package}/__init__.py"):
                (root / asset).parent.mkdir(exist_ok=True, parents=True)
                (root / asset).touch()
            self.assertTrue(status("whisper")["ready"])
            fake_word = SimpleNamespace(start=0, end=0.5, word=" Hello ")
            model = Mock()
            model.transcribe.return_value = ([SimpleNamespace(words=[fake_word])], None)
            audio = np.zeros(16000, dtype=np.float32)
            with patch.dict("sys.modules", {
                "faster_whisper": SimpleNamespace(WhisperModel=Mock(return_value=model)),
                "soundfile": SimpleNamespace(read=Mock(return_value=(audio, 16000))),
            }):
                result = transcribe_file("whisper", "voice.wav", [], lambda stage: None)
            self.assertEqual(result, {"text": "Hello", "words": [{"start": 0, "end": 0.5, "text": "Hello"}]})
            model.transcribe.assert_called_once_with(audio, word_timestamps=True, vad_filter=True)

    def test_optional_chunk_models_use_speaker_boundaries_without_overlaps(self):
        audio = np.ones(42 * 16000, dtype=np.float32)
        windows = list(audio_windows(lambda offset, count: audio[offset:offset + count], audio.size, 16000, [(0.5, 3, "A"), (3, 40, "B")]))
        self.assertEqual(windows[1], (8000, 48000))
        self.assertEqual(windows[-1], (640000, 672000))
        self.assertTrue(all(end - start <= 320000 for start, end in windows))
        self.assertTrue(all(first[1] == second[0] for first, second in zip(windows, windows[1:])))

    def test_speaker_failure_preserves_editable_words(self):
        model = Mock()
        model.transcribe.return_value = {"text": "สวัสดี", "words": [{"text": "สวัสดี", "start": 0, "end": 1}]}
        with patch("sinwa.worker.asr_model", return_value=model), patch(
            "sinwa.worker.file_speaker_model", side_effect=RuntimeError,
        ):
            result = transcribe("meet.wav", [], True)
        self.assertEqual(result["rows"][0]["text"], "สวัสดี")
        self.assertIn("Speaker identification failed", result["warnings"][0])

    def soundfile(self):
        file = MagicMock()
        file.__enter__.return_value = file
        file.samplerate = file.frames = 16000
        file.read.side_effect = lambda count, dtype: np.ones(count, dtype=dtype) * 0.01
        return SimpleNamespace(SoundFile=Mock(return_value=file), write=Mock())

    def test_openthai_runner_receives_thai_mixed_audio(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict("os.environ", {"SINWA_ASR_DIR": folder}):
            root = Path(folder) / "openthai"
            package, assets = ADDONS["openthai"]
            for asset in (*assets, f"packages/{package}/__init__.py"):
                (root / asset).parent.mkdir(exist_ok=True, parents=True)
                (root / asset).touch()
            clip = Path(folder) / "clip.wav"
            sound = self.soundfile()
            model = Mock()
            model.transcribe.return_value = {"text": "ประชุม online"}
            with patch("sinwa.asr_addons.runpy.run_path", return_value={"OpenThaiASR": Mock(return_value=model)}), patch.dict(
                "sys.modules", {"soundfile": sound},
            ):
                result = transcribe_file("openthai", clip, [], lambda stage: None)
            self.assertEqual(result["words"][0]["end"], 1)
            self.assertEqual(result["text"], "ประชุม online")
            self.assertEqual(model.transcribe.call_args.kwargs["lang"], "th-mix")

    def test_openthai21_loads_local_safetensors_and_transcribes_timed_segments(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict("os.environ", {"SINWA_ASR_DIR": folder}):
            root = Path(folder) / "openthai21"
            package, assets = ADDONS["openthai21"]
            for asset in (*assets, f"packages/{package}/__init__.py"):
                (root / asset).parent.mkdir(exist_ok=True, parents=True)
                (root / asset).touch()
            self.assertTrue(status("openthai21")["ready"])
            generation = Mock()
            processor = Mock(return_value={"input_features": "audio", "attention_mask": "mask"})
            processor.batch_decode.side_effect = [[" ประชุม online "], [" Follow-up "], [" Finished "]]
            model = Mock(generate=generation)
            loader = Mock(return_value=model)
            processor_loader = Mock(return_value=processor)
            stacks = {
                "torch": SimpleNamespace(inference_mode=nullcontext),
                "soundfile": self.soundfile(),
                "transformers": SimpleNamespace(AutoModelForSpeechSeq2Seq=SimpleNamespace(from_pretrained=loader),
                                                AutoProcessor=SimpleNamespace(from_pretrained=processor_loader)),
            }
            with patch.dict("sys.modules", stacks):
                thai = transcribe_file("openthai21", "meeting.wav", [(0.5, 1, "speaker")], lambda stage: None)
                english = transcribe_file("openthai21", "clip.wav", [], lambda stage: None, language="en")
            self.assertEqual(thai, {"text": "ประชุม online Follow-up", "language": "th", "words": [
                {"start": 0, "end": 0.5, "text": "ประชุม online"},
                {"start": 0.5, "end": 1, "text": "Follow-up"},
            ]})
            self.assertEqual(english["language"], "en")
            self.assertEqual([call.kwargs["language"] for call in generation.call_args_list], ["th", "th", "en"])
            self.assertTrue(all(call.kwargs["task"] == "transcribe" for call in generation.call_args_list))
            loader.assert_called_with(str(root.resolve() / "model"), use_safetensors=True, local_files_only=True,
                                      trust_remote_code=False)

    def test_gemma_uses_local_audio_attachment_and_preserves_segment_time(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict("os.environ", {"SINWA_ASR_DIR": folder}):
            root = Path(folder) / "gemma"
            package, assets = ADDONS["gemma"]
            for asset in (*assets, f"packages/{package}/__init__.py"):
                (root / asset).parent.mkdir(exist_ok=True, parents=True)
                (root / asset).touch()
            engine, conversation = MagicMock(), MagicMock()
            engine.__enter__.return_value = engine
            conversation.__enter__.return_value = conversation
            engine.create_conversation.return_value = conversation
            conversation.send_message.return_value = {"content": [{"type": "text", "text": "สวัสดี"}]}
            audio_file = Mock()
            lite = SimpleNamespace(Engine=Mock(return_value=engine), Backend=SimpleNamespace(CPU=Mock()),
                                   Content=SimpleNamespace(AudioFile=audio_file), Contents=SimpleNamespace(of=Mock()))
            sound = self.soundfile()
            with patch.dict("sys.modules", {"litert_lm": lite, "soundfile": sound}):
                result = transcribe_file("gemma", "recording.wav", [], lambda stage: None)
            self.assertEqual(result["words"], [{"start": 0, "end": 1, "text": "สวัสดี"}])
            self.assertTrue(audio_file.call_args.kwargs["absolute_path"].endswith("clip.wav"))
