"""将单个文件拆成定长分卷，逐卷验证后重组。"""

import argparse, hashlib, json, re
from pathlib import Path
from common import fresh_output, main_guard, save_json

BLOCK = 1024 * 1024


def split(source, volume, output):
    if not 1 <= volume <= 32 * 1024**3 or not source.is_file():
        raise ValueError("分卷大小需在 1 字节至 32 GiB 之间，输入应为普通文件")
    if (source.stat().st_size + volume - 1) // volume > 100000:
        raise ValueError("请增大分卷大小，将卷数限制在十万以内")
    full = hashlib.sha256()
    total = 0
    parts = []
    with source.open("rb") as inp, fresh_output(output) as out:
        data = inp.read(min(BLOCK, volume))
        while data or not parts:
            if len(parts) >= 100000:
                raise ValueError("卷数超过十万")
            name = f"part-{len(parts) + 1:06}.bin"
            digest = hashlib.sha256()
            size = 0
            with (out / name).open("xb") as part:
                while data:
                    part.write(data)
                    digest.update(data)
                    full.update(data)
                    size += len(data)
                    if size == volume:
                        break
                    data = inp.read(min(BLOCK, volume - size))
            total += size
            parts.append({"name": name, "size": size, "sha256": digest.hexdigest()})
            data = inp.read(min(BLOCK, volume))
        save_json(
            out / "manifest.json",
            {
                "format": "verified-file-volumes/1",
                "original": source.name,
                "size": total,
                "sha256": full.hexdigest(),
                "part_bytes": volume,
                "parts": parts,
            },
        )
    print(f"已输出 {len(parts)} 卷，共 {total} 字节")


def process(folder, output=None):
    meta = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    parts = meta["parts"]
    if (
        meta.get("format") != "verified-file-volumes/1"
        or not isinstance(parts, list)
        or not 1 <= len(parts) <= 100000
    ):
        raise ValueError("清单格式或卷数无效")
    full = hashlib.sha256()
    total = 0
    bad = []

    def stream(target):
        nonlocal total
        for idx, row in enumerate(parts, 1):
            name = f"part-{idx:06}.bin"
            if (
                row["name"] != name
                or type(row["size"]) != int
                or row["size"] < 0
                or not re.fullmatch("[0-9a-f]{64}", row["sha256"])
            ):
                raise ValueError("分卷清单的编号、大小或摘要无效")
            path = folder / name
            digest = hashlib.sha256()
            size = 0
            if path.is_symlink() or not path.is_file():
                bad.append(name + " 缺失或为链接")
                continue
            with path.open("rb") as f:
                while block := f.read(BLOCK):
                    total += len(block)
                    size += len(block)
                    digest.update(block)
                    full.update(block)
                    if target:
                        target.write(block)
            if size != row["size"] or digest.hexdigest() != row["sha256"]:
                bad.append(name + " 大小或摘要不符")
        if bad:
            raise ValueError("需重新传输：" + ", ".join(bad))
        if full.hexdigest() != meta["sha256"] or total != meta["size"]:
            raise ValueError("整文件大小或摘要不符")

    if output is None:
        stream(None)
    else:
        filename = meta["original"]
        if (
            not isinstance(filename, str)
            or filename in (".", "..", "")
            or re.search(r'[\\/:*?"<>|\x00-\x1f]', filename)
        ):
            raise ValueError("清单中的原文件名无效")
        with fresh_output(output) as out:
            with (out / filename).open("xb") as f:
                stream(f)
    print(f"{len(parts)} 卷及整文件 SHA-256 验证通过")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    m = p.add_subparsers(dest="mode", required=True)
    s = m.add_parser("split")
    s.add_argument("file", type=Path)
    s.add_argument("output")
    s.add_argument("--bytes", type=int, default=25 * 1024 * 1024)
    s = m.add_parser("verify")
    s.add_argument("volumes", type=Path)
    s = m.add_parser("join")
    s.add_argument("volumes", type=Path)
    s.add_argument("output")
    a = p.parse_args()
    if a.mode == "split":
        split(a.file, a.bytes, a.output)
    else:
        process(a.volumes, getattr(a, "output", None))


if __name__ == "__main__":
    main_guard(main)
