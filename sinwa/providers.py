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
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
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
        return sorted({item["name"] for item in result["models"] if local_model(item["name"])})
    except (OSError, ValueError, KeyError, TypeError):
        raise ValueError("ติดต่อ Ollama ไม่ได้ โปรดเปิด Ollama แล้วลองอีกครั้ง") from None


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
        raise ValueError(f"โหลดรายการโมเดลไม่สำเร็จ (HTTP {error.code}) ตรวจ API key และสิทธิ์บัญชี") from None
    except (OSError, ValueError, TypeError, KeyError):
        raise ValueError("โหลดรายการโมเดลไม่สำเร็จ ตรวจเครือข่ายแล้วลองอีกครั้ง") from None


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
        result = read_json(REMOTE[provider], body, secret=key)
        choice = result["choices"][0]
        if choice.get("finish_reason") == "length":
            raise ValueError("Response truncated")
        content = choice["message"]["content"]
        if not isinstance(content, str):
            raise ValueError("Invalid text")
        return content
    except urllib.error.HTTPError as error:
        raise ValueError(f"ผู้ให้บริการส่งข้อผิดพลาด HTTP {error.code} โปรดตรวจคีย์และชื่อโมเดล") from None
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        raise ValueError("เรียกผู้ให้บริการโมเดลไม่สำเร็จ") from None


def connection_check(provider, model, key, ollama_url):
    if provider == "local":
        models = installed_models(ollama_url)
        if model and model not in models:
            raise ValueError("ติดต่อ Ollama ได้ แต่ยังไม่พบโมเดลนี้ในเครื่อง")
        return {"provider": provider, "verified": "model" if model else "service"}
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
        raise ValueError(f"ตรวจการเชื่อมต่อไม่ผ่าน (HTTP {error.code}) ตรวจ API key และสิทธิ์โมเดล") from None
    except (OSError, ValueError):
        raise ValueError("ติดต่อผู้ให้บริการไม่ได้ โปรดตรวจเครือข่ายและลองอีกครั้ง") from None
    return {"provider": provider, "verified": "model" if provider == "openai" else "key"}
