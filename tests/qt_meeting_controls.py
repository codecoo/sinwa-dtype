"""Exercise the bundled Qt renderer with a stub for Windows desktop state.

Run on a test desktop with PySide6-WebEngine installed. The test cancels
the native share picker without capturing any screen or microphone data.
"""
import json
import os
from pathlib import Path
import sys
from threading import Thread
from time import monotonic

from PySide6.QtCore import QPoint, Qt, QUrl
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication, QInputDialog
from PySide6.QtWebEngineWidgets import QWebEngineView

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sinwa.qt_view import configure_capture
from sinwa.server import Handler, SinwaServer


class Desktop(Handler):
    desktop = True

    def desktop_command(self, command):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.respond(200, {"renderer": "qt", "loopbackAvailable": True, "devices": [["System default", None]],
                           "hotkey": "D", "device": "System default", "vocabulary": "", "text": "", "revision": 0,
                           "message": "Ready", "meetingWindows": []} if command == "state" else {})


def wait_for(check):
    deadline = monotonic() + 8
    while monotonic() < deadline:
        QTest.qWait(40)
        if check():
            return
    raise AssertionError("Timed out waiting for " + str(check))


def main():
    app = QApplication([])
    view = QWebEngineView()
    view.resize(1080, 760)
    page = view.page()

    def js(script):
        result = []
        page.runJavaScript(script, result.append)
        wait_for(lambda: result)
        return result[0]

    def click(selector):
        point = json.loads(js(f"""JSON.stringify((() => {{
          const target = document.querySelector('{selector}');
          target.scrollIntoView({{block:'center', behavior:'instant'}});
          const rect = target.getBoundingClientRect();
          return [Math.round(rect.x + rect.width / 2), Math.round(rect.y + rect.height / 2)];
        }})())"""))
        QTest.qWait(100)
        QTest.mouseClick(view.focusProxy(), Qt.MouseButton.LeftButton, pos=QPoint(*point))
        QTest.qWait(100)

    def selected():
        return json.loads(js("JSON.stringify(Array.from(document.querySelectorAll('.capture-options input'), el => el.checked))"))

    with SinwaServer(("127.0.0.1", 0), Desktop) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            configure_capture(page, view, ("http", "127.0.0.1", server.server_port))
            view.load(QUrl(f"http://127.0.0.1:{server.server_port}/"))
            view.show()
            wait_for(lambda: js("document.querySelector('#native-audio-setting')?.hidden === false"))
            js("document.querySelector('[data-panel=meetings]').click(); document.querySelector('#new-meeting').click()")
            assert js("typeof navigator.mediaDevices.getDisplayMedia") == "function"
            assert selected() == [False, True, False], repr(selected())
            click("#include-system")
            assert selected() == [True, False, False]
            click("#include-video + span")
            QTest.qWait(1850)
            assert selected() == [True, False, True]
            if folder := os.getenv("SINWA_MEETING_EVIDENCE"):
                assert view.grab().save(str(Path(folder) / "24-qt.jpg"), "JPG", 90)
            click("#include-native-audio + span")
            assert selected() == [False, True, True]
            click("#include-native-audio")
            assert selected() == [False, False, True]
            click("#record-meeting")
            wait_for(lambda: isinstance(app.activeModalWidget(), QInputDialog))
            app.activeModalWidget().reject()
            wait_for(lambda: js("document.body.dataset.phase === 'idle'"))
            assert selected() == [False, False, True]
            assert js("document.getElementById('include-video').disabled") is False
            print("PASS Qt WebEngine: pointer, labels, polling, source switching, share dialog and cancellation")
        finally:
            view.close()
            server.shutdown()


if __name__ == "__main__":
    main()
