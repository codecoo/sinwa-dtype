"""Windows global dictation with a local Paxa stream and a copy fallback."""

import ctypes
import json
import math
import os
import queue
import sqlite3
import threading
import time
import webbrowser
import subprocess
import sys
from io import BytesIO
from ctypes import wintypes
from pathlib import Path

from .meeting_detection import windows_meeting
from .worker import asr_model

HOTKEY_ID = 1
MODIFIERS = 0x0001 | 0x0002 | 0x4000  # Alt, Ctrl, no repeat


def hotkeys(key, events, shutdown):
    user = ctypes.windll.user32
    if not user.RegisterHotKey(None, HOTKEY_ID, MODIFIERS, ord(key)):
        events.put(("status", f"Ctrl+Alt+{key} is unavailable"))
        return
    message = wintypes.MSG()
    try:
        while not shutdown.wait(0.03):
            while user.PeekMessageW(ctypes.byref(message), None, 0, 0, 1):
                if message.message == 0x0312 and message.wParam == HOTKEY_ID:
                    events.put(("toggle", None))
    finally:
        user.UnregisterHotKey(None, HOTKEY_ID)


def foreground():
    user = ctypes.windll.user32
    user.GetForegroundWindow.restype = wintypes.HWND
    window = user.GetForegroundWindow()
    if not window:
        return None

    class GuiThreadInfo(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("flags", wintypes.DWORD),
                    ("active", wintypes.HWND), ("focus", wintypes.HWND),
                    ("capture", wintypes.HWND), ("menu", wintypes.HWND),
                    ("move", wintypes.HWND), ("caret", wintypes.HWND), ("rect", wintypes.RECT)]

    user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.c_void_p]
    user.GetWindowThreadProcessId.restype = wintypes.DWORD
    info = GuiThreadInfo()
    info.size = ctypes.sizeof(info)
    if not user.GetGUIThreadInfo(user.GetWindowThreadProcessId(window, None), ctypes.byref(info)):
        return None
    return (window, info.focus) if info.focus else None


def modifiers_down():
    user = ctypes.windll.user32
    return any(user.GetAsyncKeyState(key) & 0x8000 for key in (0x10, 0x11, 0x12, 0x5B, 0x5C))


def insert_unicode(target, text):
    if not target or foreground() != target:
        return False
    user = ctypes.windll.user32
    if modifiers_down():
        return False

    class Keyboard(ctypes.Structure):
        _fields_ = [("vk", wintypes.WORD), ("scan", wintypes.WORD), ("flags", wintypes.DWORD),
                    ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]

    class Mouse(ctypes.Structure):
        _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG), ("data", wintypes.DWORD),
                    ("flags", wintypes.DWORD), ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]

    class Payload(ctypes.Union):
        _fields_ = [("keyboard", Keyboard), ("mouse", Mouse)]

    class Input(ctypes.Structure):
        _fields_ = [("type", wintypes.DWORD), ("payload", Payload)]

    encoded = " ".join(text.split()).encode("utf-16-le")
    sequence = []
    for offset in range(0, len(encoded), 2):
        code = int.from_bytes(encoded[offset:offset + 2], "little")
        for flags in (4, 6):  # KEYEVENTF_UNICODE, then KEYEVENTF_KEYUP
            sequence.append(Input(1, Payload(keyboard=Keyboard(0, code, flags, 0, 0))))
    if not sequence or foreground() != target:
        return False
    buffer = (Input * len(sequence))(*sequence)
    user.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(Input), ctypes.c_int]
    user.SendInput.restype = wintypes.UINT
    return user.SendInput(len(buffer), buffer, ctypes.sizeof(Input)) == len(buffer)


def capture_audio(events, stop, cancel, boost, device, target):
    import sounddevice
    from scipy.signal import resample_poly

    chunks = queue.Queue(maxsize=500)
    dropped = threading.Event()

    def audio_callback(data, frames, timestamp, status):
        if status.input_overflow:
            dropped.set()
        try:
            chunks.put_nowait(data[:, 0].copy())
        except queue.Full:
            dropped.set()

    try:
        last_partial = ""
        events.put(("status", "Loading Paxa…"))
        stream = asr_model().stream(boost=boost or None)
        if stop.is_set():
            events.put(("result", (None, "")))
            return
        rate = int(sounddevice.query_devices(device, "input")["default_samplerate"])
        divisor = math.gcd(rate, 16000)

        def feed(piece):
            if rate != 16000:
                piece = resample_poly(piece, 16000 // divisor, rate // divisor)
            return stream.feed(piece)

        deadline = time.monotonic() + 120
        with sounddevice.InputStream(device=device, samplerate=rate, channels=1, dtype="float32",
                                    blocksize=rate // 10, callback=audio_callback) as microphone:
            events.put(("status", "Recording · Ctrl+Alt to finish with your assigned key"))
            while not stop.is_set() and time.monotonic() < deadline:
                try:
                    piece = chunks.get(timeout=0.15)
                except queue.Empty:
                    if not microphone.active:
                        raise RuntimeError("Microphone disconnected")
                    continue
                if dropped.is_set():
                    raise RuntimeError("Audio capture fell behind; please try again")
                partial = feed(piece)["text"]
                if partial != last_partial and not cancel.is_set():
                    events.put(("partial", partial))
                    last_partial = partial
        while not cancel.is_set():
            try:
                feed(chunks.get_nowait())
            except queue.Empty:
                break
        text = "" if cancel.is_set() else stream.finish()["text"]
        events.put(("result", (target, text)))
    except Exception as error:
        events.put(("error", str(error).splitlines()[-1][:320]))


def main():
    if os.name != "nt":
        raise SystemExit("The desktop launcher requires Windows.")
    from .check_setup import check_dependencies
    from .health import startup_health

    bundled = bool(os.environ.get("PYTHONHOME"))
    try:
        check_dependencies(require_bundle=bundled)
    except RuntimeError as error:
        raise SystemExit(str(error)) from None
    storage = Path(os.environ["LOCALAPPDATA"]) / "SinwaDtype"
    storage.mkdir(parents=True, exist_ok=True)
    health = startup_health(storage, bundled=bundled, desktop=True)
    if not health["ready"]:
        raise SystemExit("Sinwa startup checks failed: " + str(health["checks"]))
    import tkinter as tk
    from http.server import ThreadingHTTPServer
    import sounddevice
    import pystray
    from PIL import Image
    from .server import Handler

    os.environ.setdefault("HF_HOME", str(storage / "huggingface"))
    os.environ.setdefault("PYTHAINLP_DATA", str(storage / "pythainlp"))
    database = sqlite3.connect(storage / "preferences.db")
    database.execute("CREATE TABLE IF NOT EXISTS preferences (name TEXT PRIMARY KEY, value TEXT NOT NULL)")
    preferences = dict(database.execute("SELECT name, value FROM preferences"))

    def remember(name, value):
        database.execute("INSERT OR REPLACE INTO preferences VALUES (?, ?)", (name, str(value)))
        database.commit()
    devices = [("System default", None)]
    try:
        devices += [
            (f"{index}: {device['name']}", index)
            for index, device in enumerate(sounddevice.query_devices()) if device["max_input_channels"] > 0
        ]
    except sounddevice.PortAudioError:
        pass
    def check_health():
        report = startup_health(storage, bundled=bundled, desktop=True)
        try:
            microphone = any(device["max_input_channels"] > 0 for device in sounddevice.query_devices())
        except sounddevice.PortAudioError:
            microphone = False
        report["checks"].append({"name": "microphone", "ready": microphone, "required": False,
                                 "detail": "ตรวจไมค์และสิทธิ์ใน Windows Settings"})
        return report
    snapshot = {"message": "", "text": "", "revision": 0, "active": False,
                "meetingApp": "", "hotkey": preferences.get("hotkey", "D"), "devices": devices,
                "device": preferences.get("device", "System default"),
                "vocabulary": preferences.get("vocabulary", "").replace(",", "\n")}
    snapshot_lock = threading.Lock()
    events = queue.Queue()
    desktop_connected = threading.Event()

    def update(**values):
        with snapshot_lock:
            snapshot.update(values)

    class DesktopHandler(Handler):
        desktop = True

        def desktop_command(self, action):
            if action == "state":
                desktop_connected.set()
                with snapshot_lock:
                    data = dict(snapshot)
                return self.respond(200, data)
            if action == "settings":
                buffer = BytesIO()
                self.read_body(buffer, 16000)
                values = json.loads(buffer.getvalue())
                if not isinstance(values, dict):
                    raise ValueError("Invalid settings")
                permitted = {"device", "vocabulary", "hotkey"}
                if not values or not values.keys() <= permitted or any(
                    not isinstance(value, str) or len(value) > 6000 for value in values.values()
                ):
                    raise ValueError("Invalid settings")
                key = values.get("hotkey", "D").upper()
                if len(key) != 1 or not "A" <= key <= "Z":
                    raise ValueError("Choose a single letter A–Z")
                if "device" in values and values["device"] not in dict(devices):
                    raise ValueError("Unknown microphone")
                events.put(("settings", values))
            elif action in {"record", "discard", "open-browser"}:
                events.put((action, None))
            else:
                return self.respond(404, {"error": "Unknown desktop command"})
            return self.respond(200, {})

    port = int(os.environ.get("SINWA_PORT", "8765"))
    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), DesktopHandler)
    except OSError as error:
        if error.errno == 10048 or getattr(error, "winerror", None) == 10048:
            raise SystemExit(
                f"Sinwa cannot open port {port}. Close the standalone Browser Mode or any other Sinwa instance."
            ) from None
        raise
    server.health_probe = check_health
    threading.Thread(target=server.serve_forever, daemon=True).start()
    root = tk.Tk()
    root.withdraw()
    url = f"http://127.0.0.1:{server.server_port}/"
    window = None

    def show():
        nonlocal window
        if window is not None and window.poll() is None:
            user = ctypes.windll.user32
            user.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
            user.FindWindowW.restype = wintypes.HWND
            handle = user.FindWindowW(None, "Sinwa Dtype")
            if handle:
                user.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
                user.SetForegroundWindow.argtypes = [wintypes.HWND]
                user.ShowWindow(handle, 9)
                user.SetForegroundWindow(handle)
            return
        desktop_connected.clear()
        window = subprocess.Popen([sys.executable, "-m", "sinwa.desktop_view",
                                   url, str(storage / "webview")])
        root.after(20000, check_desktop_ready)

    def check_desktop_ready():
        if not desktop_connected.is_set():
            tray.notify("ตรวจ Microsoft WebView2 Runtime หรือเลือก Open in browser จากไอคอนถาดระบบ",
                        "Sinwa Dtype ยังเปิดหน้าต่างไม่ได้")

    overlay = tk.Toplevel(root)
    overlay.withdraw()
    overlay.overrideredirect(True)
    overlay.configure(bg="#151515")
    overlay.wm_attributes("-topmost", True)
    indicator = tk.Label(overlay, bg="#151515", fg="#70d27b", padx=18, pady=9, text="● Sinwa Dtype")
    indicator.pack()
    overlay.geometry(f"+{max(0, root.winfo_screenwidth()-350)}+40")
    overlay.update_idletasks()
    user = ctypes.windll.user32
    user.GetParent.argtypes = [wintypes.HWND]
    user.GetParent.restype = wintypes.HWND
    overlay_window = user.GetParent(overlay.winfo_id())
    if overlay_window:
        user.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
        user.SetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_long]
        style = user.GetWindowLongW(overlay_window, -20)
        user.SetWindowLongW(overlay_window, -20, style | 0x08000000 | 0x00000080)

    shutdown = threading.Event()
    stop = threading.Event()
    cancel = threading.Event()
    active = False
    hotkey_thread = None
    hotkey_stop = threading.Event()
    with Image.open(Path(__file__).with_name("web") / "sinwa.ico") as icon_file:
        icon = icon_file.convert("RGBA")
    tray = pystray.Icon("SinwaDtype", icon, "Sinwa Dtype", pystray.Menu(
        pystray.MenuItem("Open Sinwa Dtype", lambda: events.put(("show", None)), default=True),
        pystray.MenuItem("Open in browser", lambda: events.put(("open-browser", None))),
        pystray.MenuItem("Start / stop dictation", lambda: events.put(("toggle", None))),
        pystray.MenuItem("Cancel dictation", lambda: events.put(("discard", None))),
        pystray.MenuItem("Quit", lambda: events.put(("close", None))),
    ))
    tray.run_detached()

    def assign():
        nonlocal hotkey_thread, hotkey_stop
        selected = snapshot["hotkey"].strip().upper()
        if len(selected) != 1 or not "A" <= selected <= "Z":
            set_message("Choose a single letter A–Z")
            return
        if hotkey_thread:
            hotkey_stop.set()
            hotkey_thread.join()
        hotkey_stop = threading.Event()
        set_message(f"Ready — Ctrl+Alt+{selected}")
        remember("hotkey", selected)
        hotkey_thread = threading.Thread(target=hotkeys, args=(selected, events, hotkey_stop), daemon=True)
        hotkey_thread.start()

    def toggle(target):
        nonlocal active
        if active:
            stop.set()
            set_message("Finishing…")
            indicator.configure(text="● Finishing…")
            return
        active = True
        stop.clear()
        cancel.clear()
        set_result("")
        update(active=True)
        boost = [term.strip() for term in snapshot["vocabulary"].splitlines() if term.strip()]
        device = dict(devices).get(snapshot["device"])
        indicator.configure(text="● Loading Paxa…")
        if overlay_window:
            overlay.deiconify()
        threading.Thread(target=capture_audio, args=(events, stop, cancel, boost, device, target),
                         daemon=True).start()

    def set_result(value):
        update(text=value, revision=snapshot["revision"] + 1)

    def set_message(value):
        update(message=value)

    def discard():
        if active:
            cancel.set()
            stop.set()
            set_message("Cancelling…")

    def deliver(target, value, retries=10):
        nonlocal active
        if not cancel.is_set() and target and foreground() == target and modifiers_down() and retries:
            root.after(40, lambda: deliver(target, value, retries - 1))
            return
        active = False
        update(active=False)
        if cancel.is_set():
            set_result("")
            set_message("Cancelled")
            return
        inserted = insert_unicode(target, value) if value else False
        set_message("Sent to the original window" if inserted else
                  "Text ready. Use Copy if the target did not accept dictation." if value else
                  "No speech detected")

    def dispatch():
        nonlocal active
        while not events.empty():
            action, payload = events.get_nowait()
            if action == "toggle":
                toggle(foreground())
            elif action == "partial":
                set_result(payload)
            elif action == "show":
                show()
            elif action == "open-browser":
                webbrowser.open(url + "?view=browser")
            elif action == "record":
                toggle(None)
            elif action == "settings":
                values = dict(payload)
                if "hotkey" in values:
                    values["hotkey"] = values["hotkey"].upper()
                update(**values)
                for name, value in values.items():
                    remember(name, value)
                if "hotkey" in values:
                    assign()
            elif action == "discard":
                discard()
            elif action == "close":
                close()
                return
            elif action == "status":
                set_message(payload)
                if active:
                    indicator.configure(text="● " + payload.split(" ·")[0])
            elif action == "error":
                active = False
                update(active=False)
                overlay.withdraw()
                set_message(payload)
            elif action == "result":
                overlay.withdraw()
                target, value = payload
                set_result(value)
                deliver(target, value)
        if not shutdown.is_set():
            root.after(40, dispatch)

    def close():
        shutdown.set()
        hotkey_stop.set()
        discard()
        if window is not None and window.poll() is None:
            window.terminate()
        tray.stop()
        database.close()
        root.destroy()

    last_detected = ""
    matching_polls = 0

    def detect_meeting():
        nonlocal last_detected, matching_polls
        name = windows_meeting()
        matching_polls = matching_polls + 1 if name == last_detected else 1
        last_detected = name
        if matching_polls == (2 if name else 4):
            update(meetingApp=name)
        if not shutdown.is_set():
            root.after(1500, detect_meeting)

    root.after(600, detect_meeting)
    assign()
    show()
    dispatch()
    try:
        root.mainloop()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
