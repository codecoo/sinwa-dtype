import unittest
from unittest.mock import patch

from sinwa.meeting_detection import classify_titles
from sinwa.providers import installed_models, local_model, remote_generate


class ProviderTests(unittest.TestCase):
    def test_installed_models_omit_cloud_aliases(self):
        with patch("sinwa.providers.read_json", return_value={"models": [
            {"name": "typhoon:latest"}, {"name": "qwen3:cloud"}, {"name": "gpt:120b-cloud"},
        ]}) as read:
            self.assertEqual(installed_models("http://127.0.0.1:11434/api/generate"), ["typhoon:latest"])
            read.assert_called_once_with("http://127.0.0.1:11434/api/tags", timeout=5)
        self.assertFalse(local_model("Example:CLOUD"))

    def test_remote_routes_only_to_named_provider(self):
        with patch("sinwa.providers.read_json", return_value={"choices": [
            {"message": {"content": "ข้อความ"}},
        ]}) as read:
            self.assertEqual(remote_generate("openrouter", "example-key", {
                "model": "test/model", "system": "Translate", "prompt": "ตัวอย่าง", "format": {},
            }), "ข้อความ")
            url, body = read.call_args.args
            self.assertEqual(url, "https://openrouter.ai/api/v1/chat/completions")
            self.assertEqual(body["messages"][1]["content"], "ตัวอย่าง")
            self.assertEqual(read.call_args.kwargs["secret"], "example-key")
        with self.assertRaises(ValueError):
            remote_generate("https://example.com", "example-key", {})

    def test_detects_meeting_titles_without_exporting_them(self):
        self.assertEqual(classify_titles(["Meet - abc-defg-hij - Google Chrome"]), "Google Meet")
        self.assertEqual(classify_titles(["General | Microsoft Teams"]), "Microsoft Teams")
        self.assertEqual(classify_titles(["Meeting minutes - Microsoft Word"]), "")
