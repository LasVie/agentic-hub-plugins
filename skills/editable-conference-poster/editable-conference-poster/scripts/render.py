"""从中文摘要和一项定量比较生成可编辑的 A1 竖版 SVG。"""

import argparse
import json
import math
from pathlib import Path
from xml.etree import ElementTree as ET
import unicodedata


def wrap(text, limit):
    lines, line, width = [], "", 0
    for character in text:
        step = 2 if unicodedata.east_asian_width(character) in "FWA" else 1
        if width + step > limit and line:
            lines.append(line)
            line, width = "", 0
        line += character
        width += step
    if line:
        lines.append(line)
    return lines


def render(data):
    root = ET.Element(
        "svg",
        xmlns="http://www.w3.org/2000/svg",
        width="594mm",
        height="841mm",
        viewBox="0 0 594 841",
        role="img",
    )
    ET.SubElement(root, "title").text = data["标题"]
    ET.SubElement(root, "rect", width="594", height="841", fill="#f7f6ed")

    def label(x, y, size, content, color="#152e2b"):
        node = ET.SubElement(
            root,
            "text",
            x=str(x),
            y=str(y),
            fill=color,
            attrib={"font-size": str(size), "font-family": "sans-serif"},
        )
        node.text = content

    def paragraph(text, y, size, capacity, lines_max):
        lines = wrap(text, capacity)
        if not lines or len(lines) > lines_max:
            raise ValueError("文字为空或超出版面，请缩短对应段落")
        for line in lines:
            label(28, y, size, line)
            y += size * 1.55

    paragraph(data["标题"], 62, 21, 48, 2)
    paragraph(data["作者署名"], 125, 8, 120, 1)
    for title, y, key in [
        ("研究问题", 180, "问题"),
        ("方法", 300, "方法"),
        ("结论与局限", 635, "结论"),
    ]:
        label(28, y, 13, title, "#876031")
        paragraph(data[key], y + 25, 10, 95, 4)
    label(28, 433, 13, "主要结果", "#876031")
    if len(data["组别及百分数"]) != 2:
        raise ValueError("需要两组百分数")
    for idx, (name, value) in enumerate(data["组别及百分数"]):
        if not math.isfinite(value) or not 0 <= value <= 100:
            raise ValueError("数值须为 0 至 100 的百分数")
        y = 470 + idx * 60
        paragraph(name, y, 8, 100, 1)
        ET.SubElement(
            root, "rect", x="28", y=str(y + 7), width="420", height="12", fill="#d7e0db"
        )
        ET.SubElement(
            root,
            "rect",
            x="28",
            y=str(y + 7),
            width=str(4.2 * value),
            height="12",
            fill=["#146a62", "#b65b3c"][idx],
        )
        label(460, y + 18, 10, f"{value:g}%")
    paragraph(data["结果出处"], 788, 8, 118, 2)
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help="用于排版的 JSON")
    parser.add_argument("output", help="新的 SVG 文件路径")
    args = parser.parse_args()
    try:
        content = render(json.loads(Path(args.input).read_text(encoding="utf-8")))
        with Path(args.output).open("xb") as out:
            out.write(content)
    except (ValueError, TypeError, KeyError, OSError) as error:
        parser.exit(2, f"未生成海报，请检查输入与输出路径。{error}\n")
