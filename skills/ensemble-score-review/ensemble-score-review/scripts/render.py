"""将正拍、单音声部的实音 MIDI 音高与时值写成可编辑 MusicXML 总谱。"""

import argparse
import json
from fractions import Fraction
from pathlib import Path
from xml.etree import ElementTree as ET


def tag(parent, name, value):
    ET.SubElement(parent, name).text = str(value)


def render(d):
    beats, unit = d["拍号"]
    if beats <= 0 or unit not in (2, 4, 8, 16) or not d["声部"]:
        raise ValueError("需有效拍号和声部")
    root = ET.Element("score-partwise", version="4.0")
    tag(root, "movement-title", d["标题"])
    part_list = ET.SubElement(root, "part-list")
    # 记谱音高统一采用升号拼写，由编辑者按实际调性调整。
    spellings = [
        ("C", 0),
        ("C", 1),
        ("D", 0),
        ("D", 1),
        ("E", 0),
        ("F", 0),
        ("F", 1),
        ("G", 0),
        ("G", 1),
        ("A", 0),
        ("A", 1),
        ("B", 0),
    ]
    expected_measures = len(d["声部"][0]["小节"])
    if expected_measures < 1:
        raise ValueError("至少需要一个小节")
    transpositions = {"C": (0, 0), "Bb": (-1, -2), "F": (-4, -7)}
    for i, voice in enumerate(d["声部"], 1):
        if len(voice["小节"]) != expected_measures:
            raise ValueError("各声部小节数不一致")
        diatonic, chromatic = transpositions[voice["乐器调"]]
        part_id = f"P{i}"
        score_part = ET.SubElement(part_list, "score-part", id=part_id)
        tag(score_part, "part-name", voice["名称"])
        part = ET.SubElement(root, "part", id=part_id)
        for j, events in enumerate(voice["小节"], 1):
            measure = ET.SubElement(part, "measure", number=str(j))
            if j == 1:
                attrs = ET.SubElement(measure, "attributes")
                tag(attrs, "divisions", 16)
                time = ET.SubElement(attrs, "time")
                tag(time, "beats", beats)
                tag(time, "beat-type", unit)
                clef = ET.SubElement(attrs, "clef")
                tag(clef, "sign", "G")
                tag(clef, "line", 2)
                if chromatic:
                    trans = ET.SubElement(attrs, "transpose")
                    tag(trans, "diatonic", diatonic)
                    tag(trans, "chromatic", chromatic)
            duration = 0
            for midi, length in events:
                ticks = Fraction(length) * 64
                if ticks <= 0 or ticks.denominator != 1:
                    raise ValueError("时值应可用六十四分音符表示")
                duration += ticks
                note = ET.SubElement(measure, "note")
                if midi is None:
                    ET.SubElement(note, "rest")
                else:
                    if type(midi) is not int or not 0 <= midi <= 127:
                        raise ValueError("实音 MIDI 应为 0 至 127 的整数")
                    written = midi - chromatic
                    step, alter = spellings[written % 12]
                    octave = written // 12 - 1
                    if not 0 <= octave <= 9:
                        raise ValueError("记谱音超出可写范围")
                    pitch = ET.SubElement(note, "pitch")
                    tag(pitch, "step", step)
                    if alter:
                        tag(pitch, "alter", alter)
                    tag(pitch, "octave", octave)
                tag(note, "duration", ticks.numerator)
            if duration != Fraction(beats, unit) * 64:
                raise ValueError(f"{voice['名称']} 第 {j} 小节拍数不符")
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input")
    parser.add_argument("output")
    args = parser.parse_args()
    try:
        content = render(json.loads(Path(args.input).read_text(encoding="utf-8")))
        with Path(args.output).open("xb") as out:
            out.write(content)
    except (
        ValueError,
        TypeError,
        KeyError,
        OSError,
        ZeroDivisionError,
        IndexError,
    ) as error:
        parser.exit(2, f"未生成总谱，请检查声部与输出路径。{error}\n")
