"""Embedded Windows desktop renderer independent of Microsoft Edge WebView2."""

import sys
from pathlib import Path

from PySide6.QtCore import QLocale, QPersistentModelIndex, QUrl
from PySide6.QtWidgets import QApplication, QDialog, QFileDialog, QInputDialog
from PySide6.QtWebEngineCore import QWebEnginePage, QWebEnginePermission, QWebEngineProfile, QWebEngineSettings
from PySide6.QtWebEngineWidgets import QWebEngineView


def configure_capture(page, view, origin):
    """Offer only Qt's current screen/window sources, never pick one automatically."""
    page.settings().setAttribute(QWebEngineSettings.WebAttribute.ScreenCaptureEnabled, True)

    def trusted_page():
        address = page.url()
        return (address.scheme(), address.host(), address.port()) == origin

    def choose_source(request):
        if not trusted_page():
            request.cancel()
            return
        language = QLocale.system().name().split("_")[0]
        title, share, cancel, screen, window = {
            "th": ("เลือกหน้าจอหรือหน้าต่างที่จะแชร์", "แชร์", "ยกเลิก", "หน้าจอ", "หน้าต่าง"),
            "zh": ("选择要共享的屏幕或窗口", "共享", "取消", "屏幕", "窗口"),
        }.get(language, ("Choose a screen or window", "Share", "Cancel", "Screen", "Window"))
        choices = []
        for label, model, select in (
            (screen, request.screensModel(), request.selectScreen),
            (window, request.windowsModel(), request.selectWindow),
        ):
            for row in range(model.rowCount()):
                index = model.index(row, 0)
                choices.append((f"{label} {row + 1} · {index.data() or label}", QPersistentModelIndex(index), select))
        if not choices:
            request.cancel()
            return

        dialog = QInputDialog(view)
        dialog.setWindowTitle("Sinwa Dtype")
        dialog.setLabelText(title)
        dialog.setMinimumWidth(360)
        dialog.setStyleSheet("""
            QInputDialog { padding: 10px; }
            QLabel { font-size: 16px; font-weight: 600; padding-bottom: 6px; }
            QComboBox { min-height: 38px; padding-left: 8px; }
            QPushButton { min-height: 40px; min-width: 92px; border-radius: 10px;
                          border: 1px solid palette(mid); padding: 0 8px; }
            QPushButton:hover { background: palette(midlight); }
            QPushButton:default { background: #195538; color: white; border-color: #195538; }
            QPushButton:default:hover { background: #236b49; }
            QPushButton:focus { border: 2px solid palette(highlight); }
        """)
        dialog.setComboBoxEditable(False)
        dialog.setComboBoxItems([item[0] for item in choices])
        dialog.setOkButtonText(share)
        dialog.setCancelButtonText(cancel)

        def finish(result):
            dialog.deleteLater()
            if result == QDialog.DialogCode.Accepted and trusted_page():
                for name, index, select in choices:
                    if name == dialog.textValue() and index.isValid():
                        select(index.model().index(index.row(), index.column()))
                        return
            request.cancel()

        dialog.finished.connect(finish)
        dialog.open()

    def allow_permission(permission):
        address = permission.origin()
        allowed = (address.scheme(), address.host(), address.port()) == origin
        if allowed and permission.permissionType() in (
            QWebEnginePermission.PermissionType.MediaAudioCapture,
            QWebEnginePermission.PermissionType.ClipboardReadWrite,
            QWebEnginePermission.PermissionType.DesktopVideoCapture,
            QWebEnginePermission.PermissionType.DesktopAudioVideoCapture,
        ):
            permission.grant()
        else:
            permission.deny()

    page.permissionRequested.connect(allow_permission)
    page.desktopMediaRequested.connect(choose_source)


def main():
    url, directory = sys.argv[1:]
    address = QUrl(url)
    origin = (address.scheme(), address.host(), address.port())
    app = QApplication([sys.argv[0]])
    profile = QWebEngineProfile("SinwaDtype", app)
    profile.setPersistentStoragePath(directory)
    profile.setCachePath(str(Path(directory) / "cache"))
    # Only bound the HTTP response cache. IndexedDB audio and preferences
    # belong to the persistent profile and must remain available offline.
    profile.setHttpCacheMaximumSize(32 * 1024 * 1024)

    class LocalPage(QWebEnginePage):
        def acceptNavigationRequest(self, destination, navigation_type, is_main_frame):
            return (destination.scheme(), destination.host(), destination.port()) == origin

    view = QWebEngineView()
    page = LocalPage(profile, view)
    view.setPage(page)
    page.settings().setAttribute(QWebEngineSettings.WebAttribute.JavascriptCanAccessClipboard, True)

    def save_download(request):
        path, _ = QFileDialog.getSaveFileName(view, "บันทึกไฟล์ Sinwa", request.suggestedFileName())
        if path:
            target = Path(path)
            request.setDownloadDirectory(str(target.parent))
            request.setDownloadFileName(target.name)
            request.accept()
        else:
            request.cancel()

    configure_capture(page, view, origin)
    profile.downloadRequested.connect(save_download)
    view.setWindowTitle("Sinwa Dtype")
    view.setMinimumSize(520, 480)
    view.resize(1080, 760)
    view.load(address)
    view.show()
    app.exec()


if __name__ == "__main__":
    main()
