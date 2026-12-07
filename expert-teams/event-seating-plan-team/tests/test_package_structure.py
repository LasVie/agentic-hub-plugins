import json
from pathlib import Path
from runpy import run_path
import unittest

ASSET = Path(__file__).resolve().parents[1]


class PackageStructureTests(unittest.TestCase):
    def test_payload_contract_covers_all_declared_roles_tools_and_skill(self):
        builder = run_path(str(ASSET / "build_packages.py"))
        meta = json.loads((ASSET / "asset.json").read_text(encoding="utf-8"))
        files = builder["payload_files"](ASSET / meta["name"], meta)
        self.assertEqual(meta["members"], ["leader", "intake", "planner", "verifier"])
        self.assertIn("skills/seating-evidence/SKILL.md", files)
        self.assertIn("agents/leader/AGENT.md", files)
        self.assertEqual([k for k in files if k.endswith("AGENT.md")], ["agents/leader/AGENT.md"])
        self.assertIn("scripts/seating.py", files)
        self.assertIn("scripts/seating_tools.py", files)
        self.assertTrue(all(f"agents/{role}/manifest.json" in files for role in meta["members"]))

    def test_user_facing_text_is_chinese_and_free_of_placeholders(self):
        payload = ASSET / "event-seating-plan-team"
        for path in payload.rglob("*.md"):
            text = path.read_text(encoding="utf-8")
            self.assertRegex(text, r"[一-鿿]", path.name)
            for marker in ("TODO", "TBD", "REPLACE_WITH", "lorem"):
                self.assertNotIn(marker, text, path.name)
        manifest = json.loads((payload / "manifest.json").read_text(encoding="utf-8"))
        self.assertIn("简体中文", manifest["instruction"])


if __name__ == "__main__":
    unittest.main()
