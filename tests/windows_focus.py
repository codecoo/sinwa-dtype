"""Exercise Windows hotkey and Unicode delivery using two real Win32 controls."""

import ctypes
import queue
import sys
import threading
import time
from ctypes import wintypes
from pathlib import Path

sys.path.insert(0, str(Path.cwd()))
from sinwa.windows import foreground, hotkeys, insert_unicode

user = ctypes.windll.user32
user.CreateWindowExW.argtypes = [
    wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
    ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
    wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
]
user.CreateWindowExW.restype = wintypes.HWND
user.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
for name in ("DestroyWindow", "SetFocus", "SetForegroundWindow"):
    getattr(user, name).argtypes = [wintypes.HWND]

def edit(x):
    window = user.CreateWindowExW(0, "Edit", "", 0x10CF0080, x, 80, 320, 140, None, None, None, None)
    assert window, "Win32 EDIT window could not be created"
    return window


def pump():
    message = wintypes.MSG()
    while user.PeekMessageW(ctypes.byref(message), None, 0, 0, 1):
        user.TranslateMessage(ctypes.byref(message))
        user.DispatchMessageW(ctypes.byref(message))


def focus(window):
    user.SetForegroundWindow(window)
    user.SetFocus(window)
    for _ in range(30):
        pump()
        current = foreground()
        if current and current[0] == window:
            return current
        time.sleep(0.05)
    raise RuntimeError("Windows runner did not foreground the EDIT window")


def contents(window):
    result = ctypes.create_unicode_buffer(256)
    user.GetWindowTextW(window, result, len(result))
    return result.value


def key(code, down):
    user.keybd_event(code, 0, 0 if down else 2, 0)


first, second = edit(100), edit(500)
signals, shutdown = queue.Queue(), threading.Event()
thread = threading.Thread(target=hotkeys, args=("J", signals, shutdown), daemon=True)
thread.start()
try:
    origin = focus(first)
    deadline = time.monotonic() + 5
    action = None
    while action is None and time.monotonic() < deadline:
        for code in (0x11, 0x12, ord("J")):
            key(code, True)
        for code in (ord("J"), 0x12, 0x11):
            key(code, False)
        pump()
        try:
            action, target = signals.get(timeout=0.2)
        except queue.Empty:
            pass
    assert action == "toggle" and target == origin, (action, origin)
    text = "ทดสอบ Sinwa"
    assert insert_unicode(target, text)
    for _ in range(20):
        pump()
        if contents(first) == text:
            break
        time.sleep(0.05)
    assert contents(first) == text, contents(first)
    other = focus(second)
    assert not insert_unicode(target, "wrong window")
    user.DestroyWindow(first)
    first = None
    assert foreground() == other
    assert not insert_unicode(target, "closed window")
    assert contents(second) == ""
    print("PASS global hotkey, Thai Unicode insertion, changed and closed targets")
finally:
    shutdown.set()
    thread.join(3)
    for window in (first, second):
        if window:
            user.DestroyWindow(window)
