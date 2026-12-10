"""Windows global dictation with a local Paxa stream and a copy fallback."""

import ctypes
import math
import os
import queue
import sqlite3
import threading
import time
import webbrowser
from ctypes import wintypes
from pathlib import Path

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

    check_dependencies(require_bundle=bool(os.environ.get("PYTHONHOME")))
    import tkinter as tk
    from tkinter import ttk
    from http.server import ThreadingHTTPServer
    import sounddevice
    import pystray
    from PIL import Image, ImageDraw
    from .server import Handler

    storage = Path(os.environ["LOCALAPPDATA"]) / "SinwaDtype"
    storage.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("HF_HOME", str(storage / "huggingface"))
    os.environ.setdefault("PYTHAINLP_DATA", str(storage / "pythainlp"))
    database = sqlite3.connect(storage / "preferences.db")
    database.execute("CREATE TABLE IF NOT EXISTS preferences (name TEXT PRIMARY KEY, value TEXT NOT NULL)")
    preferences = dict(database.execute("SELECT name, value FROM preferences"))

    def remember(name, value):
        database.execute("INSERT OR REPLACE INTO preferences VALUES (?, ?)", (name, str(value)))
        database.commit()
    # The fixed port preserves the browser origin used for saved transcripts.
    server = ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("SINWA_PORT", "8765"))), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    root = tk.Tk()
    root.title("Sinwa Dtype · Windows Preview")
    root.geometry("600x480")
    root.minsize(490, 430)
    root.configure(bg="#151515")
    panel = ttk.Frame(root, padding=18)
    panel.pack(fill="both", expand=True)
    state = tk.StringVar(value="Ready — press Ctrl+Alt+D from a text editor")
    ttk.Label(panel, text="Sinwa Dtype", font=("Segoe UI", 19, "bold")).pack(anchor="w")
    ttk.Label(panel, textvariable=state, wraplength=510).pack(anchor="w", pady=8)
    source_devices = [("System default", None)] + [
        (f"{index}: {device['name']}", index)
        for index, device in enumerate(sounddevice.query_devices()) if device["max_input_channels"] > 0
    ]
    device_select = ttk.Combobox(panel, state="readonly", values=[name for name, _ in source_devices])
    device_select.current(next((i for i, (name, _) in enumerate(source_devices)
                                if name == preferences.get("device")), 0))
    device_select.bind("<<ComboboxSelected>>", lambda _: remember("device", device_select.get()))
    device_select.pack(fill="x", pady=3)
    ttk.Label(panel, text="Word boost · names or phrases separated by commas").pack(anchor="w")
    vocabulary = ttk.Entry(panel)
    vocabulary.pack(fill="x")
    vocabulary.insert(0, preferences.get("vocabulary", ""))
    vocabulary.bind("<FocusOut>", lambda _: remember("vocabulary", vocabulary.get()))
    text_box = tk.Text(panel, wrap="word", height=7, font=("Segoe UI", 12))
    text_box.pack(fill="both", expand=True, pady=8)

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

    events = queue.Queue()
    shutdown = threading.Event()
    stop = threading.Event()
    cancel = threading.Event()
    active = False
    hotkey_thread = None
    hotkey_stop = threading.Event()
    key = tk.StringVar(value=preferences.get("hotkey", "D"))
    icon = Image.new("RGBA", (64, 64))
    draw = ImageDraw.Draw(icon)
    draw.rounded_rectangle((0, 0, 63, 63), radius=14, fill="#151515")
    draw.ellipse((10, 44, 16, 50), fill="white")
    draw.line([(23, 46), (23, 35)], fill="#479d4e", width=6)
    draw.line([(33, 46), (33, 27)], fill="#479d4e", width=6)
    draw.line([(44, 46), (44, 15), (37, 22)], fill="#479d4e", width=6)
    draw.line([(44, 15), (51, 22)], fill="#479d4e", width=6)
    tray = pystray.Icon("SinwaDtype", icon, "Sinwa Dtype", pystray.Menu(
        pystray.MenuItem("Open Sinwa Dtype", lambda: events.put(("show", None)), default=True),
        pystray.MenuItem("Cancel dictation", lambda: events.put(("discard", None))),
        pystray.MenuItem("Quit", lambda: events.put(("close", None))),
    ))
    tray.run_detached()

    def assign():
        nonlocal hotkey_thread, hotkey_stop
        selected = key.get().strip().upper()
        if len(selected) != 1 or not "A" <= selected <= "Z":
            state.set("Choose a single letter A–Z")
            return
        if hotkey_thread:
            hotkey_stop.set()
            hotkey_thread.join()
        hotkey_stop = threading.Event()
        state.set(f"Ready — Ctrl+Alt+{selected}")
        remember("hotkey", selected)
        hotkey_thread = threading.Thread(target=hotkeys, args=(selected, events, hotkey_stop), daemon=True)
        hotkey_thread.start()

    def toggle(target):
        nonlocal active
        if active:
            stop.set()
            state.set("Finishing…")
            indicator.configure(text="● Finishing…")
            return
        active = True
        stop.clear()
        cancel.clear()
        set_result("")
        boost = [term.strip() for term in vocabulary.get().split(",") if term.strip()]
        device = source_devices[device_select.current()][1]
        indicator.configure(text="● Loading Paxa…")
        if overlay_window:
            overlay.deiconify()
        threading.Thread(target=capture_audio, args=(events, stop, cancel, boost, device, target),
                         daemon=True).start()

    def set_result(value):
        text_box.delete("1.0", tk.END)
        text_box.insert("1.0", value)

    def copy():
        root.clipboard_clear()
        root.clipboard_append(text_box.get("1.0", "end-1c"))
        state.set("Copied to clipboard")

    def discard():
        if active:
            cancel.set()
            stop.set()
            state.set("Cancelling…")

    def deliver(target, value, retries=10):
        nonlocal active
        if not cancel.is_set() and target and foreground() == target and modifiers_down() and retries:
            root.after(40, lambda: deliver(target, value, retries - 1))
            return
        active = False
        if cancel.is_set():
            set_result("")
            state.set("Cancelled")
            return
        inserted = insert_unicode(target, value) if value else False
        state.set("Sent to the original window" if inserted else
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
                text_box.see("end")
            elif action == "show":
                root.deiconify()
                root.lift()
            elif action == "discard":
                discard()
            elif action == "close":
                close()
                return
            elif action == "status":
                state.set(payload)
                if active:
                    indicator.configure(text="● " + payload.split(" ·")[0])
            elif action == "error":
                active = False
                overlay.withdraw()
                state.set(payload)
            elif action == "result":
                overlay.withdraw()
                target, value = payload
                set_result(value)
                deliver(target, value)
        if not shutdown.is_set():
            root.after(40, dispatch)

    bar = ttk.Frame(panel)
    bar.pack(fill="x")
    ttk.Button(bar, text="Record / Stop", command=lambda: toggle(None)).pack(side="left")
    ttk.Button(bar, text="Cancel", command=discard).pack(side="left")
    ttk.Button(bar, text="Copy", command=copy).pack(side="left")
    ttk.Button(bar, text="Meetings", command=lambda: webbrowser.open(
        f"http://127.0.0.1:{server.server_port}/")).pack(side="left")
    hotkey_bar = ttk.Frame(panel)
    hotkey_bar.pack(fill="x", pady=5)
    ttk.Label(hotkey_bar, text="Ctrl+Alt+").pack(side="left")
    ttk.Entry(hotkey_bar, textvariable=key, width=4).pack(side="left")
    ttk.Button(hotkey_bar, text="Assign hotkey", command=assign).pack(side="left")

    def close():
        shutdown.set()
        hotkey_stop.set()
        discard()
        tray.stop()
        database.close()
        root.destroy()

    root.protocol("WM_DELETE_WINDOW", root.withdraw)
    assign()
    dispatch()
    try:
        root.mainloop()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
