"""比较同一目录树两次扫描的文件逻辑字节数，解释净增长。"""

import argparse, os, stat, json
from pathlib import Path, PurePosixPath
from collections import Counter
from common import fresh_output, outside, main_guard, save_json


def scan(src):
    if not src.is_dir():
        raise ValueError("请选择目录")
    files = {}
    ignored = 0

    def fail(e):
        raise e

    for root, dirs, names in os.walk(src, onerror=fail, followlinks=False):
        base = Path(root)
        links = [d for d in dirs if (base / d).is_symlink()]
        ignored += len(links)
        dirs[:] = sorted(set(dirs) - set(links))
        for name in sorted(names):
            file = base / name
            s = file.lstat()
            if not stat.S_ISREG(s.st_mode):
                ignored += 1
                continue
            files[file.relative_to(src).as_posix()] = s.st_size
    return {
        "版本": 1,
        "根目录": str(src),
        "计数口径": "按路径计逻辑字节，忽略符号链接和特殊文件",
        "略过条目": ignored,
        "文件": files,
    }


def load(p):
    obj = json.loads(Path(p).read_text(encoding="utf-8"))
    if obj.get("版本") != 1 or not isinstance(obj.get("文件"), dict):
        raise ValueError("无法识别此快照")
    for k, v in obj["文件"].items():
        if (
            type(v) != int
            or v < 0
            or not k
            or PurePosixPath(k).is_absolute()
            or ".." in PurePosixPath(k).parts
        ):
            raise ValueError("快照含无效文件条目")
    return obj


def main():
    p = argparse.ArgumentParser(description=__doc__)
    cmd = p.add_subparsers(dest="cmd", required=True)
    s = cmd.add_parser("scan")
    s.add_argument("root")
    s.add_argument("output")
    d = cmd.add_parser("diff")
    d.add_argument("old")
    d.add_argument("new")
    d.add_argument("output")
    a = p.parse_args()
    if a.cmd == "scan":
        root = Path(a.root).resolve(strict=True)
        outside(root, a.output)
        snapshot = scan(root)
        with fresh_output(a.output) as out:
            save_json(out / "snapshot.json", snapshot)
        print(f"已记录 {len(snapshot['文件'])} 个普通文件")
        return
    old, new = load(a.old), load(a.new)
    if old["根目录"] != new["根目录"] or old["计数口径"] != new["计数口径"]:
        raise ValueError("两份快照的根目录或计数口径不同")
    before, after = old["文件"], new["文件"]
    rows = []
    directories = Counter()
    for path in sorted(before.keys() | after.keys()):
        delta = after.get(path, 0) - before.get(path, 0)
        if not delta and path in before and path in after:
            continue
        state = (
            "新增"
            if path not in before
            else "移除"
            if path not in after
            else "大小变化"
        )
        rows.append(
            {
                "路径": path,
                "变化": state,
                "原字节": before.get(path),
                "现字节": after.get(path),
                "净增字节": delta,
            }
        )
        for parent in PurePosixPath(path).parents:
            directories[str(parent)] += delta
    rows.sort(key=lambda r: -abs(r["净增字节"]))
    with fresh_output(a.output) as out:
        save_json(
            out / "growth.json",
            {
                "净增字节": sum(after.values()) - sum(before.values()),
                "按目录累计（父子不可相加）": dict(directories.most_common()),
                "按文件变化": rows,
            },
        )
    print(f"找到 {len(rows)} 项变化")


if __name__ == "__main__":
    main_guard(main)
