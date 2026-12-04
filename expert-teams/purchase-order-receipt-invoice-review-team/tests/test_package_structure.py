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
        self.assertEqual(meta["members"], ["leader", "intake", "matcher", "verifier"])
        self.assertIn("skills/three-way-evidence/SKILL.md", files)
        self.assertIn("agents/leader/AGENT.md", files)
        self.assertIn("scripts/review.py", files)
        self.assertIn("scripts/review_tools.py", files)
        self.assertTrue(all(f"agents/{role}/manifest.json" in files for role in meta["members"]))


if __name__ == "__main__":
    unittest.main()
