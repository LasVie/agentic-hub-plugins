import asyncio
import csv
import ctypes
from hashlib import sha256
from importlib.util import find_spec
import json
import os
from pathlib import Path
from runpy import run_path
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ASSET = Path(__file__).resolve().parents[1]
PAYLOAD = Path(os.environ.get("THREE_WAY_PAYLOAD", ASSET / ASSET.name))
ADAPTER = PAYLOAD / "scripts/review_tools.py"
LOADER = os.environ.get("WORKSWARM_GROUP_LOADER")
SDK_READY = bool(LOADER and find_spec("openjiuwen"))


class ToolCard:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


class Tool:
    def __init__(self, card):
        self.card = card


def load_adapter():
    modules = {
        "openjiuwen": types.ModuleType("openjiuwen"),
        "openjiuwen.core": types.ModuleType("openjiuwen.core"),
        "openjiuwen.core.foundation": types.ModuleType("openjiuwen.core.foundation"),
        "openjiuwen.core.foundation.tool": types.ModuleType("openjiuwen.core.foundation.tool"),
    }
    modules["openjiuwen.core.foundation.tool"].Tool = Tool
    modules["openjiuwen.core.foundation.tool"].ToolCard = ToolCard
    with patch.dict(sys.modules, modules):
        return run_path(str(ADAPTER))


class NativeToolAdapterTests(unittest.TestCase):
    def setUp(self):
        scratch = ASSET / ".local/test-runs"
        scratch.mkdir(parents=True, exist_ok=True)
        storage = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(storage.cleanup)
        self.root = Path(storage.name)
        self.source = self.root / "输入 目录 $样例"
        self.output = self.root / "输出 目录 &结果"
        self.source.mkdir()
        self.output.mkdir()
        self.write_csv("purchase_orders.csv", [
            ["po_number", "po_line_number", "supplier_id", "sku", "currency", "ordered_quantity", "unit_price", "order_date"],
            ["PO-1", "1", "SUP-1", "SKU-1", "CNY", "2", "10", "2026-11-01"],
        ])
        self.write_csv("goods_receipts.csv", [
            ["receipt_id", "receipt_line", "po_number", "po_line_number", "sku", "received_quantity", "receipt_date"],
            ["GR-1", "1", "PO-1", "1", "SKU-1", "2", "2026-11-02"],
        ])
        self.write_csv("supplier_invoices.csv", [
            ["invoice_number", "invoice_line", "po_number", "po_line_number", "sku", "currency", "invoiced_quantity", "unit_price", "invoice_date"],
            ["INV-1", "1", "PO-1", "1", "SKU-1", "CNY", "2", "10", "2026-11-03"],
        ])
        (self.source / "review_rules.json").write_text(json.dumps({
            "review_date": "2026-11-30", "quantity_tolerance": "0", "unit_price_tolerance_percent": "0"
        }), encoding="utf-8")
        self.adapter = load_adapter()
        self.args = {"input_dir": str(self.source), "output_dir": str(self.output)}

    def write_csv(self, name, rows):
        with (self.source / name).open("w", encoding="utf-8", newline="") as stream:
            csv.writer(stream).writerows(rows)

    def invoke(self, stage, args=None):
        tool = self.adapter["ReviewStageTool"](stage, f"three_way_{stage}", "测试")
        with patch.object(subprocess, "Popen", side_effect=AssertionError("no subprocess")), \
             patch("os.system", side_effect=AssertionError("no shell")):
            return asyncio.run(tool.invoke(self.args if args is None else args))

    def test_fixed_stage_tools_run_the_pipeline_in_process(self):
        preflight = self.invoke("preflight")
        self.assertEqual((preflight["success"], preflight["status"], preflight["code"]), (True, "ok", "validated"))
        self.assertEqual(preflight["protocol"], "purchase-three-way-preflight-v1")
        receipt = self.output / "preflight.json"
        self.assertEqual(preflight["absolute_path"], str(receipt))
        self.assertEqual(preflight["sha256"], sha256(receipt.read_bytes()).hexdigest())
        self.assertEqual(list(self.output.iterdir()), [receipt])
        for stage, filename in (
            ("intake", "intake.json"),
            ("match", "matching.json"),
            ("verify", "verification.json"),
            ("publish", "核对报告.md"),
        ):
            result = self.invoke(stage)
            self.assertTrue(result["success"], result)
            self.assertEqual(result["absolute_path"], str(self.output / filename))
            self.assertEqual(len(result["sha256"]), 64)

    def test_rejects_relative_paths_and_extra_arguments_without_reading_inputs(self):
        for args in (
            {"input_dir": "relative", "output_dir": str(self.output)},
            {**self.args, "stage": "publish"},
        ):
            with self.subTest(args=args):
                result = self.invoke("preflight", args)
                self.assertEqual((result["success"], result["code"]), (False, "invalid_arguments"))
        self.assertEqual(list(self.output.iterdir()), [])

    def test_rejects_same_input_and_output_directory_before_writing(self):
        result = self.invoke("intake", {"input_dir": str(self.source), "output_dir": str(self.source)})
        self.assertEqual((result["success"], result["code"]), (False, "overlapping_directories"))
        self.assertFalse((self.source / "intake.json").exists())

    def test_intake_cannot_run_without_bound_preflight_receipt(self):
        result = self.invoke("intake")
        self.assertEqual((result["success"], result["code"]), (False, "missing_preflight"))
        self.assertEqual(list(self.output.iterdir()), [])

    def test_intake_rejects_source_changed_after_preflight(self):
        self.assertTrue(self.invoke("preflight")["success"])
        with (self.source / "goods_receipts.csv").open("a", encoding="utf-8", newline="") as stream:
            csv.writer(stream).writerow(["GR-2", "1", "PO-1", "1", "SKU-1", "1", "2026-11-04"])
        result = self.invoke("intake")
        self.assertEqual((result["success"], result["code"]), (False, "stale_preflight"))
        self.assertEqual({path.name for path in self.output.iterdir()}, {"preflight.json"})

    def test_non_windows_platform_fails_closed_for_local_drive_contract(self):
        with patch.object(self.adapter["os"], "name", "posix"):
            result = self.invoke("preflight")
        self.assertEqual((result["success"], result["code"]), (False, "unsupported_platform"))
        self.assertEqual(list(self.output.iterdir()), [])

    @unittest.skipUnless(os.name == "nt", "Windows drive classification")
    def test_windows_rejects_mapped_network_drive_before_resolution(self):
        for key in self.args:
            with self.subTest(argument=key), patch.object(
                ctypes.windll.kernel32,
                "GetDriveTypeW",
                side_effect=lambda root: 4 if root.value == "Z:\\" else 3,
            ), patch.object(Path, "resolve", autospec=True) as resolve:
                result = self.invoke("preflight", {**self.args, key: "Z:\\共享目录"})
                self.assertEqual((result["success"], result["code"]), (False, "nonlocal_directory"))
                resolve.assert_not_called()
        self.assertEqual(list(self.output.iterdir()), [])

    @unittest.skipUnless(os.name == "nt", "Windows drive classification")
    def test_windows_rechecks_resolved_drive_before_processing(self):
        target = Path("Z:/共享目录")

        def resolve(path, *, strict=False):
            return target if path == Path(self.args["input_dir"]) else path

        with patch.object(
            ctypes.windll.kernel32,
            "GetDriveTypeW",
            side_effect=lambda root: 4 if root.value == "Z:\\" else 3,
        ), patch.object(Path, "resolve", autospec=True, side_effect=resolve), patch.object(
            Path, "is_dir", side_effect=AssertionError("business input must not be read")
        ):
            result = self.invoke("preflight")
        self.assertEqual((result["success"], result["code"]), (False, "nonlocal_directory"))
        self.assertEqual(list(self.output.iterdir()), [])


@unittest.skipUnless(SDK_READY, "Set WORKSWARM_GROUP_LOADER in a compatible SDK environment")
class NativeLoaderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from openjiuwen.harness.resources.extension_resolver import resolve_agent_template_parts  # pyright: ignore[reportMissingImports]
        from openjiuwen.harness.schema.build_context import BuildContext  # pyright: ignore[reportMissingImports]

        assert LOADER
        loader = run_path(LOADER)["load_agent_group_package"]
        roles = loader(PAYLOAD)
        cls.tools = {}
        for role, spec in roles.items():
            parts = resolve_agent_template_parts(spec, BuildContext(language="cn"))
            cls.tools[role] = {tool.card.name: tool for tool in parts.tools}

    def setUp(self):
        scratch = ASSET / ".local/test-runs"
        scratch.mkdir(parents=True, exist_ok=True)
        storage = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(storage.cleanup)
        self.source = Path(storage.name) / "输入 文件 $样例"
        self.output = Path(storage.name) / "输出 文件 &结果"
        shutil.copytree(PAYLOAD / "examples", self.source)
        self.output.mkdir()
        self.args = {"input_dir": str(self.source), "output_dir": str(self.output)}

    def invoke(self, role, name, args=None):
        tool = self.tools[role][name]
        with patch("subprocess.Popen", side_effect=AssertionError("no subprocess")), \
             patch("os.system", side_effect=AssertionError("no shell")):
            return asyncio.run(tool.invoke(self.args if args is None else args))

    def test_manifest_tool_scopes_and_pipeline_without_a_shell(self):
        self.assertEqual({role: set(tools) for role, tools in self.tools.items()}, {
            "leader": {"three_way_preflight", "three_way_publish"},
            "intake": {"three_way_intake"},
            "matcher": {"three_way_match"},
            "verifier": {"three_way_verify"},
        })
        outcome = self.invoke("leader", "three_way_preflight")
        self.assertEqual((outcome["success"], outcome["status"], outcome["code"]), (True, "ok", "validated"))
        receipt = self.output / "preflight.json"
        self.assertEqual(outcome["absolute_path"], str(receipt))
        self.assertEqual(outcome["sha256"], sha256(receipt.read_bytes()).hexdigest())
        for role, name, filename in (
            ("intake", "three_way_intake", "intake.json"),
            ("matcher", "three_way_match", "matching.json"),
            ("verifier", "three_way_verify", "verification.json"),
            ("leader", "three_way_publish", "核对报告.md"),
        ):
            outcome = self.invoke(role, name)
            self.assertTrue(outcome["success"], outcome)
            report = self.output / filename
            self.assertEqual(outcome["absolute_path"], str(report))
            self.assertEqual(outcome["sha256"], sha256(report.read_bytes()).hexdigest())

    def test_duplicate_invoice_is_readable_and_creates_no_output(self):
        shutil.copyfile(ASSET / "tests/fixtures/duplicate_supplier_invoices.csv", self.source / "supplier_invoices.csv")
        result = self.invoke("leader", "three_way_preflight")
        self.assertEqual(
            (result["success"], result["status"], result["code"], result["file"], result["line"]),
            (False, "rejected", "duplicate_invoice_line", "supplier_invoices.csv", 3),
        )
        self.assertIn("发票行标识重复", result["message"])
        self.assertEqual(list(self.output.iterdir()), [])

    def test_missing_invoice_file_stops_before_member_tasks(self):
        (self.source / "supplier_invoices.csv").unlink()
        result = self.invoke("leader", "three_way_preflight")
        self.assertEqual((result["success"], result["code"], result["file"]), (False, "missing_input", "supplier_invoices.csv"))
        self.assertEqual(list(self.output.iterdir()), [])

    def test_verifier_rejects_canonical_but_changed_matcher_handoff(self):
        self.assertTrue(self.invoke("leader", "three_way_preflight")["success"])
        self.assertTrue(self.invoke("intake", "three_way_intake")["success"])
        self.assertTrue(self.invoke("matcher", "three_way_match")["success"])
        path = self.output / "matching.json"
        matching = json.loads(path.read_text(encoding="utf-8"))
        matching["po_lines"][0]["received_quantity"] = "999"
        json_bytes = run_path(str(PAYLOAD / "scripts/review.py"))["json_bytes"]
        path.write_bytes(json_bytes(matching))
        result = self.invoke("verifier", "three_way_verify")
        self.assertEqual((result["success"], result["code"]), (False, "verification_mismatch"))
        self.assertFalse((self.output / "verification.json").exists())


if __name__ == "__main__":
    unittest.main()
