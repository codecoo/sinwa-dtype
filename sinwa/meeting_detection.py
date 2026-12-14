"""Recognize and debounce meeting windows without retaining their titles."""

import re


def meeting_app(title):
    if re.search(r"(?:^|\b)Meet\s*(?:[-–]\s*)?[a-z]{3}-[a-z]{4}-[a-z]{3}\b|\bGoogle Meet\b", title, re.I):
        return "Google Meet"
    if re.search(r"\b(?:Microsoft Teams|MS Teams)\b", title, re.I):
        return "Microsoft Teams"
    if re.fullmatch(r"Zoom Meeting(?:s)?", title.strip(), re.I):
        return "Zoom"
    return ""


def classify_titles(titles):
    return next((name for title in titles if (name := meeting_app(title))), "")


def meeting_candidates(windows, joined):
    meet_hints = [window for window in windows if window["app"] == "Google Meet"]
    # Only offer a handoff when both sides identify a single candidate.
    if len(joined) == len(meet_hints) == 1:
        joined = [{**joined[0], "replaces": meet_hints[0]["id"]}]
    hints = [{**window, "confirmed": False} for window in windows
             if not joined or window["app"] != "Google Meet"]
    return joined + hints


class MeetingWindows:
    """Two observations to enter; four missed observations to leave."""

    def __init__(self):
        self.observed = {}
        self.active = {}

    def update(self, windows):
        for key, name in windows.items():
            old_name, count, _ = self.observed.get(key, ("", 0, 0))
            count = count + 1 if name == old_name else 1
            self.observed[key] = (name, count, 0)
            if count >= 2:
                self.active[key] = name
        for key in self.observed.keys() - windows.keys():
            name, _, misses = self.observed[key]
            if misses >= 3:
                self.active.pop(key, None)
                del self.observed[key]
            else:
                self.observed[key] = (name, 0, misses + 1)
        return [{"id": key, "app": name} for key, name in sorted(self.active.items())]


def windows_meetings():
    import ctypes
    from ctypes import wintypes

    user = ctypes.windll.user32
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user.IsWindowVisible.argtypes = [wintypes.HWND]
    user.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user.EnumWindows.argtypes = [callback, wintypes.LPARAM]
    windows = {}
    buffer = ctypes.create_unicode_buffer(512)

    @callback
    def visit(window, _):
        if user.IsWindowVisible(window) and user.GetWindowTextW(window, buffer, len(buffer)):
            name = meeting_app(buffer.value)
            if name:
                windows[str(window)] = name
        return True

    user.EnumWindows(visit, 0)
    return windows
