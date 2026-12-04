"""直接读取 TTF/OTF 的 Unicode cmap，对给定文字及候选回退字体逐字符检查。"""

import argparse, collections, struct, unicodedata, bisect
from pathlib import Path
from common import main_guard, fresh_output, save_json


def table(data):
    if len(data) < 12 or data[:4] not in (b"\0\1\0\0", b"OTTO", b"true"):
        raise ValueError(
            "请选择独立 TTF/OTF；集合、Web 字体和压缩字体须先导出单字体文件"
        )

    def u16(b, k):
        return int.from_bytes(b[k : k + 2], "big")

    for i in range(u16(data, 4)):
        off = 12 + i * 16
        if off + 16 > len(data):
            raise ValueError("字体目录截断")
        tag, _, start, size = struct.unpack_from(">4sLLL", data, off)
        if tag == b"cmap":
            if size < 4 or start + size > len(data):
                raise ValueError("cmap 长度无效")
            return data[start : start + size]
    raise ValueError("字体没有 cmap")


def loader(path):
    raw = table(path.read_bytes())
    u16 = lambda b, o: struct.unpack_from(">H", b, o)[0]
    if len(raw) < 4:
        raise ValueError("cmap 截断")
    rules = []
    for i in range(u16(raw, 2)):
        pid, eid, start = struct.unpack_from(">HHL", raw, 4 + 8 * i)
        if pid != 0 and (pid, eid) not in ((3, 1), (3, 10)):
            continue
        fmt = u16(raw, start)
        if fmt == 12:
            length = struct.unpack_from(">L", raw, start + 4)[0]
            b = raw[start : start + length]
            count = struct.unpack_from(">L", b, 12)[0]
            if len(b) != length or count > (length - 16) // 12:
                raise ValueError("格式 12 范围无效")
            groups = list(struct.iter_unpack(">LLL", b[16 : 16 + 12 * count]))
            if any(
                v[0] > v[1] or (i and groups[i - 1][1] >= v[0])
                for i, v in enumerate(groups)
            ):
                raise ValueError("格式 12 编码范围重叠或乱序")
            first = [v[0] for v in groups]

            def check(cp, first=first, groups=groups):
                idx = bisect.bisect_right(first, cp) - 1
                return (
                    idx >= 0
                    and cp <= groups[idx][1]
                    and groups[idx][2] + cp - groups[idx][0] != 0
                )

            rules.append((12, check))
        elif fmt == 4:
            length = u16(raw, start + 2)
            b = raw[start : start + length]
            n = u16(b, 6) // 2
            if n < 1 or len(b) != length or 16 + 8 * n > len(b):
                raise ValueError("格式 4 长度无效")
            ends = [u16(b, 14 + 2 * j) for j in range(n)]
            if ends != sorted(ends):
                raise ValueError("格式 4 编码区间乱序")

            def check(cp, b=b, n=n, ends=ends):
                if cp > 65535:
                    return False
                ix = bisect.bisect_left(ends, cp)
                if ix == n:
                    return False
                begin = u16(b, 16 + 2 * n + 2 * ix)
                if cp < begin:
                    return False
                delta = u16(b, 16 + 4 * n + 2 * ix)
                at = 16 + 6 * n + ix * 2
                offset = u16(b, at)
                if not offset:
                    return ((cp + delta) & 65535) != 0
                pos = at + offset + 2 * (cp - begin)
                if pos + 2 > len(b):
                    raise ValueError("字形表偏移无效")
                glyph = u16(b, pos)
                return glyph != 0 and ((glyph + delta) & 65535) != 0

            rules.append((4, check))
    if not rules:
        raise ValueError("字体没有支持的 Unicode cmap 格式 4 或 12")
    return [fn for _, fn in sorted(rules, key=lambda v: -v[0])]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("text")
    p.add_argument("output")
    p.add_argument("fonts", nargs="+")
    a = p.parse_args()
    try:
        fonts = [(Path(f).name, loader(Path(f))) for f in a.fonts]
        counts = collections.Counter(Path(a.text).read_text(encoding="utf-8-sig"))
        missing = []
        fallback = []
        special = []
        covered = 0
        for ch, n in sorted(counts.items()):
            cp = ord(ch)
            record = {"字符": ch, "码点": f"U+{cp:04X}", "出现次数": n}
            if (
                unicodedata.category(ch) in ("Cc", "Cf")
                or 0xFE00 <= cp <= 0xFE0F
                or 0xE0100 <= cp <= 0xE01EF
            ):
                special.append(record)
                continue
            for k, (name, maps) in enumerate(fonts):
                if any(check(cp) for check in maps):
                    if k:
                        fallback.append({**record, "回退字体": name})
                    else:
                        covered += 1
                    break
            else:
                missing.append(record)
    except struct.error:
        raise ValueError("字体编码表不完整")
    with fresh_output(a.output) as out:
        save_json(
            out / "coverage.json",
            {
                "主字体": fonts[0][0],
                "主字体覆盖字符种数": covered,
                "回退": fallback,
                "缺字": missing,
                "控制及序列字符需渲染确认": special,
            },
        )
    print(f"主字体覆盖 {covered} 种，回退 {len(fallback)} 种，缺字 {len(missing)} 种")


if __name__ == "__main__":
    main_guard(main)
