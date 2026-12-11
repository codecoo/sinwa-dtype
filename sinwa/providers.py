"""Text providers. ASR and diarization always run on the device."""

import json
import re
import urllib.error
import urllib.request

REMOTE = {
    "openai": "https://api.openai.com/v1/chat/completions",
    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
}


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
        return json.loads(response.read(4 * 1024 * 1024 + 1))


def local_model(name):
    return bool(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}", name)
                and not re.search(r"(?:^|[:-])cloud(?:$|[:-])", name, re.I))


def installed_models(generate_url):
    try:
        result = read_json(generate_url.rsplit("/", 1)[0] + "/tags", timeout=5)
        return sorted({item["name"] for item in result["models"] if local_model(item["name"])})
    except (OSError, ValueError, KeyError, TypeError):
        raise ValueError("ติดต่อ Ollama ไม่ได้ โปรดเปิด Ollama แล้วลองอีกครั้ง") from None


def remote_generate(provider, key, payload):
    if provider not in REMOTE or not isinstance(key, str) or not re.fullmatch(r"[!-~]{8,512}", key):
        raise ValueError("กรุณาระบุคีย์ของผู้ให้บริการในหน้าตั้งค่า")
    body = {
        "model": payload["model"],
        "messages": [{"role": "system", "content": payload["system"]},
                     {"role": "user", "content": payload["prompt"]}],
        "temperature": payload.get("options", {}).get("temperature", 0),
    }
    if "format" in payload:
        body["response_format"] = {"type": "json_object"}
        body["messages"][0]["content"] += (
            " Return JSON matching this schema: " + json.dumps(payload["format"])
        )
    try:
        result = read_json(REMOTE[provider], body, secret=key)
        content = result["choices"][0]["message"]["content"]
        if not isinstance(content, str):
            raise ValueError("Invalid text")
        return content
    except urllib.error.HTTPError as error:
        raise ValueError(f"ผู้ให้บริการส่งข้อผิดพลาด HTTP {error.code} โปรดตรวจคีย์และชื่อโมเดล") from None
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        raise ValueError("เรียกผู้ให้บริการโมเดลไม่สำเร็จ") from None
