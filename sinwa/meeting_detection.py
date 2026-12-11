"""Recognize meeting-title signals without retaining or publishing window titles."""

import re


def classify_titles(titles):
    for title in titles:
        if re.search(r"(?:^|\b)Meet\s*(?:[-–]\s*)?[a-z]{3}-[a-z]{4}-[a-z]{3}\b|\bGoogle Meet\b", title, re.I):
            return "Google Meet"
        if re.search(r"\b(?:Microsoft Teams|MS Teams)\b", title, re.I):
            return "Microsoft Teams"
    return ""


def windows_meeting():
    import ctypes
    from ctypes import wintypes

    user = ctypes.windll.user32
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user.IsWindowVisible.argtypes = [wintypes.HWND]
    user.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user.EnumWindows.argtypes = [callback, wintypes.LPARAM]
    titles = []
    buffer = ctypes.create_unicode_buffer(512)

    @callback
    def visit(window, _):
        if user.IsWindowVisible(window) and user.GetWindowTextW(window, buffer, len(buffer)):
            titles.append(buffer.value)
        return True

    user.EnumWindows(visit, 0)
    return classify_titles(titles)
