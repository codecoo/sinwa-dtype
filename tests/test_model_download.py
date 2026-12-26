import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from macos import fetch_models


class ModelDownloadTests(unittest.TestCase):
    def test_transient_failure_retries_then_reuses_verified_file(self):
        data = b"model bytes"
        name = "paxa/config.json"
        failure = HTTPError(fetch_models.BASE + name, 503, "temporary", {}, io.BytesIO())
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(fetch_models, "FILES", {name: (hashlib.sha256(data).hexdigest(), len(data))}),
            patch.object(fetch_models.urllib.request, "urlopen", side_effect=[failure, io.BytesIO(data)]) as request,
            patch.object(fetch_models.time, "sleep") as sleep,
        ):
            root = Path(folder)
            fetch_models.checked_copy(root / "source", root / "dest", "x86_64")
            fetch_models.checked_copy(root / "source", root / "dest", "x86_64")
            self.assertEqual((root / "dest" / name).read_bytes(), data)
            self.assertEqual(request.call_count, 2)
            sleep.assert_called_once_with(2)

    def test_invalid_download_is_not_installed(self):
        name = "paxa/config.json"
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(fetch_models, "FILES", {name: (hashlib.sha256(b"good").hexdigest(), 4)}),
            patch.object(fetch_models.urllib.request, "urlopen", return_value=io.BytesIO(b"bad!")),
        ):
            root = Path(folder)
            with self.assertRaisesRegex(SystemExit, "Unexpected size or SHA-256"):
                fetch_models.checked_copy(root / "source", root / "dest", "x86_64")
            self.assertFalse((root / "dest" / name).exists())
