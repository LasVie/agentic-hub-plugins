"""宴席座位编排与复核引擎。"""
from __future__ import annotations

import argparse
from collections import Counter
import csv
import ctypes
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import re
import stat
from string import ascii_letters
import sys
from tempfile import TemporaryDirectory
from uuid import uuid4

VERSION = "1.0.2"
REQUIRED_FILES = ("guests.csv", "tables.csv", "seating_rules.json")
CHART_FILE = "seating_chart.csv"
SCHEMAS = {
    "guests.csv": ["guest_id", "name", "party", "group", "rsvp", "meal", "accessible_seat", "head_table", "guardian_id"],
    "tables.csv": ["table_id", "capacity", "kind", "accessible"],
    CHART_FILE: ["guest_id", "table_id"],
}
ROW_LIMITS = {"guests.csv": 500, "tables.csv": 60, CHART_FILE: 500}
RULE_KEYS = {"event_name", "meal_options", "keep_together", "keep_apart", "max_empty_seats"}
RSVP_VALUES = ("出席", "不出席", "待定")
YES_NO = ("是", "否")
TABLE_KINDS = ("主桌", "普通")
ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{1,32}")
LOCAL_DRIVE_TYPES = {2, 3, 5, 6}
SEARCH_BUDGET = 20000
PACKAGE_ROOT = Path(__file__).resolve().parents[1]
REJECTION_RECORD = "preflight_rejected.json"
PREFLIGHT_PROTOCOL = "event-seating-preflight-v1"
DELIVERY_FILES = ("座位表.csv", "每桌餐食统计.csv", "座位卡清单.csv", "核验报告.md", "审计记录.json")


class SeatingError(Exception):
    def __init__(self, code: str, message: str, *, status: str = "rejected", file: str = "", line: int = 0):
        super().__init__(message)
        self.code = code
        self.status = status
        self.file = file
        self.line = line


# ---------- 基础工具 ----------

def digest(source) -> str:
    payload = source if isinstance(source, bytes) else source.read_bytes()
    return sha256(payload).hexdigest()


def json_bytes(value) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")


def json_digest(value) -> str:
    return sha256(json_bytes(value)).hexdigest()


def local_windows_drive(path: Path) -> bool:
    drive = path.drive
    if len(drive) != 2 or drive[0] not in ascii_letters or drive[1] != ":":
        return False
    drive_type = ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(path.anchor))  # pyright: ignore[reportAttributeAccessIssue]
    return drive_type in LOCAL_DRIVE_TYPES


def validated_directories(input_dir: Path, output_dir: Path) -> tuple[Path, Path]:
    if os.name != "nt":
        raise SeatingError("unsupported_platform", "本版本只在可验证本地磁盘类型的 Windows 主机上运行", status="unavailable")
    paths = (input_dir, output_dir)
    if any(not path.is_absolute() or ".." in path.parts or str(path).startswith(("//", "\\\\")) for path in paths):
        raise SeatingError("invalid_arguments", "只接受两个本地目录绝对路径", status="unavailable")
    if not all(local_windows_drive(path) for path in paths):
        raise SeatingError("nonlocal_directory", "请使用本地磁盘目录，不使用网络共享或映射网络驱动器", status="unavailable")
    resolved = tuple(path.resolve(strict=True) for path in paths)
    if not all(local_windows_drive(path) for path in resolved):
        raise SeatingError("nonlocal_directory", "解析后的目录不在本地磁盘", status="unavailable")
    source, destination = resolved
    if source == destination or source in destination.parents or destination in source.parents:
        raise SeatingError("overlapping_directories", "输入目录和输出目录必须彼此独立", status="unavailable")
    return source, destination


def read_file_once(path: Path, name: str) -> bytes:
    try:
        before = path.lstat()
        if stat.S_ISLNK(before.st_mode) or not stat.S_ISREG(before.st_mode):
            raise SeatingError("missing_input", f"缺少普通输入文件 {name}", file=name)
        with path.open("rb") as stream:
            opened = os.fstat(stream.fileno())
            if (before.st_dev, before.st_ino) != (opened.st_dev, opened.st_ino):
                raise SeatingError("input_changed", f"读取时输入文件已变化：{name}", file=name)
            payload = stream.read(2_000_001)
            after = os.fstat(stream.fileno())
    except FileNotFoundError:
        raise SeatingError("missing_input", f"缺少普通输入文件 {name}", file=name)
    if len(payload) > 2_000_000:
        raise SeatingError("input_too_large", f"{name} 超过 2 MB", file=name)
    before_state = (opened.st_dev, opened.st_ino, opened.st_size, opened.st_mtime_ns)
    after_state = (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns)
    if before_state != after_state or len(payload) != after.st_size:
        raise SeatingError("input_changed", f"读取时输入文件已变化：{name}", file=name)
    return payload


def snapshot_inputs(root: Path) -> dict[str, bytes]:
    if root.is_symlink() or not root.is_dir():
        raise SeatingError("invalid_input_dir", "输入目录不存在或不是普通目录", status="unavailable")
    snapshots = {name: read_file_once(root / name, name) for name in REQUIRED_FILES}
    chart = root / CHART_FILE
    if chart.exists() or chart.is_symlink():
        snapshots[CHART_FILE] = read_file_once(chart, CHART_FILE)
    return snapshots


def unique_object(name):
    def hook(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise SeatingError("duplicate_json_key", f"{name} 含重复 JSON 键", file=name)
            result[key] = value
        return result
    return hook


def read_csv_snapshot(payload: bytes, name: str, optional: frozenset = frozenset()) -> list[dict[str, str]]:
    try:
        text = payload.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise SeatingError("invalid_encoding", f"{name} 必须是 UTF-8 CSV", file=name)
    rows = []
    with io.StringIO(text, newline="") as stream:
        reader = csv.DictReader(stream)
        try:
            if reader.fieldnames != SCHEMAS[name]:
                raise SeatingError("invalid_header", f"{name} 表头必须与说明完全一致", file=name, line=1)
            for line, row in enumerate(reader, 2):
                if line > ROW_LIMITS[name] + 1:
                    raise SeatingError("row_limit", f"{name} 最多 {ROW_LIMITS[name]} 行数据", file=name, line=line)
                if None in row or any(value is None for value in row.values()):
                    raise SeatingError("invalid_row", f"{name} 第 {line} 行列数与表头不一致", file=name, line=line)
                if any(value.strip() == "" and key not in optional for key, value in row.items()):
                    raise SeatingError("blank_field", f"{name} 第 {line} 行存在空字段", file=name, line=line)
                if any(any(ord(ch) < 32 or ord(ch) == 127 for ch in value) for value in row.values()):
                    raise SeatingError("control_character", f"{name} 第 {line} 行含控制字符或跨行字段", file=name, line=line)
                if any(len(value) > 64 for value in row.values()):
                    raise SeatingError("field_too_long", f"{name} 第 {line} 行字段超过 64 字符", file=name, line=line)
                clean = {key: value.strip() for key, value in row.items()}
                clean["source"] = f"{name}:{line}"
                rows.append(clean)
        except csv.Error:
            raise SeatingError("invalid_csv", f"{name} 不是有效 CSV", file=name)
    if not rows and name != CHART_FILE:
        raise SeatingError("empty_input", f"{name} 没有数据行", file=name)
    return rows


def line_of(row: dict) -> int:
    return int(row["source"].rsplit(":", 1)[1])


def require_choice(row: dict, key: str, choices, name: str) -> None:
    if row[key] not in choices:
        raise SeatingError("invalid_value", f"{name} 第 {line_of(row)} 行 {key} 只能是：{'、'.join(choices)}", file=name, line=line_of(row))


def require_id(row: dict, key: str, name: str) -> None:
    if not ID_PATTERN.fullmatch(row[key]):
        raise SeatingError("invalid_id", f"{name} 第 {line_of(row)} 行 {key} 只能含英文字母、数字、下划线或连字符（最多 32 字符）", file=name, line=line_of(row))


# ---------- 输入校验 ----------

def parse_rules(payload: bytes) -> dict:
    name = "seating_rules.json"
    try:
        rules = json.loads(payload.decode("utf-8-sig"), object_pairs_hook=unique_object(name))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise SeatingError("invalid_rules", f"{name} 必须是 UTF-8 JSON", file=name)
    if not isinstance(rules, dict) or set(rules) != RULE_KEYS:
        raise SeatingError("invalid_rules", f"{name} 必须且只能包含：{'、'.join(sorted(RULE_KEYS))}", file=name)
    event = rules["event_name"]
    if not isinstance(event, str) or not event.strip() or len(event) > 64:
        raise SeatingError("invalid_rules", "event_name 必须是 1 至 64 字符的文本", file=name)
    meals = rules["meal_options"]
    if (not isinstance(meals, list) or not 1 <= len(meals) <= 12 or len(set(meals)) != len(meals)
            or not all(isinstance(m, str) and m.strip() == m and 0 < len(m) <= 16 for m in meals)):
        raise SeatingError("invalid_rules", "meal_options 必须是 1 至 12 个互不重复的餐食名称", file=name)
    for key, low, high in (("keep_together", 2, 30), ("keep_apart", 2, 2)):
        groups = rules[key]
        if not isinstance(groups, list) or len(groups) > 200 or not all(
            isinstance(g, list) and low <= len(g) <= high and len(set(g)) == len(g)
            and all(isinstance(i, str) and ID_PATTERN.fullmatch(i) for i in g) for g in groups
        ):
            size = "2 至 30 位" if key == "keep_together" else "恰好 2 位"
            raise SeatingError("invalid_rules", f"{key} 必须是列表，每项含{size}不同宾客编号", file=name)
    empty = rules["max_empty_seats"]
    if not isinstance(empty, str) or not empty.isdigit() or int(empty) > 30:
        raise SeatingError("invalid_rules", "max_empty_seats 必须是 0 至 30 的整数文本", file=name)
    return {
        "event_name": event.strip(),
        "meal_options": meals,
        "keep_together": [sorted(g) for g in rules["keep_together"]],
        "keep_apart": [sorted(g) for g in rules["keep_apart"]],
        "max_empty_seats": int(empty),
    }


def load_input(root: Path) -> dict:
    snapshots = snapshot_inputs(root)
    rules = parse_rules(snapshots["seating_rules.json"])
    guests = read_csv_snapshot(snapshots["guests.csv"], "guests.csv", frozenset({"guardian_id"}))
    tables = read_csv_snapshot(snapshots["tables.csv"], "tables.csv")

    seen = {}
    for row in guests:
        require_id(row, "guest_id", "guests.csv")
        if row["guest_id"] in seen:
            raise SeatingError("duplicate_guest_id", f"guests.csv 第 {line_of(row)} 行宾客编号 {row['guest_id']} 与第 {seen[row['guest_id']]} 行重复", file="guests.csv", line=line_of(row))
        seen[row["guest_id"]] = line_of(row)
        require_choice(row, "rsvp", RSVP_VALUES, "guests.csv")
        require_choice(row, "meal", rules["meal_options"], "guests.csv")
        require_choice(row, "accessible_seat", YES_NO, "guests.csv")
        require_choice(row, "head_table", YES_NO, "guests.csv")
    for row in guests:
        guardian = row["guardian_id"]
        if guardian and (guardian == row["guest_id"] or guardian not in seen):
            raise SeatingError("invalid_guardian", f"guests.csv 第 {line_of(row)} 行 guardian_id 必须是其他已登记宾客的编号", file="guests.csv", line=line_of(row))

    table_seen = {}
    for row in tables:
        require_id(row, "table_id", "tables.csv")
        if row["table_id"] in table_seen:
            raise SeatingError("duplicate_table_id", f"tables.csv 第 {line_of(row)} 行桌号 {row['table_id']} 重复", file="tables.csv", line=line_of(row))
        table_seen[row["table_id"]] = line_of(row)
        if not row["capacity"].isdigit() or not 1 <= int(row["capacity"]) <= 30:
            raise SeatingError("invalid_capacity", f"tables.csv 第 {line_of(row)} 行 capacity 必须是 1 至 30 的整数", file="tables.csv", line=line_of(row))
        row["capacity"] = str(int(row["capacity"]))
        require_choice(row, "kind", TABLE_KINDS, "tables.csv")
        require_choice(row, "accessible", YES_NO, "tables.csv")

    for key in ("keep_together", "keep_apart"):
        for group in rules[key]:
            unknown = [g for g in group if g not in seen]
            if unknown:
                raise SeatingError("unknown_rule_guest", f"seating_rules.json 的 {key} 引用了未登记宾客：{'、'.join(unknown)}", file="seating_rules.json")

    chart = None
    if CHART_FILE in snapshots:
        chart = read_csv_snapshot(snapshots[CHART_FILE], CHART_FILE)
        placed = {}
        for row in chart:
            if row["guest_id"] not in seen:
                raise SeatingError("unknown_chart_guest", f"seating_chart.csv 第 {line_of(row)} 行宾客 {row['guest_id']} 未在 guests.csv 登记", file=CHART_FILE, line=line_of(row))
            if row["table_id"] not in table_seen:
                raise SeatingError("unknown_chart_table", f"seating_chart.csv 第 {line_of(row)} 行桌号 {row['table_id']} 未在 tables.csv 登记", file=CHART_FILE, line=line_of(row))
            if row["guest_id"] in placed:
                raise SeatingError("duplicate_chart_guest", f"seating_chart.csv 第 {line_of(row)} 行宾客 {row['guest_id']} 与第 {placed[row['guest_id']]} 行重复安排", file=CHART_FILE, line=line_of(row))
            placed[row["guest_id"]] = line_of(row)

    names = sorted(snapshots)
    return {
        "version": VERSION,
        "mode": "review" if chart is not None else "plan",
        "rules": rules,
        "input_sha256": {name: digest(snapshots[name]) for name in names},
        "guests": guests,
        "tables": tables,
        "chart": chart,
    }


# ---------- 编排员：同桌单元与求解 ----------

def build_units(intake: dict) -> tuple[list[dict], list[dict]]:
    """把必须同桌的出席宾客合并成单元，并找出单元内部的硬性冲突。"""
    guests = {g["guest_id"]: g for g in intake["guests"]}
    attending = [g["guest_id"] for g in intake["guests"] if g["rsvp"] == "出席"]
    parent = {gid: gid for gid in attending}

    def find(gid):
        while parent[gid] != gid:
            parent[gid] = parent[parent[gid]]
            gid = parent[gid]
        return gid

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)

    by_party = {}
    for gid in attending:
        party = guests[gid]["party"]
        if party in by_party:
            union(by_party[party], gid)
        else:
            by_party[party] = gid
    for group in intake["rules"]["keep_together"]:
        present = [g for g in group if g in parent]
        for other in present[1:]:
            union(present[0], other)
    for gid in attending:
        guardian = guests[gid]["guardian_id"]
        if guardian in parent:
            union(gid, guardian)

    members = {}
    for gid in attending:
        members.setdefault(find(gid), []).append(gid)
    units = []
    for root in sorted(members):
        ids = sorted(members[root])
        conflicts = []
        id_set = set(ids)
        for a, b in intake["rules"]["keep_apart"]:
            if a in id_set and b in id_set:
                conflicts.append(f"{a} 与 {b} 被要求分桌，但又因同行、同桌或监护关系必须同桌")
        heads = {guests[g]["head_table"] for g in ids}
        if len(heads) > 1:
            conflicts.append("同桌单元中主桌标记不一致")
        for gid in ids:
            guardian = guests[gid]["guardian_id"]
            if guardian and guests[guardian]["rsvp"] != "出席":
                conflicts.append(f"{gid} 的监护人 {guardian} 未确认出席")
        groups = Counter(guests[g]["group"] for g in ids)
        units.append({
            "unit_id": ids[0],
            "members": ids,
            "size": len(ids),
            "head": "是" in heads and len(heads) == 1,
            "accessible": any(guests[g]["accessible_seat"] == "是" for g in ids),
            "groups": sorted(groups),
            "conflicts": conflicts,
        })
    for unit in units:
        if unit["conflicts"]:
            continue
        eligible = [t for t in intake["tables"] if kind_ok(unit, t) and access_ok(unit, t)]
        largest = max((int(t["capacity"]) for t in eligible), default=0)
        if not eligible:
            unit["conflicts"].append("没有同时满足主桌与无障碍条件的桌位")
        elif unit["size"] > largest:
            unit["conflicts"].append(f"同桌单元 {unit['size']} 人，超过符合条件桌位的最大容量 {largest} 座")
    return units, [u for u in units if u["conflicts"]]


def kind_ok(unit: dict, table: dict) -> bool:
    return (table["kind"] == "主桌") == unit["head"]


def access_ok(unit: dict, table: dict) -> bool:
    return table["accessible"] == "是" or not unit["accessible"]


def blockers(unit: dict, table: dict, state: dict, apart: dict) -> list[str]:
    reasons = []
    if not kind_ok(unit, table):
        reasons.append("主桌只安排主桌宾客" if table["kind"] == "主桌" else "主桌宾客须坐主桌")
    if not access_ok(unit, table):
        reasons.append("该桌不满足无障碍需求")
    free = int(table["capacity"]) - len(state[table["table_id"]])
    if free < unit["size"]:
        reasons.append(f"空余 {free} 座，需要 {unit['size']} 座")
    clash = sorted({o for m in unit["members"] for o in apart.get(m, ()) if o in state[table["table_id"]]})
    if clash:
        reasons.append(f"与已入座的 {'、'.join(clash)} 有分桌要求")
    return reasons


def apart_map(intake: dict) -> dict:
    result = {}
    for a, b in intake["rules"]["keep_apart"]:
        result.setdefault(a, set()).add(b)
        result.setdefault(b, set()).add(a)
    return result


def compute_plan(intake: dict) -> dict:
    guests = {g["guest_id"]: g for g in intake["guests"]}
    units, conflicted = build_units(intake)
    apart = apart_map(intake)
    tables = intake["tables"]
    if intake["mode"] == "review":
        assignments = sorted(({"guest_id": r["guest_id"], "table_id": r["table_id"]} for r in intake["chart"]),
                             key=lambda a: (table_index(tables, a["table_id"]), a["guest_id"]))
        placed = {a["guest_id"] for a in assignments}
        unplaced = [{
            "unit_id": u["unit_id"], "members": [m for m in u["members"] if m not in placed],
            "reasons": ["座位表中未安排"], "nearest_table": "", "nearest_blockers": [],
        } for u in units if any(m not in placed for m in u["members"])]
    else:
        solvable = [u for u in units if not u["conflicts"]]
        solvable.sort(key=lambda u: (not u["head"], not u["accessible"], -u["size"], u["unit_id"]))
        order = search(solvable, tables, guests, apart) or greedy(solvable, tables, guests, apart)
        order = rebalance(order, tables, guests, apart, intake["rules"]["max_empty_seats"])
        state = {t["table_id"]: [] for t in tables}
        for unit, table_id in order:
            if table_id:
                state[table_id].extend(unit["members"])
        assignments = [{"guest_id": gid, "table_id": t["table_id"]} for t in tables for gid in state[t["table_id"]]]
        unplaced = []
        for unit in conflicted:
            unplaced.append({"unit_id": unit["unit_id"], "members": unit["members"], "reasons": unit["conflicts"],
                             "nearest_table": "", "nearest_blockers": []})
        for unit, table_id in order:
            if table_id:
                continue
            options = [(blockers(unit, t, state, apart), i, t["table_id"]) for i, t in enumerate(tables)]
            best = min(options, key=lambda o: (len(o[0]), o[1]))
            unplaced.append({"unit_id": unit["unit_id"], "members": unit["members"],
                             "reasons": ["没有同时满足全部硬性规则的空位"],
                             "nearest_table": best[2], "nearest_blockers": best[0]})
        unplaced.sort(key=lambda u: u["unit_id"])
    seat_numbers(assignments)
    return {
        "version": VERSION,
        "mode": intake["mode"],
        "intake_sha256": json_digest(intake),
        "units": [{k: u[k] for k in ("unit_id", "members", "conflicts")} for u in units],
        "assignments": assignments,
        "unplaced": unplaced,
        "violations": evaluate(intake, assignments),
    }


def table_index(tables, table_id):
    return next(i for i, t in enumerate(tables) if t["table_id"] == table_id)


def seat_numbers(assignments: list[dict]) -> None:
    counters = Counter()
    for item in assignments:
        counters[item["table_id"]] += 1
        item["seat_no"] = counters[item["table_id"]]


def candidates(unit, tables, state, guests, apart):
    options = []
    for index, table in enumerate(tables):
        if blockers(unit, table, state, apart):
            continue
        same_group = sum(1 for g in state[table["table_id"]] if guests[g]["group"] in unit["groups"])
        free_after = int(table["capacity"]) - len(state[table["table_id"]]) - unit["size"]
        options.append((-same_group, -free_after, index, table["table_id"]))
    return [o[3] for o in sorted(options)]


def search(units, tables, guests, apart):
    state = {t["table_id"]: [] for t in tables}
    chosen = []
    budget = [SEARCH_BUDGET]

    def place(i):
        if i == len(units):
            return True
        for table_id in candidates(units[i], tables, state, guests, apart):
            budget[0] -= 1
            if budget[0] < 0:
                return False
            state[table_id].extend(units[i]["members"])
            chosen.append((units[i], table_id))
            if place(i + 1):
                return True
            chosen.pop()
            del state[table_id][-units[i]["size"]:]
        return False

    previous = sys.getrecursionlimit()
    sys.setrecursionlimit(max(previous, len(units) + 200))
    try:
        return list(chosen) if place(0) else None
    finally:
        sys.setrecursionlimit(previous)


def greedy(units, tables, guests, apart):
    state = {t["table_id"]: [] for t in tables}
    result = []
    for unit in units:
        options = candidates(unit, tables, state, guests, apart)
        table_id = options[0] if options else ""
        if table_id:
            state[table_id].extend(unit["members"])
        result.append((unit, table_id))
    return result


def rebalance(order, tables, guests, apart, limit):
    """把同桌单元从空位较少的桌移到空位超过上限的已用桌；每次移动都重新检查全部硬性规则。"""
    by_id = {t["table_id"]: t for t in tables}
    state = {t["table_id"]: [] for t in tables}
    for unit, table_id in order:
        if table_id:
            state[table_id].extend(unit["members"])

    def empty(table_id):
        return int(by_id[table_id]["capacity"]) - len(state[table_id])

    order = list(order)
    for _ in range(len(order)):
        move = None
        for target in (t["table_id"] for t in tables if state[t["table_id"]] and empty(t["table_id"]) > limit):
            options = []
            for index, (unit, source) in enumerate(order):
                if (not source or source == target or empty(source) + unit["size"] > limit
                        or blockers(unit, by_id[target], state, apart)):
                    continue
                same_group = sum(1 for g in state[target] if guests[g]["group"] in unit["groups"])
                left_behind = sum(1 for g in state[source]
                                  if g not in unit["members"] and guests[g]["group"] in unit["groups"])
                options.append((-same_group, left_behind, unit["size"], index))
            if options:
                move = (min(options)[-1], target)
                break
        if not move:
            break
        index, target = move
        unit, source = order[index]
        for member in unit["members"]:
            state[source].remove(member)
        state[target].extend(unit["members"])
        order[index] = (unit, target)
    return order


def evaluate(intake: dict, assignments: list[dict]) -> list[dict]:
    """检查一份座位安排违反了哪些硬性规则（编排员视角）。"""
    guests = {g["guest_id"]: g for g in intake["guests"]}
    tables = {t["table_id"]: t for t in intake["tables"]}
    seat_of = {a["guest_id"]: a["table_id"] for a in assignments}
    occupancy = Counter(seat_of.values())
    found = []

    def add(kind, table_id, ids, detail):
        found.append({"kind": kind, "table_id": table_id, "guests": sorted(ids), "detail": detail})

    for table_id, table in tables.items():
        if occupancy[table_id] > int(table["capacity"]):
            add("超出桌位容量", table_id, [g for g, t in seat_of.items() if t == table_id],
                f"安排 {occupancy[table_id]} 人，容量 {table['capacity']} 座")
    for gid, table_id in seat_of.items():
        guest, table = guests[gid], tables[table_id]
        if guest["rsvp"] != "出席":
            add("非出席宾客占座", table_id, [gid], f"回复状态为{guest['rsvp']}")
        if guest["accessible_seat"] == "是" and table["accessible"] != "是":
            add("无障碍需求未满足", table_id, [gid], "需要无障碍座位，但该桌不可无障碍到达")
        if guest["head_table"] == "是" and table["kind"] != "主桌":
            add("主桌宾客未坐主桌", table_id, [gid], "标记为主桌宾客")
        if guest["head_table"] == "否" and table["kind"] == "主桌":
            add("非主桌宾客坐主桌", table_id, [gid], "未标记为主桌宾客")
        guardian = guest["guardian_id"]
        if guardian and seat_of.get(guardian) != table_id:
            add("未与监护人同桌", table_id, [gid, guardian], f"监护人 {guardian} 不在同桌")
    parties = {}
    for gid in seat_of:
        parties.setdefault(guests[gid]["party"], []).append(gid)
    for party, ids in sorted(parties.items()):
        if len({seat_of[g] for g in ids}) > 1:
            add("同行宾客被拆桌", "", ids, f"同行组 {party} 分在不同桌")
    for group in intake["rules"]["keep_together"]:
        present = [g for g in group if g in seat_of]
        if len({seat_of[g] for g in present}) > 1:
            add("同桌要求未满足", "", present, "要求同桌的宾客分在不同桌")
    for a, b in intake["rules"]["keep_apart"]:
        if a in seat_of and seat_of.get(a) == seat_of.get(b):
            add("分桌要求未满足", seat_of[a], [a, b], "要求分桌的宾客坐在同一桌")
    for gid in sorted(guests):
        if guests[gid]["rsvp"] == "出席" and gid not in seat_of:
            add("出席宾客未安排", "", [gid], "出席宾客没有座位")
    found.sort(key=lambda v: (v["kind"], v["table_id"], v["guests"], v["detail"]))
    return found


# ---------- 复核员：独立扫描实现 ----------

def independent_violations(intake: dict, assignments: list[dict]) -> list[dict]:
    """逐条规则扫描原始行重新判断，不调用编排员的索引或函数。"""
    rows = intake["guests"]
    table_rows = intake["tables"]
    pairs = [(a["guest_id"], a["table_id"]) for a in assignments]
    result = []

    def guest_row(gid):
        return [g for g in rows if g["guest_id"] == gid][0]

    def table_row(tid):
        return [t for t in table_rows if t["table_id"] == tid][0]

    def table_of(gid):
        hits = [t for g, t in pairs if g == gid]
        return hits[0] if hits else None

    for t in table_rows:
        seated = [g for g, tid in pairs if tid == t["table_id"]]
        if len(seated) - int(t["capacity"]) > 0:
            result.append({"kind": "超出桌位容量", "table_id": t["table_id"], "guests": sorted(seated),
                           "detail": f"安排 {len(seated)} 人，容量 {t['capacity']} 座"})
    for gid, tid in pairs:
        g, t = guest_row(gid), table_row(tid)
        if g["rsvp"] in ("不出席", "待定"):
            result.append({"kind": "非出席宾客占座", "table_id": tid, "guests": [gid], "detail": f"回复状态为{g['rsvp']}"})
        if g["accessible_seat"] == "是" and t["accessible"] == "否":
            result.append({"kind": "无障碍需求未满足", "table_id": tid, "guests": [gid], "detail": "需要无障碍座位，但该桌不可无障碍到达"})
        if g["head_table"] == "是" and t["kind"] == "普通":
            result.append({"kind": "主桌宾客未坐主桌", "table_id": tid, "guests": [gid], "detail": "标记为主桌宾客"})
        if g["head_table"] == "否" and t["kind"] == "主桌":
            result.append({"kind": "非主桌宾客坐主桌", "table_id": tid, "guests": [gid], "detail": "未标记为主桌宾客"})
        if g["guardian_id"] != "" and table_of(g["guardian_id"]) != tid:
            result.append({"kind": "未与监护人同桌", "table_id": tid, "guests": sorted([gid, g["guardian_id"]]),
                           "detail": f"监护人 {g['guardian_id']} 不在同桌"})
    for party in sorted({guest_row(g)["party"] for g, _ in pairs}):
        ids = [g for g, _ in pairs if guest_row(g)["party"] == party]
        if len({table_of(g) for g in ids}) != 1:
            result.append({"kind": "同行宾客被拆桌", "table_id": "", "guests": sorted(ids), "detail": f"同行组 {party} 分在不同桌"})
    for group in intake["rules"]["keep_together"]:
        seated = [g for g in group if table_of(g) is not None]
        if len({table_of(g) for g in seated}) >= 2:
            result.append({"kind": "同桌要求未满足", "table_id": "", "guests": sorted(seated), "detail": "要求同桌的宾客分在不同桌"})
    for a, b in intake["rules"]["keep_apart"]:
        if table_of(a) is not None and table_of(a) == table_of(b):
            result.append({"kind": "分桌要求未满足", "table_id": table_of(a), "guests": sorted([a, b]), "detail": "要求分桌的宾客坐在同一桌"})
    for g in rows:
        if g["rsvp"] == "出席" and table_of(g["guest_id"]) is None:
            result.append({"kind": "出席宾客未安排", "table_id": "", "guests": [g["guest_id"]], "detail": "出席宾客没有座位"})
    return sorted(result, key=lambda v: (v["kind"], v["table_id"], v["guests"], v["detail"]))


def independent_units(intake: dict) -> list[list[str]]:
    """用广度优先遍历重新划分同桌单元，不使用编排员的并查集。"""
    rows = intake["guests"]
    attending = sorted(g["guest_id"] for g in rows if g["rsvp"] == "出席")

    def linked(gid):
        me = [g for g in rows if g["guest_id"] == gid][0]
        found = {g["guest_id"] for g in rows if g["rsvp"] == "出席" and g["party"] == me["party"]}
        found |= {g["guest_id"] for g in rows if g["rsvp"] == "出席" and g["guardian_id"] == gid}
        if me["guardian_id"] in attending:
            found.add(me["guardian_id"])
        for group in intake["rules"]["keep_together"]:
            if gid in group:
                found |= {g for g in group if g in attending}
        return found - {gid}

    seen, components = set(), []
    for start in attending:
        if start in seen:
            continue
        queue, component = [start], {start}
        while queue:
            for other in linked(queue.pop(0)):
                if other not in component:
                    component.add(other)
                    queue.append(other)
        seen |= component
        components.append(sorted(component))
    return components


def independent_has_conflict(intake: dict, members: list[str]) -> bool:
    rows = {g["guest_id"]: g for g in intake["guests"]}
    if any(a in members and b in members for a, b in intake["rules"]["keep_apart"]):
        return True
    if len({rows[m]["head_table"] for m in members}) != 1:
        return True
    if any(rows[m]["guardian_id"] and rows[rows[m]["guardian_id"]]["rsvp"] != "出席" for m in members):
        return True
    head = rows[members[0]]["head_table"] == "是"
    needs_access = any(rows[m]["accessible_seat"] == "是" for m in members)
    roomy = [t for t in intake["tables"] if (t["kind"] == "主桌") == head
             and (t["accessible"] == "是" or not needs_access) and int(t["capacity"]) >= len(members)]
    return not roomy


def independent_unseatable(intake: dict, plan: dict) -> list[str]:
    """编排模式下确认每个未安排单元在最终座位状态中确实无处可坐。"""
    problems = []
    pairs = [(a["guest_id"], a["table_id"]) for a in plan["assignments"]]
    rows = {g["guest_id"]: g for g in intake["guests"]}
    for item in plan["unplaced"]:
        unit = [u for u in plan["units"] if u["unit_id"] == item["unit_id"]]
        if not unit or unit[0]["members"] != item["members"]:
            problems.append(f"未安排单元 {item['unit_id']} 与同桌单元记录不一致")
            continue
        if unit[0]["conflicts"]:
            if not independent_has_conflict(intake, item["members"]):
                problems.append(f"未安排单元 {item['unit_id']} 被标为规则冲突，但独立复核未发现冲突")
            continue
        need = len(item["members"])
        head = rows[item["members"][0]]["head_table"]
        wants_access = any(rows[m]["accessible_seat"] == "是" for m in item["members"])
        for t in intake["tables"]:
            seated = [g for g, tid in pairs if tid == t["table_id"]]
            if (t["kind"] == "主桌") != (head == "是"):
                continue
            if wants_access and t["accessible"] == "否":
                continue
            if int(t["capacity"]) - len(seated) < need:
                continue
            clash = [pair for pair in intake["rules"]["keep_apart"]
                     if (pair[0] in item["members"] and pair[1] in seated) or (pair[1] in item["members"] and pair[0] in seated)]
            if not clash:
                problems.append(f"未安排单元 {item['unit_id']} 实际可坐 {t['table_id']}")
                break
    return problems


def table_summary(intake: dict, assignments: list[dict]) -> list[dict]:
    meals = intake["rules"]["meal_options"]
    rows = {g["guest_id"]: g for g in intake["guests"]}
    summary = []
    for t in intake["tables"]:
        seated = [a["guest_id"] for a in assignments if a["table_id"] == t["table_id"]]
        counts = {m: 0 for m in meals}
        for gid in seated:
            counts[rows[gid]["meal"]] += 1
        summary.append({"table_id": t["table_id"], "kind": t["kind"], "capacity": int(t["capacity"]),
                        "seated": len(seated), "empty": int(t["capacity"]) - len(seated), "meals": counts})
    return summary


def verification_for(intake: dict, plan: dict) -> dict:
    if plan.get("mode") != intake["mode"] or plan.get("intake_sha256") != json_digest(intake):
        raise SeatingError("stale_plan", "plan.json 不属于当前原始资料", file="plan.json")
    if [u["members"] for u in plan["units"]] != independent_units(intake):
        raise SeatingError("verification_mismatch", "独立复核发现 plan.json 的同桌单元划分与原始资料不一致", file="plan.json")
    recomputed = independent_violations(intake, plan["assignments"])
    if json_digest(recomputed) != json_digest(plan["violations"]):
        raise SeatingError("verification_mismatch", "独立复核发现 plan.json 的违规清单与座位安排不一致", file="plan.json")
    if intake["mode"] == "plan":
        if recomputed and any(v["kind"] != "出席宾客未安排" for v in recomputed):
            raise SeatingError("verification_mismatch", "独立复核发现编排结果违反硬性规则", file="plan.json")
        problems = independent_unseatable(intake, plan)
        if problems:
            raise SeatingError("verification_mismatch", "独立复核发现：" + "；".join(problems), file="plan.json")
    return {
        "version": VERSION,
        "conclusion": "独立复核一致",
        "mode": intake["mode"],
        "input_sha256": intake["input_sha256"],
        "intake_sha256": json_digest(intake),
        "plan_sha256": json_digest(plan),
        "violation_count": len(recomputed),
        "tables": table_summary(intake, plan["assignments"]),
    }


# ---------- 交接文件 ----------

def read_json_snapshot(path: Path) -> tuple[dict, bytes]:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 8_000_000:
        raise SeatingError("invalid_handoff", f"交接文件缺失或无效：{path.name}", file=path.name)
    raw = path.read_bytes()
    try:
        value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object(path.name))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise SeatingError("invalid_handoff", f"交接文件不是有效 UTF-8 JSON：{path.name}", file=path.name)
    if not isinstance(value, dict):
        raise SeatingError("invalid_handoff", f"交接文件结构无效：{path.name}", file=path.name)
    if raw != json_bytes(value):
        raise SeatingError("noncanonical_handoff", f"交接文件不再是工具写入的规范格式：{path.name}", file=path.name)
    return value, raw


def read_json(path: Path) -> dict:
    return read_json_snapshot(path)[0]


def write_json(path: Path, value: dict) -> Path:
    temporary = path.with_name(f".{path.name}.{uuid4().hex}.tmp")
    try:
        with temporary.open("xb") as stream:
            stream.write(json_bytes(value))
            stream.flush()
            os.fsync(stream.fileno())
        os.link(temporary, path)
    except FileExistsError:
        raise SeatingError("handoff_exists", f"{path.name} 已存在，不覆盖已有交接", status="unavailable", file=path.name)
    finally:
        temporary.unlink(missing_ok=True)
    return path


def validate_preflight_receipt(receipt: dict, input_dir: Path, output_dir: Path, current: dict) -> None:
    expected = {"protocol", "status", "code", "mode", "input_dir", "output_dir", "input_sha256"}
    if set(receipt) != expected or receipt.get("protocol") != PREFLIGHT_PROTOCOL \
            or receipt.get("status") != "ok" or receipt.get("code") != "validated":
        raise SeatingError("invalid_preflight", "preflight.json 协议或结构无效", file="preflight.json")
    if receipt.get("input_dir") != str(input_dir) or receipt.get("output_dir") != str(output_dir):
        raise SeatingError("preflight_path_mismatch", "预检回执不属于当前输入和输出目录", file="preflight.json")
    if receipt.get("input_sha256") != current["input_sha256"] or receipt.get("mode") != current["mode"]:
        raise SeatingError("stale_preflight", "原始输入已在预检后变化，请使用新的空输出目录重新预检", file="preflight.json")


def require_preflight(input_dir: Path, output_dir: Path) -> dict:
    receipt = read_json(output_dir / "preflight.json")
    current = load_input(input_dir)
    validate_preflight_receipt(receipt, input_dir, output_dir, current)
    return current


def require_current_intake(input_dir: Path, output_dir: Path) -> dict:
    intake = read_json(output_dir / "intake.json")
    current = require_preflight(input_dir, output_dir)
    if json_digest(intake) != json_digest(current):
        raise SeatingError("stale_intake", "intake.json 与当前原始输入不一致", file="intake.json")
    return current


# ---------- 发布 ----------

def csv_safe(value) -> str:
    text = str(value)
    return "'" + text if text.startswith(("=", "+", "-", "@")) else text


def possible_duplicates(intake: dict) -> list[list[str]]:
    by_name = {}
    for g in intake["guests"]:
        by_name.setdefault(g["name"], []).append(g["guest_id"])
    return [sorted(ids) for _, ids in sorted(by_name.items()) if len(ids) > 1]


def split_groups(intake: dict, assignments: list[dict]) -> list[tuple[str, list[str]]]:
    rows = {g["guest_id"]: g for g in intake["guests"]}
    head = {t["table_id"] for t in intake["tables"] if t["kind"] == "主桌"}
    groups = {}
    for a in assignments:
        if a["table_id"] in head:
            continue
        groups.setdefault(rows[a["guest_id"]]["group"], set()).add(a["table_id"])
    return [(name, sorted(tids)) for name, tids in sorted(groups.items()) if len(tids) > 1]


def report_lines(intake, plan, verification) -> list[str]:
    rows = {g["guest_id"]: g for g in intake["guests"]}
    rules = intake["rules"]
    counts = Counter(g["rsvp"] for g in intake["guests"])
    mode_text = "按宾客名单编排座位" if intake["mode"] == "plan" else "复核用户提供的座位表"
    seated = len(plan["assignments"])
    lines = [
        f"# 宴席座位核验报告：{rules['event_name']}",
        "",
        f"工作方式：{mode_text}。独立复核一致。",
        f"宾客 {len(rows)} 人：出席 {counts['出席']} 人、不出席 {counts['不出席']} 人、待定 {counts['待定']} 人；桌位 {len(intake['tables'])} 张，共 {sum(int(t['capacity']) for t in intake['tables'])} 座。",
        f"已安排 {seated} 人；硬性规则违规 {len(plan['violations'])} 项；未安排的同桌单元 {len(plan['unplaced'])} 个。",
        "",
        "## 每桌安排",
        "",
    ]
    for t in verification["tables"]:
        names = [f"{rows[a['guest_id']]['name']}（{a['guest_id']}）" for a in plan["assignments"] if a["table_id"] == t["table_id"]]
        meals = "，".join(f"{m} {n}" for m, n in t["meals"].items() if n)
        lines.append(f"- {t['table_id']}（{t['kind']}，{t['seated']}/{t['capacity']} 座）：{'、'.join(names) if names else '空桌'}" + (f"。餐食：{meals}" if meals else ""))
    lines += ["", "## 硬性规则违规", ""]
    if plan["violations"]:
        for v in plan["violations"]:
            where = f"{v['table_id']} 桌，" if v["table_id"] else ""
            lines.append(f"- {v['kind']}：{where}{'、'.join(v['guests'])}。{v['detail']}。")
    else:
        lines.append("- 无。")
    lines += ["", "## 未能安排的宾客", ""]
    if plan["unplaced"]:
        for u in plan["unplaced"]:
            text = f"- {'、'.join(u['members'])}：{'；'.join(u['reasons'])}。"
            if u["nearest_table"]:
                text += f"最接近的桌位 {u['nearest_table']}：{'；'.join(u['nearest_blockers'])}。"
            lines.append(text)
    else:
        lines.append("- 无。")
    lines += ["", "## 需要人工确认", ""]
    notes = []
    pending = [g["guest_id"] for g in intake["guests"] if g["rsvp"] == "待定"]
    if pending:
        notes.append(f"- 待定回复 {len(pending)} 人未安排座位：{'、'.join(pending)}。")
    for ids in possible_duplicates(intake):
        notes.append(f"- 同名宾客，可能重复登记：{'、'.join(ids)}（{rows[ids[0]]['name']}）。本团不会自动合并。")
    for t in verification["tables"]:
        if t["seated"] and t["empty"] > rules["max_empty_seats"]:
            notes.append(f"- {t['table_id']} 桌空余 {t['empty']} 座，超过设定上限 {rules['max_empty_seats']} 座。")
    for name, tids in split_groups(intake, plan["assignments"]):
        notes.append(f"- 分组「{name}」分布在 {'、'.join(tids)}（非硬性规则，仅供参考）。")
    lines += notes or ["- 无。"]
    lines += [
        "",
        "座位明细见《座位表.csv》，厨房备餐见《每桌餐食统计.csv》，座位卡见《座位卡清单.csv》，哈希见《审计记录.json》。",
        "结果只依据给定的本地名单、桌位和规则；不联系宾客、不绘制场地平面图，也不替代主办方的最终确认。",
        "",
    ]
    return lines


def publish(input_dir: Path, output_dir: Path) -> Path:
    targets = [output_dir / name for name in DELIVERY_FILES]
    if any(path.exists() or path.is_symlink() for path in targets):
        raise SeatingError("delivery_exists", "交付文件已存在，请使用新的空输出目录", status="unavailable")
    current = load_input(input_dir)
    preflight_value, preflight_raw = read_json_snapshot(output_dir / "preflight.json")
    validate_preflight_receipt(preflight_value, input_dir, output_dir, current)
    intake, intake_raw = read_json_snapshot(output_dir / "intake.json")
    if json_digest(intake) != json_digest(current):
        raise SeatingError("stale_intake", "intake.json 与当前原始输入不一致", file="intake.json")
    plan, plan_raw = read_json_snapshot(output_dir / "plan.json")
    if json_digest(plan) != json_digest(compute_plan(intake)):
        raise SeatingError("stale_plan", "plan.json 与当前原始资料的编排结果不一致", file="plan.json")
    verification, verification_raw = read_json_snapshot(output_dir / "verification.json")
    if json_digest(verification) != json_digest(verification_for(intake, plan)):
        raise SeatingError("stale_verification", "verification.json 与当前交接不一致", file="verification.json")

    rows = {g["guest_id"]: g for g in intake["guests"]}
    with TemporaryDirectory(prefix=".seating-publish-", dir=output_dir) as temporary:
        stage = Path(temporary)
        with (stage / "座位表.csv").open("x", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(["桌号", "座位号", "宾客编号", "姓名", "同行组", "分组", "餐食", "无障碍", "主桌宾客"])
            for a in plan["assignments"]:
                g = rows[a["guest_id"]]
                writer.writerow([csv_safe(a["table_id"]), a["seat_no"], csv_safe(g["guest_id"]), csv_safe(g["name"]),
                                 csv_safe(g["party"]), csv_safe(g["group"]), csv_safe(g["meal"]), g["accessible_seat"], g["head_table"]])
        meals = intake["rules"]["meal_options"]
        with (stage / "每桌餐食统计.csv").open("x", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(["桌号", "类型", "容量", "已安排", "空余", *[csv_safe(m) for m in meals]])
            for t in verification["tables"]:
                writer.writerow([csv_safe(t["table_id"]), t["kind"], t["capacity"], t["seated"], t["empty"], *[t["meals"][m] for m in meals]])
            totals = [sum(t["meals"][m] for t in verification["tables"]) for m in meals]
            writer.writerow(["合计", "", sum(t["capacity"] for t in verification["tables"]),
                             sum(t["seated"] for t in verification["tables"]), sum(t["empty"] for t in verification["tables"]), *totals])
        with (stage / "座位卡清单.csv").open("x", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(["姓名", "宾客编号", "桌号", "座位号", "餐食"])
            for a in sorted(plan["assignments"], key=lambda a: (rows[a["guest_id"]]["name"], a["guest_id"])):
                g = rows[a["guest_id"]]
                writer.writerow([csv_safe(g["name"]), csv_safe(g["guest_id"]), csv_safe(a["table_id"]), a["seat_no"], csv_safe(g["meal"])])
        (stage / "核验报告.md").write_text("\n".join(report_lines(intake, plan, verification)), encoding="utf-8", newline="\n")
        write_json(stage / "审计记录.json", {
            "version": VERSION,
            "mode": intake["mode"],
            "input_sha256": intake["input_sha256"],
            "handoff_sha256": {
                "preflight.json": digest(preflight_raw),
                "intake.json": digest(intake_raw),
                "plan.json": digest(plan_raw),
                "verification.json": digest(verification_raw),
            },
            "output_sha256": {name: digest(stage / name) for name in DELIVERY_FILES[:4]},
            "counts": {
                "seated": len(plan["assignments"]),
                "violations": len(plan["violations"]),
                "unplaced_units": len(plan["unplaced"]),
            },
        })
        installed = []
        try:
            for name in DELIVERY_FILES:
                destination = output_dir / name
                os.link(stage / name, destination)
                installed.append(destination)
        except OSError:
            for destination in reversed(installed):
                destination.unlink(missing_ok=True)
            raise
    return output_dir / "核验报告.md"


# ---------- 阶段入口 ----------

def preflight(input_dir: Path, output_dir: Path) -> dict:
    if output_dir.is_symlink() or not output_dir.is_dir():
        raise SeatingError("invalid_output_dir", "输出目录不存在或不是普通目录", status="unavailable")
    if any(output_dir.iterdir()):
        raise SeatingError("output_not_empty", "预检要求使用空输出目录", status="unavailable")
    try:
        intake = load_input(input_dir)
    except SeatingError as error:
        if error.status == "rejected":
            write_json(output_dir / REJECTION_RECORD, {
                "protocol": PREFLIGHT_PROTOCOL, "status": "rejected", "code": error.code,
                "message": str(error), "file": error.file, "line": error.line,
                "input_dir": str(input_dir), "output_dir": str(output_dir),
            })
        raise
    receipt = {
        "protocol": PREFLIGHT_PROTOCOL,
        "status": "ok",
        "code": "validated",
        "mode": intake["mode"],
        "input_dir": str(input_dir),
        "output_dir": str(output_dir),
        "input_sha256": intake["input_sha256"],
    }
    path = write_json(output_dir / "preflight.json", receipt)
    payload = path.read_bytes()
    return {**receipt, "absolute_path": str(path), "exists": True, "format": "json",
            "size_bytes": len(payload), "sha256": sha256(payload).hexdigest()}


def reserved_directory(path: Path) -> bool:
    return (path == PACKAGE_ROOT or PACKAGE_ROOT in path.parents
            or any(part.lower() == ".agent_teams" for part in path.parts))


def run(stage: str, input_dir: Path, output_dir: Path) -> Path | dict:
    if any(reserved_directory(path) for path in (input_dir, output_dir)):
        raise SeatingError("reserved_directory", "请使用用户自己授权的资料目录；不能使用专家团安装目录（含自带示例）或 WorkSwarm 内部工作区")
    if (output_dir / REJECTION_RECORD).exists():
        raise SeatingError("preflight_rejected", f"此输出目录已记录预检拒绝（{REJECTION_RECORD}），本次运行已结束；请用户自行修正资料后使用新的空输出目录重新开始")
    if stage == "preflight":
        return preflight(input_dir, output_dir)
    if output_dir.is_symlink() or not output_dir.is_dir():
        raise SeatingError("invalid_output_dir", "输出目录不存在或不是普通目录", status="unavailable")
    if stage == "intake":
        return write_json(output_dir / "intake.json", require_preflight(input_dir, output_dir))
    if stage == "plan":
        return write_json(output_dir / "plan.json", compute_plan(require_current_intake(input_dir, output_dir)))
    if stage == "verify":
        intake = require_current_intake(input_dir, output_dir)
        return write_json(output_dir / "verification.json", verification_for(intake, read_json(output_dir / "plan.json")))
    if stage == "publish":
        return publish(input_dir, output_dir)
    raise SeatingError("invalid_stage", "未知阶段", status="unavailable")


def stage_summary(path: Path) -> str:
    """从刚写入的阶段产物读取真实数量，供回执转述，避免凭印象概括。"""
    if path.suffix != ".json":
        return ""
    data = json.loads(path.read_text(encoding="utf-8"))
    if path.name == "intake.json":
        mode = "复核已有座位表" if data["mode"] == "review" else "按名单编排"
        return f"宾客 {len(data['guests'])} 位，桌位 {len(data['tables'])} 张，模式：{mode}"
    if path.name == "plan.json":
        return (f"已安排 {len(data['assignments'])} 人，硬性规则违规 {len(data['violations'])} 项，"
                f"未安排的同桌单元 {len(data['unplaced'])} 个")
    if path.name == "verification.json":
        return f"结论：{data['conclusion']}，违规 {data['violation_count']} 项"
    return ""


class ChineseParser(argparse.ArgumentParser):
    def format_usage(self):
        return super().format_usage().replace("usage:", "用法：", 1)

    def format_help(self):
        return (super().format_help().replace("usage:", "用法：", 1)
                .replace("positional arguments:", "阶段：").replace("options:", "选项：")
                .replace("show this help message and exit", "查看帮助并退出"))

    def error(self, message):
        self.print_usage(sys.stderr)
        self.exit(2, "座位核验停止：阶段或参数无效，请查看 --help。\n")


def parser() -> argparse.ArgumentParser:
    cli = ChineseParser(description="编排或复核宴席座位")
    cli.add_argument("stage", choices=("preflight", "intake", "plan", "verify", "publish"))
    cli.add_argument("--input-dir", required=True, type=Path, help="用户授权的本地输入目录")
    cli.add_argument("--output-dir", required=True, type=Path, help="用户授权的本地输出目录")
    return cli


def main(argv=None) -> int:
    args = parser().parse_args(argv)
    try:
        input_dir, output_dir = validated_directories(args.input_dir, args.output_dir)
        result = run(args.stage, input_dir, output_dir)
        target = result if isinstance(result, Path) else Path(result["absolute_path"])
        print(f"阶段成功：{args.stage}；{target}")
        return 0
    except SeatingError as error:
        suffix = f"（{error.file}:{error.line}）" if error.line else (f"（{error.file}）" if error.file else "")
        print(f"座位核验停止：{error}{suffix}", file=sys.stderr)
    except (OSError, ValueError, TypeError, KeyError):
        print("座位核验停止：无法安全读取输入或写入阶段产物", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
