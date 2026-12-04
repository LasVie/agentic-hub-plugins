"""为二次函数制作带割线、切线和实时斜率标签的独立 SVG 动画。"""

import argparse
import json
import math
from pathlib import Path
from xml.etree import ElementTree as ET


def render(d):
    a, b, c = d["二次项"], d["一次项"], d["常数项"]
    x0 = d["切点横坐标"]
    steps = d["步长序列"]
    sec = d["每帧秒"]
    if (
        not steps
        or len(steps) > 24
        or not 0 < sec <= 60
        or a == 0
        or not all(math.isfinite(v) for v in [a, b, c, x0, sec, *steps])
    ):
        raise ValueError("请给出非零二次项、1 至 24 个有限步长及有效帧时长")

    def f(x):
        return a * x * x + b * x + c

    radius = max(1.0, 1.5 * max(abs(h) for h in steps))
    left, right = x0 - radius, x0 + radius
    grid = [left + (right - left) * i / 100 for i in range(101)]
    derivative = 2 * a * x0 + b
    slopes = [derivative + a * h for h in steps] + [derivative]
    values = [f(x) for x in grid] + [
        f(x0) + s * (x - x0) for s in slopes for x in (left, right)
    ]
    low, high = min(values), max(values)

    def coord(x, y):
        return (
            45 + 580 * (x - left) / (right - left),
            310 - 235 * (y - low) / (high - low),
        )

    root = ET.Element(
        "svg",
        xmlns="http://www.w3.org/2000/svg",
        viewBox="0 0 680 375",
        width="680",
        height="375",
        role="img",
    )
    ET.SubElement(root, "title").text = "二次函数的割线与切线"
    ET.SubElement(root, "rect", width="680", height="375", fill="#faf9f1")

    def text(parent, y, value):
        ET.SubElement(
            parent,
            "text",
            x="28",
            y=str(y),
            fill="#142e3a",
            attrib={"font-size": "18", "font-family": "sans-serif"},
        ).text = value

    text(root, 32, f"割线趋近切线 · 切点 x = {x0:g}")
    points = " ".join("%.3f,%.3f" % coord(x, f(x)) for x in grid)
    ET.SubElement(
        root,
        "polyline",
        points=points,
        fill="none",
        stroke="#17605c",
        attrib={"stroke-width": "4"},
    )
    px, py = coord(x0, f(x0))
    ET.SubElement(root, "circle", cx=str(px), cy=str(py), r="5", fill="#152935")
    for i, slope in enumerate(slopes):
        g = ET.SubElement(root, "g", visibility="hidden")
        last = i == len(steps)
        ET.SubElement(
            g,
            "set",
            attributeName="visibility",
            to="visible",
            begin=f"{i * sec:g}s",
            dur="indefinite" if last else f"{sec:g}s",
        )
        x1, y1 = coord(left, f(x0) + slope * (left - x0))
        x2, y2 = coord(right, f(x0) + slope * (right - x0))
        ET.SubElement(
            g,
            "line",
            x1=str(x1),
            y1=str(y1),
            x2=str(x2),
            y2=str(y2),
            stroke="#be5e3f",
            attrib={"stroke-width": "3"},
        )
        if not last and steps[i] != 0:
            px, py = coord(x0 + steps[i], f(x0 + steps[i]))
            ET.SubElement(g, "circle", cx=str(px), cy=str(py), r="5", fill="#be5e3f")
            caption = f"h = {steps[i]:g}，割线斜率 = {slope:g}"
        else:
            caption = f"极限切线斜率 = {derivative:g}；h = 0 时差商未定义"
        text(g, 350, caption)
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
    except (ValueError, TypeError, KeyError, OSError, OverflowError) as error:
        parser.exit(2, f"未生成动画，请检查数据与输出路径。{error}\n")
