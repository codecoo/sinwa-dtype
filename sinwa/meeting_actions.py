"""Constrained hand-offs from a reviewed meeting draft."""

import re
from urllib.parse import quote, urlencode


def draft_email(payload):
    if not isinstance(payload, dict) or set(payload) != {"recipient", "subject", "body"}:
        raise ValueError("Invalid email draft.")
    recipients, subject, body = (payload[key] for key in ("recipient", "subject", "body"))
    if not all(isinstance(value, str) for value in (recipients, subject, body)):
        raise ValueError("Invalid email draft.")
    addresses = [entry.strip() for entry in recipients.split(",") if entry.strip()]
    address = r"[A-Za-z0-9.!$%&'*+/=?^_\x60{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+"
    if (len(recipients) > 512 or len(addresses) > 8 or any(not re.fullmatch(address, entry) for entry in addresses)
            or len(subject) > 180 or any(char in subject for char in "\x00\r\n")
            or not body.strip() or len(body) > 1800 or "\x00" in body):
        raise ValueError("Check the email addresses and keep the email draft under 1800 characters.")
    query = urlencode({"subject": subject, "body": body}, quote_via=quote)
    return f"mailto:{quote(','.join(addresses), safe='@,')}?{query}"
