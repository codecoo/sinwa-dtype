"""Embedded Windows desktop renderer independent of Microsoft Edge WebView2."""

import sys
from pathlib import Path

from PySide6.QtCore import QUrl
from PySide6.QtWidgets import QApplication, QFileDialog
from PySide6.QtWebEngineCore import QWebEnginePage, QWebEnginePermission, QWebEngineProfile, QWebEngineSettings
from PySide6.QtWebEngineWidgets import QWebEngineView


def main():
    url, directory = sys.argv[1:]
    address = QUrl(url)
    origin = (address.scheme(), address.host(), address.port())
    app = QApplication([sys.argv[0]])
    profile = QWebEngineProfile("SinwaDtype", app)
    profile.setPersistentStoragePath(directory)
    profile.setCachePath(str(Path(directory) / "cache"))

    class LocalPage(QWebEnginePage):
        def acceptNavigationRequest(self, destination, navigation_type, is_main_frame):
            return (destination.scheme(), destination.host(), destination.port()) == origin

    view = QWebEngineView()
    page = LocalPage(profile, view)
    view.setPage(page)
    page.settings().setAttribute(QWebEngineSettings.WebAttribute.JavascriptCanAccessClipboard, True)

    def allow_permission(permission):
        address = permission.origin()
        allowed = (address.scheme(), address.host(), address.port()) == origin
        if allowed and permission.permissionType() in (
            QWebEnginePermission.PermissionType.MediaAudioCapture,
            QWebEnginePermission.PermissionType.ClipboardReadWrite,
        ):
            permission.grant()
        else:
            permission.deny()

    def save_download(request):
        path, _ = QFileDialog.getSaveFileName(view, "บันทึกไฟล์ Sinwa", request.suggestedFileName())
        if path:
            target = Path(path)
            request.setDownloadDirectory(str(target.parent))
            request.setDownloadFileName(target.name)
            request.accept()
        else:
            request.cancel()

    page.permissionRequested.connect(allow_permission)
    profile.downloadRequested.connect(save_download)
    view.setWindowTitle("Sinwa Dtype")
    view.setMinimumSize(520, 480)
    view.resize(1080, 760)
    view.load(address)
    view.show()
    app.exec()


if __name__ == "__main__":
    main()
