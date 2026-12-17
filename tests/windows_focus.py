"""Exercise Windows hotkey and Unicode delivery using two real Win32 controls."""

import ctypes
import os
import queue
import sys
import threading
import tkinter as tk
import time
from ctypes import wintypes
from pathlib import Path

sys.path.insert(0, str(Path.cwd()))
from sinwa.recording_overlay import RecordingOverlay, enable_native_dpi
from sinwa.windows import foreground, hotkeys, insert_unicode, send_keys
from sinwa.windows_clipboard import WindowsClipboard

enable_native_dpi()
user = ctypes.windll.user32
user.CreateWindowExW.argtypes = [
    wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
    ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
    wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
]
user.CreateWindowExW.restype = wintypes.HWND
user.IsWindowVisible.argtypes = [wintypes.HWND]
user.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
for name in ("DestroyWindow", "SetFocus", "SetForegroundWindow"):
    getattr(user, name).argtypes = [wintypes.HWND]

def edit(x, multiline=False):
    style = 0x10CF0080 | (4 if multiline else 0)
    window = user.CreateWindowExW(0, "Edit", "", style, x, 80, 320, 140, None, None, None, None)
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


def capture_test_card(card, filename):
    directory = os.environ.get("SINWA_CARD_EVIDENCE")
    if not directory:
        return
    from PIL import ImageGrab
    path = Path(directory)
    path.mkdir(exist_ok=True)
    root.update()
    # Capture only the synthetic Tk window in this test.
    image = ImageGrab.grab(window=card.handle)
    assert image.width > 150 and image.height > 40 and len(image.getcolors(100000)) > 8
    image.save(path / filename)


def click(widget, root):
    root.update_idletasks()
    origin = wintypes.POINT()
    user.GetCursorPos(ctypes.byref(origin))
    try:
        user.SetCursorPos(widget.winfo_rootx() + widget.winfo_width() // 2,
                          widget.winfo_rooty() + widget.winfo_height() // 2)
        user.mouse_event(2, 0, 0, 0, 0)
        user.mouse_event(4, 0, 0, 0, 0)
        for _ in range(25):
            root.update()
            time.sleep(0.02)
    finally:
        user.SetCursorPos(origin.x, origin.y)


first, second = edit(100), edit(500, multiline=True)
signals, shutdown = queue.Queue(), threading.Event()
thread = threading.Thread(target=hotkeys, args=("J", signals, shutdown, (0,)), daemon=True)
thread.start()
root = tk.Tk()
root.withdraw()
clicked = []
overlay = RecordingOverlay(root, tk, lambda: clicked.append("stop"),
                           lambda: clicked.append("cancel"), lambda: clicked.append("copy"))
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
    overlay.language = "th"
    overlay.show("Recording", "กด Ctrl+Alt+D เพื่อหยุด  ·  กด Ctrl+Alt+Esc เพื่อยกเลิก",
                 actions=("stop", "cancel"), target=first, started=time.time() * 1000 - 16000)
    capture_test_card(overlay, "dictation.png")
    root.update()
    assert foreground() == origin
    assert overlay.stop["image"] and overlay.cancel["image"]
    assert 0 < overlay.cancel.winfo_x() - overlay.stop.winfo_width() < 30
    click(overlay.stop, root)
    assert foreground() == origin, ("Stop moved focus", origin, foreground(), overlay.handle)
    click(overlay.cancel, root)
    assert clicked == ["stop", "cancel"], clicked
    assert foreground() == origin, ("Cancel moved focus", origin, foreground(), overlay.handle)
    overlay.hide()
    prompt = RecordingOverlay(root, tk, None, None, None, meeting=lambda: clicked.append("meeting"))
    for language, app in (("th", "Microsoft Teams"), ("en", "Google Meet")):
        prompt.language = language
        prompt.show("Meeting detected", app, actions=("start", "dismiss"), target=first)
        root.update()
        capture_test_card(prompt, "meeting-" + language + ".png")
        assert prompt.start["image"] and prompt.dismiss["image"]
        click(prompt.start, root)
        click(prompt.dismiss, root)
        assert foreground() == origin, "Meeting controls moved focus"
        assert not user.IsWindowVisible(prompt.handle)
    assert clicked == ["stop", "cancel", "meeting", "meeting"]
    for code in (0x11, 0x12, 0x1B):
        key(code, True)
    for code in (0x1B, 0x12, 0x11):
        key(code, False)
    assert signals.get(timeout=5) == ("discard", None)
    for code in (0x11, 0x12, ord("1")):
        key(code, True)
    for code in (ord("1"), 0x12, 0x11):
        key(code, False)
    assert signals.get(timeout=5) == ("preset", (0, origin))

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

    shutdown.set()
    thread.join(3)
    assert not thread.is_alive()
    shutdown = threading.Event()
    thread = threading.Thread(target=hotkeys, args=("J", signals, shutdown, (), "hold"), daemon=True)
    thread.start()
    deadline = time.monotonic() + 5
    held = None
    while held is None and time.monotonic() < deadline:
        for code in (0x11, 0x12, ord("J")):
            key(code, True)
        try:
            held = signals.get(timeout=0.25)
        except queue.Empty:
            for code in (ord("J"), 0x12, 0x11):
                key(code, False)
    try:
        assert held == ("hold", (1, other)), held
        assert signals.empty()
    finally:
        for code in (ord("J"), 0x12, 0x11):
            key(code, False)
    assert signals.get(timeout=5) == ("release", 1)
    clipboard = WindowsClipboard(root.winfo_id())
    if clipboard.begin_paste("ภาษาไทย\nEnglish"):
        try:
            assert send_keys(other, ((0x11, 0, 0), (0x56, 0, 0), (0x56, 0, 2), (0x11, 0, 2)))
            for _ in range(25):
                pump()
                if contents(second) == "ภาษาไทย\r\nEnglish":
                    break
                time.sleep(0.02)
            assert contents(second) == "ภาษาไทย\r\nEnglish", contents(second)
        finally:
            assert clipboard.finish_paste(), "The clipboard is still busy"
        print("PASS native multiline clipboard paste")
    else:
        print("SKIP native multiline paste because the current clipboard cannot be preserved")
    print("PASS global hotkeys, hold and release, non-activating controls, Thai text and changed targets")
finally:
    root.destroy()
    shutdown.set()
    thread.join(3)
    for window in (first, second):
        if window:
            user.DestroyWindow(window)
