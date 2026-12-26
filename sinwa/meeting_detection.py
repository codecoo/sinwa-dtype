"""Recognize and debounce meeting windows without retaining their titles."""

import re
import secrets
import time
from pathlib import PureWindowsPath


def meeting_app(title):
    if re.search(r"(?:^|\b)Meet\s*(?:[-–]\s*)?[a-z]{3}-[a-z]{4}-[a-z]{3}\b|\bGoogle Meet\b", title, re.I):
        return "Google Meet"
    if re.search(r"\b(?:Microsoft Teams|MS Teams)\b", title, re.I):
        return "Microsoft Teams"
    if re.fullmatch(r"Zoom Meeting(?:s)?", title.strip(), re.I):
        return "Zoom"
    return ""


def teams_call_title(title):
    """Only offer a manual prompt for explicit Teams call titles on macOS."""
    return bool(re.match(r"^(?:(?:Microsoft Teams )?Meeting(?:$| +(?:with |in |[-–—|]))|Call with )",
                         (title or "").strip(), re.I))


def app_window(owner, title, *, check_controls=False):
    """Use an application identity before treating a visible window as a call hint."""
    process = owner.casefold()
    if process in {"ms-teams.exe", "teams.exe", "msteams.exe"}:
        return "Microsoft Teams"
    if process in {"microsoft teams", "microsoft teams (work or school)"}:
        # macOS provides the same owner for chat, calendar and call windows.
        return "Microsoft Teams" if teams_call_title(title) else ""
    if process in {"zoom.exe", "zoom.us"}:
        return meeting_app(title) if title.strip().casefold() in {"zoom meeting", "zoom meetings"} else ""
    if process in {"chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe", "vivaldi.exe",
                   "google chrome", "microsoft edge", "firefox", "brave browser", "safari", "opera", "vivaldi",
                   "google meet"}:
        tab = re.sub(r"\s+[-–—]\s+(?:Google Chrome|Microsoft Edge|Mozilla Firefox|Brave|Safari|Opera|Vivaldi).*$",
                     "", title, flags=re.I).strip()
        # Named calls do not always put a room code in the browser title.
        # Only use this broader hint where a call control must also be visible.
        if check_controls and re.match(r"^Meet\s+[-–—]\s+\S", tab, re.I):
            return "Google Meet"
        if process == "google meet" or re.fullmatch(r"Google Meet|Meet\s*[-–—]\s*[a-z]{3}-[a-z]{4}-[a-z]{3}", tab, re.I):
            return "Google Meet"
        if re.search(r"(?:^|\s[-–—|]\s)(?:Google Meet|Microsoft Teams|MS Teams)$", tab, re.I):
            name = meeting_app(tab)
            if name == "Microsoft Teams" and not check_controls and not teams_call_title(tab):
                return ""
            return name
        return ""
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


class RecentMeetingEnds:
    """Keep recent explicit end signals available across renderer polls."""

    def __init__(self):
        self.events = {}

    def add(self, session):
        self.events[session] = time.monotonic()
        if len(self.events) > 64:
            self.events.pop(next(iter(self.events)))

    def ids(self):
        now = time.monotonic()
        self.events = {key: ended for key, ended in self.events.items() if now - ended < 120}
        return list(self.events)


class MeetingWindows:
    """Debounce raw window observations and optionally issue opaque IDs per call."""

    def __init__(self, *, session_ids=False, leave_after=4):
        self.session_ids = session_ids
        self.leave_after = leave_after
        self.observed = {}
        self.active = {}
        self.sessions = {}
        self.handoffs = {}

    def candidates(self, windows, joined):
        """Do not carry a dismissal over to another call on the same window."""
        visible = {item["id"] for item in windows}
        self.handoffs = {key: value for key, value in self.handoffs.items() if key in visible}
        if not joined:
            # Windows may still report the previous control for a few polls
            # after the extension has reported leaving the call.
            windows = [item for item in windows if item["id"] not in self.handoffs]
        result = meeting_candidates(windows, joined)
        if len(joined) == 1 and "replaces" in result[0]:
            key = result[0]["replaces"]
            if self.handoffs.setdefault(key, result[0]["id"]) != result[0]["id"]:
                del result[0]["replaces"]
        return result

    def update(self, windows, *, ended=(), retain_missing=False):
        for key, name in windows.items():
            old_name, count, _ = self.observed.get(key, ("", 0, 0))
            count = count + 1 if name == old_name else 1
            self.observed[key] = (name, count, 0)
            if count >= 2:
                if self.active.get(key) != name:
                    self.sessions[key] = secrets.token_hex(8) if self.session_ids else key
                self.active[key] = name
        for key in self.observed.keys() - windows.keys():
            name, _, misses = self.observed[key]
            if key in ended or (not retain_missing and misses + 1 >= self.leave_after):
                self.sessions.pop(key, None)
                self.active.pop(key, None)
                del self.observed[key]
            else:
                self.observed[key] = (name, 0, misses + 1)
        return [{"id": self.sessions[key], "app": name}
                for key, name in sorted(self.active.items())
                if self.observed[key][2] < self.leave_after]


def windows_meetings():
    import ctypes
    from ctypes import wintypes

    user = ctypes.windll.user32
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user.IsWindowVisible.argtypes = [wintypes.HWND]
    user.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user.EnumWindows.argtypes = [callback, wintypes.LPARAM]
    user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    kernel = ctypes.windll.kernel32
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR,
                                                  ctypes.POINTER(wintypes.DWORD)]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    owners = {}

    def owner(window):
        pid = wintypes.DWORD()
        user.GetWindowThreadProcessId(window, ctypes.byref(pid))
        if pid.value not in owners:
            owners[pid.value] = ""
            handle = kernel.OpenProcess(0x1000, False, pid.value)  # PROCESS_QUERY_LIMITED_INFORMATION
            if handle:
                try:
                    image = ctypes.create_unicode_buffer(1024)
                    size = wintypes.DWORD(len(image))
                    if kernel.QueryFullProcessImageNameW(handle, 0, image, ctypes.byref(size)):
                        owners[pid.value] = PureWindowsPath(image.value).name
                finally:
                    kernel.CloseHandle(handle)
        return owners[pid.value]

    windows = {}
    buffer = ctypes.create_unicode_buffer(512)

    @callback
    def visit(window, _):
        if user.IsWindowVisible(window) and user.GetWindowTextW(window, buffer, len(buffer)):
            name = app_window(owner(window), buffer.value, check_controls=True)
            if name:
                # Detect a room change in a reused browser HWND without exposing meeting codes.
                code = re.search(r"\b[a-z]{3}-[a-z]{4}-[a-z]{3}\b", buffer.value, re.I)
                room = hash(code[0].lower()) if name == "Google Meet" and code else 0
                windows[f"{window}:{room}" if name != "Zoom" else str(window)] = name
        return True

    user.EnumWindows(visit, 0)
    return windows
