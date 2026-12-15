"""Convert word timestamps into editable transcript rows and exports."""

import wave


def recording_seconds(source):
    try:
        with wave.open(str(source), "rb") as audio:
            return audio.getnframes() / audio.getframerate()
    except (OSError, EOFError, wave.Error):
        return None


def little_recognized_speech(text, seconds):
    return seconds is not None and seconds >= 30 and sum(char.isalnum() for char in text) <= 4


def token_separator(left, right):
    previous, following = left[-1:], right[:1]
    if not previous or not following:
        return ""
    same_thai = all("\u0e00" <= char <= "\u0e7f" for char in (previous, following))
    closing = "，。！？；：、）》】」』…％"
    if following in closing or previous in "（《【「『":
        return ""
    left_han, right_han = (
        "\u3400" <= char <= "\u4dbf" or "\u4e00" <= char <= "\u9fff"
        or "\U00020000" <= char <= "\U000323af"
        for char in (previous, following)
    )
    return "" if same_thai or right_han and (left_han or previous in closing) else " "


def make_rows(words, turns):
    rows = []
    index = 0
    turns = sorted(turns)
    for word in words:
        start, end = word["start"], word["end"]
        while index < len(turns) and turns[index][1] <= start:
            index += 1
        speaker = "ไม่ระบุ"
        if end == start:
            if index < len(turns) and turns[index][0] <= start < turns[index][1]:
                speaker = turns[index][2]
        else:
            overlaps = {}
            candidate = index
            while candidate < len(turns) and turns[candidate][0] < end:
                left, right, name = turns[candidate]
                overlap = min(end, right) - max(start, left)
                if overlap > 0:
                    overlaps[name] = overlaps.get(name, 0) + overlap
                candidate += 1
            if overlaps:
                speaker = max(overlaps, key=overlaps.get)
        if (not rows or rows[-1]["speaker"] != speaker
                or start - rows[-1]["end"] > 1
                or end - rows[-1]["start"] > 8):
            rows.append({"start": start, "end": end, "speaker": speaker, "text": word["text"]})
        else:
            row = rows[-1]
            row["text"] += token_separator(row["text"], word["text"]) + word["text"]
            row["end"] = max(row["end"], end)
    return rows
