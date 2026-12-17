"""Start the installed desktop app without a console and log startup failures."""

import ctypes
import os
import sys
import traceback
from pathlib import Path


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    storage = Path(os.environ["LOCALAPPDATA"]) / "SinwaDtype"
    log_path = storage / "desktop.log"
    try:
        storage.mkdir(parents=True, exist_ok=True)
        sys.path.insert(0, str(root))
        from sinwa.storage import configure_private_runtime, rotate_log
        configure_private_runtime(root, storage)
        rotate_log(log_path)
        sys.stdout = sys.stderr = open(log_path, "a", encoding="utf-8", buffering=1)
        os.chdir(root)
        if not sys.flags.utf8_mode:
            raise RuntimeError("Start Sinwa from its Windows shortcut to enable UTF-8.")
        os.environ["PYTHONHOME"] = str(root / "windows" / "runtime-x64")
        os.environ["PYTHONNOUSERSITE"] = "1"
        os.environ["PATH"] = str(root / "windows" / "ffmpeg-x64" / "bin") + os.pathsep + os.environ["PATH"]
        from sinwa.windows import main
        main()
    except (Exception, SystemExit) as error:
        if sys.stderr:
            traceback.print_exc()
        ctypes.windll.user32.MessageBoxW(
            None, f"Sinwa Dtype เปิดไม่สำเร็จ\n\n{error}\n\n{log_path}", "Sinwa Dtype", 0x10,
        )
        raise SystemExit(1) from error
