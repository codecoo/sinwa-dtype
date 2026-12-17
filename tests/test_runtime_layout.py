import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from sinwa import macos, server, storage
from windows.stage_runtime import stage


class RuntimeLayoutTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.base = self.root / "base"
        self.packages = self.root / "packages"
        self.target = self.root / "target"

    @staticmethod
    def populate(root, names):
        for name in names:
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"test")

    def test_staging_keeps_runtime_and_notices_without_copying_installer(self):
        keep = ["python.exe", "pythonw.exe", "python312.dll", "tcl/required", "Lib/json/__init__.py"]
        self.populate(self.base, keep + ["Lib/site-packages/unrelated.py", "Lib/__pycache__/old.pyc",
                                        "python-3.12.10-amd64.exe", "Lib/test/unrelated.py"])
        resources = "PySide6/resources/"
        retained = [resources + "v8_context_snapshot.bin", resources + "qtwebengine_resources.pak",
                    "numpy/tests/helper.py", "numpy/testing/test_support.py", "numpy/tests/LICENSE.txt",
                    "numpy/tests/fixture.bin", "torch/include/torch.h", "other/tests/test_api.py",
                    "PySide6/Qt6WebEngineCore.dll", "example.dist-info/licenses/NOTICE"]
        self.populate(self.packages, retained + [resources + "v8_context_snapshot.debug.bin",
                                                resources + "qtwebengine_resources.debug.pak",
                                                "numpy/fft/tests/test_one.py"])
        report = stage(self.base, self.packages, self.target)
        actual = {p.relative_to(self.target).as_posix() for p in self.target.rglob("*") if p.is_file()}
        self.assertEqual(actual, set(keep) | {"Lib/site-packages/" + name for name in retained})
        self.assertEqual(sum(report["omitted_bytes"].values()), 16)
        self.assertTrue((self.base / "python-3.12.10-amd64.exe").exists())
        with self.assertRaises(FileExistsError):
            stage(self.base, self.packages, self.target)

    def test_stage_rejects_missing_qt_release_data(self):
        self.populate(self.base, ["Lib/python.py"])
        self.populate(self.packages, ["PySide6/resources/v8_context_snapshot.debug.bin"])
        with self.assertRaisesRegex(ValueError, "Missing Qt release"):
            stage(self.base, self.packages, self.target)

    def test_only_generated_files_are_rotated(self):
        data = self.root / "data"
        data.mkdir()
        self.populate(data, ["preferences.db", "webview/IndexedDB/example", "asr/model", "desktop.log"])
        with patch.dict(os.environ), patch.object(sys, "pycache_prefix", None), patch.object(tempfile, "tempdir", None):
            storage.configure_private_runtime(self.target, data)
            self.assertEqual(Path(sys.pycache_prefix), self.target / "windows/sinwa-bytecode")
            with tempfile.TemporaryDirectory() as temp:
                self.assertEqual(Path(temp).parent, data / "temp")
            self.assertFalse(Path(temp).exists())
        log = data / "desktop.log"
        storage.rotate_log(log)
        self.assertTrue(log.is_file())
        log.write_bytes(b"a" * (2 * 1024 * 1024 + 1))
        storage.rotate_log(log)
        self.assertFalse(log.exists())
        self.assertTrue((data / "desktop.previous.log").exists())
        for file in ["preferences.db", "webview/IndexedDB/example", "asr/model"]:
            self.assertEqual((data / file).read_bytes(), b"test")

    def test_mac_start_does_not_import_inference_in_the_ui_process(self):
        ready = {"checks": [{"name": name, "ready": True} for name in
                            ("ffmpeg", "storage", "ui", "paxa", "community-1")]}
        with patch.object(macos, "startup_health", return_value=ready), patch.object(macos, "bundled_model"), \
                patch.object(macos.MacHandler, "speaker_labels", True), patch.dict(sys.modules, webview=object()), \
                patch.object(macos, "import_module") as load:
            macos.check_setup(self.root)
            load.assert_not_called()
            macos.check_setup(self.root, deep=True)
            self.assertEqual([call.args[0] for call in load.call_args_list], ["poopeyasr", "pyannote.audio"])

    def test_asset_cache_revalidates_after_replacement(self):
        path = self.root / "style.css"
        def read():
            stat = path.stat()
            return server.static_asset(path, stat.st_mtime_ns, stat.st_size, stat.st_ino)
        path.write_bytes(b"one")
        before = read()
        self.assertIs(read(), before)
        path.write_bytes(b"changed")
        self.assertNotEqual(read()[1], before[1])
        self.assertEqual(read()[0], b"changed")
