"""macOS meeting hints and a non-activating floating recording prompt."""

import threading

from .meeting_detection import MeetingWindows, app_window, meeting_candidates


def mac_window_hints(entries):
    hints = {}
    for window in entries:
        if window.get("kCGWindowLayer") != 0:
            continue
        owner = window.get("kCGWindowOwnerName", "")
        title = window.get("kCGWindowName", "")
        name = app_window(owner, title)
        if name and window.get("kCGWindowNumber") is not None:
            hints[str(window["kCGWindowNumber"])] = name
    return hints


class MacMeetingObserver:
    def __init__(self, window):
        self.window = window
        self.windows = MeetingWindows(session_ids=True)
        self.lock = threading.Lock()
        self.current = []
        self.requested = ""
        self.start = ""
        self.panel = None
        self.target = None

    def state(self, enabled, joined):
        import Quartz
        entries = Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionOnScreenOnly, 0) if enabled else []
        with self.lock:
            self.current = meeting_candidates(self.windows.update(mac_window_hints(entries or [])), joined) if enabled else []
            if not enabled:
                self.windows = MeetingWindows(session_ids=True)
            start, self.start = self.start, ""
            return {"meetingWindows": self.current, "startMeeting": start}

    def prompt(self, key, language):
        from PyObjCTools import AppHelper
        with self.lock:
            self.requested = key
        AppHelper.callAfter(self._show, key, language)

    def _show(self, key, language):
        import AppKit as A
        with self.lock:
            if key != self.requested:
                return
            app = self.current[0]["app"] if len(self.current) == 1 and self.current[0]["id"] == key else ""
        if self.panel:
            self.panel.orderOut_(None)
        if not app:
            return
        if not self.panel:
            observer = self

            class SinwaMeetingActions(A.NSObject):
                def start_(self, sender):
                    observer.panel.orderOut_(None)
                    with observer.lock:
                        key = observer.requested
                        if not key or not any(w["id"] == key for w in observer.current):
                            return
                        observer.start = key
                    observer.window.restore()
                    observer.window.show()

                def dismiss_(self, sender):
                    observer.panel.orderOut_(None)

            self.target = SinwaMeetingActions.alloc().init()
            self.panel = A.NSPanel.alloc().initWithContentRect_styleMask_backing_defer_(
                A.NSMakeRect(0, 0, 420, 76), A.NSWindowStyleMaskNonactivatingPanel, A.NSBackingStoreBuffered, False)
            self.panel.setLevel_(A.NSFloatingWindowLevel)
            self.panel.setOpaque_(False)
            self.panel.setBackgroundColor_(A.NSColor.clearColor())
            self.panel.setCollectionBehavior_(A.NSWindowCollectionBehaviorCanJoinAllSpaces |
                                             A.NSWindowCollectionBehaviorFullScreenAuxiliary)
            view = self.panel.contentView()
            view.setWantsLayer_(True)
            view.layer().setCornerRadius_(14)
            view.layer().setBackgroundColor_(A.NSColor.colorWithSRGBRed_green_blue_alpha_(.08, .15, .12, 1).CGColor())
            self.heading = A.NSTextField.labelWithString_("")
            self.heading.setFrame_(A.NSMakeRect(20, 40, 195, 23))
            self.heading.setFont_(A.NSFont.boldSystemFontOfSize_(16))
            self.source = A.NSTextField.labelWithString_("")
            self.source.setFrame_(A.NSMakeRect(20, 15, 195, 20))
            for label in (self.heading, self.source):
                label.setTextColor_(A.NSColor.whiteColor())
                view.addSubview_(label)
            self.button = A.NSButton.buttonWithTitle_target_action_("", self.target, "start:")
            self.button.setFrame_(A.NSMakeRect(215, 22, 156, 33))
            dismiss = A.NSButton.buttonWithTitle_target_action_("×", self.target, "dismiss:")
            dismiss.setFrame_(A.NSMakeRect(374, 22, 36, 33))
            view.addSubview_(self.button)
            view.addSubview_(dismiss)
        labels = {"th": ("ตรวจพบการประชุม", "เริ่มบันทึก"), "zh-Hans": ("检测到会议", "开始录音")}
        title, action = labels.get(language, ("Meeting detected", "Start recording"))
        self.heading.setStringValue_(title)
        self.source.setStringValue_(app)
        self.button.setTitle_(action)
        work = A.NSScreen.mainScreen().visibleFrame()
        self.panel.setFrameTopLeftPoint_(A.NSMakePoint(work.origin.x + work.size.width - 438,
                                                       work.origin.y + work.size.height - 16))
        self.panel.orderFrontRegardless()
