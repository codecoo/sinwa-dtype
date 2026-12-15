import unittest
import io
import urllib.error
from unittest.mock import patch

from sinwa.meeting_detection import classify_titles
from sinwa.providers import (EMPTY_TEXT_RESPONSE, OLLAMA_FAILED, OLLAMA_INVALID, OLLAMA_MEMORY, OLLAMA_MISSING_MODEL,
                             OLLAMA_TIMEOUT, OLLAMA_UNREACHABLE, OLLAMA_UNSUPPORTED, available_models,
                             ProviderError, connection_check, installed_models, local_model, ollama_generate, read_json,
                             remote_generate)


class ProviderTests(unittest.TestCase):
    def test_remote_proxy_support_does_not_route_loopback_ollama_through_a_proxy(self):
        with patch("urllib.request.getproxies", return_value={"https": "http://configured-proxy:3128"}), \
                patch("urllib.request.build_opener") as make_opener:
            make_opener.return_value.open.return_value.__enter__.return_value.read.return_value = b"{}"
            read_json("https://openrouter.ai/api/v1/key", secret="fixture-api-key")
            remote_proxy = make_opener.call_args.args[0]
            self.assertEqual(remote_proxy.proxies, {"https": "http://configured-proxy:3128"})
            read_json("http://127.0.0.1:11434/api/tags")
            self.assertEqual(make_opener.call_args.args[0].proxies, {})

    def test_remote_http_status_distinguishes_key_quota_and_permissions(self):
        for status, code in ((401, "key_rejected"), (402, "quota"), (403, "access_denied"), (429, "rate_limit")):
            with self.subTest(status=status), patch("sinwa.providers.read_json",
                    side_effect=urllib.error.HTTPError("https://openrouter.ai", status, "error", {}, io.BytesIO())):
                with self.assertRaises(ProviderError) as caught:
                    available_models("openrouter", "fixture-key", "unused")
                self.assertEqual((caught.exception.status, caught.exception.code), (status, code))

    def test_catalog_uses_provider_get_and_text_models(self):
        entries = {"data": [{"id": "org/wave", "architecture": {"output_modalities": ["audio"]}},
                            {"id": "org/chat", "name": "Chat", "architecture": {"output_modalities": ["text"]}}]}
        with patch("sinwa.providers.read_json", return_value=entries) as read:
            self.assertEqual(available_models("openrouter", "example-key", "local"), [{"id": "org/chat", "name": "Chat"},
                {"id": "openrouter/free", "name": "Free Models Router"}])
            read.assert_called_once_with("https://openrouter.ai/api/v1/models/user", secret="example-key", timeout=12)
        with patch("sinwa.providers.read_json", return_value={"data": [{"id": "gpt-example"}, {"id": "text-embedding-example"}]}) as read:
            self.assertEqual(available_models("openai", "example-key", "local"), [{"id": "gpt-example", "name": "gpt-example"}])
            read.assert_called_once_with("https://api.openai.com/v1/models", secret="example-key", timeout=12)
    def test_installed_models_omit_cloud_aliases(self):
        with patch("sinwa.providers.read_json", return_value={"models": [
            {"name": "typhoon:latest"}, {"name": "qwen3:cloud"}, {"name": "gpt:120b-cloud"},
        ]}) as read:
            self.assertEqual(installed_models("http://127.0.0.1:11434/api/generate"), ["typhoon:latest"])
            read.assert_called_once_with("http://127.0.0.1:11434/api/tags", timeout=5)
        self.assertFalse(local_model("Example:CLOUD"))

    def test_ollama_connection_accepts_default_tag_alias(self):
        with patch("sinwa.providers.installed_models", return_value=["owner/model:latest"]):
            self.assertEqual(connection_check("local", "owner/model", None, "loopback")["verified"], "installed")
            with self.assertRaisesRegex(ValueError, "not installed"):
                connection_check("local", "owner/model:other", None, "loopback")

    def test_ollama_distinguishes_generation_errors(self):
        def http(code, message):
            return urllib.error.HTTPError("loopback", code, "error", {}, io.BytesIO(message))

        for error, expected in (
            (urllib.error.URLError(ConnectionRefusedError()), OLLAMA_UNREACHABLE),
            (urllib.error.URLError(TimeoutError()), OLLAMA_TIMEOUT),
            (TimeoutError(), OLLAMA_TIMEOUT),
            (http(404, b'{"error":"model test not found"}'), OLLAMA_MISSING_MODEL),
            (http(400, b'{"error":"test does not support generate"}'), OLLAMA_UNSUPPORTED),
            (http(500, b'{"error":"model requires more system memory"}'), OLLAMA_MEMORY),
            (http(500, b'unknown server error'), OLLAMA_FAILED),
        ):
            with self.subTest(expected=expected), patch("sinwa.providers.read_json", side_effect=error):
                with self.assertRaises(ValueError) as caught:
                    ollama_generate("loopback", {"model": "test"})
                self.assertEqual(str(caught.exception), expected)
        with patch("sinwa.providers.read_json", return_value={"response": " "}):
            with self.assertRaises(ValueError) as caught:
                ollama_generate("loopback", {"model": "test"})
            self.assertEqual(str(caught.exception), OLLAMA_INVALID)

    def test_ollama_retries_memory_error_once_with_smaller_context(self):
        memory = urllib.error.HTTPError("loopback", 500, "error", {},
                                       io.BytesIO(b'{"error":"model requires more system memory"}'))
        payload = {"model": "test", "options": {"num_ctx": 16384, "num_predict": 2048}, "prompt": "original"}
        with patch("sinwa.providers.read_json", side_effect=[memory, {"response": "result"}]) as read:
            self.assertEqual(ollama_generate("loopback", payload, timeout=9), "result")
        self.assertEqual(read.call_count, 2)
        self.assertEqual(read.call_args.args[1], {**payload, "options": {"num_ctx": 8192, "num_predict": 2048}})
        self.assertEqual(read.call_args.kwargs["timeout"], 9)
        self.assertEqual(payload["options"]["num_ctx"], 16384)

    def test_ollama_retries_a_nonthinking_model_without_the_think_option(self):
        unsupported = urllib.error.HTTPError("loopback", 400, "error", {},
                                               io.BytesIO(b'{"error":"test does not support thinking"}'))
        payload = {"model": "test", "think": False}
        with patch("sinwa.providers.read_json", side_effect=[unsupported, {"response": "result"}]) as read:
            self.assertEqual(ollama_generate("loopback", payload), "result")
        self.assertEqual(read.call_count, 2)
        self.assertEqual(read.call_args.args[1], {"model": "test"})

    def test_remote_empty_result_is_reported_instead_of_returned_as_success(self):
        for content in (None, " "):
            with self.subTest(content=content), patch("sinwa.providers.read_json", return_value={"choices": [
                {"message": {"content": content}, "finish_reason": "stop"},
            ]}):
                with self.assertRaises(ValueError) as caught:
                    remote_generate("openrouter", "example-key", {"model": "test", "system": "Translate", "prompt": "Text"})
                self.assertEqual(str(caught.exception), EMPTY_TEXT_RESPONSE)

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
        self.assertEqual(classify_titles(["Zoom Meeting"]), "Zoom")
        self.assertEqual(classify_titles(["Zoom Workplace", "Zoom Meeting notes - Microsoft Word"]), "")
        self.assertEqual(classify_titles(["Meeting minutes - Microsoft Word"]), "")
