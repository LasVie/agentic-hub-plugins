"""按 Google 相册导出旁车中记载的拍摄时间重建本地时间线。"""

import argparse, os, json, html
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote
from common import outside, fresh_output, main_guard, save_json

MEDIA = {
    ".jpg",
    ".jpeg",
    ".png",
    ".gif",
    ".webp",
    ".heic",
    ".avif",
    ".mp4",
    ".mov",
    ".m4v",
    ".mkv",
    ".dng",
    ".tiff",
    ".tif",
}


def date_of(obj):
    raw = (obj.get("photoTakenTime") or {}).get("timestamp")
    if isinstance(raw, bool) or not str(raw).lstrip("-").isdigit():
        raise ValueError("缺少整数拍摄时间")
    return datetime.fromtimestamp(int(raw), timezone.utc).isoformat()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root")
    p.add_argument("output")
    a = p.parse_args()
    root = Path(a.root).resolve(strict=True)
    outside(root, a.output)
    if not root.is_dir():
        raise ValueError("输入须为已解压的目录")
    photos = set()
    claims = defaultdict(list)
    issues = []

    def rel(f):
        return f.relative_to(root).as_posix()

    def scanerror(exc):
        raise exc

    for folder, dirs, files in os.walk(root, onerror=scanerror):
        base = Path(folder)
        dirs[:] = [n for n in sorted(dirs) if not (base / n).is_symlink()]
        media = {
            n
            for n in files
            if not (base / n).is_symlink() and Path(n).suffix.lower() in MEDIA
        }
        photos.update(rel(base / n) for n in media)
        for name in sorted(files):
            f = base / name
            if not name.lower().endswith(".json") or f.is_symlink():
                continue
            try:
                obj = json.loads(f.read_text(encoding="utf-8-sig"))
            except (ValueError, UnicodeError):
                issues.append([rel(f), "JSON 无法解析"])
                continue
            sliced = name[:-5].removesuffix(".supplemental-metadata")
            if not isinstance(obj, dict) or not (
                sliced in media
                or "photoTakenTime" in obj
                or "supplemental-metadata" in name
            ):
                continue
            title = obj.get("title")
            matches = {x for x in (sliced, title) if isinstance(x, str) and x in media}
            if len(matches) != 1:
                issues.append([rel(f), "没有唯一且同目录的媒体匹配"])
                continue
            candidate = rel(base / matches.pop())
            try:
                when = date_of(obj)
            except (ValueError, OverflowError, OSError, AttributeError):
                when = None
            claims[candidate].append((rel(f), when))
    if not photos:
        raise ValueError("没有找到支持的照片或视频")
    timeline = []
    for media in sorted(photos):
        options = claims[media]
        if len(options) != 1 or not options[0][1]:
            issues.append([media, "旁车缺失、冲突或缺少有效拍摄时间"])
            continue
        side, date = options[0]
        timeline.append({"媒体": media, "旁车": side, "拍摄时间UTC": date})
    timeline.sort(key=lambda r: (r["拍摄时间UTC"], r["媒体"]))
    with fresh_output(a.output) as out:
        save_json(out / "timeline.json", timeline)
        save_json(out / "unmatched.json", issues)
        rows = []
        for r in timeline:
            relative = os.path.relpath(
                root / r["媒体"], start=Path(a.output).absolute()
            )
            rows.append(
                "<li><time>"
                + r["拍摄时间UTC"]
                + '</time> · <a href="'
                + html.escape(quote(relative, safe="/"), quote=True)
                + '">'
                + html.escape(r["媒体"])
                + "</a></li>"
            )
        (out / "timeline.html").write_text(
            '<!doctype html><meta charset="utf-8"><title>相册时间线</title><h1>相册时间线 · UTC</h1><ol>'
            + "".join(rows)
            + "</ol>",
            encoding="utf-8",
        )
    print(f"时间线 {len(timeline)} 项，待复核记录 {len(issues)} 项")


if __name__ == "__main__":
    main_guard(main)
