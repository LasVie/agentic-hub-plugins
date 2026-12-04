"""重建公开 GPX，仅保留在指定隐私圆之外且可保守连接的轨迹点。"""

import argparse, math
from pathlib import Path
from xml.etree import ElementTree as ET
from common import main_guard, fresh_output, save_json

NS = "http://www.topografix.com/GPX/1/1"


def distance(a, b):
    lat, lon = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    v = (
        math.sin((lat2 - lat) / 2) ** 2
        + math.cos(lat) * math.cos(lat2) * math.sin((lon2 - lon) / 2) ** 2
    )
    return 12600000 * math.asin(
        min(1, math.sqrt(max(0, v)))
    )  # 保守使用约 6300 km 的球半径


def coords(x, y):
    lat, lon = float(x), float(y)
    if not -90 <= lat <= 90 or not -180 <= lon <= 180:
        raise ValueError("坐标须为有效经纬度")
    return lat, lon


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("gpx")
    p.add_argument("output")
    p.add_argument(
        "--zone",
        nargs=3,
        action="append",
        required=True,
        metavar=("LAT", "LON", "METRES"),
        help="隐私圆心及半径，可多次指定",
    )
    a = p.parse_args()
    zones = [(coords(x, y), float(r)) for x, y, r in a.zone]
    if any(not math.isfinite(r) or r <= 0 for _, r in zones):
        raise ValueError("半径须为正的有限米数")
    data = Path(a.gpx).read_bytes()
    if len(data) > 70_000_000 or b"<!DOCTYPE" in data.upper() or b"\0" in data:
        raise ValueError("请选择 70 MB 内、不含 DTD 的 UTF-8 GPX")
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        raise ValueError("GPX XML 无法解析")
    tag = root.tag.rsplit("}", 1)[-1]
    ns = root.tag[: -len(tag)]
    if tag != "gpx" or ns not in (
        "",
        "{http://www.topografix.com/GPX/1/0}",
        "{" + NS + "}",
    ):
        raise ValueError("不是受支持的 GPX 轨迹文件")
    result = ET.Element("gpx", version="1.1", creator="private-gpx-share", xmlns=NS)
    seen = kept = pieces = 0
    for trk in root.findall(ns + "trk"):
        newtrk = None
        for seg in trk.findall(ns + "trkseg"):
            prev = None
            newseg = None
            for pt in seg.findall(ns + "trkpt"):
                seen += 1
                point = coords(pt.attrib["lat"], pt.attrib["lon"])
                dist = [distance(point, c) for c, _ in zones]
                if any(d <= r for d, (_, r) in zip(dist, zones)):
                    prev = None
                    newseg = None
                    continue
                if prev is not None:
                    # 三角不等式给整段大圆弧到圆心的距离下界；下界不够保守时直接断段。
                    length = distance(prev[0], point)
                    if any(
                        (before + now - length) / 2 <= r
                        for before, now, (_, r) in zip(prev[1], dist, zones)
                    ):
                        newseg = None
                if newtrk is None:
                    newtrk = ET.SubElement(result, "trk")
                if newseg is None:
                    newseg = ET.SubElement(newtrk, "trkseg")
                    pieces += 1
                ET.SubElement(newseg, "trkpt", lat=str(point[0]), lon=str(point[1]))
                kept += 1
                prev = point, dist
    if not seen or not kept:
        raise ValueError("没有可分享的轨迹点；请核对轨迹与隐私范围")
    with fresh_output(a.output) as out:
        ET.ElementTree(result).write(
            out / "share.gpx", encoding="utf-8", xml_declaration=True
        )
        save_json(
            out / "summary.json",
            {
                "输入轨迹点": seen,
                "保留轨迹点": kept,
                "移除轨迹点": seen - kept,
                "输出分段": pieces,
            },
        )
    print(f"保留 {kept} 个轨迹点，输出 {pieces} 段")


if __name__ == "__main__":
    main_guard(main)
