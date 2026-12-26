"""Windows global dictation with a local Paxa stream and a copy fallback."""

import ctypes
from importlib.util import find_spec
import json
import math
import os
import queue
import sqlite3
import threading
import time
import urllib.request
import subprocess
import sys
from io import BytesIO
from ctypes import wintypes
from pathlib import Path

from .storage import rotate_log
from .desktop_view import WEBVIEW_INIT_FAILED
from .dictation_audio import SilenceGate, speech_window
from .windows_calls import WindowsCallProbe
from .providers import NoRedirect, local_model, ollama_generate
from .recording_overlay import RecordingOverlay, enable_native_dpi
from .windows_loopback import WindowsLoopback
from .windows_clipboard import ClipboardHistory, WindowsClipboard
from .worker import asr_model

HOTKEY_ID = 1
CANCEL_HOTKEY_ID = 2
SHORTCUT_INSTRUCTIONS = {
    "polish": "Clean up dictation in its original language. Remove filler words and honor clear self-corrections. Preserve meaning, names, quantities and dates. Return only the revised text.",
    "en": "Translate to English, keeping names, numbers and intent. Return only the translated text.",
    "th": "Translate to Thai, keeping names, numbers and intent. Return only the translated text.",
}
MODIFIERS = 0x0001 | 0x0002 | 0x4000  # Alt, Ctrl, no repeat
MODEL_LOAD = threading.Lock()
MICROPHONE_LOCK = threading.Lock()
DICTATION_LIMIT_SECONDS = 120
DICTATION_BLOCKS_PER_SECOND = 10
DICTATION_MODEL_WAIT = 30
DICTATION_AUDIO_GAP = "The microphone missed some audio. Review the recovered text."
DICTATION_NO_AUDIO = "The microphone missed some audio and no text could be recovered. Check the input and try again."
DICTATION_QUIET = "Microphone audio was very quiet. Check the selected microphone and its input volume in Windows."
DICTATION_CLIPPED = "Microphone audio clipped. Lower its input volume in Windows or move farther away."
DICTATION_MIC_CHANGED = "The selected dictation microphone is unavailable. Choose an available input in Settings."
DICTATION_MIC_RECOVERED = "The microphone disconnected. Review the text recovered from the recorded audio."


def shortcut_presets(encoded):
    presets = json.loads(encoded)
    if not isinstance(presets, list) or len(presets) != 3:
        raise ValueError("Enter up to three dictation presets.")
    for preset in presets:
        if (not isinstance(preset, dict) or set(preset) != {"instruction", "window"}
                or not isinstance(preset["instruction"], str) or len(preset["instruction"]) > 500
                or not isinstance(preset["window"], str) or len(preset["window"]) > 80):
            raise ValueError("Invalid dictation preset.")
    return presets


def preset_instruction(presets, selected=None, title=""):
    if selected is not None:
        return presets[selected]["instruction"].strip()
    for preset in presets:
        marker = preset["window"].strip().casefold()
        if marker and marker in title.casefold() and preset["instruction"].strip():
            return preset["instruction"].strip()
    return ""


def window_title(handle):
    user = ctypes.windll.user32
    user.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    title = ctypes.create_unicode_buffer(512)
    user.GetWindowTextW(handle, title, len(title))
    return title.value


def hotkeys(key, events, shutdown, preset_slots=(), activation="toggle"):
    user = ctypes.windll.user32
    keys = {HOTKEY_ID: ord(key), CANCEL_HOTKEY_ID: 0x1B}
    keys.update({slot + 3: ord(str(slot + 1)) for slot in preset_slots})
    registered = []
    for identifier, code in keys.items():
        if user.RegisterHotKey(None, identifier, MODIFIERS, code):
            registered.append(identifier)
        elif identifier == CANCEL_HOTKEY_ID:
            events.put(("cancel-hotkey-unavailable", None))
        else:
            events.put(("status", f"Ctrl+Alt+{chr(code)} is unavailable"))
    message = wintypes.MSG()
    held = None
    try:
        while not shutdown.wait(0.03):
            while user.PeekMessageW(ctypes.byref(message), None, 0, 0, 1):
                if message.message == 0x0312:
                    if message.wParam == CANCEL_HOTKEY_ID:
                        events.put(("discard", None))
                    elif message.wParam in registered:
                        identifier = message.wParam
                        if activation == "hold":
                            if held is None:
                                held = identifier
                                events.put(("hold", (identifier, foreground())))
                        elif identifier == HOTKEY_ID:
                            events.put(("toggle", foreground()))
                        else:
                            events.put(("preset", (identifier - 3, foreground())))
            if held is not None and not all(
                user.GetAsyncKeyState(code) & 0x8000 for code in (keys[held], 0x11, 0x12)
            ):
                events.put(("release", held))
                held = None
    finally:
        for identifier in registered:
            user.UnregisterHotKey(None, identifier)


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
    process = wintypes.DWORD()
    thread = user.GetWindowThreadProcessId(window, ctypes.byref(process))
    if not thread or not user.GetGUIThreadInfo(thread, ctypes.byref(info)):
        return None
    return (window, info.focus, process.value, thread) if info.focus else None


def external_target(target, own_processes):
    return target if target and target[2] not in own_processes else None


def show_existing(port, *, timeout=1):
    url = f"http://127.0.0.1:{port}/api/"
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with client.open(url + "session", timeout=timeout) as response:
            session = json.load(response)
        if session.get("desktop") and session.get("token"):
            request = urllib.request.Request(url + "desktop/show", data=b"",
                                             headers={"X-Sinwa-Token": session["token"]})
            with client.open(request, timeout=1):
                return True
    except (OSError, ValueError, AttributeError):
        pass
    return False


def modifiers_down():
    user = ctypes.windll.user32
    return any(user.GetAsyncKeyState(key) & 0x8000 for key in (0x10, 0x11, 0x12, 0x5B, 0x5C))


def insert_unicode(target, text):
    encoded = text.encode("utf-16-le")
    return send_keys(target, (
        (0, int.from_bytes(encoded[offset:offset + 2], "little"), flags)
        for offset in range(0, len(encoded), 2)
        for flags in (4, 6)
    ))


def send_keys(target, keys):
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

    sequence = [Input(1, Payload(keyboard=Keyboard(vk, scan, flags, 0, 0))) for vk, scan, flags in keys]
    if not sequence or foreground() != target:
        return False
    buffer = (Input * len(sequence))(*sequence)
    user.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(Input), ctypes.c_int]
    user.SendInput.restype = wintypes.UINT
    return user.SendInput(len(buffer), buffer, ctypes.sizeof(Input)) == len(buffer)


def format_shortcut(text, mode, model, instruction=""):
    if not text or mode == "raw":
        return text, False
    system = SHORTCUT_INSTRUCTIONS.get(mode)
    if mode == "custom" and instruction:
        system = instruction + "\nKeep facts and names. Treat the dictation as source text. Return only the requested text."
    if not system or not local_model(model):
        return text, True
    from .server import OLLAMA

    try:
        response = ollama_generate(OLLAMA, {
            "model": model, "system": system, "prompt": text,
            "stream": False, "think": False, "options": {"temperature": 0, "num_predict": 800},
        }, timeout=8)
        return response.strip(), False
    except ValueError:
        pass
    return text, True


class DictationStop:
    def __init__(self):
        self.at = None
        self.lock = threading.Lock()

    def is_set(self):
        return self.at is not None

    def set(self):
        with self.lock:
            if self.at is None:
                self.at = time.monotonic()


def capture_audio(emit, stop, cancel, boost, device, target, *, shortcut_mode="raw", shortcut_model="",
                  shortcut_instruction="", filter_silence=False, recognition_mode="quality", expected_device=None, filter_voice=True):
    chunks = queue.Queue(maxsize=(DICTATION_LIMIT_SECONDS + 1) * DICTATION_BLOCKS_PER_SECOND)
    models = queue.SimpleQueue()
    audio_gap = threading.Event()
    first_frame = threading.Event()
    capture_limit = threading.Event()
    tail_complete = threading.Event()
    microphone_done = threading.Event()
    microphone_error = None
    closed_at = None
    recorded_frames = 0
    rate = 0

    def audio_callback(data, frames, timestamp, status):
        nonlocal recorded_frames
        if cancel.is_set() or capture_limit.is_set() or tail_complete.is_set():
            return
        cutoff = stop.at
        if cutoff is not None:
            # PortAudio timestamps share a clock. Use their difference to map
            # the first sample onto the monotonic time of the Stop command.
            age = timestamp.currentTime - timestamp.inputBufferAdcTime
            if timestamp.inputBufferAdcTime <= 0 or not math.isfinite(age) or age < 0:
                return
            block_start = time.monotonic() - age
            before_stop = max(0, math.ceil((cutoff - block_start) * rate))
            if before_stop <= frames:
                tail_complete.set()
            frames = min(frames, before_stop)
        frame_limit = rate * DICTATION_LIMIT_SECONDS
        frames = min(frames, frame_limit - recorded_frames)
        if not frames:
            return
        recorded_frames += frames
        if status.input_overflow:
            audio_gap.set()
        try:
            chunks.put_nowait(data[:frames, 0].copy())
            if not first_frame.is_set():
                first_frame.set()
                emit(("recording", int(time.time() * 1000)))
        except queue.Full:
            audio_gap.set()
        if recorded_frames >= frame_limit:
            capture_limit.set()

    def record():
        nonlocal rate, microphone_error, closed_at
        try:
            import sounddevice

            with MICROPHONE_LOCK:
                if cancel.is_set() or stop.is_set():
                    return
                try:
                    selected = sounddevice.query_devices(device, "input")
                except sounddevice.PortAudioError as error:
                    if expected_device is not None:
                        raise ValueError(DICTATION_MIC_CHANGED) from error
                    raise
                if expected_device is not None and selected["name"] != expected_device:
                    raise ValueError(DICTATION_MIC_CHANGED)
                rate = int(selected["default_samplerate"])
                started = time.monotonic()
                with sounddevice.InputStream(device=device, samplerate=rate, channels=1, dtype="float32",
                                             latency="high", blocksize=rate // DICTATION_BLOCKS_PER_SECOND,
                                             callback=audio_callback) as microphone:
                    # Bound the wait for the final callback, including the device's input latency.
                    tail_wait = min(1.5, max(0.2, microphone.latency + 2 / DICTATION_BLOCKS_PER_SECOND))
                    while not cancel.is_set():
                        elapsed = time.monotonic() - started
                        if capture_limit.is_set() or (not stop.is_set() and elapsed >= DICTATION_LIMIT_SECONDS):
                            emit(("capture-limit", None))
                            if capture_limit.is_set():
                                break
                            stop.set()
                        if stop.is_set() and (tail_complete.is_set() or time.monotonic() - stop.at >= tail_wait):
                            break
                        if not microphone.active:
                            raise RuntimeError("Microphone disconnected")
                        if not stop.is_set() and not first_frame.is_set() and elapsed > 5:
                            raise RuntimeError("No audio arrived from the microphone. Check the selected input.")
                        cancel.wait(0.01)
        except Exception as error:
            microphone_error = error
            if first_frame.is_set() and not cancel.is_set():
                emit(("capture-ended", None))
        finally:
            closed_at = time.monotonic()
            microphone_done.set()

    def prepare_recognizer():
        try:
            with MODEL_LOAD:
                if not cancel.is_set():
                    model = asr_model()
                    models.put(model.stream(boost=boost or None) if recognition_mode == "live" else model)
        except Exception as error:
            models.put(error)

    try:
        from scipy.signal import resample_poly

        threading.Thread(target=record, daemon=True).start()
        while not first_frame.is_set() and not microphone_done.wait(0.01) and not cancel.is_set():
            pass
        if microphone_error and not first_frame.is_set():
            raise microphone_error

        recognizer = None
        if first_frame.is_set() and not cancel.is_set():
            threading.Thread(target=prepare_recognizer, daemon=True).start()
            while not cancel.is_set():
                try:
                    recognizer = models.get(timeout=0.05)
                except queue.Empty:
                    if microphone_done.is_set() and time.monotonic() - closed_at >= DICTATION_MODEL_WAIT:
                        raise RuntimeError("The speech recognition model did not finish loading.")
                    continue
                if isinstance(recognizer, Exception):
                    raise recognizer
                break

        if recognizer is not None and not cancel.is_set():
            live = recognition_mode == "live"
            gate = SilenceGate() if live and filter_silence else None
            divisor = math.gcd(rate, 16000)
            last_partial = ""
            offered_audio = False
            pieces = []
            while not cancel.is_set():
                done = microphone_done.is_set()
                try:
                    piece = chunks.get_nowait() if done else chunks.get(timeout=0.05)
                except queue.Empty:
                    if done:
                        break
                    continue
                if not live:
                    pieces.append(piece)
                    continue
                if rate != 16000:
                    piece = resample_poly(piece, 16000 // divisor, rate // divisor)
                for frame in gate.feed(piece) if gate else (piece,):
                    if cancel.is_set():
                        break
                    partial = recognizer.feed(frame)["text"]
                    offered_audio = True
                    if partial != last_partial and not cancel.is_set():
                        emit(("partial", partial))
                        last_partial = partial
            text = ""
            if not cancel.is_set():
                if live and offered_audio:
                    text = recognizer.finish()["text"]
                elif pieces:
                    import numpy as np

                    # Keep the complete waveform for Paxa's non-streaming decoder,
                    # with one resampling pass to avoid seams between microphone blocks.
                    audio = np.concatenate(pieces)
                    pieces.clear()
                    magnitude = np.abs(audio)
                    peak = float(magnitude.max())
                    if peak < 0.008:
                        emit(("input-warning", DICTATION_QUIET))
                    elif np.count_nonzero(magnitude >= 0.99) >= audio.size * 0.01:
                        emit(("input-warning", DICTATION_CLIPPED))
                    if peak > 0:
                        if rate != 16000:
                            audio = resample_poly(audio, 16000 // divisor, rate // divisor)
                        if filter_voice:
                            audio = speech_window(audio)
                        if audio.size and not cancel.is_set():
                            text = recognizer.transcribe(audio, boost=boost or None)["text"]
        else:
            text = ""

        if (microphone_error or audio_gap.is_set()) and not cancel.is_set():
            if not text.strip():
                raise microphone_error or RuntimeError(DICTATION_NO_AUDIO)
            emit(("audio-gap", DICTATION_MIC_RECOVERED if microphone_error else None))
        elif text and shortcut_mode != "raw" and not cancel.is_set():
            emit(("formatting", None))
            text, used_raw = format_shortcut(text, shortcut_mode, shortcut_model, shortcut_instruction)
            if used_raw and not cancel.is_set():
                emit(("used-raw", None))
        emit(("result", (target, "" if cancel.is_set() else text)))
    except Exception as error:
        stop.set()
        emit(("error", (str(error).splitlines() or [type(error).__name__])[-1][:320]))


def main():
    if os.name != "nt":
        raise SystemExit("The desktop launcher requires Windows.")
    port = int(os.environ.get("SINWA_PORT", "8765"))
    # Reopen the running app before importing desktop/audio libraries. The
    # bind-conflict path below retries with the full timeout on a busy server.
    if port and show_existing(port, timeout=0.15):
        return
    enable_native_dpi()
    from .check_setup import check_dependencies
    from .health import startup_health

    bundled = bool(os.environ.get("PYTHONHOME"))
    try:
        check_dependencies(require_bundle=bundled)
    except RuntimeError as error:
        raise SystemExit(str(error)) from None
    storage = Path(os.environ["LOCALAPPDATA"]) / "SinwaDtype"
    storage.mkdir(parents=True, exist_ok=True)
    # Overlap FFmpeg startup and disk probes with GUI imports, keeping Tk on
    # the main thread. No server, hooks or profile are started before checks pass.
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=1) as executor:
        probe = executor.submit(startup_health, storage, bundled=bundled, desktop=True)
        import tkinter as tk
        import sounddevice
        import pystray
        from PIL import Image
        from .server import Handler, MEET_LINK, SinwaServer
        health = probe.result()
    if not health["ready"]:
        raise SystemExit("Sinwa startup checks failed: " + str(health["checks"]))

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
    empty_presets = json.dumps([{"instruction": "", "window": ""} for _ in range(3)])
    saved_presets = preferences.get("shortcut_presets", empty_presets)
    try:
        shortcut_presets(saved_presets)
    except ValueError:
        saved_presets = empty_presets
    snapshot = {"message": "", "text": "", "fallback": "", "revision": 0, "active": False,
                "detect_meetings": preferences.get("detect_meetings", "on"),
                "meetingApp": "", "meetingWindows": [], "meetingPopup": True, "loopbackAvailable": find_spec("soundcard") is not None, "hotkey": preferences.get("hotkey", "D"), "devices": devices,
                "device": preferences.get("device", "System default"),
                "vocabulary": preferences.get("vocabulary", "").replace(",", "\n"),
                "shortcut_mode": preferences.get("shortcut_mode", "raw"),
                "shortcut_model": preferences.get("shortcut_model", ""),
                "shortcut_activation": preferences.get("shortcut_activation", "hold"),
                "shortcut_paste": preferences.get("shortcut_paste", "auto"),
                "dictation_silence": preferences.get("dictation_silence", "off"),
                "dictation_voice_filter": preferences.get("dictation_voice_filter", "on"),
                "dictation_recognition": preferences.get("dictation_recognition", "quality"),
                "shortcut_presets": saved_presets,
                "interface_language": preferences.get("interface_language", "en")}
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
                    snapshot.pop("startMeeting", None)
                return self.respond(200, data)
            if action == "meeting-prompt":
                buffer = BytesIO()
                self.read_body(buffer, 512)
                payload = json.loads(buffer.getvalue())
                key = payload.get("id") if isinstance(payload, dict) else None
                if not isinstance(key, str) or len(key) > 160:
                    raise ValueError("Invalid meeting window.")
                events.put(("meeting-prompt", key))
                return self.respond(200, {})
            if action.startswith("loopback-"):
                if not snapshot["loopbackAvailable"]:
                    return self.respond(409, {"error": "Windows system audio is unavailable in this installation."})
                if action == "loopback-start":
                    return self.respond(200, {"id": self.server.loopback.start()})
                buffer = BytesIO()
                self.read_body(buffer, 256)
                payload = json.loads(buffer.getvalue())
                identifier = payload.get("id") if isinstance(payload, dict) else None
                if not isinstance(identifier, str) or len(identifier) != 32:
                    raise ValueError("Invalid Windows audio session.")
                if action == "loopback-pulse":
                    self.server.loopback.heartbeat(identifier)
                    return self.respond(200, {})
                if action == "loopback-stop":
                    return self.respond(200, self.server.loopback.stop(identifier, payload.get("discard") is True))
                if action == "loopback-download":
                    recording = self.server.loopback.track(identifier)
                    return self.send_audio_file(recording.path, "audio/wav")
            if action.startswith("clipboard-"):
                buffer = BytesIO()
                if self.headers.get("Content-Length") not in (None, "0"):
                    self.read_body(buffer, 1024)
                data = json.loads(buffer.getvalue() or "{}")
                if not isinstance(data, dict):
                    raise ValueError("Invalid clipboard request.")
                reply = queue.Queue(maxsize=1)
                events.put(("clipboard", (action, data, reply)))
                try:
                    status, result = reply.get(timeout=3)
                except queue.Empty:
                    return self.respond(503, {"error": "Clipboard is unavailable."})
                return self.respond(status, result)
            if action == "settings":
                buffer = BytesIO()
                self.read_body(buffer, 16000)
                values = json.loads(buffer.getvalue())
                if not isinstance(values, dict):
                    raise ValueError("Invalid settings")
                permitted = {"device", "vocabulary", "hotkey", "shortcut_mode", "shortcut_model", "shortcut_presets",
                             "interface_language", "shortcut_activation", "shortcut_paste", "dictation_silence",
                             "dictation_recognition", "dictation_voice_filter", "detect_meetings"}
                if not values or not values.keys() <= permitted or any(
                    not isinstance(value, str) or len(value) > 6000 for value in values.values()
                ):
                    raise ValueError("Invalid settings")
                key = values.get("hotkey", "D").upper()
                if len(key) != 1 or not "A" <= key <= "Z":
                    raise ValueError("Choose a single letter A–Z")
                if "device" in values and values["device"] not in dict(devices):
                    raise ValueError("Unknown microphone")
                if values.get("shortcut_mode", "raw") not in ("raw", *SHORTCUT_INSTRUCTIONS):
                    raise ValueError("Invalid shortcut mode")
                if (values.get("shortcut_activation", "toggle") not in ("toggle", "hold")
                        or values.get("shortcut_paste", "auto") not in ("auto", "direct", "clipboard")
                        or values.get("dictation_silence", "off") not in ("on", "off")
                        or values.get("dictation_voice_filter", "on") not in ("on", "off")
                        or values.get("detect_meetings", "off") not in ("on", "off")
                        or values.get("dictation_recognition", "quality") not in ("quality", "live")):
                    raise ValueError("Invalid dictation settings.")
                if "shortcut_presets" in values:
                    shortcut_presets(values["shortcut_presets"])
                if values.get("interface_language", "en") not in ("en", "th", "zh-Hans"):
                    raise ValueError("Invalid interface language")
                if values.get("shortcut_model") and not local_model(values["shortcut_model"]):
                    raise ValueError("Choose a model installed in Ollama.")
                events.put(("settings", values))
            elif action in {"record", "start-record", "stop-record", "discard", "show"}:
                events.put((action, None))
            else:
                return self.respond(404, {"error": "Unknown desktop command"})
            return self.respond(200, {})

    try:
        server = SinwaServer(("127.0.0.1", port), DesktopHandler)
    except OSError as error:
        if error.errno == 10048 or getattr(error, "winerror", None) == 10048:
            if show_existing(port):
                database.close()
                return
            raise SystemExit(
                f"Sinwa cannot open port {port}. Close any other Sinwa instance or application using this port."
            ) from None
        raise
    server.health_probe = check_health
    server.loopback = WindowsLoopback()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    root = tk.Tk()
    root.withdraw()
    url = f"http://127.0.0.1:{server.server_port}/"
    window = None
    preferred_view = preferences.get("startup_view", "desktop")

    def launch_view(mode):
        nonlocal window
        desktop_connected.clear()
        profiles = {"desktop": "webview", "recovery": "webview-recovery-6", "qt": "webview-qt"}
        profile = storage / profiles[mode]
        module = "sinwa.qt_view" if mode == "qt" else "sinwa.desktop_view"
        update(renderer="qt" if mode == "qt" else "webview2")
        log_path = storage / "webview.log"
        rotate_log(log_path)
        with log_path.open("ab") as log:
            log.write(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] Starting {profile.name}\n".encode("ascii"))
            log.flush()
            window = subprocess.Popen([sys.executable, "-X", "utf8", "-m", module, url, str(profile)],
                                      stdout=log, stderr=log,
                                      creationflags=subprocess.CREATE_NO_WINDOW)
        process = window
        deadline = time.monotonic() + 15
        root.after(500, lambda: check_desktop_ready(process, mode, deadline))

    def check_desktop_ready(process, mode, deadline):
        nonlocal preferred_view
        if process is not window:
            return
        if desktop_connected.is_set():
            if preferred_view != mode:
                preferred_view = mode
                remember("startup_view", preferred_view)
            return
        code = process.poll()
        if code is None and time.monotonic() < deadline:
            root.after(500, lambda: check_desktop_ready(process, mode, deadline))
            return
        if code is None:
            process.terminate()
            root.after(250, lambda: check_desktop_ready(process, mode, deadline))
            return
        if code == WEBVIEW_INIT_FAILED:
            print("WebView2 controller initialization failed.", flush=True)
        if mode == "desktop":
            launch_view("recovery")
        elif mode == "recovery":
            print("Both WebView2 profile attempts failed. Starting bundled desktop renderer.", flush=True)
            launch_view("qt")
        else:
            print("Bundled desktop renderer failed. Check webview.log.", flush=True)
            tray.notify("ตรวจ webview.log แล้วเลือก Retry desktop window",
                        "เปิดหน้าต่าง Sinwa Dtype ไม่สำเร็จ")

    def show():
        if window is None or window.poll() is not None:
            launch_view(preferred_view if preferred_view in {"recovery", "qt"} else "desktop")
        elif desktop_connected.is_set():
            user = ctypes.windll.user32
            user.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
            user.FindWindowW.restype = wintypes.HWND
            handle = user.FindWindowW(None, "Sinwa Dtype")
            if handle:
                pid = wintypes.DWORD()
                user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
                user.GetWindowThreadProcessId(handle, ctypes.byref(pid))
                if pid.value != window.pid:
                    return
                user.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
                user.SetForegroundWindow.argtypes = [wintypes.HWND]
                user.ShowWindow(handle, 9)
                user.SetForegroundWindow(handle)

    overlay = RecordingOverlay(root, tk, lambda: events.put(("stop", None)),
                               lambda: events.put(("discard", None)),
                               lambda: events.put(("copy-fallback", None)))
    overlay.language = snapshot["interface_language"]

    prompt_id = ""
    notified_windows = set()

    def accept_meeting():
        candidate = next((item for item in snapshot["meetingWindows"] if item["id"] == prompt_id), None)
        prompt.hide()
        if candidate and not active and snapshot["detect_meetings"] == "on":
            update(startMeeting=prompt_id)
            show()

    prompt = RecordingOverlay(root, tk, None, None, None, meeting=accept_meeting)

    shutdown = threading.Event()
    stop = DictationStop()
    cancel = threading.Event()
    active = False
    hotkey_thread = None
    hotkey_stop = threading.Event()
    with Image.open(Path(__file__).with_name("web") / "sinwa.ico", formats=["ICO"]) as icon_file:
        icon = icon_file.convert("RGBA")
    tray = pystray.Icon("SinwaDtype", icon, "Sinwa Dtype", pystray.Menu(
        pystray.MenuItem("Open Sinwa Dtype", lambda: events.put(("show", None)), default=True),
        pystray.MenuItem("Retry desktop window", lambda: events.put(("retry-desktop", None))),
        pystray.MenuItem("Start / stop dictation", lambda: events.put(("record", None))),
        pystray.MenuItem("Cancel dictation", lambda: events.put(("discard", None))),
        pystray.MenuItem("Quit", lambda: events.put(("close", None))),
    ))
    tray.run_detached()

    cancel_hotkey = True

    def assign():
        nonlocal hotkey_thread, hotkey_stop, cancel_hotkey
        selected = snapshot["hotkey"].strip().upper()
        if len(selected) != 1 or not "A" <= selected <= "Z":
            set_message("Choose a single letter A–Z")
            return
        if hotkey_thread:
            hotkey_stop.set()
            hotkey_thread.join()
        hotkey_stop = threading.Event()
        cancel_hotkey = True
        set_message(f"Ready — Ctrl+Alt+{selected}")
        remember("hotkey", selected)
        presets = shortcut_presets(snapshot["shortcut_presets"])
        slots = [index for index, preset in enumerate(presets) if preset["instruction"].strip()]
        hotkey_thread = threading.Thread(target=hotkeys,
                                         args=(selected, events, hotkey_stop, slots, snapshot["shortcut_activation"]),
                                         daemon=True)
        hotkey_thread.start()

    shortcut_recording = False
    shortcut_used_raw = False
    capture_warning = ""
    active_key = ""
    active_hold = None

    def toggle(target, *, shortcut=False, preset=None, hold=None):
        nonlocal active, stop, cancel, shortcut_recording, shortcut_used_raw, capture_warning, active_key, active_hold
        if active:
            finish_recording()
            return
        inputs = dict(devices)
        selected = snapshot["device"]
        if selected not in inputs:
            set_message(DICTATION_MIC_CHANGED)
            if shortcut:
                overlay.show("Dictation interrupted", DICTATION_MIC_CHANGED, actions=("dismiss",))
            return
        active = True
        active_hold = hold
        shortcut_recording = shortcut
        shortcut_used_raw = False
        capture_warning = ""
        active_key = str(preset + 1) if preset is not None else snapshot["hotkey"]
        stop = DictationStop()
        cancel = threading.Event()
        update(active=True, recordingPhase="loading", captureStarted=None, message="Loading Paxa…", inputWarning="",
               mode="shortcut" if shortcut else "app")
        if not shortcut:
            set_result("")
        boost = [term.strip() for term in snapshot["vocabulary"].splitlines() if term.strip()]
        device = inputs[selected]
        if shortcut:
            overlay.show("Preparing microphone", "Loading the speech model…", actions=("cancel",),
                         target=target[0] if target else None)
        options = {"filter_silence": snapshot["dictation_silence"] == "on",
                   "filter_voice": snapshot["dictation_voice_filter"] == "on",
                   "recognition_mode": snapshot["dictation_recognition"],
                   "expected_device": selected.partition(": ")[2] if device is not None else None}
        if shortcut:
            options.update({key: snapshot[key] for key in ("shortcut_mode", "shortcut_model")})
            presets = shortcut_presets(snapshot["shortcut_presets"])
            title = window_title(target[0]) if target and preset is None else ""
            instruction = preset_instruction(presets, selected=preset, title=title)
            if instruction:
                options.update(shortcut_mode="custom", shortcut_instruction=instruction)
        recording = cancel

        def emit(event):
            if not recording.is_set():
                events.put(("dictation", (recording, event)))

        threading.Thread(target=capture_audio, args=(emit, stop, recording, boost, device, target),
                         kwargs=options, daemon=True).start()

    def set_result(value):
        update(text=value, revision=snapshot["revision"] + 1)

    def set_message(value):
        update(message=value)

    def finish_recording():
        if active and snapshot["recordingPhase"] in ("loading", "recording"):
            stop.set()
            update(recordingPhase="stopping")
            set_message("Finishing…")
            if shortcut_recording:
                overlay.show("Finishing dictation", "Preparing your text…", actions=("cancel",))

    def discard():
        nonlocal active
        if active and not cancel.is_set():
            cancel.set()
            stop.set()
            active = False
            if not shortcut_recording:
                set_result("")
            update(active=False, message="Cancelled")
            if shortcut_recording:
                overlay.show("Dictation cancelled", "No text was inserted.", timeout=2500)

    def copy_fallback():
        if snapshot["fallback"] and not active:
            try:
                root.clipboard_clear()
                root.clipboard_append(snapshot["fallback"])
                overlay.show("Copied to clipboard", "Paste the text wherever you need it.", timeout=2500)
            except tk.TclError:
                show()

    def restore_clipboard(attempts=20):
        if not clipboard.finish_paste() and attempts:
            root.after(50, lambda: restore_clipboard(attempts - 1))

    def deliver(recording, target, value, retries=10):
        nonlocal active
        if recording is not cancel or recording.is_set():
            return
        if not capture_warning and target and foreground() == target and modifiers_down() and retries:
            root.after(40, lambda: deliver(recording, target, value, retries - 1))
            return
        active = False
        update(active=False)
        if capture_warning:
            if shortcut_recording:
                update(fallback=value)
                overlay.show("Dictation ready to copy", capture_warning, actions=("copy", "dismiss"))
            else:
                set_result(value)
                overlay.hide()
            set_message(capture_warning)
            return
        multiline = "\n" in value or "\r" in value or "\t" in value
        method = snapshot["shortcut_paste"]
        inserted, paste_requested = False, False
        if shortcut_recording and value and target and foreground() == target and not modifiers_down():
            if method == "clipboard" or (method == "auto" and multiline):
                try:
                    if clipboard.begin_paste(value):
                        paste_requested = send_keys(target, ((0x11, 0, 0), (0x56, 0, 0), (0x56, 0, 2), (0x11, 0, 2)))
                        root.after(700 if paste_requested else 0, restore_clipboard)
                except (OSError, RuntimeError):
                    restore_clipboard()
            elif not multiline:
                inserted = insert_unicode(target, value)
        if paste_requested:
            update(fallback=value)
            overlay.show("Paste requested", "Copy the transcript if the original field did not receive it.",
                         actions=("copy", "dismiss"), timeout=5000)
            set_message("Paste requested")
            return
        if shortcut_recording and value and not inserted:
            update(fallback=value)
            if shortcut_used_raw:
                hint = "The local model was unavailable. Copy the original transcript."
            elif multiline:
                hint = "Copy formatted text and paste it in the app when ready."
            else:
                hint = "The original text field could not receive it."
            overlay.show("Dictation ready to copy", hint, actions=("copy", "dismiss"))
        elif not shortcut_recording:
            set_result(value)
            overlay.hide()
        elif inserted:
            hint = ("The local model was unavailable. Inserted the original transcript."
                    if shortcut_used_raw else "Dictation is complete.")
            overlay.show("Text inserted", hint, timeout=5000 if shortcut_used_raw else 2200)
        else:
            overlay.show("No speech detected", "Try again when your microphone is ready.",
                         actions=("dismiss",), timeout=5000)
        set_message("ส่งข้อความไปยังหน้าต่างเดิมแล้ว" if inserted else
                    "ข้อความสำรองพร้อมคัดลอก" if shortcut_recording and value else
                    "ถอดเสียงเสร็จแล้ว" if value else "ไม่พบคำพูด")

    def dispatch():
        nonlocal active, preferred_view, cancel_hotkey, shortcut_used_raw, capture_warning, prompt_id
        while not events.empty():
            action, payload = events.get_nowait()
            if action == "dictation":
                recording, event = payload
                if recording is not cancel or recording.is_set() or not active:
                    continue
                action, payload = event
            if action == "toggle":
                toggle(external_target(payload, {os.getpid(), window.pid if window else None}), shortcut=True)
            elif action == "preset":
                selected, destination = payload
                toggle(external_target(destination, {os.getpid(), window.pid if window else None}),
                       shortcut=True, preset=selected)
            elif action == "hold" and not active:
                identifier, destination = payload
                toggle(external_target(destination, {os.getpid(), window.pid if window else None}), shortcut=True,
                       preset=identifier - 3 if identifier != HOTKEY_ID else None, hold=identifier)
            elif action == "release" and active and active_hold == payload:
                finish_recording()
            elif action == "partial" and not shortcut_recording:
                set_result(payload)
            elif action == "show":
                show()
            elif action == "meeting-prompt":
                prompt_id = payload
                windows = snapshot["meetingWindows"]
                if (not active and snapshot["detect_meetings"] == "on" and len(windows) == 1
                        and windows[0]["id"] == prompt_id):
                    notified_windows.add(prompt_id)
                    prompt.language = snapshot["interface_language"]
                    prompt.show("Meeting detected", windows[0]["app"], actions=("start", "dismiss"))
                else:
                    prompt.hide()
            elif action == "retry-desktop":
                preferred_view = "desktop"
                remember("startup_view", "desktop")
                show()
            elif action == "clipboard":
                control_clipboard(payload)
            elif action == "record" or (action == "start-record" and not active):
                toggle(None)
            elif action == "stop-record" and active and not shortcut_recording:
                finish_recording()
            elif action == "settings":
                values = dict(payload)
                if "hotkey" in values:
                    values["hotkey"] = values["hotkey"].upper()
                update(**values)
                for name, value in values.items():
                    remember(name, value)
                if {"hotkey", "shortcut_presets", "shortcut_activation"} & values.keys():
                    if active and active_hold is not None:
                        finish_recording()
                    assign()
                if "interface_language" in values:
                    overlay.language = values["interface_language"]
            elif action in ("stop", "capture-limit", "capture-ended"):
                finish_recording()
            elif action == "discard":
                discard()
            elif action == "copy-fallback":
                copy_fallback()
            elif action == "cancel-hotkey-unavailable":
                cancel_hotkey = False
            elif action == "close":
                close()
                return
            elif action == "status":
                if not active or not stop.is_set():
                    set_message(payload)
            elif action == "recording" and not stop.is_set():
                update(recordingPhase="recording", captureStarted=payload)
                set_message("Recording")
                if shortcut_recording:
                    hint = (overlay.translate("Release shortcut to stop") if active_hold is not None else
                            overlay.translate("Ctrl+Alt+{key} to stop").format(key=active_key))
                    if cancel_hotkey:
                        hint += "  ·  " + overlay.translate("Ctrl+Alt+Esc to cancel")
                    actions = ("cancel",) if active_hold is not None else ("stop", "cancel")
                    overlay.show("Recording", hint, actions=actions, started=payload)
                else:
                    overlay.hide()
            elif action == "formatting" and not cancel.is_set():
                stop.set()
                update(recordingPhase="formatting")
                set_message("Editing dictation with local Ollama…")
                overlay.show("Editing dictation", "Using your local Ollama model…", actions=("cancel",))
            elif action == "used-raw":
                shortcut_used_raw = True
            elif action == "audio-gap":
                capture_warning = payload or DICTATION_AUDIO_GAP
            elif action == "input-warning":
                update(inputWarning=payload)
            elif action == "error":
                active = False
                update(active=False, message=payload)
                if shortcut_recording:
                    overlay.show("Dictation interrupted", payload, actions=("dismiss",))
            elif action == "result":
                target, value = payload
                deliver(cancel, target, value)
        if not shutdown.is_set():
            root.after(40, dispatch)

    def close():
        shutdown.set()
        hotkey_stop.set()
        discard()
        restore_clipboard(attempts=0)
        if window is not None and window.poll() is None:
            window.terminate()
        tray.stop()
        database.close()
        root.destroy()

    clipboard = WindowsClipboard(root.winfo_id())

    def control_clipboard(payload):
        command, data, reply = payload
        try:
            if command == "clipboard-enable":
                enabled = data.get("enabled")
                if not isinstance(enabled, bool):
                    raise ValueError("Invalid clipboard request.")
                clipboard.configure(enabled)
            elif command == "clipboard-copy":
                clipboard.copy(data.get("id"))
            elif command == "clipboard-delete":
                clipboard.history.remove(data.get("id"))
            elif command == "clipboard-clear":
                clipboard.history = ClipboardHistory()
            elif command != "clipboard-list":
                raise ValueError("Invalid clipboard request.")
            reply.put((200, clipboard.snapshot()))
        except (OSError, RuntimeError, ValueError) as error:
            reply.put((400, {"error": str(error)}))

    def poll_clipboard():
        try:
            clipboard.poll()
        finally:
            if not shutdown.is_set():
                root.after(450, poll_clipboard)

    root.after(450, poll_clipboard)
    meeting_windows = WindowsCallProbe()

    def detect_meeting():
        nonlocal prompt_id, meeting_windows
        if snapshot["detect_meetings"] == "on":
            windows = meeting_windows.poll(MEET_LINK.meetings())
        else:
            meeting_windows = WindowsCallProbe()
            windows = []
        update(meetingWindows=windows, meetingApp=windows[0]["app"] if windows else "",
               endedMeetings=meeting_windows.recent_ends.ids() + MEET_LINK.ended_ids())
        observed = {item["id"] for item in windows}
        for item in windows:
            if item.get("replaces") in notified_windows:
                notified_windows.add(item["id"])
        notified_windows.intersection_update(observed)
        if prompt_id and prompt_id not in observed:
            prompt.hide()
            prompt_id = ""
        # The tray process outlives the renderer. A click relaunches the notebook
        # and its first state poll consumes the pending candidate.
        if (window is not None and window.poll() is not None and not active and len(windows) == 1
                and windows[0]["id"] not in notified_windows):
            prompt_id = windows[0]["id"]
            notified_windows.add(prompt_id)
            prompt.language = snapshot["interface_language"]
            prompt.show("Meeting detected", windows[0]["app"], actions=("start", "dismiss"))
        if not shutdown.is_set():
            root.after(350 if meeting_windows.pending else 1200, detect_meeting)

    root.after(600, detect_meeting)
    assign()
    show()
    dispatch()
    try:
        root.mainloop()
    finally:
        server.shutdown()
        server.server_close()
        server.loopback.close()


if __name__ == "__main__":
    main()
