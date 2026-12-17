"""Text providers. ASR and diarization always run on the device."""

import json
import re
import urllib.error
import urllib.request
from urllib.parse import quote

REMOTE = {
    "openai": "https://api.openai.com/v1/chat/completions",
    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
}
OPENROUTER_FREE = "openrouter/free"
MODEL_LISTS = {
    "openai": "https://api.openai.com/v1/models",
    "openrouter": "https://openrouter.ai/api/v1/models/user",
}
OLLAMA_UNREACHABLE = "Cannot reach Ollama on this computer. Open Ollama, then select Load models."
OLLAMA_MISSING_MODEL = "The selected Ollama model is not installed. Download it with ollama pull or select an installed model."
OLLAMA_TIMEOUT = "Ollama took too long to respond. Wait for the model to finish loading or choose a smaller model."
OLLAMA_MEMORY = "Ollama has insufficient memory to run this model. Close other apps or choose a smaller model."
OLLAMA_UNSUPPORTED = "The selected Ollama model cannot generate text. Choose a text generation model."
OLLAMA_FAILED = "Ollama could not run the request. Check the Ollama app logs or try another installed model."
OLLAMA_INVALID = "Ollama returned an invalid or empty response. Try another text generation model."
EMPTY_TEXT_RESPONSE = "The text model returned no text. Try another model."
TRUNCATED_TEXT_RESPONSE = "The response was truncated. Split the text or choose another model."

REMOTE_ERRORS = {
    401: ("key_rejected", "The provider rejected the API key. Update it in Text models."),
    402: ("quota", "The provider reported insufficient credits. Check your balance or use another model."),
    403: ("access_denied", "The provider denied access. Check account and model permissions."),
    404: ("model_unavailable", "The requested resource is unavailable. Reload the model list."),
    503: ("busy", "The provider is temporarily unavailable. Retry with the same model later."),
    504: ("timeout", "The provider timed out. Retry with the same model later."),
    429: ("rate_limit", "The provider rate limit or quota was reached. Wait and retry or change models."),
}


class ContextLimit(ValueError):
    """The provider explicitly rejected the prompt size before generation."""


class ProviderError(ValueError):
    def __init__(self, status):
        self.code, message = REMOTE_ERRORS.get(status, ("provider_error", "The online provider could not complete the request."))
        self.status = status if status in REMOTE_ERRORS else 502
        super().__init__(message)


def valid_key(key):
    return isinstance(key, str) and bool(re.fullmatch(r"[!-~]{8,512}", key))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read_json(url, payload=None, *, secret=None, timeout=180):
    headers = {"Content-Type": "application/json"}
    if secret:
        headers["Authorization"] = f"Bearer {secret}"
    data = json.dumps(payload).encode() if payload is not None else None
    # Remote providers use the system network settings. Ollama stays on loopback.
    proxy = urllib.request.ProxyHandler() if secret else urllib.request.ProxyHandler({})
    client = urllib.request.build_opener(proxy, NoRedirect())
    with client.open(urllib.request.Request(url, data=data, headers=headers), timeout=timeout) as response:
        limit = 4 * 1024 * 1024
        body = response.read(limit + 1)
        if len(body) > limit:
            raise ValueError("Provider response too large")
        return json.loads(body)


def local_model(name):
    return isinstance(name, str) and bool(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}", name)
                and not re.search(r"(?:^|[:-])cloud(?:$|[:-])", name, re.I))


def installed_models(generate_url):
    try:
        result = read_json(generate_url.rsplit("/", 1)[0] + "/tags", timeout=5)
        models = result["models"]
        if not isinstance(models, list):
            raise ValueError("Invalid model list")
        return sorted({item["name"] for item in models if isinstance(item, dict) and local_model(item.get("name"))})
    except TimeoutError:
        raise ValueError(OLLAMA_TIMEOUT) from None
    except urllib.error.HTTPError:
        raise ValueError(OLLAMA_FAILED) from None
    except OSError as error:
        message = OLLAMA_TIMEOUT if isinstance(getattr(error, "reason", None), TimeoutError) else OLLAMA_UNREACHABLE
        raise ValueError(message) from None
    except (ValueError, KeyError, TypeError):
        raise ValueError(OLLAMA_INVALID) from None


def ollama_error(message):
    message = message.casefold()
    if "model" in message and ("not found" in message or "pull model" in message):
        return OLLAMA_MISSING_MODEL
    if "does not support" in message and any(word in message for word in ("generate", "completion")):
        return OLLAMA_UNSUPPORTED
    if any(word in message for word in ("memory", "out of memory", "cuda malloc")):
        return OLLAMA_MEMORY
    return OLLAMA_FAILED


def ollama_generate(url, payload, *, timeout=180):
    options = payload.get("options", {})
    while True:
        try:
            output = read_json(url, payload, timeout=timeout)
        except urllib.error.HTTPError as error:
            with error:
                try:
                    detail = json.loads(error.read(8192))
                except (OSError, ValueError):
                    detail = None
            message = ollama_error(str(detail.get("error", ""))) if isinstance(detail, dict) else OLLAMA_FAILED
            detail_text = str(detail.get("error", "")).casefold() if isinstance(detail, dict) else ""
            if (payload.get("think") is False and "thinking" in detail_text
                    and ("does not support" in detail_text or "unsupported" in detail_text)):
                payload = {key: value for key, value in payload.items() if key != "think"}
                continue
            if message == OLLAMA_MEMORY and options.get("num_ctx", 0) > 8192:
                options = {**options, "num_ctx": 8192}
                payload = {**payload, "options": options}
                continue
            raise ValueError(message) from None
        except TimeoutError:
            raise ValueError(OLLAMA_TIMEOUT) from None
        except OSError as error:
            message = OLLAMA_TIMEOUT if isinstance(getattr(error, "reason", None), TimeoutError) else OLLAMA_UNREACHABLE
            raise ValueError(message) from None
        except ValueError:
            raise ValueError(OLLAMA_INVALID) from None
        break

    if not isinstance(output, dict):
        raise ValueError(OLLAMA_INVALID)
    if isinstance(output.get("error"), str):
        raise ValueError(ollama_error(output["error"]))
    if output.get("done_reason") == "length":
        raise ValueError(TRUNCATED_TEXT_RESPONSE)
    response = output.get("response")
    if not isinstance(response, str) or not response.strip():
        raise ValueError(OLLAMA_INVALID)
    return response


def available_models(provider, key, ollama_url):
    if provider == "local":
        return [{"id": name, "name": name} for name in installed_models(ollama_url)]
    if not isinstance(provider, str) or provider not in MODEL_LISTS or not valid_key(key):
        raise ValueError("กรอก API key เพื่อโหลดรายการโมเดล")
    try:
        result = read_json(MODEL_LISTS[provider], secret=key, timeout=12)
        entries = result["data"]
        if not isinstance(entries, list):
            raise ValueError("Invalid model list")
        models = {OPENROUTER_FREE: {"id": OPENROUTER_FREE, "name": "Free Models Router"}} if provider == "openrouter" else {}
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            name = entry.get("id")
            if not isinstance(name, str) or not 0 < len(name) <= 200:
                continue
            if provider == "openrouter":
                arch = entry.get("architecture")
                if isinstance(arch, dict) and "text" not in (arch.get("output_modalities") or ["text"]):
                    continue
            elif name.startswith(("text-embedding-", "dall-e-", "gpt-image-", "whisper-", "tts-", "omni-moderation-")):
                continue
            label = entry.get("name")
            models[name] = {"id": name, "name": label[:200] if isinstance(label, str) else name}
        return sorted(models.values(), key=lambda model: (model["name"].casefold(), model["id"]))
    except urllib.error.HTTPError as error:
        raise ProviderError(error.code) from None
    except (OSError, ValueError, TypeError, KeyError):
        raise ValueError("โหลดรายการโมเดลไม่สำเร็จ ตรวจเครือข่ายแล้วลองอีกครั้ง") from None


def completion(provider, key, body):
    try:
        result = read_json(REMOTE[provider], body, secret=key)
    except urllib.error.HTTPError as error:
        status = error.code
        with error:
            detail = error.read(8192).decode("utf-8", errors="replace").lower()
    else:
        error = result.get("error") if isinstance(result, dict) else None
        if not isinstance(error, dict):
            return result
        status = error.get("code")
        status = status if type(status) is int else 502
        detail = str(error.get("message", "")).lower()
    if provider == "openrouter" and (status == 413 or status in (400, 422) and any(term in detail for term in (
        "context length", "context_length", "context window", "too many tokens", "input too long"
    ))):
        raise ContextLimit("The transcript exceeds the model context. Try a shorter selection.")
    if provider == "openrouter" and "response_format" in body:
        # The free router can have no endpoint supporting JSON mode. Retry only
        # rejected requests, keeping the same provider, model and schema prompt.
        if status in (400, 404, 422) and any(term in detail for term in (
            "response_format", "json mode", "support the requested parameters",
        )):
            plain = {k: v for k, v in body.items() if k not in ("provider", "response_format")}
            try:
                return completion(provider, key, plain)
            except ProviderError as exc:
                if exc.status == 404:
                    raise ProviderError(503) from None
                raise
        if status == 404 and ("no endpoints" in detail or body["model"] == OPENROUTER_FREE):
            raise ProviderError(503)
    raise ProviderError(status)


def remote_generate(provider, key, payload):
    if provider not in REMOTE or not valid_key(key):
        raise ValueError("กรุณาระบุคีย์ของผู้ให้บริการในหน้าตั้งค่า")
    body = {
        "model": payload["model"],
        "messages": [{"role": "system", "content": payload["system"]},
                     {"role": "user", "content": payload["prompt"]}],
        "temperature": payload.get("options", {}).get("temperature", 0),
    }
    if "format" in payload:
        body["response_format"] = {"type": "json_object"}
        if provider == "openrouter" and payload["model"] == OPENROUTER_FREE:
            body["provider"] = {"require_parameters": True}
        body["messages"][0]["content"] += (
            " Return JSON matching this schema: " + json.dumps(payload["format"])
        )
    try:
        result = completion(provider, key, body)
        choice = result["choices"][0]
        finish = choice.get("finish_reason")
        content = choice["message"].get("content")
    except (ProviderError, ContextLimit):
        raise
    except TimeoutError:
        raise ProviderError(504) from None
    except (OSError, ValueError, AttributeError, KeyError, TypeError, IndexError):
        raise ValueError("เรียกผู้ให้บริการโมเดลไม่สำเร็จ") from None
    if finish == "length":
        raise ValueError(TRUNCATED_TEXT_RESPONSE)
    if finish == "error":
        raise ValueError("The model provider request failed.")
    if not isinstance(content, str) or not content.strip():
        raise ValueError(EMPTY_TEXT_RESPONSE)
    return content


def connection_check(provider, model, key, ollama_url):
    if provider == "local":
        models = installed_models(ollama_url)
        name = model if ":" in model.rsplit("/", 1)[-1] else f"{model}:latest"
        if model and not any(candidate.casefold() in {model.casefold(), name.casefold()} for candidate in models):
            raise ValueError(OLLAMA_MISSING_MODEL)
        return {"provider": provider, "verified": "installed" if model else "service"}
    if provider not in REMOTE or not valid_key(key):
        raise ValueError("กรุณาระบุ API key และผู้ให้บริการ")
    if provider == "openai" and not model:
        raise ValueError("กรุณาระบุชื่อโมเดลที่จะตรวจ")
    # Read model metadata or key status without sending any conversation or requesting generation.
    url = (f"https://api.openai.com/v1/models/{quote(model, safe='')}" if provider == "openai"
           else "https://openrouter.ai/api/v1/key")
    try:
        response = read_json(url, secret=key, timeout=12)
        if not isinstance(response, dict) or (
            provider == "openai" and "id" not in response
        ) or (provider == "openrouter" and not isinstance(response.get("data"), dict)):
            raise ValueError("Invalid connection response")
    except urllib.error.HTTPError as error:
        raise ProviderError(error.code) from None
    except (OSError, ValueError):
        raise ValueError("ติดต่อผู้ให้บริการไม่ได้ โปรดตรวจเครือข่ายและลองอีกครั้ง") from None
    return {"provider": provider, "verified": "model" if provider == "openai" else "key"}
