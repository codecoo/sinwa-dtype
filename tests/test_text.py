import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

from sinwa import server
from sinwa.providers import OLLAMA_MISSING_MODEL


class FakeOllama(BaseHTTPRequestHandler):
    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))

        if "format" in payload:
            rows = json.loads(payload["prompt"])["transcript"]
            response = json.dumps({"items": [
                {"kind": "decision", "row": rows[0]["row"], "text": "มติราคา 100 บาท", "quote": "ราคา 100 บาท"},
                {"kind": "action", "row": rows[0]["row"], "text": "ชำระพรุ่งนี้", "quote": "พรุ่งนี้"},
            ]})
        else:
            response = payload["system"] + " " + payload["prompt"]
        result = json.dumps({"response": response}).encode()
        self.send_response(200)
        self.end_headers()
        self.wfile.write(result)


class TextTests(unittest.TestCase):
    def start_server(self, handler):
        http_type = server.SinwaServer if issubclass(handler, server.Handler) else ThreadingHTTPServer
        http = http_type(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=http.serve_forever)
        thread.start()
        self.addCleanup(http.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(http.shutdown)
        return f"http://127.0.0.1:{http.server_port}"

    def test_openrouter_long_meetings_keep_authorization_and_row_references(self):
        requests = []

        class Completion(BaseHTTPRequestHandler):
            def do_POST(self):
                payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                batch = json.loads(payload["messages"][1]["content"])["transcript"]
                numbers = [item["row"] for item in batch]
                requests.append((self.headers.get("Authorization"), payload["model"], numbers))
                note = {"kind": "action", "row": numbers[0], "text": f"Task {numbers[0]}", "quote": "ทบทวนสินค้า"}
                content = json.dumps({"items": [note]}, ensure_ascii=False)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({"choices": [{"message": {"content": content}}]}).encode())

        app = self.start_server(server.Handler)
        endpoint = self.start_server(Completion) + "/api/v1/chat/completions"
        with patch.dict("sinwa.providers.REMOTE", {"openrouter": endpoint}):
            for minutes in (5, 10):
                with self.subTest(minutes=minutes):
                    requests.clear()
                    rows = [{"start": i * 6, "text": "ทบทวนสินค้าประจำสัปดาห์ " * 6} for i in range(minutes * 10)]
                    data = {"task": "summary", "rows": rows, "model": "openrouter/free", "language": "th",
                            "provider": "openrouter", "allowRemote": True, "apiKey": "fixture-key"}
                    request = urllib.request.Request(app + "/api/text", data=json.dumps(data).encode(),
                                                     headers={"X-Sinwa-Token": server.TOKEN})
                    with urllib.request.urlopen(request, timeout=10) as response:
                        notes = json.load(response)
                    self.assertGreater(len(requests), 1)
                    self.assertEqual({(auth, model) for auth, model, _ in requests},
                                     {("Bearer fixture-key", "openrouter/free")})
                    self.assertEqual([n for _, _, batch in requests for n in batch], list(range(1, len(rows) + 1)))
                    self.assertEqual([item["row"] for item in notes["items"]], [batch[0] for _, _, batch in requests])
                    self.assertEqual(notes["rejected"], 0)

    def test_summary_templates_keep_evidence_and_custom_text_separate(self):
        app = self.start_server(server.Handler)
        def post(**options):
            data = {"task": "summary", "model": "fixture", "rows": [{"start": 2, "text": "Send the report Friday."}], **options}
            request = urllib.request.Request(app + "/api/text", data=json.dumps(data).encode(),
                                             headers={"X-Sinwa-Token": server.TOKEN})
            with urllib.request.urlopen(request, timeout=5) as response:
                return json.load(response)

        response = {"items": [
            {"kind": "decision", "row": 1, "text": "Decision", "quote": "Send the report"},
            {"kind": "action", "row": 1, "text": "Send the report", "quote": "Send the report"},
        ]}
        with patch.object(server.Handler, "generate_text", return_value=json.dumps(response)) as model:
            notes = post(template="actions")
            self.assertEqual([item["kind"] for item in notes["items"]], ["action"])
            schema = model.call_args.args[0]["format"]
            self.assertEqual(schema["properties"]["items"]["items"]["properties"]["kind"]["enum"], ["action"])
            notes = post(template="custom", emphasis="Emphasize follow-up dates.")
            prompt = json.loads(model.call_args.args[0]["prompt"])
            self.assertEqual(prompt["emphasis"], "Emphasize follow-up dates.")
            self.assertEqual(notes["items"][0]["quote"], "Send the report")
            with self.assertRaises(urllib.error.HTTPError) as invalid:
                post(template="custom", emphasis=" ")
            invalid.exception.close()
            self.assertEqual(model.call_count, 2)

    def test_session_keys_are_isolated_by_provider_and_never_returned(self):
        with patch.object(server, "system_store", return_value=None):
            app = self.start_server(server.Handler)

        def post(path, payload=None, token=server.TOKEN):
            request = urllib.request.Request(app + path, data=json.dumps(payload).encode(),
                                             headers={"X-Sinwa-Token": token})
            with urllib.request.urlopen(request, timeout=5) as response:
                return json.load(response)

        for path, payload, token, status in [
            ("/api/provider-keys", None, "wrong-token", 403),
            ("/api/provider-key/local", {"key": "fixture-123"}, server.TOKEN, 400),
            ("/api/provider-key/openai", {"key": "bad"}, server.TOKEN, 400),
        ]:
            with self.assertRaises(urllib.error.HTTPError) as error:
                post(path, payload, token)
            self.assertEqual(error.exception.code, status)
            error.exception.close()

        self.assertEqual(post("/api/provider-key/openai", {"key": "fixture-openai"}), {"configured": True, "remembered": False})
        self.assertEqual(post("/api/provider-key/openrouter", {"key": "fixture-openrouter"}), {"configured": True, "remembered": False})
        self.assertEqual(post("/api/provider-keys"), {"configured": ["openai", "openrouter"], "remembered": [], "canRemember": False})
        with patch.object(server, "remote_generate", return_value="result") as generate:
            payload = {"provider": "openai", "model": "test", "task": "polish", "text": "example"}
            with self.assertRaises(urllib.error.HTTPError) as no_consent:
                post("/api/text", payload)
            no_consent.exception.close()
            generate.assert_not_called()
            self.assertEqual(post("/api/text", {**payload, "allowRemote": True}), {"text": "result"})
            self.assertEqual(generate.call_args.args[:2], ("openai", "fixture-openai"))
        self.assertEqual(post("/api/provider-key/openai", {"key": None}), {"configured": False, "remembered": False})
        self.assertEqual(post("/api/provider-keys"), {"configured": ["openrouter"], "remembered": [], "canRemember": False})

    def test_desktop_website_opener_uses_fixed_product_pages(self):
        class DesktopHandler(server.Handler):
            desktop = True

        url = self.start_server(DesktopHandler)
        with patch.object(server.webbrowser, "open", return_value=True) as open_page:
            for path, expected in (("/api/site/licenses", 200), ("/api/site/https%3A%2F%2Fexample.com", 404)):
                request = urllib.request.Request(url + path, data=b"", headers={"X-Sinwa-Token": server.TOKEN})
                try:
                    response = urllib.request.urlopen(request, timeout=5)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    self.assertEqual(response.status, expected)
            open_page.assert_called_once_with(server.PRODUCT_SITE + "about.html#licenses")

    def test_remembered_key_survives_a_new_server_without_returning_secret(self):
        class Store:
            values = {}

            def get_password(self, service, name):
                return self.values.get((service, name))

            def set_password(self, service, name, value):
                self.values[(service, name)] = value

            def delete_password(self, service, name):
                del self.values[(service, name)]

        def post(url, path, data):
            request = urllib.request.Request(url + path, data=json.dumps(data).encode(),
                                             headers={"X-Sinwa-Token": server.TOKEN})
            with urllib.request.urlopen(request, timeout=5) as response:
                return json.load(response)

        store = Store()
        with patch.object(server, "system_store", return_value=store):
            first = self.start_server(server.Handler)
            self.assertEqual(post(first, "/api/provider-key/openai", {"key": "fixture-key", "remember": True}),
                             {"configured": True, "remembered": True})
            second = self.start_server(server.Handler)
        self.assertEqual(post(second, "/api/provider-keys", None),
                         {"configured": ["openai"], "remembered": ["openai"], "canRemember": True})
        with patch.object(server, "remote_generate", return_value="done") as generate:
            post(second, "/api/text", {"task": "polish", "model": "fixture-model", "text": "Example.",
                                       "provider": "openai", "allowRemote": True})
            self.assertEqual(generate.call_args.args[1], "fixture-key")
        post(second, "/api/provider-key/openai", {"key": None})
        self.assertEqual(store.values, {})

    def test_key_store_read_failure_is_isolated_and_retry_recovers_the_saved_key(self):
        class Store:
            locked = True

            def get_password(self, service, provider):
                if self.locked and provider == "openai":
                    raise OSError("Key store temporarily locked")
                return f"fixture-{provider}"

        store = Store()
        with patch.object(server, "system_store", return_value=store):
            app = self.start_server(server.Handler)

        def status():
            request = urllib.request.Request(app + "/api/provider-keys", data=b"",
                                             headers={"X-Sinwa-Token": server.TOKEN})
            with urllib.request.urlopen(request, timeout=5) as response:
                return json.load(response)

        self.assertEqual(status(), {"configured": ["openrouter"], "remembered": ["openrouter"],
                                    "unavailable": ["openai"], "canRemember": True})
        store.locked = False
        self.assertEqual(status(), {"configured": ["openai", "openrouter"], "remembered": ["openai", "openrouter"],
                                    "canRemember": True})

    def test_chinese_script_translation_and_summary_keep_original_quotes(self):
        app = self.start_server(server.Handler)
        original = "张伟确认周五交付，订单金额为1500元。"
        item = {"kind": "decision", "row": 1, "text": "張偉確認週五交付", "quote": "张伟确认周五交付"}

        def post(route, payload):
            request = urllib.request.Request(app + route, data=json.dumps(payload).encode(),
                                             headers={"X-Sinwa-Token": server.TOKEN})
            with urllib.request.urlopen(request, timeout=5) as response:
                return json.load(response)

        with patch.object(server.Handler, "generate_text", side_effect=[
            "张伟确认周五交付", "張偉確認週五交付", "張偉確認週五交付", json.dumps({"items": [item]}),
        ]) as model:
            for code, name in (("zh-Hans", "Simplified Chinese"), ("zh-Hant", "Traditional Chinese")):
                self.assertTrue(post("/api/text", {"model": "local-test", "task": code, "text": original})["text"])
                self.assertIn(name, model.call_args.args[0]["system"])
                self.assertEqual(model.call_args.args[0]["prompt"], original)
            post("/api/live-translation", {"model": "local-test", "language": "zh-Hant", "text": original})
            self.assertIn("Traditional Chinese", model.call_args.args[0]["system"])
            summary = post("/api/text", {"model": "local-test", "task": "summary", "language": "zh-Hant",
                                         "rows": [{"start": 2.5, "text": original}]})
            self.assertIn("Traditional Chinese", model.call_args.args[0]["system"])
            self.assertEqual(summary["items"][0]["quote"], item["quote"])
            self.assertEqual(summary["items"][0]["start"], 2.5)
            with self.assertRaises(urllib.error.HTTPError) as invalid:
                post("/api/text", {"model": "local-test", "task": "yue", "text": original})
            self.assertEqual(invalid.exception.code, 400)
            invalid.exception.close()

    def test_ollama_model_catalog_connection_and_missing_generation_error(self):
        class Ollama(BaseHTTPRequestHandler):
            def do_GET(self):
                self.assert_path("/api/tags")
                self.respond(200, {"models": [{"name": "local-test:latest"}]})

            def do_POST(self):
                self.assert_path("/api/generate")
                payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if payload["model"] == "local-test":
                    self.respond(200, {"response": "คำแปล"})
                else:
                    self.respond(404, {"error": "model 'missing' not found"})

            def assert_path(self, expected):
                if self.path != expected:
                    raise AssertionError(self.path)

            def respond(self, code, payload):
                self.send_response(code)
                self.end_headers()
                self.wfile.write(json.dumps(payload).encode())

        ollama = self.start_server(Ollama)
        app = self.start_server(server.Handler)

        def post(path, payload):
            request = urllib.request.Request(app + path, data=json.dumps(payload).encode(),
                                             headers={"X-Sinwa-Token": server.TOKEN})
            with urllib.request.urlopen(request, timeout=5) as response:
                return json.load(response)

        with patch.object(server, "OLLAMA", ollama + "/api/generate"):
            self.assertEqual(post("/api/models", {"provider": "local"})["models"][0]["id"], "local-test:latest")
            self.assertEqual(post("/api/connection", {"provider": "local", "model": "local-test"})["verified"], "installed")
            task = {"task": "th", "model": "local-test", "text": "Example text"}
            self.assertEqual(post("/api/text", task)["text"], "คำแปล")
            with self.assertRaises(urllib.error.HTTPError) as caught:
                post("/api/text", {**task, "model": "missing"})
            with caught.exception as response:
                self.assertEqual(json.load(response)["error"], OLLAMA_MISSING_MODEL)

    def test_routes_task_and_unicode_to_loopback_service(self):
        ollama = self.start_server(FakeOllama)
        app = self.start_server(server.Handler)
        occupied_at_response = []
        respond = server.Handler.respond

        def observe_response(handler, status, data):
            if status == 200 and "text" in data:
                occupied_at_response.append(bool(server.TEXT_JOBS))
            return respond(handler, status, data)

        with patch.object(server, "OLLAMA", ollama + "/api/generate"), patch.object(
            server.Handler, "respond", observe_response,
        ):
            for task, expected in [
                ("th", "Translate to Thai"),
                ("en", "Translate to English"),
                ("polish", "Polish wording"),
            ]:
                with self.subTest(task=task):
                    body = json.dumps({"task": task, "model": "local-test", "text": "ราคา 100 บาท"})
                    request = urllib.request.Request(
                        app + "/api/text", data=body.encode(),
                        headers={"X-Sinwa-Token": server.TOKEN},
                    )
                    with urllib.request.urlopen(request, timeout=5) as response:
                        result = json.load(response)["text"]
                    self.assertTrue(result.startswith(expected))
                    self.assertTrue(result.endswith("ราคา 100 บาท"))
        self.assertEqual(occupied_at_response, [False, False, False])

    def test_summary_only_returns_items_with_source_quotes_and_uses_actual_timestamp(self):
        ollama = self.start_server(FakeOllama)
        app = self.start_server(server.Handler)
        body = json.dumps({
            "task": "summary", "model": "local-test",
            "rows": [{"start": 12.5, "text": "ตกลง ราคา 100 บาท"}],
        })
        request = urllib.request.Request(app + "/api/text", data=body.encode(),
                                         headers={"X-Sinwa-Token": server.TOKEN})
        with patch.object(server, "OLLAMA", ollama + "/api/generate"):
            with urllib.request.urlopen(request, timeout=5) as response:
                result = json.load(response)
        self.assertEqual(result, {"items": [{
            "kind": "decision", "row": 1, "start": 12.5, "text": "มติราคา 100 บาท",
            "quote": "ราคา 100 บาท",
        }], "rejected": 1})

    def test_summary_language_changes_instructions_and_keeps_source_quotes_original(self):
        app = self.start_server(server.Handler)
        payload = {
            "task": "summary", "model": "local-test",
            "rows": [{"start": 12.5, "speaker": "Alex", "text": "ตกลง ราคา 100 บาท"}],
        }
        item = {"kind": "discussion", "row": 1, "text": "Price: 100 baht", "quote": "ราคา 100 บาท"}

        def post(language):
            return urllib.request.urlopen(urllib.request.Request(
                app + "/api/text", data=json.dumps({**payload, "language": language}).encode(),
                headers={"X-Sinwa-Token": server.TOKEN},
            ), timeout=5)

        with patch.object(server.Handler, "generate_text", return_value=json.dumps({"items": [item]})) as model:
            with post("en") as response:
                result = json.load(response)["items"][0]
                self.assertEqual(result["quote"], item["quote"])
                self.assertEqual(result["kind"], "discussion")
            self.assertIn("in English", model.call_args.args[0]["system"])
            self.assertEqual(json.loads(model.call_args.args[0]["prompt"])["transcript"][0]["speaker"], "Alex")
            model.reset_mock()
            with self.assertRaises(urllib.error.HTTPError) as error:
                post("unknown")
            self.assertEqual(error.exception.code, 400)
            model.assert_not_called()

    def test_long_utf8_meeting_is_chunked_without_raising_the_general_text_limit(self):
        app = self.start_server(server.Handler)
        text = "เราตรวจสอบรายงานการประชุมและกำหนดงานสำหรับการติดตามครั้งถัดไป" * 3
        rows = [{"start": index * 8, "text": text} for index in range(600)]

        def request(payload):
            return urllib.request.Request(app + "/api/text", data=json.dumps(payload, ensure_ascii=False).encode(),
                                          headers={"X-Sinwa-Token": server.TOKEN})

        summary = request({"task": "summary", "model": "local-test", "rows": rows})
        self.assertGreater(len(summary.data), 200_000)
        with patch.object(server.Handler, "generate_text", return_value='{"items":[]}') as model:
            with urllib.request.urlopen(summary, timeout=5) as response:
                self.assertEqual(json.load(response), {"items": [], "rejected": 0})
            self.assertGreater(model.call_count, 1)
            sent = [row for call in model.call_args_list for row in json.loads(call.args[0]["prompt"])["transcript"]]
            self.assertEqual(sent[-1]["row"], len(rows))
            self.assertEqual(len(sent), len(rows))
            model.reset_mock()
            large_translation = request({"task": "en", "model": "local-test", "text": text * 600})
            with self.assertRaises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(large_translation, timeout=5)
            self.assertEqual(error.exception.code, 400)
            error.exception.close()
            model.assert_not_called()

    def test_live_translation_is_local_and_document_requires_remote_consent(self):
        app = self.start_server(server.Handler)

        def post(route, payload):
            request = urllib.request.Request(app + route, data=json.dumps(payload).encode(),
                                             headers={"X-Sinwa-Token": server.TOKEN})
            with urllib.request.urlopen(request, timeout=5) as response:
                return json.load(response)

        live = {"model": "qwen:latest", "language": "th", "text": "agenda"}
        with patch.object(server.Handler, "generate_text", return_value="กำหนดการ") as model:
            self.assertEqual(post("/api/live-translation", live), {"text": "กำหนดการ"})
            self.assertEqual(model.call_args.kwargs["timeout"], 45)
            self.assertIs(model.call_args.args[0]["think"], False)
            self.assertIn("Translate to Thai", model.call_args.args[0]["system"])
            with self.assertRaises(urllib.error.HTTPError):
                post("/api/live-translation", {**live, "provider": "openai"})
            model.assert_called_once()
        task = {"task": "document", "model": "qwen:latest", "text": json.dumps({
            "instructions": "Draft agenda", "source": "Kickoff at noon",
        })}
        with patch.object(server.Handler, "generate_text", return_value="# Agenda") as model:
            self.assertEqual(post("/api/text", task), {"text": "# Agenda"})
            self.assertIn("Kickoff at noon", model.call_args.args[0]["prompt"])
        with patch.object(server, "remote_generate") as remote:
            with self.assertRaises(urllib.error.HTTPError):
                post("/api/text", {**task, "provider": "openai"})
            remote.assert_not_called()

    def test_health_and_remote_probe_do_not_send_transcript(self):
        app = self.start_server(server.Handler)
        def post(path, data=None):
            body = json.dumps(data).encode() if data is not None else None
            request = urllib.request.Request(app + path, data=body, method="POST",
                                             headers={"X-Sinwa-Token": server.TOKEN})
            with urllib.request.urlopen(request, timeout=5) as response:
                return json.load(response)

        report = {"ready": True, "checks": []}
        with patch.object(server, "startup_health", return_value=report):
            self.assertEqual(post("/api/health"), report)
        with patch.object(server, "connection_check", return_value={"verified": "key"}) as check:
            self.assertEqual(post("/api/connection", {
                "provider": "openrouter", "model": "fixture", "apiKey": "fixture-key",
                "text": "private content",
            }), {"verified": "key"})
            check.assert_called_once_with("openrouter", "fixture", "fixture-key", server.OLLAMA)

    def test_text_progress_and_cancel_wait_for_the_inflight_provider(self):
        app = self.start_server(server.Handler)
        started = threading.Event()
        release = threading.Event()
        done = threading.Event()
        status = []
        identifier = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"

        def post(path, data=None, identifier=None):
            headers = {"X-Sinwa-Token": server.TOKEN}
            if identifier:
                headers["X-Job"] = identifier
            request = urllib.request.Request(app + path, method="POST",
                data=json.dumps(data).encode() if data else None, headers=headers)
            with urllib.request.urlopen(request, timeout=5) as response:
                return json.load(response)

        def provider(_):
            started.set()
            release.wait(4)
            return "ผลลัพธ์"

        def run_task():
            try:
                post("/api/text", {"task": "en", "model": "local-test", "text": "ทดสอบ"}, identifier)
            except urllib.error.HTTPError as error:
                status.append(json.load(error)["error"])
            finally:
                done.set()

        with patch.object(server.Handler, "generate_text", staticmethod(provider)):
            thread = threading.Thread(target=run_task)
            thread.start()
            try:
                self.assertTrue(started.wait(3))
                self.assertEqual(post("/api/progress/" + identifier)["stage"], "generating")
                self.assertEqual(post("/api/cancel/" + identifier), {})
                self.assertFalse(done.is_set())
            finally:
                release.set()
                thread.join(5)
        self.assertEqual(status, ["ยกเลิกงานข้อความแล้ว"])
        self.assertEqual(post("/api/progress/" + identifier), {"stage": None})
