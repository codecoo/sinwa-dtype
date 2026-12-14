"""Opt-in, session-only Windows clipboard history for native formats."""

import ctypes
from ctypes import wintypes
from dataclasses import dataclass
from pathlib import PureWindowsPath
import secrets


CF_DIB = 8
CF_UNICODETEXT = 13
CF_HDROP = 15
CF_DIBV5 = 17
MAX_PAYLOAD = 8 * 1024 * 1024
# These standard formats use movable global memory. Leave other formats alone.
RESTORABLE_FORMATS = {1, 7, CF_DIB, CF_UNICODETEXT, CF_HDROP, 16, CF_DIBV5}


@dataclass(frozen=True)
class ClipboardItem:
    identifier: str
    format: int
    data: bytes
    preview: str

    @property
    def kind(self):
        return {CF_UNICODETEXT: "text", CF_HDROP: "files"}.get(self.format, "image")


class ClipboardHistory:
    def __init__(self, *, capacity=MAX_PAYLOAD, limit=40):
        self.items = []
        self.capacity = capacity
        self.limit = limit
        self.size = 0

    def add(self, format, data, preview):
        if not data or len(data) > self.capacity:
            return
        duplicate = next((item for item in self.items if item.format == format and item.data == data), None)
        if duplicate:
            self.remove(duplicate.identifier)
        self.items.insert(0, ClipboardItem(secrets.token_hex(12), format, data, preview))
        self.size += len(data)
        while self.size > self.capacity or len(self.items) > self.limit:
            self.size -= len(self.items.pop().data)

    def remove(self, identifier):
        for index, item in enumerate(self.items):
            if item.identifier == identifier:
                self.size -= len(self.items.pop(index).data)
                return item
        return None


class WindowsClipboard:
    def __init__(self, handle):
        self.handle = handle
        self.history = ClipboardHistory()
        self.user = ctypes.windll.user32
        self.kernel = ctypes.windll.kernel32
        self.shell = ctypes.windll.shell32
        self.user.OpenClipboard.argtypes = [wintypes.HWND]
        self.user.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
        self.user.GetClipboardData.argtypes = [wintypes.UINT]
        self.user.GetClipboardData.restype = wintypes.HANDLE
        self.user.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
        self.user.SetClipboardData.restype = wintypes.HANDLE
        self.user.GetClipboardSequenceNumber.restype = wintypes.DWORD
        self.user.EnumClipboardFormats.argtypes = [wintypes.UINT]
        self.user.EnumClipboardFormats.restype = wintypes.UINT
        self.user.RegisterClipboardFormatW.argtypes = [wintypes.LPCWSTR]
        self.user.RegisterClipboardFormatW.restype = wintypes.UINT
        self.kernel.GlobalSize.argtypes = [wintypes.HGLOBAL]
        self.kernel.GlobalSize.restype = ctypes.c_size_t
        self.kernel.GlobalLock.argtypes = [wintypes.HGLOBAL]
        self.kernel.GlobalLock.restype = ctypes.c_void_p
        self.kernel.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
        self.kernel.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
        self.kernel.GlobalAlloc.restype = wintypes.HGLOBAL
        self.kernel.GlobalFree.argtypes = [wintypes.HGLOBAL]
        self.shell.DragQueryFileW.argtypes = [wintypes.HANDLE, wintypes.UINT, wintypes.LPWSTR, wintypes.UINT]
        self.shell.DragQueryFileW.restype = wintypes.UINT
        self.excluded = self.user.RegisterClipboardFormatW("ExcludeClipboardContentFromMonitorProcessing")
        self.history_policy = self.user.RegisterClipboardFormatW("CanIncludeInClipboardHistory")
        self.sequence = 0
        self.enabled = False
        self.paste_restore = None

    def snapshot(self):
        return {"enabled": self.enabled, "items": [
            {"id": item.identifier, "kind": item.kind, "preview": item.preview}
            for item in self.history.items
        ]}

    def configure(self, enabled):
        self.enabled = enabled
        self.sequence = self.user.GetClipboardSequenceNumber()
        if not enabled:
            self.history = ClipboardHistory()

    def _read(self, handle):
        size = self.kernel.GlobalSize(handle)
        if not 0 < size <= MAX_PAYLOAD:
            return b""
        pointer = self.kernel.GlobalLock(handle)
        if not pointer:
            return b""
        try:
            return ctypes.string_at(pointer, size)
        finally:
            self.kernel.GlobalUnlock(handle)

    def poll(self):
        sequence = self.user.GetClipboardSequenceNumber()
        if not self.enabled or sequence == self.sequence or not self.user.OpenClipboard(self.handle):
            return
        try:
            if self.excluded and self.user.IsClipboardFormatAvailable(self.excluded):
                return
            if self.history_policy and self.user.IsClipboardFormatAvailable(self.history_policy):
                policy = self._read(self.user.GetClipboardData(self.history_policy))
                if policy[:4] == b"\x00" * 4:
                    return
            for format in (CF_HDROP, CF_DIBV5, CF_DIB, CF_UNICODETEXT):
                handle = self.user.GetClipboardData(format)
                if not handle:
                    continue
                data = self._read(handle)
                if data:
                    self.history.add(format, data, self._preview(format, handle, data))
                    return
        finally:
            self.sequence = self.user.GetClipboardSequenceNumber()
            self.user.CloseClipboard()

    def _preview(self, format, handle, data):
        if format == CF_UNICODETEXT:
            return data[:8192].decode("utf-16-le", errors="replace").split("\x00", 1)[0]
        if format == CF_HDROP:
            count = self.shell.DragQueryFileW(handle, 0xFFFFFFFF, None, 0)
            names = []
            for index in range(min(count, 10)):
                length = self.shell.DragQueryFileW(handle, index, None, 0)
                path = ctypes.create_unicode_buffer(length + 1)
                self.shell.DragQueryFileW(handle, index, path, len(path))
                names.append(PureWindowsPath(path.value).name)
            return ", ".join(names)
        return ""

    def copy(self, identifier):
        item = next((item for item in self.history.items if item.identifier == identifier), None)
        if not item:
            raise ValueError("Clipboard item is unavailable.")
        if not self.user.OpenClipboard(self.handle):
            raise RuntimeError("The clipboard is busy. Try again.")
        allocation = None
        try:
            allocation = self._allocate(item.data)
            if not self.user.EmptyClipboard() or not self.user.SetClipboardData(item.format, allocation):
                raise RuntimeError("Could not restore the clipboard item.")
            allocation = None  # Windows owns the memory after SetClipboardData.
            self.sequence = self.user.GetClipboardSequenceNumber()
        finally:
            if allocation:
                self.kernel.GlobalFree(allocation)
            self.user.CloseClipboard()

    def _allocate(self, data):
        allocation = self.kernel.GlobalAlloc(2, len(data))  # GMEM_MOVEABLE
        pointer = self.kernel.GlobalLock(allocation) if allocation else None
        if not pointer:
            if allocation:
                self.kernel.GlobalFree(allocation)
            raise RuntimeError("Could not allocate clipboard data.")
        try:
            ctypes.memmove(pointer, data, len(data))
        finally:
            self.kernel.GlobalUnlock(allocation)
        return allocation

    def _publish(self, handles):
        for format, allocation in list(handles.items()):
            if self.user.SetClipboardData(format, allocation):
                del handles[format]  # Ownership transferred to Windows.
        return not handles

    def _release(self, handles):
        for allocation in handles.values():
            self.kernel.GlobalFree(allocation)
        handles.clear()

    def begin_paste(self, text):
        if self.paste_restore is not None or "\x00" in text or not self.user.OpenClipboard(self.handle):
            return False
        saved, temporary = {}, {}
        try:
            total = 0
            format = 0
            while True:
                self.kernel.SetLastError(0)
                format = self.user.EnumClipboardFormats(format)
                if not format:
                    if self.kernel.GetLastError():
                        return False
                    break
                if format not in RESTORABLE_FORMATS:
                    return False
                data = self._read(self.user.GetClipboardData(format))
                total += len(data)
                if not data or total > MAX_PAYLOAD:
                    return False
                saved[format] = self._allocate(data)
            value = text.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "\r\n")
            temporary[CF_UNICODETEXT] = self._allocate((value + "\0").encode("utf-16-le"))
            if not self.excluded or not self.history_policy:
                return False
            temporary[self.excluded] = self._allocate(bytes(4))
            temporary[self.history_policy] = self._allocate(bytes(4))
            if not self.user.EmptyClipboard():
                return False
            if not self._publish(temporary):
                if self.user.EmptyClipboard():
                    self._publish(saved)
                return False
            self.sequence = self.user.GetClipboardSequenceNumber()
            self.paste_restore = (self.sequence, saved)
            saved = {}
            return True
        finally:
            self._release(saved)
            self._release(temporary)
            self.user.CloseClipboard()

    def finish_paste(self):
        if self.paste_restore is None:
            return True
        if not self.user.OpenClipboard(self.handle):
            return False
        sequence, saved = self.paste_restore
        self.paste_restore = None
        try:
            if self.user.GetClipboardSequenceNumber() == sequence and self.user.EmptyClipboard():
                self._publish(saved)
                self.sequence = self.user.GetClipboardSequenceNumber()
        finally:
            self._release(saved)
            self.user.CloseClipboard()
        return True
