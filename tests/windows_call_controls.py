"""Check the actual Windows UI Automation bridge on a synthetic call window."""
import ctypes
from ctypes import wintypes
from pathlib import Path
import sys
import subprocess
import time
from unittest.mock import patch

sys.path.insert(0, str(Path.cwd()))
from sinwa.windows_calls import WindowsCallProbe, automation, call_state

user = ctypes.windll.user32
user.CreateWindowExW.argtypes = [
    wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
    ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
    wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
]
user.CreateWindowExW.restype = wintypes.HWND
user.SetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPCWSTR]
user.DestroyWindow.argtypes = [wintypes.HWND]


def check(label, app, expected):
    user.SetWindowTextW(button, label)
    actual = call_state(window, app)
    assert actual is expected, (label, actual)


def observe(probe, label):
    user.SetWindowTextW(button, label)
    result = probe.poll([])
    deadline = time.monotonic() + 8
    while probe.pending is not None:
        assert time.monotonic() < deadline, "UI Automation worker failed to return"
        time.sleep(0.02)
        result = probe.poll([])
    return result


if "--window" in sys.argv:
    window = user.CreateWindowExW(0, "Static", "Test call", 0x10CF0000, 20, 30, 360, 180, None, None, None, None)
    button = user.CreateWindowExW(0, "Button", "Join", 0x50000000, 8, 8, 180, 44, window, None, None, None)
    assert window and button
    print(window, button, flush=True)
    msg = wintypes.MSG()
    while user.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
        user.TranslateMessage(ctypes.byref(msg))
        user.DispatchMessageW(ctypes.byref(msg))
    sys.exit()


automation()
process = subprocess.Popen([sys.executable, __file__, "--window"], stdout=subprocess.PIPE, text=True)
try:
    window, button = map(int, process.stdout.readline().split())
    for app, label in (("Google Meet", "Leave call"), ("Microsoft Teams", "Leave")):
        for _ in range(3):
            check("Settings", app, None)
            check("Join now", app, False)
            check(label, app, True)
            check("Rejoin", app, False)
        with patch("sinwa.windows_calls.windows_meetings", return_value={f"{window}:0": app}):
            probe = WindowsCallProbe()
            assert observe(probe, "Join now") == []
            assert observe(probe, label) == []
            first, = observe(probe, label)
            assert observe(probe, "Settings") == [first]
            assert observe(probe, "Settings") == []
            assert not probe.recent_ends.ids()
            assert observe(probe, label) == [first]
            assert observe(probe, "Rejoin") == []
            assert probe.recent_ends.ids() == [first["id"]]
            assert observe(probe, label) == []
            second, = observe(probe, label)
            assert first["id"] != second["id"]
    print("PASS Windows call controls: lobby, join, leave and reuse of the same HWND")
finally:
    process.terminate()
    process.wait(timeout=5)
