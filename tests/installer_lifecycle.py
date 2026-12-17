"""Exercise installer ownership rules with inert files on a disposable Windows runner."""

from hashlib import sha256
import os
from pathlib import Path
import subprocess
import tempfile
import uuid


def exercise(compiler, work):
    identity = "SinwaFixture" + uuid.uuid4().hex
    data = work / "data"
    target = work / "app folder"
    windows = work / "windows"
    for name in ("LICENSE", "THIRD_PARTY_NOTICES.md", "models/paxa/model", "models/community-1/model",
                 "windows/runtime-x64/pythonw.exe", "windows/ffmpeg-x64/bin/ffmpeg.exe", "windows/Launch.pyw",
                 "windows/Measure-Storage.ps1", "windows/README.md", "windows/qt-wheels.txt", "windows/licenses/test.txt",
                 "windows/Start-Sinwa.cmd", "windows/Check-Setup.cmd"):
        path = work / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"inert")
    icon = Path("sinwa/web/sinwa.ico")
    (work / icon).parent.mkdir(parents=True)
    (work / icon).write_bytes(icon.read_bytes())
    source = Path("windows/SinwaDtype.iss").read_text(encoding="utf-8")
    source = source.replace("SinwaDtype.WindowsPreview", identity).replace("Sinwa Dtype Preview", identity)
    source = source.replace(r"{localappdata}\SinwaDtype", str(data))
    source = source.replace("SinwaDtype-{#AppVersion}-windows-x64-offline-setup", "fixture")
    source = source.replace("67b5635e80ea51072b87941312d00ec8927c4db9ba18938f7ad2d27b328b95fb",
                            sha256(b"old").hexdigest())
    script = windows / "fixture.iss"
    script.write_text(source, encoding="utf-8-sig")
    subprocess.run([compiler, "/Q", str(script)], check=True)
    silent = ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]
    installer = work / "dist/fixture.exe"
    assert subprocess.run([installer, *silent, f"/DIR={data / 'program'}"], timeout=45).returncode != 0
    assert not (data / "program/windows/Launch.pyw").exists()
    install = [installer, *silent, f"/DIR={target}"]
    subprocess.run(install, check=True, timeout=45)
    runtime = target / "windows/runtime-x64"
    assert (runtime / "pythonw.exe").read_bytes() == b"inert"
    old = runtime / "python-3.12.10-amd64.exe"
    old.write_bytes(b"old")
    custom = runtime / "Lib/site-packages/PySide6/resources/v8_context_snapshot.debug.bin"
    personal = [custom, data / "preferences.db", data / "webview/IndexedDB/audio", data / "asr/custom",
                data / "temp/recover.wav", target / "user.txt"]
    for path in personal:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"keep")
    subprocess.run(install, check=True, timeout=45)
    assert not old.exists()
    cache = target / "windows/sinwa-bytecode/code/module.pyc"
    cache.parent.mkdir(parents=True)
    cache.write_bytes(b"generated")
    subprocess.run([target / "unins000.exe", *silent], check=True, timeout=45)
    assert not (runtime / "pythonw.exe").exists()
    assert not cache.exists()
    assert all(path.read_bytes() == b"keep" for path in personal)
    print("PASS isolated install, overlap guard, verified upgrade cleanup, uninstall and data retention")


if __name__ == "__main__":
    if os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or os.name != "nt":
        raise SystemExit("Only run on a disposable hosted Windows runner.")
    compiler = Path(os.environ["ProgramFiles(x86)"]) / "Inno Setup 6/ISCC.exe"
    with tempfile.TemporaryDirectory() as folder:
        exercise(compiler, Path(folder))
