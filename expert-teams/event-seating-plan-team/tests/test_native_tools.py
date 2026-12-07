import asyncio
from importlib.util import find_spec
import json
import os
from pathlib import Path
from runpy import run_path
import shutil
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ASSET = Path(__file__).resolve().parents[1]
PAYLOAD = Path(os.environ.get("SEATING_PAYLOAD", ASSET / ASSET.name))
ADAPTER = PAYLOAD / "scripts/seating_tools.py"
LOADER = os.environ.get("WORKSWARM_GROUP_LOADER")
SDK_READY = bool(LOADER and find_spec("openjiuwen"))
EXPECTED_TOOLS = {
    "leader": {"seating_preflight", "seating_publish"},
    "intake": {"seating_intake"},
    "planner": {"seating_plan"},
    "verifier": {"seating_verify"},
}
PIPELINE = [("leader", "seating_preflight"), ("intake", "seating_intake"), ("planner", "seating_plan"),
            ("verifier", "seating_verify"), ("leader", "seating_publish")]


class ToolCard:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


class Tool:
    def __init__(self, card):
        self.card = card


def fake_sdk():
    modules = {
        "openjiuwen": types.ModuleType("openjiuwen"),
        "openjiuwen.core": types.ModuleType("openjiuwen.core"),
        "openjiuwen.core.foundation": types.ModuleType("openjiuwen.core.foundation"),
        "openjiuwen.core.foundation.tool": types.ModuleType("openjiuwen.core.foundation.tool"),
    }
    modules["openjiuwen.core.foundation.tool"].Tool = Tool
    modules["openjiuwen.core.foundation.tool"].ToolCard = ToolCard
    return patch.dict(sys.modules, modules)


def load_member_tools():
    """Load every declared member tool class through its own wrapper file, as the host does."""
    tools = {}
    with fake_sdk():
        for role in EXPECTED_TOOLS:
            manifest = json.loads((PAYLOAD / "agents" / role / "manifest.json").read_text(encoding="utf-8"))
            tools[role] = {}
            for entry in manifest["tools"]:
                module = run_path(str(PAYLOAD / "agents" / role / entry["file"]))
                tool = module[entry["class"]]()
                tools[role][tool.card.name] = tool
    return tools


class Workspace(unittest.TestCase):
    def setUp(self):
        scratch = ASSET / ".local/test-runs"
        scratch.mkdir(parents=True, exist_ok=True)
        storage = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(storage.cleanup)
        self.root = Path(storage.name)
        self.source = self.root / "输入 目录 $样例"
        self.output = self.root / "输出 目录 &结果"
        shutil.copytree(PAYLOAD / "examples", self.source)
        self.output.mkdir()
        self.args = {"input_dir": str(self.source), "output_dir": str(self.output)}


class NativeToolAdapterTests(Workspace):
    @classmethod
    def setUpClass(cls):
        cls.tools = load_member_tools()

    def invoke(self, role, name, args=None):
        tool = self.tools[role][name]
        with patch("subprocess.Popen", side_effect=AssertionError("no subprocess")), \
             patch("os.system", side_effect=AssertionError("no shell")):
            return asyncio.run(tool.invoke(self.args if args is None else args))

    def test_each_member_gets_only_its_own_tools(self):
        self.assertEqual({role: set(tools) for role, tools in self.tools.items()}, EXPECTED_TOOLS)
        for tools in self.tools.values():
            for tool in tools.values():
                self.assertEqual(tool.card.input_params["required"], ["input_dir", "output_dir"])
                self.assertFalse(tool.card.input_params["additionalProperties"])

    def test_full_pipeline_through_member_tools(self):
        receipts = [self.invoke(role, name) for role, name in PIPELINE]
        self.assertTrue(all(r["success"] for r in receipts), receipts)
        self.assertEqual((receipts[0]["protocol"], receipts[0]["mode"], receipts[0]["code"]),
                         ("event-seating-preflight-v1", "plan", "validated"))
        self.assertIn("按名单编排", receipts[0]["message"])
        for receipt, name in zip(receipts[1:], ("intake.json", "plan.json", "verification.json", "核验报告.md")):
            self.assertEqual(receipt["code"], "stage_complete")
            self.assertEqual(Path(receipt["absolute_path"]).name, name)
            self.assertEqual(len(receipt["sha256"]), 64)

    def test_review_mode_is_announced_by_preflight(self):
        shutil.copy(ASSET / "tests/fixtures/review_seating_chart.csv", self.source / "seating_chart.csv")
        receipt = self.invoke("leader", "seating_preflight")
        self.assertEqual(receipt["mode"], "review")
        self.assertIn("复核已有座位表", receipt["message"])

    def test_rejection_is_structured_and_writes_nothing(self):
        text = (self.source / "guests.csv").read_text(encoding="utf-8").replace("G002,李娜", "G001,李娜")
        (self.source / "guests.csv").write_text(text, encoding="utf-8")
        receipt = self.invoke("leader", "seating_preflight")
        self.assertEqual((receipt["success"], receipt["status"], receipt["code"]), (False, "rejected", "duplicate_guest_id"))
        self.assertEqual((receipt["file"], receipt["line"]), ("guests.csv", 3))
        self.assertIn("告诉用户并结束", receipt["message"])
        self.assertIn("不要手写", receipt["message"])
        self.assertEqual([p.name for p in self.output.iterdir()], ["preflight_rejected.json"])
        retry = self.invoke("leader", "seating_publish")
        self.assertEqual((retry["success"], retry["code"]), (False, "preflight_rejected"))

    def test_receipts_guide_the_next_step_with_real_values(self):
        first = self.invoke("leader", "seating_preflight")
        header = first["task_header"].splitlines()
        self.assertEqual(header, [f"输入目录：{first['input_dir']}", f"输出目录：{first['output_dir']}",
                                  f"预检回执：{first['absolute_path']}"])
        self.assertIn(first["task_header"], first["message"])
        self.assertIn("build_team", first["message"])
        self.invoke("intake", "seating_intake")
        plan = self.invoke("planner", "seating_plan")
        self.assertIn("已安排 40 人，硬性规则违规 0 项，未安排的同桌单元 0 个", plan["message"])
        early = self.invoke("leader", "seating_publish")
        self.assertFalse(early["success"])
        self.assertIn("不要手写", early["message"])
        member = self.invoke("verifier", "seating_verify", {"input_dir": str(PAYLOAD / "examples"), "output_dir": str(self.output)})
        self.assertIn("team-leader", member["message"])

    def test_tool_descriptions_carry_the_rules_without_build_team(self):
        cards = {name: tool.card.description for tools in self.tools.values() for name, tool in tools.items()}
        self.assertIn("build_team", cards["seating_preflight"])
        for name in ("seating_preflight", "seating_publish"):
            self.assertIn("告诉用户并结束", cards[name])
            self.assertIn("手写", cards[name])
        for name in ("seating_intake", "seating_plan", "seating_verify"):
            self.assertIn("team-leader", cards[name])

    def test_member_cannot_switch_to_bundled_examples(self):
        receipt = self.invoke("intake", "seating_intake", {"input_dir": str(PAYLOAD / "examples"), "output_dir": str(self.output)})
        self.assertEqual((receipt["success"], receipt["code"]), (False, "reserved_directory"))
        self.assertIn("自带示例", receipt["message"])

    def test_out_of_order_stage_fails(self):
        receipt = self.invoke("planner", "seating_plan")
        self.assertFalse(receipt["success"])
        self.assertEqual(receipt["code"], "invalid_handoff")

    def test_argument_and_directory_guards(self):
        bad = [
            {"input_dir": str(self.source)},
            {**self.args, "stage": "publish"},
            {"input_dir": "relative", "output_dir": str(self.output)},
            {"input_dir": str(self.source / ".." / "x"), "output_dir": str(self.output)},
            {"input_dir": "\\\\server\\share", "output_dir": str(self.output)},
        ]
        for args in bad:
            with self.subTest(args=args):
                self.assertEqual(self.invoke("leader", "seating_preflight", args)["code"], "invalid_arguments")
        nested = self.source / "out"
        nested.mkdir()
        self.assertEqual(self.invoke("leader", "seating_preflight", {"input_dir": str(self.source), "output_dir": str(nested)})["code"],
                         "overlapping_directories")

    def test_nonlocal_drive_and_non_windows_are_refused(self):
        tool = self.tools["leader"]["seating_preflight"]
        with patch.dict(tool.invoke.__globals__, {"local_drive": lambda path: False}):
            self.assertEqual(asyncio.run(tool.invoke(self.args))["code"], "nonlocal_directory")
        with patch.object(os, "name", "posix"):
            self.assertEqual(asyncio.run(tool.invoke(self.args))["code"], "unsupported_platform")
        self.assertEqual(list(self.output.iterdir()), [])


@unittest.skipUnless(SDK_READY, "Set WORKSWARM_GROUP_LOADER in a compatible SDK environment")
class NativeLoaderTests(Workspace):
    @classmethod
    def setUpClass(cls):
        from openjiuwen.harness.resources.extension_resolver import resolve_agent_template_parts  # pyright: ignore[reportMissingImports]
        from openjiuwen.harness.schema.build_context import BuildContext  # pyright: ignore[reportMissingImports]

        assert LOADER
        roles = run_path(LOADER)["load_agent_group_package"](PAYLOAD)
        cls.tools = {}
        for role, spec in roles.items():
            parts = resolve_agent_template_parts(spec, BuildContext(language="cn"))
            cls.tools[role] = {tool.card.name: tool for tool in parts.tools}

    def test_loader_scopes_and_pipeline_without_a_shell(self):
        self.assertEqual({role: set(tools) for role, tools in self.tools.items()}, EXPECTED_TOOLS)
        for role, name in PIPELINE:
            with patch("subprocess.Popen", side_effect=AssertionError("no subprocess")), \
                 patch("os.system", side_effect=AssertionError("no shell")):
                receipt = asyncio.run(self.tools[role][name].invoke(self.args))
            self.assertTrue(receipt["success"], receipt)
        self.assertTrue((self.output / "核验报告.md").is_file())


if __name__ == "__main__":
    unittest.main()
