"""Check the actual Windows UI Automation bridge on a synthetic call window."""
import ctypes
from ctypes import wintypes
from pathlib import Path
import sys
import subprocess

sys.path.insert(0, str(Path.cwd()))
from sinwa.windows_calls import automation, in_call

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
    actual = in_call(window, app)
    assert actual == expected, (label, actual)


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
            check("Join now", app, False)
            check(label, app, True)
            check("Rejoin", app, False)
    print("PASS Windows call controls: lobby, join, leave and reuse of the same HWND")
finally:
    process.terminate()
    process.wait(timeout=5)
