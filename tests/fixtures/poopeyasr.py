import sys
import threading
import time
from pathlib import Path

class Caption:
    def feed(self, samples):
        assert 0 < len(samples) <= 16000
        return {"text": "คำบรรยายสด Live captions"}

    def finish(self):
        return {"text": "คำบรรยายสด Live captions"}


class Model:
    def stream(self, boost=None):
        return Caption()

    def transcribe(self, audio, boost=None):
        if boost == ["delay"]:
            time.sleep(15)
        return {"text": "สวัสดีครับ Hello", "words": [
            {"start": 0.0, "end": 0.3, "text": "สวัสดี"},
            {"start": 0.3, "end": 0.6, "text": "ครับ"},
            {"start": 0.6, "end": 0.9, "text": "Hello"}
        ]}

def load(model=None, *, weights):
    if threading.current_thread() is threading.main_thread():
        assert sys.flags.utf8_mode, "Start the worker with UTF-8 even if PYTHONUTF8=0"
    if model is not None:
        assert Path(model).name == "paxa"
    assert weights == "int8"
    return Model()
