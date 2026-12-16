"""Run the browser smoke test against real FFmpeg and a fixture ASR worker."""

import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    env = os.environ.copy()
    env["PYTHONUTF8"] = "0"
    env["PYTHONPATH"] = str(root / "tests" / "fixtures")
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]
    env["SINWA_PORT"] = str(port)
    env["SINWA_URL"] = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory() as folder:
        env["SINWA_FIXTURES"] = folder
        wav = Path(folder) / "test.wav"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", str(wav)],
            check=True,
        )
        for suffix in ("m4a", "mp4"):
            subprocess.run(
                ["ffmpeg", "-v", "error", "-i", str(wav), str(wav.with_suffix("." + suffix))],
                check=True,
            )
        subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(wav), "-c:a", "libopus", str(wav.with_name("meeting.webm"))],
            check=True,
        )
        with subprocess.Popen([sys.executable, "-m", "sinwa.server"], cwd=root, env=env) as server:
            try:
                for _ in range(50):
                    with socket.socket() as probe:
                        if probe.connect_ex(("127.0.0.1", port)) == 0:
                            break
                    time.sleep(0.1)
                for suite in ("tests/browser.cjs", "tests/meeting_journey.cjs"):
                    subprocess.run([shutil.which("node") or "node", suite], cwd=root, env=env, check=True)
            finally:
                server.terminate()


if __name__ == "__main__":
    main()
