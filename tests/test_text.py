import json
import threading
import unittest
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

from sinwa import server


class FakeOllama(BaseHTTPRequestHandler):
    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))

        if "format" in payload:
            rows = json.loads(payload["prompt"])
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
        http = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=http.serve_forever)
        thread.start()
        self.addCleanup(http.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(http.shutdown)
        return f"http://127.0.0.1:{http.server_port}"

    def test_routes_task_and_unicode_to_loopback_service(self):
        ollama = self.start_server(FakeOllama)
        app = self.start_server(server.Handler)
        with patch.object(server, "OLLAMA", ollama + "/api/generate"):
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
