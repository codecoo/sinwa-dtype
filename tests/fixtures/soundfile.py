import wave


class Samples:
    @property
    def T(self):
        return self

    def copy(self):
        return self


def read(source, *, dtype, always_2d):
    assert dtype == "float32" and always_2d
    with wave.open(source, "rb") as audio:
        assert audio.getnchannels() == 1
        return Samples(), audio.getframerate()
