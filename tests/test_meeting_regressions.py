"""Regression cases for offline meetings and redacted OpenRouter failures."""

import io
import json
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from sinwa import server, worker
from sinwa.meet_companion import MeetCompanion
from sinwa.meeting_detection import MeetingWindows
from sinwa.providers import ProviderError, remote_generate
from sinwa.windows_calls import leave_button


class MeetingRegressionTests(unittest.TestCase):
    def test_known_single_speaker_skips_diarization_for_all_engines(self):
        speech = {"text": "hello", "words": [{"text": "hello", "start": 0, "end": 2}]}
        with patch.object(worker, "speaker_turns") as turns, patch.object(worker, "asr_model") as asr, \
                patch.object(worker, "transcribe_file", return_value=speech):
            asr.return_value.transcribe.return_value = speech
            for engine in ("paxa", "openthai21", "whisper"):
                result = worker.transcribe("file.wav", [], True, expected_speakers=1, engine=engine)
                self.assertEqual(result["rows"][0]["speaker"], "SPEAKER_00")
            turns.assert_not_called()

    def test_small_unmatched_fragment_only_inherits_a_well_supported_single_voice(self):
        words = [{"text": "ทดสอบการบันทึกการประชุม", "start": 1, "end": 5},
                 {"text": "นะ", "start": 10, "end": 11}]
        with patch.object(worker, "asr_model") as asr, patch.object(worker, "speaker_turns") as turns:
            asr.return_value.transcribe.return_value = {"text": "test", "words": words}
            turns.return_value = [(1, 5, "A")]
            self.assertEqual([r["speaker"] for r in worker.transcribe("test", [], True)["rows"]], ["A", "A"])
            for intervals in ([(1, 5, "A"), (6, 8, "B")], [], [(10, 11, "B")]):
                turns.return_value = intervals
                self.assertIn("ไม่ระบุ", [r["speaker"] for r in worker.transcribe("test", [], True)["rows"]])

    def test_native_lobby_and_reused_window(self):
        for label in ("Join now", "Join", "Rejoin", "Leave team", "เข้าร่วม"):
            self.assertFalse(leave_button("Microsoft Teams", label, ""))
        self.assertTrue(leave_button("Microsoft Teams", "Leave (Ctrl+Shift+H)", ""))
        self.assertTrue(leave_button("Google Meet", "ออกจากการโทร", ""))
        windows = MeetingWindows(session_ids=True, leave_after=2)
        keys = set()
        for _ in range(4):
            call = {"123:456": "Google Meet"}
            self.assertFalse(windows.update(call))
            first = windows.update(call)
            self.assertEqual(first, windows.update(call))
            keys.add(first[0]["id"])
            self.assertEqual(first, windows.update({}))
            self.assertFalse(windows.update({}))
        self.assertEqual(len(keys), 4)

    def test_heartbeat_stays_stable_but_rejoin_before_poll_gets_a_fresh_id(self):
        companion = MeetCompanion()
        token = companion.pair()

        def send(joined):
            self.assertTrue(companion.accept("chrome-extension://" + "b"*32, token, {"tab": 7, "joined": joined}))

        send(True)
        first = companion.meetings()
        send(True)
        self.assertEqual(first, companion.meetings())
        send(False)
        send(True)
        self.assertNotEqual(first, companion.meetings())

    def test_long_thai_summary_retries_only_the_oversize_batch_with_same_model(self):
        handler = Mock()
        rows = [{"text": "ทบทวนสินค้าประจำสัปดาห์ " * 6, "start": i * 6} for i in range(100)]
        data = {"task": "summary", "rows": rows, "provider": "openrouter", "allowRemote": True,
                "model": "fixture/model", "language": "th"}
        handler.read_body.side_effect = lambda stream, *a, **kw: stream.write(json.dumps(data).encode())
        handler.provider_key.return_value = "fixture-key"
        completed = []

        def generate(url, body, secret):
            self.assertEqual(secret, "fixture-key")
            self.assertEqual(body["model"], "fixture/model")
            batch = json.loads(body["messages"][1]["content"])["transcript"]
            if not completed and api.call_count == 1:
                raise HTTPError(url, 400, "bad request", {}, io.BytesIO(b"maximum context length"))
            completed.extend(item["row"] for item in batch)
            first = batch[0]["row"]
            response = {"items": [{"kind": "discussion", "row": first, "text": str(first), "quote": "ทบทวนสินค้า"}]}
            return {"choices": [{"message": {"content": "```json\n" + json.dumps(response) + "\n```"}}]}

        with patch("sinwa.providers.read_json", side_effect=generate) as api:
            result = server.Handler.text_task(handler, {"cancelled": False})
            self.assertEqual(completed, list(range(1, 101)))
            self.assertEqual(len(result["items"]), api.call_count - 1)
            self.assertEqual(result["rejected"], 0)

    def test_free_router_json_mode_rejection_preserves_model_and_schema(self):
        payload = {"model": "openrouter/free", "format": {}, "system": "summary", "prompt": "test"}
        with patch("sinwa.providers.read_json", side_effect=[
            HTTPError("test", 404, "bad", {}, io.BytesIO(b"No endpoints support the requested parameters")),
            {"choices": [{"message": {"content": "ok"}}]},
        ]) as read:
            self.assertEqual(remote_generate("openrouter", "fixture-key", payload), "ok")
            first, second = (call.args[1] for call in read.call_args_list)
            self.assertIn("response_format", first)
            self.assertNotIn("response_format", second)
            self.assertEqual(second["messages"], first["messages"])
            self.assertEqual(second["model"], first["model"])

    def test_router_errors_do_not_retry_or_echo_secrets(self):
        for code in (401, 402, 429, 503, 504):
            with patch("sinwa.providers.read_json", return_value={"error": {"code": code, "message": "private"}}) as read:
                with self.assertRaises(ProviderError) as err:
                    remote_generate("openrouter", "fixture-key", {
                        "model": "openrouter/free", "format": {}, "system": "summary", "prompt": "test"})
                self.assertEqual(err.exception.status, code)
                self.assertNotIn("private", str(err.exception))
                self.assertEqual(read.call_count, 1)
