"""Observe call controls in candidate Windows apps off the Tk event thread."""

from functools import cache
from pathlib import Path
import re
import threading
import time

from .meeting_detection import MeetingWindows, windows_meetings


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


def in_call(handle, app):
    if app == "Zoom":
        return True
    try:
        pointer, element, scope, buttons = automation()
        window = element.FromHandle(pointer(int(handle)))
        for button in window.FindAll(scope, buttons):
            info = button.Current
            if info.IsEnabled and not info.IsOffscreen and leave_button(app, info.Name or "", info.AutomationId or ""):
                return True
    except Exception:
        # A closed window or unavailable accessibility provider is not evidence of a call.
        pass
    return False


class WindowsCallProbe:
    def __init__(self):
        self.tracker = MeetingWindows(session_ids=True, leave_after=2)
        self.pending = None
        self.current = []
        self.updated = 0

    def poll(self):
        if self.pending is None:
            def scan():
                hints = windows_meetings()
                self.result = {key: app for key, app in hints.items() if in_call(key.split(":")[0], app)}

            self.result = {}
            self.pending = threading.Thread(target=scan, daemon=True)
            self.pending.start()
        if not self.pending.is_alive():
            self.current = self.tracker.update(self.result)
            self.updated = time.monotonic()
            self.pending = None
        return self.current if time.monotonic() - self.updated < 12 else []
