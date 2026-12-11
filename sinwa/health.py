"""Fast startup probes. Model inference remains an explicit deeper check."""

import importlib.util
import shutil
import subprocess
import tempfile
from pathlib import Path

from .models import bundled_model

WEB_FILES = ("index.html", "app.js", "style.css")


def startup_health(directory=None, *, bundled=False, desktop=False, browser=False):
    web = Path(__file__).with_name("web")
    checks = []

    def add(name, ready, hint, required=True):
        checks.append({"name": name, "ready": bool(ready), "required": required,
                       "detail": "" if ready else hint})

    add("ui", all((web / file).is_file() for file in WEB_FILES), "ซ่อมหรือติดตั้ง Sinwa ใหม่")
    if browser:
        add("browser_engine", (web / "paxa/index.js").is_file(), "ติดตั้ง Browser Setup ใหม่")
    else:
        ffmpeg = shutil.which("ffmpeg")
        ready = False
        if ffmpeg:
            try:
                ready = subprocess.run([ffmpeg, "-version"], capture_output=True, timeout=5,
                                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).returncode == 0
            except (OSError, subprocess.TimeoutExpired):
                pass
        add("ffmpeg", ready, "ตรวจ FFmpeg หรือซ่อม Offline Setup")
        if desktop:
            required_packages = ("tkinter", "sounddevice", "pystray", "webview")
            add("desktop", all(importlib.util.find_spec(name) for name in required_packages),
                "ซ่อม Offline Setup เพื่อคืนไลบรารีเดสก์ท็อป")
        for package, name in (("poopeyasr", "paxa"), ("pyannote", "community-1")):
            ready = importlib.util.find_spec(package) and (not bundled or bundled_model(name))
            add(name, ready, "ตรวจแพ็กเกจและไฟล์โมเดล หรือซ่อม Offline Setup",
                required=bundled)
    try:
        with tempfile.TemporaryFile(dir=directory) as probe:
            probe.write(b"sinwa")
        ready = True
    except OSError:
        ready = False
    add("storage", ready, "ตรวจสิทธิ์เขียนและพื้นที่ว่าง")
    return {"ready": all(check["ready"] or not check["required"] for check in checks), "checks": checks}
