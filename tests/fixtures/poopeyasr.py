import time

class Model:
    def transcribe(self, audio, boost=None):
        if boost == ["delay"]:
            time.sleep(15)
        return {"text": "สวัสดีครับ Hello", "words": [
            {"start": 0.0, "end": 0.3, "text": "สวัสดี"},
            {"start": 0.3, "end": 0.6, "text": "ครับ"},
            {"start": 0.6, "end": 0.9, "text": "Hello"}
        ]}

def load(weights):
    assert weights == "int8"
    return Model()
