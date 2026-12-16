"""Prepare model requests and verify meeting-summary references."""

import json
import math
import unicodedata

KINDS = ("discussion", "decision", "action")


def summary_schema(action_only=False):
    return {
        "type": "object",
        "properties": {
            "items": {
                "type": "array",
                "maxItems": 10,
                "items": {
                    "type": "object",
                    "properties": {
                        "kind": {"type": "string", "enum": ["action"] if action_only else list(KINDS)},
                        "text": {"type": "string", "description": "A concise meeting note"},
                        "row": {"type": "integer", "minimum": 1, "description": "The row field of the source"},
                        "quote": {"type": "string", "description": "An exact quote from that source row"},
                    },
                    "required": ["kind", "text", "row", "quote"],
                    "additionalProperties": False,
                },
            },
        },
        "required": ["items"],
        "additionalProperties": False,
    }


def source_rows(rows):
    if not isinstance(rows, list) or not rows or len(rows) > 5000:
        raise ValueError("ไม่พบช่วงบทถอด หรือมีช่วงบทถอดมากเกินไป")
    sources = []
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            raise ValueError("รูปแบบบทถอดไม่ถูกต้อง")
        text, start = row.get("text"), row.get("start")
        if not isinstance(text, str) or len(text) > 4000:
            raise ValueError("ข้อความในช่วงบทถอดไม่ถูกต้องหรือยาวเกินไป")
        if type(start) not in (int, float) or not 0 <= start <= 86400 or not math.isfinite(start):
            raise ValueError("เวลาของช่วงบทถอดไม่ถูกต้อง")
        if text.strip():
            source = {"row": index + 1, "start": start, "text": text}
            speaker = row.get("speaker")
            if isinstance(speaker, str) and speaker.strip():
                source["speaker"] = speaker.strip()[:160]
            sources.append(source)
    if not sources:
        raise ValueError("ยังไม่มีข้อความในบทถอด")
    return sources


def chunks(sources, *, remote=False):
    batch, size = [], 0
    for source in sources:
        item = json.dumps(source, ensure_ascii=False)
        # Bound multi-byte Thai and Chinese prompts independently of row count.
        cost = max(len(item), len(item.encode("utf-8")) * 2 // 3) if remote else len(item)
        if batch and size + cost > 7000:
            yield batch
            batch, size = [], 0
        batch.append(source)
        size += cost
    if batch:
        yield batch


def normalize(text):
    return " ".join(unicodedata.normalize("NFC", text).split())


def verified_items(raw, sources):
    """Reject model-generated row numbers and quotes absent from those rows."""
    if isinstance(raw, str):
        raw = raw.strip()
        if raw.startswith(("```json", "```\n")) and raw.endswith("```"):
            raw = raw.partition("\n")[2][:-3].strip()
    try:
        result = json.loads(raw)
        items = result.get("items") if isinstance(result, dict) else None
    except (TypeError, ValueError):
        items = None
    if not isinstance(items, list):
        raise ValueError("The model returned an invalid summary. Retry the summary with the current model.")
    indexed = {source["row"]: source for source in sources}
    verified, rejected = [], 0
    for item in items[:10]:
        if not isinstance(item, dict):
            rejected += 1
            continue
        kind, text, quote, row = (item.get(key) for key in ("kind", "text", "quote", "row"))
        source = indexed.get(row) if type(row) is int else None
        if (kind not in KINDS or not isinstance(text, str) or not text.strip()
                or len(text) > 1000 or not isinstance(quote, str) or not source
                or len(normalize(quote)) < 4 or normalize(quote) not in normalize(source["text"])):
            rejected += 1
            continue
        verified.append({"kind": kind, "text": text.strip(), "quote": quote.strip(),
                         "row": row, "start": source["start"]})
    return verified, rejected + max(0, len(items) - 10)
