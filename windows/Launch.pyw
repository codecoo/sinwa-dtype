"""Start an installed edition without a console and log startup failures."""

import ctypes
import os
import sys
import traceback
from pathlib import Path


if __name__ == "__main__":
    edition = sys.argv[1]
    root = Path(__file__).resolve().parents[1]
    storage = Path(os.environ["LOCALAPPDATA"]) / "SinwaDtype"
    log_path = storage / ("browser.log" if edition == "browser" else "desktop.log")
    try:
        storage.mkdir(parents=True, exist_ok=True)
        if log_path.is_file() and log_path.stat().st_size > 2 * 1024 * 1024:
            log_path.replace(log_path.with_suffix(".previous.log"))
        sys.stdout = sys.stderr = open(log_path, "a", encoding="utf-8", buffering=1)
        sys.path.insert(0, str(root))
        os.chdir(root)
        if edition == "browser":
            from sinwa.browser import main
        else:
            os.environ["PYTHONHOME"] = str(root / "windows" / "runtime-x64")
            os.environ["PYTHONNOUSERSITE"] = "1"
            os.environ["PATH"] = str(root / "windows" / "ffmpeg-x64" / "bin") + os.pathsep + os.environ["PATH"]
            from sinwa.windows import main
        sys.argv = [sys.argv[0], *sys.argv[2:]]
        main()
    except (Exception, SystemExit) as error:
        if sys.stderr:
            traceback.print_exc()
        ctypes.windll.user32.MessageBoxW(
            None, f"Sinwa Dtype เปิดไม่สำเร็จ\n\n{error}\n\n{log_path}", "Sinwa Dtype", 0x10,
        )
        raise SystemExit(1) from error
