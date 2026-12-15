"""Exercise a real text model through Sinwa with synthetic input only."""

import argparse
import json
import os
import threading
import time
import urllib.error
import urllib.request

from sinwa import server

SOURCE = "Mali confirmed the budget is 17 baht."
TASK = "Mali will send the signed agenda on Friday."


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", choices=("local", "openai", "openrouter"), required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--ollama-port", type=int, default=11434)
    args = parser.parse_args()
    if not args.model.strip():
        parser.error("Choose a model ID for this check.")
    server.OLLAMA = f"http://127.0.0.1:{args.ollama_port}/api/generate"
    config = {"provider": args.provider, "model": args.model}
    raw_notes = []
    if args.provider == "local":
        generate = server.ollama_generate

        def capture_summary(url, payload, **options):
            result = generate(url, payload, **options)
            if "format" in payload:
                raw_notes.append(result)
            return result

        server.ollama_generate = capture_summary
    if args.provider != "local":
        name = f"{args.provider.upper()}_API_KEY"
        key = os.environ.get(name)
        if not key:
            parser.error(f"Set {name} to run a live provider check with synthetic text.")
        config.update(allowRemote=True, apiKey=key)

    with server.SinwaServer(("127.0.0.1", 0), server.Handler) as app:
        thread = threading.Thread(target=app.serve_forever)
        thread.start()

        def post(path, **payload):
            request = urllib.request.Request(f"http://127.0.0.1:{app.server_port}{path}",
                                             data=json.dumps({**config, **payload}).encode(),
                                             headers={"X-Sinwa-Token": server.TOKEN})
            started = time.perf_counter()
            try:
                with urllib.request.urlopen(request, timeout=200) as response:
                    result = json.load(response)
            except urllib.error.HTTPError as error:
                if path in ("/api/connection", "/api/models"):
                    raise RuntimeError(f"{path} failed with HTTP {error.code}") from None
                message = json.load(error).get("error", "Generation failed")
                raise RuntimeError(f"{payload.get('task')} failed with HTTP {error.code}: {message}") from None
            print(f"PASS {payload.get('task', path)} transport in {time.perf_counter() - started:.2f}s", flush=True)
            return result

        try:
            assert post("/api/connection")["provider"] == args.provider
            models = post("/api/models")["models"]
            assert models, "The provider returned no model list."
            if args.provider == "local":
                assert any(model["id"] == args.model for model in models), "The requested Ollama model is missing."
            polish = post("/api/text", task="polish", text="Mali, um, confirmed the budget is 17 baht.")["text"]
            assert "mali" in polish.casefold() and "17" in polish, "Polish dropped a name or amount."
            translation = post("/api/text", task="en", text="สมชายยืนยันงบประมาณ 17 บาท")["text"]
            assert "17" in translation and not any("\u0e00" <= char <= "\u0e7f" for char in translation), (
                "Expected an English translation preserving the amount."
            )
            rows = [{"start": 0, "text": SOURCE}, {"start": 4, "text": TASK}]
            summary = post("/api/text", task="summary", rows=rows, language="en")
            notes = summary["items"]
            assert notes, f"No grounded notes for the synthetic sample. Validated: {summary}. Local response: {raw_notes}"
            assert any(item["kind"] == "action" and item["row"] == 2 and item["quote"] in TASK for item in notes), (
                f"Expected an action linked to the synthetic second row. Summary: {summary}"
            )
            action_notes = post("/api/text", task="summary", rows=rows, language="en", template="actions")["items"]
            assert action_notes and all(item["kind"] == "action" and item["row"] == 2 for item in action_notes), (
                f"Expected the actions-only template to select the synthetic second row. "
                f"Result: {action_notes}. Local response: {raw_notes[-1:]}"
            )
            print("PASS polish, English translation, and grounded notes on the configured model")
        finally:
            app.shutdown()
            thread.join()


if __name__ == "__main__":
    main()
