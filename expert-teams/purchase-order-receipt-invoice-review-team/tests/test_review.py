import csv
import ctypes
from hashlib import sha256
import io
import json
import os
from pathlib import Path
from runpy import run_path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ASSET = Path(__file__).resolve().parents[1]
PAYLOAD = Path(os.environ.get("THREE_WAY_PAYLOAD", ASSET / ASSET.name))
SCRIPT = PAYLOAD / "scripts/review.py"


class ThreeWayReviewTests(unittest.TestCase):
    def setUp(self):
        scratch = ASSET / ".local/test-runs"
        scratch.mkdir(parents=True, exist_ok=True)
        storage = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(storage.cleanup)
        self.root = Path(storage.name)
        self.source = self.root / "输入"
        self.output = self.root / "输出"
        self.source.mkdir()
        self.output.mkdir()
        self.write_csv("purchase_orders.csv", [
            ["po_number", "po_line_number", "supplier_id", "sku", "currency", "ordered_quantity", "unit_price", "order_date"],
            ["PO-100", "1", "SUP-1", "SKU-A", "CNY", "10", "5.00", "2026-11-01"],
            ["PO-100", "2", "SUP-1", "SKU-B", "CNY", "5", "20.00", "2026-11-01"],
            ["PO-200", "1", "SUP-2", "SKU-C", "CNY", "2", "100.00", "2026-11-02"],
        ])
        self.write_csv("goods_receipts.csv", [
            ["receipt_id", "receipt_line", "po_number", "po_line_number", "sku", "received_quantity", "receipt_date"],
            ["GR-1", "1", "PO-100", "1", "SKU-A", "6", "2026-11-03"],
            ["GR-2", "1", "PO-100", "1", "SKU-A", "4", "2026-11-04"],
            ["GR-3", "1", "PO-100", "2", "SKU-B", "3", "2026-11-05"],
        ])
        self.write_csv("supplier_invoices.csv", [
            ["invoice_number", "invoice_line", "po_number", "po_line_number", "sku", "currency", "invoiced_quantity", "unit_price", "invoice_date"],
            ["INV-1", "1", "PO-100", "1", "SKU-A", "CNY", "10", "5.02", "2026-11-06"],
            ["INV-2", "1", "PO-100", "2", "SKU-B", "CNY", "4", "22.00", "2026-11-07"],
        ])
        (self.source / "review_rules.json").write_text(json.dumps({
            "review_date": "2026-11-30",
            "quantity_tolerance": "0",
            "unit_price_tolerance_percent": "1.0",
        }, ensure_ascii=False), encoding="utf-8")

    def write_csv(self, name, rows):
        with (self.source / name).open("w", encoding="utf-8", newline="") as stream:
            csv.writer(stream).writerows(rows)

    def append_csv(self, name, row):
        with (self.source / name).open("a", encoding="utf-8", newline="") as stream:
            csv.writer(stream).writerow(row)

    def run_stage(self, stage, success=True):
        result = subprocess.run([
            sys.executable, "-B", str(SCRIPT), stage,
            "--input-dir", str(self.source), "--output-dir", str(self.output),
        ], capture_output=True, text=True, encoding="utf-8")
        if success:
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("成功", result.stdout)
        else:
            self.assertEqual(result.returncode, 2)
            self.assertIn("核对停止", result.stderr)
        return result

    def run_through(self, final_stage):
        stages = ("preflight", "intake", "match", "verify", "publish")
        for stage in stages[:stages.index(final_stage) + 1]:
            self.run_stage(stage)

    def test_pipeline_aggregates_split_documents_and_reports_three_way_exceptions(self):
        for stage in ("preflight", "intake", "match", "verify", "publish"):
            self.run_stage(stage)
        self.assertEqual(
            {path.name for path in self.output.iterdir()},
            {"preflight.json", "intake.json", "matching.json", "verification.json", "核对报告.md", "异常清单.csv", "审计记录.json"},
        )
        matching = json.loads((self.output / "matching.json").read_text(encoding="utf-8"))
        lines = {(row["po_number"], row["po_line_number"]): row for row in matching["po_lines"]}
        self.assertEqual(lines[("PO-100", "1")]["received_quantity"], "10")
        self.assertEqual(lines[("PO-100", "1")]["invoiced_quantity"], "10")
        self.assertEqual(lines[("PO-100", "1")]["exceptions"], [])
        self.assertEqual(lines[("PO-100", "2")]["exceptions"], ["短收", "发票数量高于收货", "发票单价超差"])
        self.assertEqual(lines[("PO-200", "1")]["exceptions"], ["缺少收货", "缺少发票"])
        with (self.output / "异常清单.csv").open(encoding="utf-8-sig", newline="") as stream:
            exceptions = list(csv.DictReader(stream))
        self.assertEqual({(row["采购订单号"], row["采购订单行号"]) for row in exceptions}, {("PO-100", "2"), ("PO-200", "1")})
        report = (self.output / "核对报告.md").read_text(encoding="utf-8")
        self.assertIn("采购订单 2 份、订单行 3 行、收货行 3 行、发票行 2 行", report)
        self.assertIn("独立复核一致", report)
        self.assertIn("审计鉴证", report)
        audit = json.loads((self.output / "审计记录.json").read_text(encoding="utf-8"))
        self.assertEqual(set(audit["input_sha256"]), {
            "purchase_orders.csv", "goods_receipts.csv", "supplier_invoices.csv", "review_rules.json"
        })

    def test_orphan_documents_and_formula_like_identifiers_remain_visible(self):
        self.append_csv("goods_receipts.csv", [
            "GR-X", "1", "PO-X", "9", "SKU-X", "2", "2026-11-08"
        ])
        self.append_csv("supplier_invoices.csv", [
            "INV-X", "1", "PO-X", "9", "SKU-X", "CNY", "2", "8", "2026-11-09"
        ])
        self.append_csv("purchase_orders.csv", [
            "=PO-300", "1", "SUP-3", "SKU-D", "CNY", "1", "9", "2026-11-03"
        ])
        for stage in ("preflight", "intake", "match", "verify", "publish"):
            self.run_stage(stage)
        with (self.output / "异常清单.csv").open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.DictReader(stream))
        self.assertEqual(
            {(row["记录类型"], row["采购订单号"], row["采购订单行号"]) for row in rows if row["记录类型"] != "订单行"},
            {("孤立收货", "PO-X", "9"), ("孤立发票", "PO-X", "9")},
        )
        formula_row = next(row for row in rows if (row["采购订单号"], row["采购订单行号"]) == ("'=PO-300", "1"))
        self.assertEqual(formula_row["异常"], "缺少收货；缺少发票")

    def test_publish_refuses_to_overwrite_any_existing_delivery_file(self):
        self.run_through("verify")
        report = self.output / "核对报告.md"
        report.write_text("保留原文件", encoding="utf-8")
        result = self.run_stage("publish", success=False)
        self.assertIn("已存在", result.stderr)
        self.assertEqual(report.read_text(encoding="utf-8"), "保留原文件")
        self.assertFalse((self.output / "异常清单.csv").exists())
        self.assertFalse((self.output / "审计记录.json").exists())

    def test_unbounded_decimal_is_rejected_before_any_output(self):
        self.write_csv("purchase_orders.csv", [
            ["po_number", "po_line_number", "supplier_id", "sku", "currency", "ordered_quantity", "unit_price", "order_date"],
            ["PO-1", "1", "SUP-1", "SKU-1", "CNY", "1E+1000", "10", "2026-11-01"],
        ])
        result = self.run_stage("preflight", success=False)
        self.assertIn("数值范围", result.stderr)
        self.assertEqual(list(self.output.iterdir()), [])

    def test_duplicate_rule_key_is_rejected_instead_of_silently_overridden(self):
        (self.source / "review_rules.json").write_text(
            '{"review_date":"2026-11-30","review_date":"2026-12-01",'
            '"quantity_tolerance":"0","unit_price_tolerance_percent":"1"}',
            encoding="utf-8",
        )
        result = self.run_stage("preflight", success=False)
        self.assertIn("重复 JSON 键", result.stderr)
        self.assertEqual(list(self.output.iterdir()), [])

    def test_multiline_data_field_is_rejected_before_matching(self):
        self.write_csv("purchase_orders.csv", [
            ["po_number", "po_line_number", "supplier_id", "sku", "currency", "ordered_quantity", "unit_price", "order_date"],
            ["PO-1", "1", "SUP-1", "SKU\nINJECT", "CNY", "1", "10", "2026-11-01"],
        ])
        result = self.run_stage("preflight", success=False)
        self.assertIn("控制字符", result.stderr)
        self.assertEqual(list(self.output.iterdir()), [])

    def test_currency_must_be_a_three_letter_uppercase_code(self):
        self.write_csv("purchase_orders.csv", [
            ["po_number", "po_line_number", "supplier_id", "sku", "currency", "ordered_quantity", "unit_price", "order_date"],
            ["PO-1", "1", "SUP-1", "SKU-1", "=X", "1", "10", "2026-11-01"],
        ])
        result = self.run_stage("preflight", success=False)
        self.assertIn("币种", result.stderr)
        self.assertEqual(list(self.output.iterdir()), [])

    def test_tampered_matching_handoff_cannot_be_verified(self):
        self.run_through("match")
        path = self.output / "matching.json"
        matching = json.loads(path.read_text(encoding="utf-8"))
        matching["po_lines"][0]["received_quantity"] = "999"
        engine = run_path(str(SCRIPT))
        path.write_bytes(engine["json_bytes"](matching))
        result = self.run_stage("verify", success=False)
        self.assertIn("独立复核发现", result.stderr)
        self.assertFalse((self.output / "verification.json").exists())

    def test_match_stage_cannot_bypass_intake_handoff(self):
        result = self.run_stage("match", success=False)
        self.assertIn("交接文件无效", result.stderr)
        self.assertEqual(list(self.output.iterdir()), [])

    def test_csv_rejects_the_501st_data_row(self):
        rows = [["po_number", "po_line_number", "supplier_id", "sku", "currency", "ordered_quantity", "unit_price", "order_date"]]
        rows.extend([f"PO-{index}", "1", "SUP-1", "SKU-1", "CNY", "1", "1", "2026-11-01"] for index in range(501))
        self.write_csv("purchase_orders.csv", rows)
        result = self.run_stage("preflight", success=False)
        self.assertIn("最多 500 行", result.stderr)
        self.assertEqual(list(self.output.iterdir()), [])

    def test_decimal_above_documented_absolute_limit_is_rejected(self):
        self.write_csv("purchase_orders.csv", [
            ["po_number", "po_line_number", "supplier_id", "sku", "currency", "ordered_quantity", "unit_price", "order_date"],
            ["PO-1", "1", "SUP-1", "SKU-1", "CNY", "1000000000001", "1", "2026-11-01"],
        ])
        result = self.run_stage("preflight", success=False)
        self.assertIn("数值范围", result.stderr)
        self.assertEqual(list(self.output.iterdir()), [])

    def test_compact_date_is_rejected_when_contract_requires_iso_calendar_form(self):
        self.write_csv("purchase_orders.csv", [
            ["po_number", "po_line_number", "supplier_id", "sku", "currency", "ordered_quantity", "unit_price", "order_date"],
            ["PO-1", "1", "SUP-1", "SKU-1", "CNY", "1", "1", "20261101"],
        ])
        result = self.run_stage("preflight", success=False)
        self.assertIn("YYYY-MM-DD", result.stderr)
        self.assertEqual(list(self.output.iterdir()), [])

    def test_price_is_not_compared_when_invoice_currency_conflicts(self):
        self.write_csv("supplier_invoices.csv", [
            ["invoice_number", "invoice_line", "po_number", "po_line_number", "sku", "currency", "invoiced_quantity", "unit_price", "invoice_date"],
            ["INV-X", "1", "PO-100", "1", "SKU-A", "USD", "10", "999", "2026-11-06"],
        ])
        self.run_through("match")
        matching = json.loads((self.output / "matching.json").read_text(encoding="utf-8"))
        row = next(item for item in matching["po_lines"] if (item["po_number"], item["po_line_number"]) == ("PO-100", "1"))
        self.assertIn("发票币种不一致", row["exceptions"])
        self.assertNotIn("发票单价超差", row["exceptions"])

    def test_exception_csv_preserves_po_number_and_line_as_separate_columns(self):
        self.write_csv("purchase_orders.csv", [
            ["po_number", "po_line_number", "supplier_id", "sku", "currency", "ordered_quantity", "unit_price", "order_date"],
            ["A/B", "C", "SUP-1", "SKU-1", "CNY", "1", "1", "2026-11-01"],
            ["A", "B/C", "SUP-1", "SKU-2", "CNY", "1", "1", "2026-11-01"],
        ])
        self.write_csv("goods_receipts.csv", [["receipt_id", "receipt_line", "po_number", "po_line_number", "sku", "received_quantity", "receipt_date"]])
        self.write_csv("supplier_invoices.csv", [["invoice_number", "invoice_line", "po_number", "po_line_number", "sku", "currency", "invoiced_quantity", "unit_price", "invoice_date"]])
        self.run_through("publish")
        with (self.output / "异常清单.csv").open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.DictReader(stream))
        self.assertEqual({(row["采购订单号"], row["采购订单行号"]) for row in rows}, {("A/B", "C"), ("A", "B/C")})

    def test_reformatted_handoff_is_rejected_as_changed_raw_evidence(self):
        self.run_through("intake")
        path = self.output / "intake.json"
        value = json.loads(path.read_text(encoding="utf-8"))
        path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        result = self.run_stage("match", success=False)
        self.assertIn("规范格式", result.stderr)
        self.assertFalse((self.output / "matching.json").exists())

    def test_verifier_does_not_call_matcher_implementation(self):
        engine = run_path(str(SCRIPT))
        intake = engine["load_input"](self.source)
        matching = engine["compute_matching"](intake)
        verifier = engine["verification_for"]
        verifier.__globals__["compute_matching"] = lambda value: (_ for _ in ()).throw(
            AssertionError("verifier reused matcher implementation")
        )
        result = verifier(intake, matching)
        self.assertEqual(result["conclusion"], "独立复核一致")

    def test_publish_rolls_back_all_delivery_files_after_write_failure(self):
        self.run_through("verify")
        engine = run_path(str(SCRIPT))
        with patch.object(engine["csv"], "writer", side_effect=OSError("simulated write failure")):
            with self.assertRaises(OSError):
                engine["publish"](self.source, self.output)
        for name in ("核对报告.md", "异常清单.csv", "审计记录.json"):
            self.assertFalse((self.output / name).exists(), name)

    def test_json_handoff_write_failure_leaves_no_final_or_temp_file(self):
        engine = run_path(str(SCRIPT))
        destination = self.output / "handoff.json"
        real_open = io.open

        class FailingWriter:
            def __init__(self, path, *args, **kwargs):
                self.stream = real_open(path, *args, **kwargs)

            def __enter__(self):
                self.stream.__enter__()
                return self

            def __exit__(self, *args):
                return self.stream.__exit__(*args)

            def write(self, data):
                self.stream.write(data[:1])
                raise OSError("simulated handoff write failure")

        with patch("io.open", side_effect=lambda path, *args, **kwargs: FailingWriter(path, *args, **kwargs)):
            with self.assertRaises(OSError):
                engine["write_json"](destination, {"value": 1})
        self.assertFalse(destination.exists())
        self.assertEqual(list(self.output.iterdir()), [])

    def test_parsing_and_hashing_use_the_same_input_snapshot_bytes(self):
        engine = run_path(str(SCRIPT))
        names = ("purchase_orders.csv", "goods_receipts.csv", "supplier_invoices.csv", "review_rules.json")
        snapshot = {name: (self.source / name).read_bytes() for name in names}
        changed = snapshot["purchase_orders.csv"].replace(b",10,5.00,", b",99,5.00,", 1)
        (self.source / "purchase_orders.csv").write_bytes(changed)
        engine["load_input"].__globals__["snapshot_inputs"] = lambda root: snapshot
        intake = engine["load_input"](self.source)
        self.assertEqual(intake["purchase_orders"][0]["ordered_quantity"], "10")
        self.assertEqual(intake["input_sha256"]["purchase_orders.csv"], sha256(snapshot["purchase_orders.csv"]).hexdigest())

    def test_split_invoices_at_exact_quantity_and_price_tolerances_are_accepted(self):
        self.write_csv("purchase_orders.csv", [
            ["po_number", "po_line_number", "supplier_id", "sku", "currency", "ordered_quantity", "unit_price", "order_date"],
            ["PO-T", "1", "SUP-1", "SKU-1", "CNY", "10", "100", "2026-11-01"],
        ])
        self.write_csv("goods_receipts.csv", [
            ["receipt_id", "receipt_line", "po_number", "po_line_number", "sku", "received_quantity", "receipt_date"],
            ["GR-T", "1", "PO-T", "1", "SKU-1", "9.5", "2026-11-02"],
        ])
        self.write_csv("supplier_invoices.csv", [
            ["invoice_number", "invoice_line", "po_number", "po_line_number", "sku", "currency", "invoiced_quantity", "unit_price", "invoice_date"],
            ["INV-T", "1", "PO-T", "1", "SKU-1", "CNY", "4.5", "101", "2026-11-03"],
            ["INV-T", "2", "PO-T", "1", "SKU-1", "CNY", "5", "101", "2026-11-03"],
        ])
        (self.source / "review_rules.json").write_text(json.dumps({
            "review_date": "2026-11-30", "quantity_tolerance": "0.5", "unit_price_tolerance_percent": "1"
        }), encoding="utf-8")
        self.run_through("match")
        matching = json.loads((self.output / "matching.json").read_text(encoding="utf-8"))
        self.assertEqual(matching["po_lines"][0]["invoiced_quantity"], "9.5")
        self.assertEqual(matching["po_lines"][0]["exceptions"], [])

    def test_publish_audit_hashes_the_exact_verified_handoff_snapshot(self):
        self.run_through("verify")
        matching_path = self.output / "matching.json"
        original = matching_path.read_bytes()
        changed = json.loads(original.decode("utf-8"))
        changed["po_lines"][0]["received_quantity"] = "999"
        engine = run_path(str(SCRIPT))
        changed_bytes = engine["json_bytes"](changed)
        original_write_text = Path.write_text

        def mutate_after_report_write(path, *args, **kwargs):
            result = original_write_text(path, *args, **kwargs)
            if path.name == "核对报告.md":
                matching_path.write_bytes(changed_bytes)
            return result

        with patch.object(Path, "write_text", autospec=True, side_effect=mutate_after_report_write):
            engine["publish"](self.source, self.output)
        audit = json.loads((self.output / "审计记录.json").read_text(encoding="utf-8"))
        self.assertEqual(audit["handoff_sha256"]["matching.json"], sha256(original).hexdigest())

    @unittest.skipUnless(os.name == "nt", "Windows drive classification")
    def test_direct_cli_guard_rejects_mapped_network_drive_before_resolution(self):
        engine = run_path(str(SCRIPT))
        with patch.object(
            ctypes.windll.kernel32,
            "GetDriveTypeW",
            side_effect=lambda root: 4 if root.value == "Z:\\" else 3,
        ), patch.object(Path, "resolve", autospec=True) as resolve:
            with self.assertRaises(engine["ReviewError"]) as captured:
                engine["validated_directories"](Path("Z:/共享目录"), self.output)
        self.assertEqual(captured.exception.code, "nonlocal_directory")
        resolve.assert_not_called()


if __name__ == "__main__":
    unittest.main()
