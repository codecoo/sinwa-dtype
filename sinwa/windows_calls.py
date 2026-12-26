"""Observe call controls in candidate Windows apps off the Tk event thread."""

from functools import cache
from pathlib import Path
import re
import threading
import time

from .meeting_detection import MeetingWindows, RecentMeetingEnds, windows_meetings


def leave_button(app, name, identifier):
    if app == "Microsoft Teams" and identifier.casefold() in {
        "hangup-button", "hangupbutton", "call-hangup", "call-hangup-button",
    }:
        return True
    label = re.sub(r"\s*[(（].*$", "", name).strip().casefold()
    if app == "Microsoft Teams" and label in {"leave", "hang up", "ออก", "วางสาย", "离开", "掛斷", "挂断"}:
        return True
    return label in {"leave call", "leave the call", "leave meeting", "leave the meeting",
                     "ออกจากการโทร", "ออกจากสาย", "ออกจากการประชุม", "ออกจากการประชุมทางวิดีโอ",
                     "退出通话", "离开通话", "退出会议", "離開通話", "離開會議"}


@cache
def automation():
    # pythonnet is part of the Windows WebView runtime. Resolve WPF through
    # the system .NET framework, never a path supplied by the meeting window.
    import clr
    from System.Runtime.InteropServices import RuntimeEnvironment
    wpf = Path(RuntimeEnvironment.GetRuntimeDirectory()) / "WPF"
    for assembly in ("UIAutomationTypes", "UIAutomationClient"):
        clr.AddReference(str(wpf / (assembly + ".dll")))
    from System import IntPtr
    from System.Windows.Automation import AutomationElement, ControlType, PropertyCondition, TreeScope
    buttons = PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)
    return IntPtr, AutomationElement, TreeScope.Descendants, buttons


def call_state(handle, app):
    """True for in-call, False for a lobby and None for a missing signal."""
    if app == "Zoom":
        return True
    try:
        pointer, element, scope, buttons = automation()
        window = element.FromHandle(pointer(int(handle)))
        state = None
        for button in window.FindAll(scope, buttons):
            try:
                info = button.Current
                if not info.IsEnabled or info.IsOffscreen:
                    continue
                label = (info.Name or "").strip()
                if leave_button(app, label, info.AutomationId or ""):
                    return True
                if label.casefold() in {"join now", "rejoin", "เข้าร่วมเลย", "เข้าร่วมอีกครั้ง",
                                        "立即加入", "重新加入"}:
                    state = False
            except Exception:
                # A transient control can disappear during enumeration.
                continue
        return state
    except Exception:
        # Missing UI Automation data is not a positive leave signal.
        return None


def window_exists(key):
    from ctypes import windll, wintypes
    check = windll.user32.IsWindow
    check.argtypes = [wintypes.HWND]
    check.restype = wintypes.BOOL
    return bool(check(int(key.split(":")[0])))


class WindowsCallProbe:
    def __init__(self):
        self.tracker = MeetingWindows(session_ids=True, leave_after=2)
        self.recent_ends = RecentMeetingEnds()
        self.pending = None
        self.current = []
        self.updated = 0

    def poll(self, joined):
        if self.pending is None:
            def scan():
                hints = windows_meetings()
                for key, app in hints.items():
                    state = call_state(key.split(":")[0], app)
                    if state is True:
                        self.result[key] = app
                    elif state is False:
                        self.ended.add(key)
                # A hidden/minimized window or a failed probe may recover. A
                # destroyed HWND or an explicit lobby is evidence of an end.
                for key in self.tracker.sessions.keys() - hints.keys():
                    if not window_exists(key):
                        self.ended.add(key)

            self.ended = set()
            self.result = {}
            self.pending = threading.Thread(target=scan, daemon=True)
            self.pending.start()
        if not self.pending.is_alive():
            for key in self.ended:
                if key in self.tracker.sessions:
                    self.recent_ends.add(self.tracker.sessions[key])
            self.current = self.tracker.update(self.result, ended=self.ended, retain_missing=True)
            self.updated = time.monotonic()
            self.pending = None
        hints = self.current if time.monotonic() - self.updated < 12 else []
        return self.tracker.candidates([{**hint, "endTrackable": True} for hint in hints], joined)
