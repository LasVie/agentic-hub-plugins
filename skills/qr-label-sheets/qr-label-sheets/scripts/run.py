"""将含名称和网址的 CSV 转为自包含可打印二维码标签。"""

import argparse
import csv
import html
import sys
from pathlib import Path
from urllib.parse import urlsplit

from common import fresh_output, main_guard, save_json

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "vendor"))
import qrcode
from qrcode.exceptions import DataOverflowError


def render(url):
    qr = qrcode.QRCode(
        error_correction=qrcode.constants.ERROR_CORRECT_M, border=4, box_size=1
    )
    qr.add_data(url.encode("utf-8"))
    try:
        qr.make(fit=True)
    except DataOverflowError:
        raise ValueError("网址超过二维码容量")
    matrix = qr.get_matrix()
    size = len(matrix)
    # 物理标签上每模块至少 0.4 mm；过长的网址提示换成短网址。
    if size * 0.4 > 38:
        raise ValueError("网址太长，38 毫米标签上的模块过小；请提供较短的目标网址")
    runs = []
    for y, row in enumerate(matrix):
        for x, on in enumerate(row):
            if on:
                runs.append(f"M{x} {y}h1v1h-1z")
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" shape-rendering="crispEdges"><rect width="{size}" height="{size}" fill="white"/><path d="{"".join(runs)}" fill="black"/></svg>',
        size,
    )


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("csv")
    ap.add_argument("output")
    a = ap.parse_args()
    cards = []
    records = []
    with (
        Path(a.csv).open(encoding="utf-8-sig", newline="") as stream,
        fresh_output(a.output) as out,
    ):
        sheet = csv.DictReader(stream)
        if sheet.fieldnames != ["名称", "网址"]:
            raise ValueError("CSV 表头应为 名称,网址")
        for n, row in enumerate(sheet, 1):
            if n > 1000:
                raise ValueError("单批最多 1000 张标签")
            if None in row:
                raise ValueError(f"第 {n} 行多余字段")
            label, url = (row.get(k) or "" for k in ("名称", "网址"))
            parsed = urlsplit(url)
            if (
                not label.strip()
                or parsed.scheme not in ("https", "http")
                or not parsed.hostname
                or parsed.username is not None
                or any(c.isspace() or ord(c) < 32 for c in url)
            ):
                raise ValueError(f"第 {n} 行需有名称和完整的 HTTP(S) 网址")
            svg, modules = render(url)
            filename = f"label-{n:04}.svg"
            (out / filename).write_text(svg, encoding="utf-8")
            cards.append(
                "<article>"
                + svg
                + "<strong>"
                + html.escape(label)
                + "</strong><small>"
                + html.escape(parsed.hostname)
                + "</small></article>"
            )
            records.append(
                {
                    "编号": n,
                    "名称": label,
                    "网址": url,
                    "文件": filename,
                    "模块数含留白": modules,
                }
            )
        if not cards:
            raise ValueError("没有可用标签")
        css = "@page{size:A4;margin:12mm}*{box-sizing:border-box}body{margin:0;font:14px sans-serif}main{display:grid;grid-template-columns:repeat(3,1fr)}article{min-height:55mm;padding:3mm;display:grid;justify-items:center;align-content:center;break-inside:avoid;outline:.1mm dotted #aaa}svg{width:38mm;height:38mm}strong,small{text-align:center;overflow-wrap:anywhere;max-width:52mm}"
        (out / "labels.html").write_text(
            '<!doctype html><html lang="zh"><meta charset="utf-8"><title>网址二维码标签</title><style>'
            + css
            + "</style><main>"
            + "".join(cards)
            + "</main></html>",
            encoding="utf-8",
        )
        save_json(out / "index.json", records)
    print(f"已生成 {len(records)} 张可打印标签")


if __name__ == "__main__":
    main_guard(main)
