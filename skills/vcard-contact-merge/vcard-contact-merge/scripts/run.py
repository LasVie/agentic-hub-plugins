"""保守合并 UTF-8 的 vCard 3.0/4.0，输出可导入的 VCF 及逐卡报告。"""

import argparse, re
from collections import defaultdict
from pathlib import Path
from common import main_guard, fresh_output, save_json


def parts(line):
    quoted = False
    for ix, c in enumerate(line):
        if c == '"':
            quoted = not quoted
        if c == ":" and not quoted:
            break
    else:
        raise ValueError("名片属性缺少冒号")
    head = line[:ix].split(";")[0]
    return head.split(".")[-1].upper(), line[ix + 1 :]


def read(path):
    lines = []
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        if line.startswith((" ", "\t")):
            if not lines:
                raise ValueError("孤立的续行")
            lines[-1] += line[1:]
        elif line:
            lines.append(line)
    current = None
    for line in lines:
        if line.upper() == "BEGIN:VCARD":
            if current is not None:
                raise ValueError("名片嵌套")
            current = []
        elif line.upper() == "END:VCARD":
            if current is None:
                raise ValueError("起止标志不匹配")
            fields = defaultdict(list)
            for prop in current:
                key, val = parts(prop)
                fields[key].append(val)
            if fields["VERSION"] not in (["3.0"], ["4.0"]) or len(fields["FN"]) != 1 or not fields["FN"][0].strip():
                raise ValueError("只支持带单一非空姓名 FN 的 vCard 3.0 或 4.0")
            yield current, fields
            current = None
        elif current is not None:
            current.append(line)
        else:
            raise ValueError("名片边界之外有内容")
    if current is not None:
        raise ValueError("名片未结束")


def identifiers(fields):
    for uid in fields["UID"]:
        if uid.strip():
            yield ("UID", uid.strip())
    name = fields["FN"][0].strip().casefold()
    for email in fields["EMAIL"]:
        local, at, domain = email.strip().rpartition("@")
        if at and local and domain:
            yield ("邮箱和姓名", name, local, domain.casefold())
    for phone in fields["TEL"]:
        number = re.sub(r"[\s().-]", "", re.sub("^tel:", "", phone, flags=re.I))
        if re.fullmatch(r"\+[1-9]\d{6,14}", number):
            yield ("国际号码和姓名", name, number)


def fold(line):
    out = []
    buf = ""
    size = 0
    for char in line:
        width = len(char.encode("utf-8"))
        if size + width > 75:
            out.append(buf)
            buf = " "
            size = 1
        buf += char
        size += width
    return "\r\n".join(out + [buf])


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("output")
    p.add_argument("vcf", nargs="+")
    a = p.parse_args()
    cards = []
    index = defaultdict(list)
    refs = []
    for src in a.vcf:
        for n, card in enumerate(read(Path(src)), 1):
            idx = len(cards)
            cards.append(card)
            refs.append(f"{Path(src).name}#{n}")
            for key in set(identifiers(card[1])):
                index[key].append(idx)
    if not cards:
        raise ValueError("找不到名片")
    parents = list(range(len(cards)))

    def root(k):
        while k != parents[k]:
            parents[k] = parents[parents[k]]
            k = parents[k]
        return k

    for match in index.values():
        for k in match[1:]:
            parents[root(k)] = root(match[0])
    groups = defaultdict(list)
    for k in range(len(cards)):
        groups[root(k)].append(k)
    output = []
    report = []
    multi = {
        "TEL",
        "EMAIL",
        "ADR",
        "URL",
        "IMPP",
        "NOTE",
        "CATEGORIES",
        "RELATED",
        "NICKNAME",
        "PHOTO",
        "X-ABLABEL",
        "X-ABADR",
    }
    for group in groups.values():
        conflicts = []
        keys = {key for i in group for key in cards[i][1]} - multi
        for key in sorted(keys):
            values = {v for i in group for v in cards[i][1][key]}
            if len(values) > 1:
                conflicts.append(key)
        if len(group) == 1 or conflicts:
            output.extend(cards[i][0] for i in group)
            if conflicts:
                report.append(
                    {"保留分卡": [refs[i] for i in group], "冲突字段": conflicts}
                )
            continue
        combined = []
        seen = set()
        single_fields = set()
        for i in group:
            for line in cards[i][0]:
                key, _ = parts(line)
                if key not in multi and key in single_fields:
                    continue
                single_fields.add(key)
                head = line.split(";", 1)[0].split(":", 1)[0]
                if "." in head:
                    line = "g" + str(i + 1) + "-" + line
                if line not in seen:
                    seen.add(line)
                    combined.append(line)
        output.append(combined)
        report.append({"合并来源": [refs[i] for i in group]})
    with fresh_output(a.output) as out:
        raw = "".join(
            "BEGIN:VCARD\r\n" + "\r\n".join(fold(l) for l in card) + "\r\nEND:VCARD\r\n"
            for card in output
        )
        (out / "contacts.vcf").write_bytes(raw.encode("utf-8"))
        save_json(
            out / "merge-report.json",
            {"输入卡数": len(cards), "输出卡数": len(output), "明细": report},
        )
    print(f"{len(cards)} 张名片整理为 {len(output)} 张")


if __name__ == "__main__":
    main_guard(main)
