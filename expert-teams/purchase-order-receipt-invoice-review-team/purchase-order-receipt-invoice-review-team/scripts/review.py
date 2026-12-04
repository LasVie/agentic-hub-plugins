"""采购订单、收货与供应商发票三单核对引擎。"""
from __future__ import annotations

import argparse
from collections import defaultdict
import csv
import ctypes
from datetime import date
from decimal import Decimal, InvalidOperation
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

VERSION = "1.0.0"
INPUT_FILES = (
    "purchase_orders.csv",
    "goods_receipts.csv",
    "supplier_invoices.csv",
    "review_rules.json",
)
SCHEMAS = {
    "purchase_orders.csv": [
        "po_number", "po_line_number", "supplier_id", "sku", "currency",
        "ordered_quantity", "unit_price", "order_date",
    ],
    "goods_receipts.csv": [
        "receipt_id", "receipt_line", "po_number", "po_line_number", "sku",
        "received_quantity", "receipt_date",
    ],
    "supplier_invoices.csv": [
        "invoice_number", "invoice_line", "po_number", "po_line_number", "sku",
        "currency", "invoiced_quantity", "unit_price", "invoice_date",
    ],
}
RULE_KEYS = {"review_date", "quantity_tolerance", "unit_price_tolerance_percent"}
LOCAL_DRIVE_TYPES = {2, 3, 5, 6}


class ReviewError(Exception):
    def __init__(self, code: str, message: str, *, status: str = "rejected", file: str = "", line: int = 0):
        super().__init__(message)
        self.code = code
        self.status = status
        self.file = file
        self.line = line


def digest(source) -> str:
    payload = source if isinstance(source, bytes) else source.read_bytes()
    return sha256(payload).hexdigest()


def decimal_text(value: Decimal) -> str:
    if value == 0:
        return "0"
    text = format(value, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def parse_decimal(value: str, label: str, filename: str, line: int, *, positive: bool = False) -> Decimal:
    try:
        number = Decimal(value)
    except (InvalidOperation, ValueError):
        raise ReviewError("invalid_decimal", f"{label} 不是有效十进制数", file=filename, line=line)
    if not number.is_finite() or number < 0 or (positive and number == 0):
        raise ReviewError("invalid_decimal", f"{label} 必须是{'正' if positive else '非负'}十进制数", file=filename, line=line)
    exponent = number.as_tuple().exponent
    if not isinstance(exponent, int) or number > Decimal("1000000000000") or exponent < -6:
        raise ReviewError("decimal_range", f"{label} 超出允许的数值范围或六位小数精度", file=filename, line=line)
    return number


def parse_date(value: str, label: str, filename: str, line: int) -> date:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ReviewError("invalid_date", f"{label} 必须使用 YYYY-MM-DD", file=filename, line=line)
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ReviewError("invalid_date", f"{label} 必须使用 YYYY-MM-DD", file=filename, line=line)


def validate_currency(value: str, filename: str, line: int) -> None:
    if len(value) != 3 or any(character < "A" or character > "Z" for character in value):
        raise ReviewError("invalid_currency", "币种必须是三个大写英文字母", file=filename, line=line)


def local_windows_drive(path: Path) -> bool:
    drive = path.drive
    if len(drive) != 2 or drive[0] not in ascii_letters or drive[1] != ":":
        return False
    drive_type = ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(path.anchor))  # pyright: ignore[reportAttributeAccessIssue]
    return drive_type in LOCAL_DRIVE_TYPES


def validated_directories(input_dir: Path, output_dir: Path) -> tuple[Path, Path]:
    if os.name != "nt":
        raise ReviewError("unsupported_platform", "本版本只在可验证本地磁盘类型的 Windows 主机上运行", status="unavailable")
    paths = (input_dir, output_dir)
    if any(not path.is_absolute() or ".." in path.parts or str(path).startswith(("//", "\\\\")) for path in paths):
        raise ReviewError("invalid_arguments", "只接受两个本地目录绝对路径", status="unavailable")
    if not all(local_windows_drive(path) for path in paths):
        raise ReviewError("nonlocal_directory", "请使用本地磁盘目录，不使用网络共享或映射网络驱动器", status="unavailable")
    resolved = tuple(path.resolve(strict=True) for path in paths)
    if not all(local_windows_drive(path) for path in resolved):
        raise ReviewError("nonlocal_directory", "解析后的目录不在本地磁盘", status="unavailable")
    source, destination = resolved
    if source == destination or source in destination.parents or destination in source.parents:
        raise ReviewError("overlapping_directories", "输入目录和输出目录必须彼此独立", status="unavailable")
    return source, destination


def snapshot_inputs(root: Path) -> dict[str, bytes]:
    if root.is_symlink() or not root.is_dir():
        raise ReviewError("invalid_input_dir", "输入目录不存在或不是普通目录", status="unavailable")
    snapshots = {}
    for name in INPUT_FILES:
        path = root / name
        try:
            before = path.lstat()
            if stat.S_ISLNK(before.st_mode) or not stat.S_ISREG(before.st_mode):
                raise ReviewError("missing_input", f"缺少普通输入文件 {name}", file=name)
            with path.open("rb") as stream:
                opened = os.fstat(stream.fileno())
                identity = (before.st_dev, before.st_ino)
                if identity != (opened.st_dev, opened.st_ino):
                    raise ReviewError("input_changed", f"读取时输入文件已变化：{name}", file=name)
                payload = stream.read(2_000_001)
                after = os.fstat(stream.fileno())
        except FileNotFoundError:
            raise ReviewError("missing_input", f"缺少普通输入文件 {name}", file=name)
        if len(payload) > 2_000_000:
            raise ReviewError("input_too_large", f"{name} 超过 2 MB", file=name)
        before_state = (opened.st_dev, opened.st_ino, opened.st_size, opened.st_mtime_ns)
        after_state = (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns)
        if before_state != after_state or len(payload) != after.st_size:
            raise ReviewError("input_changed", f"读取时输入文件已变化：{name}", file=name)
        snapshots[name] = payload
    return snapshots


def unique_json_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ReviewError("duplicate_rule_key", "review_rules.json 含重复 JSON 键", file="review_rules.json")
        result[key] = value
    return result


def read_csv_snapshot(payload: bytes, name: str) -> list[dict[str, str]]:
    try:
        stream = io.StringIO(payload.decode("utf-8-sig"), newline="")
    except UnicodeDecodeError:
        raise ReviewError("invalid_encoding", f"{name} 必须是 UTF-8 CSV", file=name)
    with stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames != SCHEMAS[name]:
            raise ReviewError("invalid_header", f"{name} 表头必须与说明完全一致", file=name, line=1)
        rows = []
        try:
            for line, row in enumerate(reader, 2):
                if line > 501:
                    raise ReviewError("row_limit", f"{name} 最多 500 行数据", file=name, line=line)
                if None in row or any(value is None or value.strip() == "" for value in row.values()):
                    raise ReviewError("blank_field", f"{name} 第 {line} 行存在空字段", file=name, line=line)
                if any(any(ord(character) < 32 or ord(character) == 127 for character in value) for value in row.values()):
                    raise ReviewError("control_character", f"{name} 第 {line} 行含控制字符或跨行字段", file=name, line=line)
                if any(len(value) > 128 for value in row.values()):
                    raise ReviewError("field_too_long", f"{name} 第 {line} 行字段超过 128 字符", file=name, line=line)
                clean = {key: value.strip() for key, value in row.items()}
                clean["source"] = f"{name}:{line}"
                rows.append(clean)
        except csv.Error:
            raise ReviewError("invalid_csv", f"{name} 不是有效 CSV", file=name)
    return rows


def load_input(root: Path) -> dict:
    snapshots = snapshot_inputs(root)
    try:
        rules = json.loads(snapshots["review_rules.json"].decode("utf-8"), object_pairs_hook=unique_json_object)
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise ReviewError("invalid_rules", "review_rules.json 必须是 UTF-8 JSON", file="review_rules.json")
    if not isinstance(rules, dict) or set(rules) != RULE_KEYS or not all(isinstance(v, str) for v in rules.values()):
        raise ReviewError("invalid_rules", "review_rules.json 键和值不符合说明", file="review_rules.json")
    review_date = parse_date(rules["review_date"], "review_date", "review_rules.json", 1)
    quantity_tolerance = parse_decimal(rules["quantity_tolerance"], "quantity_tolerance", "review_rules.json", 1)
    price_tolerance = parse_decimal(
        rules["unit_price_tolerance_percent"], "unit_price_tolerance_percent", "review_rules.json", 1
    )
    orders = read_csv_snapshot(snapshots["purchase_orders.csv"], "purchase_orders.csv")
    receipts = read_csv_snapshot(snapshots["goods_receipts.csv"], "goods_receipts.csv")
    invoices = read_csv_snapshot(snapshots["supplier_invoices.csv"], "supplier_invoices.csv")

    seen_po = set()
    for row in orders:
        row_line = int(row["source"].rsplit(":", 1)[1])
        key = (row["po_number"], row["po_line_number"])
        if key in seen_po:
            raise ReviewError("duplicate_po_line", "采购订单行标识重复", file="purchase_orders.csv", line=int(row["source"].rsplit(":", 1)[1]))
        seen_po.add(key)
        validate_currency(row["currency"], "purchase_orders.csv", row_line)
        row["ordered_quantity"] = decimal_text(parse_decimal(row["ordered_quantity"], "ordered_quantity", "purchase_orders.csv", row_line, positive=True))
        row["unit_price"] = decimal_text(parse_decimal(row["unit_price"], "unit_price", "purchase_orders.csv", row_line))
        if parse_date(row["order_date"], "order_date", "purchase_orders.csv", row_line) > review_date:
            raise ReviewError("future_date", "采购订单日期晚于核对日期", file="purchase_orders.csv", line=row_line)

    seen_receipts = set()
    for row in receipts:
        key = (row["receipt_id"], row["receipt_line"])
        if key in seen_receipts:
            raise ReviewError("duplicate_receipt_line", "收货行标识重复", file="goods_receipts.csv", line=int(row["source"].rsplit(":", 1)[1]))
        seen_receipts.add(key)
        row["received_quantity"] = decimal_text(parse_decimal(row["received_quantity"], "received_quantity", "goods_receipts.csv", int(row["source"].rsplit(":", 1)[1]), positive=True))
        if parse_date(row["receipt_date"], "receipt_date", "goods_receipts.csv", int(row["source"].rsplit(":", 1)[1])) > review_date:
            raise ReviewError("future_date", "收货日期晚于核对日期", file="goods_receipts.csv", line=int(row["source"].rsplit(":", 1)[1]))

    seen_invoices = set()
    for row in invoices:
        row_line = int(row["source"].rsplit(":", 1)[1])
        key = (row["invoice_number"], row["invoice_line"])
        if key in seen_invoices:
            raise ReviewError("duplicate_invoice_line", "发票行标识重复", file="supplier_invoices.csv", line=int(row["source"].rsplit(":", 1)[1]))
        seen_invoices.add(key)
        validate_currency(row["currency"], "supplier_invoices.csv", row_line)
        row["invoiced_quantity"] = decimal_text(parse_decimal(row["invoiced_quantity"], "invoiced_quantity", "supplier_invoices.csv", row_line, positive=True))
        row["unit_price"] = decimal_text(parse_decimal(row["unit_price"], "unit_price", "supplier_invoices.csv", row_line))
        if parse_date(row["invoice_date"], "invoice_date", "supplier_invoices.csv", row_line) > review_date:
            raise ReviewError("future_date", "发票日期晚于核对日期", file="supplier_invoices.csv", line=row_line)

    return {
        "version": VERSION,
        "rules": {
            "review_date": review_date.isoformat(),
            "quantity_tolerance": decimal_text(quantity_tolerance),
            "unit_price_tolerance_percent": decimal_text(price_tolerance),
        },
        "input_sha256": {name: digest(snapshots[name]) for name in INPUT_FILES},
        "purchase_orders": orders,
        "goods_receipts": receipts,
        "supplier_invoices": invoices,
    }


def json_digest(value) -> str:
    return sha256(json_bytes(value)).hexdigest()


def json_bytes(value) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")


def compute_matching(intake: dict) -> dict:
    quantity_tolerance = Decimal(intake["rules"]["quantity_tolerance"])
    price_tolerance = Decimal(intake["rules"]["unit_price_tolerance_percent"])
    receipts_by_po = defaultdict(list)
    invoices_by_po = defaultdict(list)
    known = {(row["po_number"], row["po_line_number"]) for row in intake["purchase_orders"]}
    orphan_receipts, orphan_invoices = [], []
    for row in intake["goods_receipts"]:
        key = (row["po_number"], row["po_line_number"])
        (receipts_by_po[key] if key in known else orphan_receipts).append(row)
    for row in intake["supplier_invoices"]:
        key = (row["po_number"], row["po_line_number"])
        (invoices_by_po[key] if key in known else orphan_invoices).append(row)

    results = []
    for order in intake["purchase_orders"]:
        key = (order["po_number"], order["po_line_number"])
        receipts = receipts_by_po[key]
        invoices = invoices_by_po[key]
        ordered = Decimal(order["ordered_quantity"])
        received = sum((Decimal(row["received_quantity"]) for row in receipts), Decimal(0))
        invoiced = sum((Decimal(row["invoiced_quantity"]) for row in invoices), Decimal(0))
        exceptions = []
        if not receipts:
            exceptions.append("缺少收货")
        elif received < ordered - quantity_tolerance:
            exceptions.append("短收")
        elif received > ordered + quantity_tolerance:
            exceptions.append("超收")
        if not invoices:
            exceptions.append("缺少发票")
        elif invoiced > received + quantity_tolerance:
            exceptions.append("发票数量高于收货")
        elif invoiced < received - quantity_tolerance:
            exceptions.append("发票数量低于收货")
        if any(row["sku"] != order["sku"] for row in receipts):
            exceptions.append("收货 SKU 不一致")
        if any(row["sku"] != order["sku"] for row in invoices):
            exceptions.append("发票 SKU 不一致")
        if any(row["currency"] != order["currency"] for row in invoices):
            exceptions.append("发票币种不一致")
        order_price = Decimal(order["unit_price"])
        price_limit = order_price * (Decimal(1) + price_tolerance / Decimal(100))
        if any(row["currency"] == order["currency"] and Decimal(row["unit_price"]) > price_limit for row in invoices):
            exceptions.append("发票单价超差")
        results.append({
            "po_number": key[0],
            "po_line_number": key[1],
            "supplier_id": order["supplier_id"],
            "sku": order["sku"],
            "currency": order["currency"],
            "ordered_quantity": decimal_text(ordered),
            "received_quantity": decimal_text(received),
            "invoiced_quantity": decimal_text(invoiced),
            "po_unit_price": decimal_text(order_price),
            "exceptions": exceptions,
            "sources": [order["source"]] + [r["source"] for r in receipts] + [r["source"] for r in invoices],
        })
    return {
        "version": VERSION,
        "intake_sha256": json_digest(intake),
        "po_lines": results,
        "orphan_receipts": orphan_receipts,
        "orphan_invoices": orphan_invoices,
    }


def read_json_snapshot(path: Path) -> tuple[dict, bytes]:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 8_000_000:
        raise ReviewError("invalid_handoff", f"交接文件无效：{path.name}", file=path.name)
    try:
        raw = path.read_bytes()

        def unique_handoff_object(pairs):
            result = {}
            for key, item in pairs:
                if key in result:
                    raise ReviewError("duplicate_handoff_key", f"{path.name} 含重复 JSON 键", file=path.name)
                result[key] = item
            return result

        value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_handoff_object)
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise ReviewError("invalid_handoff", f"交接文件不是有效 UTF-8 JSON：{path.name}", file=path.name)
    if not isinstance(value, dict):
        raise ReviewError("invalid_handoff", f"交接文件结构无效：{path.name}", file=path.name)
    if raw != json_bytes(value):
        raise ReviewError("noncanonical_handoff", f"交接文件不再是工具写入的规范格式：{path.name}", file=path.name)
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
    finally:
        temporary.unlink(missing_ok=True)
    return path


def current_intake(input_dir: Path) -> dict:
    return load_input(input_dir)


def validate_preflight_receipt(receipt: dict, input_dir: Path, output_dir: Path, current: dict) -> None:
    expected_keys = {"protocol", "status", "code", "input_dir", "output_dir", "input_sha256"}
    if set(receipt) != expected_keys or receipt.get("protocol") != "purchase-three-way-preflight-v1" \
            or receipt.get("status") != "ok" or receipt.get("code") != "validated":
        raise ReviewError("invalid_preflight", "preflight.json 协议或结构无效", file="preflight.json")
    if receipt.get("input_dir") != str(input_dir) or receipt.get("output_dir") != str(output_dir):
        raise ReviewError("preflight_path_mismatch", "预检回执不属于当前输入和输出目录", file="preflight.json")
    if receipt.get("input_sha256") != current["input_sha256"]:
        raise ReviewError("stale_preflight", "原始输入已在预检后变化，请使用新的空输出目录重新预检", file="preflight.json")


def require_preflight(input_dir: Path, output_dir: Path) -> dict:
    receipt_path = output_dir / "preflight.json"
    if not receipt_path.is_file() or receipt_path.is_symlink():
        raise ReviewError("missing_preflight", "缺少本次目录绑定的 preflight.json；请先预检", file="preflight.json")
    receipt = read_json(receipt_path)
    current = current_intake(input_dir)
    validate_preflight_receipt(receipt, input_dir, output_dir, current)
    return current


def require_current_intake(input_dir: Path, output_dir: Path) -> dict:
    intake = read_json(output_dir / "intake.json")
    current = require_preflight(input_dir, output_dir)
    if json_digest(intake) != json_digest(current):
        raise ReviewError("stale_intake", "intake.json 与当前原始输入不一致", file="intake.json")
    return current


def compute_independent_baseline(intake: dict) -> dict:
    """Recompute by scanning raw normalized rows, without matcher indexes or code."""
    quantity_tolerance = Decimal(intake["rules"]["quantity_tolerance"])
    price_tolerance = Decimal(intake["rules"]["unit_price_tolerance_percent"])
    order_identities = [(row["po_number"], row["po_line_number"]) for row in intake["purchase_orders"]]
    results = []
    for order in intake["purchase_orders"]:
        identity = (order["po_number"], order["po_line_number"])
        receipts = [
            row for row in intake["goods_receipts"]
            if (row["po_number"], row["po_line_number"]) == identity
        ]
        invoices = [
            row for row in intake["supplier_invoices"]
            if (row["po_number"], row["po_line_number"]) == identity
        ]
        ordered = Decimal(order["ordered_quantity"])
        received = Decimal(0)
        for row in receipts:
            received += Decimal(row["received_quantity"])
        invoiced = Decimal(0)
        for row in invoices:
            invoiced += Decimal(row["invoiced_quantity"])

        exceptions = []
        if len(receipts) == 0:
            exceptions.append("缺少收货")
        elif ordered - received > quantity_tolerance:
            exceptions.append("短收")
        elif received - ordered > quantity_tolerance:
            exceptions.append("超收")
        if len(invoices) == 0:
            exceptions.append("缺少发票")
        elif invoiced - received > quantity_tolerance:
            exceptions.append("发票数量高于收货")
        elif received - invoiced > quantity_tolerance:
            exceptions.append("发票数量低于收货")
        if [row for row in receipts if row["sku"] != order["sku"]]:
            exceptions.append("收货 SKU 不一致")
        if [row for row in invoices if row["sku"] != order["sku"]]:
            exceptions.append("发票 SKU 不一致")
        if [row for row in invoices if row["currency"] != order["currency"]]:
            exceptions.append("发票币种不一致")
        permitted_price = Decimal(order["unit_price"]) + (
            Decimal(order["unit_price"]) * price_tolerance / Decimal(100)
        )
        matching_currency_prices = [
            Decimal(row["unit_price"]) for row in invoices if row["currency"] == order["currency"]
        ]
        if any(price > permitted_price for price in matching_currency_prices):
            exceptions.append("发票单价超差")
        results.append({
            "po_number": identity[0],
            "po_line_number": identity[1],
            "supplier_id": order["supplier_id"],
            "sku": order["sku"],
            "currency": order["currency"],
            "ordered_quantity": decimal_text(ordered),
            "received_quantity": decimal_text(received),
            "invoiced_quantity": decimal_text(invoiced),
            "po_unit_price": decimal_text(Decimal(order["unit_price"])),
            "exceptions": exceptions,
            "sources": [order["source"]] + [row["source"] for row in receipts] + [row["source"] for row in invoices],
        })

    orphan_receipts = [
        row for row in intake["goods_receipts"]
        if (row["po_number"], row["po_line_number"]) not in order_identities
    ]
    orphan_invoices = [
        row for row in intake["supplier_invoices"]
        if (row["po_number"], row["po_line_number"]) not in order_identities
    ]
    return {
        "version": VERSION,
        "intake_sha256": json_digest(intake),
        "po_lines": results,
        "orphan_receipts": orphan_receipts,
        "orphan_invoices": orphan_invoices,
    }


def verification_for(intake: dict, matching: dict) -> dict:
    expected = compute_independent_baseline(intake)
    if json_digest(matching) != json_digest(expected):
        raise ReviewError("verification_mismatch", "独立复核发现 matching.json 与原始资料不一致", file="matching.json")
    return {
        "version": VERSION,
        "conclusion": "独立复核一致",
        "input_sha256": intake["input_sha256"],
        "intake_sha256": json_digest(intake),
        "matching_sha256": json_digest(matching),
    }


def csv_safe(value: str) -> str:
    return "'" + value if value.startswith(("=", "+", "-", "@")) else value


def publish(input_dir: Path, output_dir: Path) -> Path:
    delivery_paths = [output_dir / name for name in ("核对报告.md", "异常清单.csv", "审计记录.json")]
    if any(path.exists() or path.is_symlink() for path in delivery_paths):
        raise ReviewError("delivery_exists", "交付文件已存在，请使用新的空交付位置", status="unavailable")
    current = current_intake(input_dir)
    preflight, preflight_raw = read_json_snapshot(output_dir / "preflight.json")
    validate_preflight_receipt(preflight, input_dir, output_dir, current)
    intake, intake_raw = read_json_snapshot(output_dir / "intake.json")
    if json_digest(intake) != json_digest(current):
        raise ReviewError("stale_intake", "intake.json 与当前原始输入不一致", file="intake.json")
    matching, matching_raw = read_json_snapshot(output_dir / "matching.json")
    expected_matching = compute_matching(intake)
    if json_digest(matching) != json_digest(expected_matching):
        raise ReviewError("stale_matching", "matching.json 与当前原始资料不一致", file="matching.json")
    verification, verification_raw = read_json_snapshot(output_dir / "verification.json")
    expected_verification = verification_for(intake, matching)
    if json_digest(verification) != json_digest(expected_verification):
        raise ReviewError("stale_verification", "verification.json 与当前交接不一致", file="verification.json")

    exception_rows = [row for row in matching["po_lines"] if row["exceptions"]]
    po_count = len({row["po_number"] for row in intake["purchase_orders"]})
    lines = [
        "# 采购三单核对报告",
        "",
        f"核对日期：{intake['rules']['review_date']}。独立复核一致。",
        f"采购订单 {po_count} 份、订单行 {len(intake['purchase_orders'])} 行、收货行 {len(intake['goods_receipts'])} 行、发票行 {len(intake['supplier_invoices'])} 行。",
        f"订单行异常 {len(exception_rows)} 项；孤立收货 {len(matching['orphan_receipts'])} 行；孤立发票 {len(matching['orphan_invoices'])} 行。",
        "",
        "结果只反映给定本地资料与规则，不构成付款授权、税务或法律意见，也不构成审计鉴证。逐行来源与异常见《异常清单.csv》，哈希见《审计记录.json》。",
        "",
    ]
    with TemporaryDirectory(prefix=".three-way-publish-", dir=output_dir) as temporary:
        stage = Path(temporary)
        report_path = stage / "核对报告.md"
        table_path = stage / "异常清单.csv"
        audit_path = stage / "审计记录.json"
        report_path.write_text("\n".join(lines), encoding="utf-8", newline="\n")
        with table_path.open("x", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(["记录类型", "采购订单号", "采购订单行号", "供应商", "SKU", "币种", "订购数量", "收货数量", "发票数量", "采购单价", "异常", "来源"])
            for row in exception_rows:
                writer.writerow([
                    "订单行", csv_safe(row["po_number"]), csv_safe(row["po_line_number"]), csv_safe(row["supplier_id"]), csv_safe(row["sku"]),
                    row["currency"], row["ordered_quantity"], row["received_quantity"], row["invoiced_quantity"],
                    row["po_unit_price"], "；".join(row["exceptions"]), "；".join(row["sources"]),
                ])
            for row in matching["orphan_receipts"]:
                writer.writerow([
                    "孤立收货", csv_safe(row["po_number"]), csv_safe(row["po_line_number"]), "", csv_safe(row["sku"]),
                    "", "", row["received_quantity"], "", "", "收货引用的采购订单行不存在", row["source"],
                ])
            for row in matching["orphan_invoices"]:
                writer.writerow([
                    "孤立发票", csv_safe(row["po_number"]), csv_safe(row["po_line_number"]), "", csv_safe(row["sku"]),
                    row["currency"], "", "", row["invoiced_quantity"], row["unit_price"],
                    "发票引用的采购订单行不存在", row["source"],
                ])
        write_json(audit_path, {
            "version": VERSION,
            "rules": intake["rules"],
            "input_sha256": intake["input_sha256"],
            "handoff_sha256": {
                "preflight.json": digest(preflight_raw),
                "intake.json": digest(intake_raw),
                "matching.json": digest(matching_raw),
                "verification.json": digest(verification_raw),
            },
            "output_sha256": {"核对报告.md": digest(report_path), "异常清单.csv": digest(table_path)},
            "counts": {
                "po_line_exceptions": len(exception_rows),
                "orphan_receipts": len(matching["orphan_receipts"]),
                "orphan_invoices": len(matching["orphan_invoices"]),
            },
        })
        installed = []
        try:
            for name in ("异常清单.csv", "审计记录.json", "核对报告.md"):
                destination = output_dir / name
                os.link(stage / name, destination)
                installed.append(destination)
        except OSError:
            for destination in reversed(installed):
                destination.unlink(missing_ok=True)
            raise
    return output_dir / "核对报告.md"


def preflight(input_dir: Path, output_dir: Path) -> dict:
    if output_dir.is_symlink() or not output_dir.is_dir():
        raise ReviewError("invalid_output_dir", "输出目录不存在或不是普通目录", status="unavailable")
    if any(output_dir.iterdir()):
        raise ReviewError("output_not_empty", "预检要求使用空输出目录", status="unavailable")
    intake = load_input(input_dir)
    receipt = {
        "protocol": "purchase-three-way-preflight-v1",
        "status": "ok",
        "code": "validated",
        "input_dir": str(input_dir),
        "output_dir": str(output_dir),
        "input_sha256": intake["input_sha256"],
    }
    path = write_json(output_dir / "preflight.json", receipt)
    payload = path.read_bytes()
    return {
        **receipt,
        "absolute_path": str(path),
        "exists": True,
        "format": "json",
        "size_bytes": len(payload),
        "sha256": sha256(payload).hexdigest(),
    }


def run(stage: str, input_dir: Path, output_dir: Path) -> Path | dict:
    if stage == "preflight":
        return preflight(input_dir, output_dir)
    if output_dir.is_symlink() or not output_dir.is_dir():
        raise ReviewError("invalid_output_dir", "输出目录不存在或不是普通目录", status="unavailable")
    if stage == "intake":
        return write_json(output_dir / "intake.json", require_preflight(input_dir, output_dir))
    if stage == "match":
        intake = require_current_intake(input_dir, output_dir)
        return write_json(output_dir / "matching.json", compute_matching(intake))
    if stage == "verify":
        intake = require_current_intake(input_dir, output_dir)
        matching = read_json(output_dir / "matching.json")
        return write_json(output_dir / "verification.json", verification_for(intake, matching))
    if stage == "publish":
        return publish(input_dir, output_dir)
    raise ReviewError("invalid_stage", "未知阶段", status="unavailable")


class ChineseParser(argparse.ArgumentParser):
    def format_usage(self):
        return super().format_usage().replace("usage:", "用法：", 1)

    def format_help(self):
        return (super().format_help().replace("usage:", "用法：", 1)
                .replace("positional arguments:", "阶段：").replace("options:", "选项：")
                .replace("show this help message and exit", "查看帮助并退出"))

    def error(self, message):
        self.print_usage(sys.stderr)
        self.exit(2, "核对停止：阶段或参数无效，请查看 --help。\n")


def parser() -> argparse.ArgumentParser:
    cli = ChineseParser(description="核对采购订单、收货记录和供应商发票")
    cli.add_argument("stage", choices=("preflight", "intake", "match", "verify", "publish"))
    cli.add_argument("--input-dir", required=True, type=Path, help="用户授权的本地输入目录")
    cli.add_argument("--output-dir", required=True, type=Path, help="用户授权的本地输出目录")
    return cli


def main(argv=None) -> int:
    args = parser().parse_args(argv)
    try:
        input_dir, output_dir = validated_directories(args.input_dir, args.output_dir)
        result = run(args.stage, input_dir, output_dir)
        target = result if isinstance(result, Path) else args.input_dir
        print(f"阶段成功：{args.stage}；{target.resolve()}")
        return 0
    except FileExistsError:
        print("核对停止：阶段产物已存在，请勿覆盖", file=sys.stderr)
    except ReviewError as error:
        suffix = f"（{error.file}:{error.line}）" if error.file else ""
        print(f"核对停止：{error}{suffix}", file=sys.stderr)
    except (OSError, ValueError, TypeError, KeyError):
        print("核对停止：无法安全读取输入或写入阶段产物", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
