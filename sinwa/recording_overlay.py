"""Non-activating Windows controls for dictation outside the main window."""

import ctypes
from ctypes import wintypes
import time


THAI = {
    "Meeting detected": "ตรวจพบการประชุม",
    "Start recording": "เริ่มบันทึก",
    "Stop": "หยุด",
    "Cancel": "ยกเลิก",
    "Copy text": "คัดลอกข้อความ",
    "Dismiss": "ปิด",
    "Recording": "กำลังอัดเสียง",
    "Preparing microphone": "กำลังเตรียมไมโครโฟน",
    "Loading the speech model…": "กำลังโหลดโมเดลถอดเสียง…",
    "Finishing dictation": "กำลังหยุดอัด",
    "Preparing your text…": "กำลังเตรียมข้อความ…",
    "Cancelling dictation": "กำลังยกเลิกการอัด",
    "This recording will not be inserted.": "ระบบจะไม่นำข้อความจากการอัดนี้ไปวาง",
    "Copied to clipboard": "คัดลอกข้อความแล้ว",
    "Paste the text wherever you need it.": "วางข้อความในแอปที่ต้องการได้เลย",
    "Dictation cancelled": "ยกเลิกการอัดแล้ว",
    "No text was inserted.": "ไม่มีข้อความถูกวาง",
    "Copy formatted text and paste it in the app when ready.": "คัดลอกข้อความที่จัดรูปแบบแล้วไปวางเมื่อพร้อม",
    "Dictation ready to copy": "ข้อความพร้อมคัดลอก",
    "The original text field could not receive it.": "ช่องข้อความเดิมรับข้อความไม่ได้",
    "The local model was unavailable. Copy the original transcript.": "โมเดลในเครื่องไม่พร้อม คัดลอกบทถอดต้นฉบับได้",
    "The local model was unavailable. Inserted the original transcript.": "โมเดลในเครื่องไม่พร้อม จึงวางบทถอดต้นฉบับ",
    "Text inserted": "วางข้อความแล้ว",
    "Paste requested": "ส่งคำสั่งวางข้อความแล้ว",
    "Copy the transcript if the original field did not receive it.": "ถ้าช่องเดิมไม่ได้รับข้อความ ให้กดคัดลอก",
    "Release shortcut to stop": "ปล่อยคีย์ลัดเพื่อหยุด",
    "Dictation is complete.": "ถอดเสียงเสร็จแล้ว",
    "No speech detected": "ไม่พบคำพูด",
    "Try again when your microphone is ready.": "ตรวจไมโครโฟนแล้วลองอีกครั้ง",
    "No audio arrived from the microphone. Check the selected input.": "ไมโครโฟนไม่ส่งเสียงเข้าแอป ตรวจอุปกรณ์ที่เลือก",
    "Editing dictation": "กำลังแก้ข้อความ",
    "Using your local Ollama model…": "กำลังใช้โมเดล Ollama ในเครื่อง…",
    "Dictation interrupted": "การถอดเสียงหยุดชะงัก",
    "The microphone disconnected. Review the text recovered from the recorded audio.": "ไมค์หลุดระหว่างอัด โปรดตรวจข้อความที่ถอดได้จากเสียงที่บันทึกไว้",
    "The selected dictation microphone is unavailable. Choose an available input in Settings.": "ไมค์ที่เลือกไว้สำหรับ Dictation ใช้งานไม่ได้ เลือกไมค์ที่พร้อมใช้งานใน Settings",
    "The microphone missed some audio. Review the recovered text.": "ไมโครโฟนรับเสียงขาดไปบางช่วง โปรดตรวจข้อความที่กู้คืนได้",
    "The microphone missed some audio and no text could be recovered. Check the input and try again.": "ไมโครโฟนรับเสียงขาดไปบางช่วงและกู้ข้อความไม่ได้ ตรวจไมโครโฟนที่เลือกแล้วลองอีกครั้ง",
    "Ctrl+Alt+{key} to stop": "กด Ctrl+Alt+{key} เพื่อหยุด",
    "Ctrl+Alt+Esc to cancel": "กด Ctrl+Alt+Esc เพื่อยกเลิก",
}

SIMPLIFIED_CHINESE = {
    "Meeting detected": "检测到会议",
    "Start recording": "开始录音",
    "Stop": "停止",
    "Cancel": "取消",
    "Copy text": "复制文本",
    "Dismiss": "关闭",
    "Recording": "录音中",
    "Preparing microphone": "正在准备麦克风",
    "Loading the speech model…": "正在加载语音模型…",
    "Finishing dictation": "正在结束听写",
    "Preparing your text…": "正在准备文本…",
    "Cancelling dictation": "正在取消听写",
    "This recording will not be inserted.": "此次录音的文本不会插入。",
    "Copied to clipboard": "已复制到剪贴板",
    "Paste the text wherever you need it.": "可将文本粘贴到需要的位置。",
    "Dictation cancelled": "听写已取消",
    "No text was inserted.": "没有插入文本。",
    "Copy formatted text": "复制编辑后的文本",
    "The original field could not receive the text.": "原输入位置无法接收文本。",
    "The local model was unavailable. Copy the original transcript.": "本地模型不可用。请复制原始转录文本。",
    "The local model was unavailable. Inserted the original transcript.": "本地模型不可用。已插入原始转录文本。",
    "Text inserted": "已插入文本",
    "Paste requested": "已发出粘贴命令",
    "Copy the transcript if the original field did not receive it.": "如果未插入到原位置，请复制转录文本。",
    "Release shortcut to stop": "松开快捷键以停止",
    "Dictation is complete.": "听写完成。",
    "No speech detected": "未检测到语音",
    "Try again when your microphone is ready.": "请检查麦克风后重试。",
    "No audio arrived from the microphone. Check the selected input.": "未收到麦克风音频，请检查所选输入设备。",
    "Editing dictation": "正在编辑听写文本",
    "Using your local Ollama model…": "正在使用本地 Ollama 模型…",
    "Dictation interrupted": "听写中断",
    "The microphone disconnected. Review the text recovered from the recorded audio.": "麦克风已断开。请检查从录音中恢复的文本。",
    "The selected dictation microphone is unavailable. Choose an available input in Settings.": "所选听写麦克风不可用。请在设置中选择可用的设备。",
    "The microphone missed some audio. Review the recovered text.": "麦克风丢失了部分音频。请检查恢复的文本。",
    "The microphone missed some audio and no text could be recovered. Check the input and try again.": "麦克风丢失了部分音频，无法恢复文本。请检查输入设备后重试。",
    "Ctrl+Alt+{key} to stop": "按 Ctrl+Alt+{key} 停止",
    "Ctrl+Alt+Esc to cancel": "按 Ctrl+Alt+Esc 取消",
}


class MonitorInfo(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD), ("monitor", wintypes.RECT),
        ("work", wintypes.RECT), ("flags", wintypes.DWORD),
    ]


def enable_native_dpi():
    """Opt in before Tk creates a window, so Windows need not upscale a bitmap."""
    try:
        if ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4)):
            return
    except (AttributeError, OSError):
        pass
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except (AttributeError, OSError):
        ctypes.windll.user32.SetProcessDPIAware()


class RecordingOverlay:
    def __init__(self, root, tk, stop, cancel, copy, *, meeting=None):
        self.window = tk.Toplevel(root)
        self.window.withdraw()
        self.window.overrideredirect(True)
        self.window.configure(bg="#15271e", padx=18, pady=14)
        self.window.wm_attributes("-topmost", True)
        self.timer = None
        self.monitor_target = None
        self.started = None
        self.language = "en"

        header = tk.Frame(self.window, bg="#15271e")
        header.grid(row=0, column=0, columnspan=3, sticky="ew")
        self.signal = tk.Canvas(header, width=13, height=16, bg="#15271e", highlightthickness=0)
        self.signal.pack(side="left", padx=(0, 7))
        self.indicator = self.signal.create_oval(2, 4, 11, 13, fill="#c2ed9e", outline="")
        self.title = tk.Label(header, bg="#15271e", fg="#f6fcf5", anchor="w", font=("Segoe UI", 11, "bold"))
        self.title.pack(side="left")
        self.clock = tk.Label(header, bg="#15271e", fg="#ffd2db", font=("Consolas", 10, "bold"))
        self.hint = tk.Label(self.window, bg="#15271e", fg="#c4dad0", anchor="w",
                             justify="left", wraplength=300, font=("Segoe UI", 10))
        self.hint.grid(row=1, column=0, columnspan=3, sticky="ew", pady=(4, 10))
        self.action_bar = tk.Frame(self.window, bg="#15271e")
        self.action_bar.grid(row=2, column=0, columnspan=3, sticky="w")
        self.meeting = meeting is not None
        self.stop = self._button(tk, "Stop", stop, primary=True)
        self.cancel = self._button(tk, "Cancel", cancel)
        self.copy = self._button(tk, "Copy text", copy, primary=True)
        self.dismiss = self._button(tk, "Dismiss", self.hide)
        self.buttons = {"stop": "Stop", "cancel": "Cancel", "copy": "Copy text", "dismiss": "Dismiss"}

        if self.meeting:
            self.signal.configure(width=22, height=22)
            self.signal.itemconfigure(self.indicator, state="hidden")
            for x, height in ((3, 8), (7, 14), (11, 20), (15, 12), (19, 7)):
                self.signal.create_line(x, 11 - height / 2, x, 11 + height / 2, width=2, fill="#c2ed9e")
            self.start = self._button(tk, "Start recording", meeting, primary=True)
            self.buttons = {"start": "Start recording", "dismiss": "Dismiss"}
            self.hint.grid_configure(columnspan=1, padx=(20, 0), pady=0)
            header.grid_configure(columnspan=1)

        self._setup_windows()

    def _setup_windows(self):
        self.window.wm_attributes("-toolwindow", True)
        self.window.update_idletasks()
        self.user = ctypes.windll.user32
        self.user.GetForegroundWindow.restype = wintypes.HWND
        self.user.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
        self.user.GetAncestor.restype = wintypes.HWND
        self.handle = self.user.GetAncestor(self.window.winfo_id(), 2) or self.window.winfo_id()
        self.user.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
        self.user.SetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_long]
        self.user.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int,
                                          ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT]
        self.user.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        self.user.SetWindowRgn.argtypes = [wintypes.HWND, wintypes.HANDLE, wintypes.BOOL]
        self.user.SetWindowRgn.restype = ctypes.c_int
        self.gdi = ctypes.windll.gdi32
        self.gdi.CreateRoundRectRgn.argtypes = [ctypes.c_int] * 6
        self.gdi.CreateRoundRectRgn.restype = wintypes.HANDLE
        self.gdi.DeleteObject.argtypes = [wintypes.HANDLE]
        self.user.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
        self.user.MonitorFromWindow.restype = wintypes.HANDLE
        self.user.GetMonitorInfoW.argtypes = [wintypes.HANDLE, ctypes.POINTER(MonitorInfo)]
        self.controls = ctypes.WinDLL("comctl32")
        procedure = ctypes.WINFUNCTYPE(
            ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
            ctypes.c_size_t, ctypes.c_size_t,
        )
        self.controls.SetWindowSubclass.argtypes = [wintypes.HWND, procedure, ctypes.c_size_t, ctypes.c_size_t]
        self.controls.SetWindowSubclass.restype = wintypes.BOOL
        self.controls.RemoveWindowSubclass.argtypes = [wintypes.HWND, procedure, ctypes.c_size_t]
        self.controls.DefSubclassProc.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
        self.controls.DefSubclassProc.restype = ctypes.c_ssize_t
        self.activation_filter = procedure(self._filter_activation)

    def _filter_activation(self, handle, message, wparam, lparam, subclass, _):
        if message == 0x0021:  # WM_MOUSEACTIVATE
            return 3  # MA_NOACTIVATE: deliver the click without activating.
        if message == 0x0082:  # WM_NCDESTROY
            self.controls.RemoveWindowSubclass(handle, self.activation_filter, subclass)
        return self.controls.DefSubclassProc(handle, message, wparam, lparam)

    def _button(self, tk, label, action, primary=False):
        return tk.Button(self.window if self.meeting else self.action_bar, text=label, command=action, takefocus=False, cursor="hand2",
                         bg="#c2ed9e" if primary else "#294334",
                         fg="#15271e" if primary else "#f6fcf5",
                         activebackground="#a6d184" if primary else "#375642",
                         activeforeground="#15271e" if primary else "#ffffff",
                         relief="flat", borderwidth=0, highlightthickness=0, padx=15, pady=7, font=("Segoe UI", 10, "bold"))

    def _style_button(self, button, primary):
        # A Win32 region on a withdrawn child can be sized before Tk lays it out.
        # Draw the rounded surface at the final font size and keep native button events.
        from tkinter.font import Font
        from PIL import Image, ImageDraw, ImageTk

        font = Font(root=button, font=button["font"])
        scale = self.scale
        key = (button["text"], scale)
        if getattr(button, "surface_key", None) == key:
            button.configure(image=button.normal_surface)
            return
        width = font.measure(button["text"]) + round(32 * scale)
        height = max(round(42 * scale), font.metrics("linespace") + round(14 * scale))

        def surface(color):
            image = Image.new("RGB", (width * 3, height * 3), "#15271e")
            ImageDraw.Draw(image).rounded_rectangle((0, 0, width * 3 - 1, height * 3 - 1),
                                                   round(33 * scale), fill=color)
            return ImageTk.PhotoImage(image.resize((width, height), Image.Resampling.LANCZOS), master=button)

        normal = surface("#c2ed9e" if primary else "#294334")
        hover = surface("#d4f6b8" if primary else "#375642")
        button.configure(compound="center", image=normal, bg="#15271e", activebackground="#15271e",
                         padx=0, pady=0)
        if not hasattr(button, "surface_key"):
            button.bind("<Enter>", lambda event: button.configure(image=button.hover_surface))
            button.bind("<Leave>", lambda event: button.configure(image=button.normal_surface))
        button.surface_key = key
        button.normal_surface, button.hover_surface = normal, hover

    def _round_window(self, handle, width, height, radius):
        # Let the Windows 11 compositor anti-alias the outer edge where supported.
        try:
            corners = ctypes.c_int(2)  # DWMWCP_ROUND
            apply = ctypes.windll.dwmapi.DwmSetWindowAttribute
            apply.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]
            if apply(handle, 33, ctypes.byref(corners), ctypes.sizeof(corners)) == 0:
                return
        except (AttributeError, OSError):
            pass
        diameter = round(radius * 2 * self.scale)
        region = self.gdi.CreateRoundRectRgn(0, 0, width + 1, height + 1, diameter, diameter)
        if region and not self.user.SetWindowRgn(handle, region, True):
            self.gdi.DeleteObject(region)

    def _layout(self):
        dpi = self.window.winfo_fpixels("1i")
        if hasattr(self, "user"):
            target = self.monitor_target or self.user.GetForegroundWindow()
            monitor = self.user.MonitorFromWindow(target, 2)
            try:
                get_dpi = ctypes.windll.shcore.GetDpiForMonitor
                get_dpi.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.POINTER(wintypes.UINT),
                                    ctypes.POINTER(wintypes.UINT)]
                x, y = wintypes.UINT(), wintypes.UINT()
                if monitor and get_dpi(monitor, 0, ctypes.byref(x), ctypes.byref(y)) == 0:
                    dpi = x.value
            except (AttributeError, OSError):
                pass
        self.scale = dpi / 96
        def px(value):
            return round(value * self.scale)

        self.window.configure(padx=px(18), pady=px(14))
        self.title.configure(font=("Segoe UI", -px(16), "bold"))
        self.hint.configure(font=("Segoe UI", -px(14)), wraplength=px(330))
        self.clock.configure(font=("Consolas", -px(15), "bold"))
        self.hint.grid_configure(padx=(px(29), 0) if self.meeting else 0,
                                 pady=0 if self.meeting else (px(4), px(10)))
        factor = self.scale / getattr(self, "icon_scale", 1)
        self.signal.scale("all", 0, 0, factor, factor)
        self.icon_scale = self.scale
        self.signal.configure(width=px(22 if self.meeting else 13), height=px(22 if self.meeting else 16))
        self.signal.pack_configure(padx=(0, px(7)))
        if self.meeting:
            self.signal.itemconfigure("all", width=px(2))

    def translate(self, text):
        return {"th": THAI, "zh-Hans": SIMPLIFIED_CHINESE}.get(self.language, {}).get(text, text)

    def show(self, title, hint, *, actions=(), target=None, started=None, timeout=None):
        self._stop_timer()
        self.monitor_target = target or self.monitor_target
        self._layout()
        self.started = started
        self.signal.itemconfigure(self.indicator, fill="#ff9daf" if started is not None else "#c2ed9e")
        if started is None:
            self.clock.pack_forget()
        else:
            self.clock.configure(text="00:00")
            self.clock.pack(side="left", padx=(12, 0))
        self.title.configure(text=self.translate(title))
        self.hint.configure(text=self.translate(hint))
        for name, label in self.buttons.items():
            button = getattr(self, name)
            button.configure(text=self.translate(label), font=("Segoe UI", -round(14 * self.scale), "bold"))
            if name in actions:
                self._style_button(button, name in {"start", "stop", "copy"})
            button.grid_remove()
        for column, name in enumerate(actions):
            if self.meeting:
                getattr(self, name).grid(row=0, rowspan=2, column=1 + column, padx=(round(12 * self.scale), 0))
            else:
                getattr(self, name).grid(row=0, column=column, padx=(0, round(8 * self.scale)))
        self._place_window(actions)
        if started is not None:
            self._tick()
        elif timeout:
            self.timer = self.window.after(timeout, self.hide)

    def _place_window(self, actions):
        self.window.update_idletasks()
        client = self.window.winfo_id()
        self.handle = self.user.GetAncestor(client, 2) or client
        style = self.user.GetWindowLongW(self.handle, -20)
        self.user.SetWindowLongW(self.handle, -20, style | 0x08000000 | 0x00000080)
        for handle in {self.handle, client, *(getattr(self, name).winfo_id() for name in actions)}:
            self.controls.SetWindowSubclass(handle, self.activation_filter, 1, 0)
        width, height = self.window.winfo_reqwidth(), self.window.winfo_reqheight()
        self._round_window(self.handle, width, height, 16)
        monitor = self.user.MonitorFromWindow(self.monitor_target or self.user.GetForegroundWindow(), 2)  # MONITOR_DEFAULTTONEAREST
        info = MonitorInfo(size=ctypes.sizeof(MonitorInfo))
        if monitor and self.user.GetMonitorInfoW(monitor, ctypes.byref(info)):
            x, y = max(info.work.left, info.work.right - width - 20), info.work.top + 20
        else:
            x, y = max(0, self.window.winfo_screenwidth() - width - 20), 20
        # Keep the original text field focused even when showing or clicking buttons.
        self.user.SetWindowPos(self.handle, -1, x, y, width, height, 0x0010 | 0x0040)

    def _tick(self):
        seconds = max(0, int(time.time() - self.started / 1000))
        minutes, seconds = divmod(seconds, 60)
        self.clock.configure(text=f"{minutes:02d}:{seconds:02d}")
        self.timer = self.window.after(250, self._tick)

    def _stop_timer(self):
        if self.timer is not None:
            self.window.after_cancel(self.timer)
            self.timer = None

    def hide(self):
        self._stop_timer()
        self.user.ShowWindow(self.handle, 0)
        self.monitor_target = None
