import importlib.util
import json
import os
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import check_hub_release as release


class ReleaseSelectionTests(unittest.TestCase):
    def test_repository_delivery_paths(self):
        for path in ("releases/skill/demo/1.0.0/demo.zip", "connectors/demo/release/1.0.0/artifact.json",
                     "apps/demo/release/1.0.0/demo.zip", "published/agent-group/demo/1.0.0/demo.zip"):
            with self.subTest(path=path):
                self.assertEqual(release.release_directory(Path(path)), Path(path).parent)
        self.assertIsNone(release.release_directory(Path("connectors/demo/test-packages/1.0.0/demo.zip")))

    def test_delivery_diff_requires_the_public_id_version_and_archive(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            receipt = {"name": "demo", "version": "2.0.0", "zip": "demo.zip", "hub_asset_id": "demo-id"}
            (directory / "artifact.json").write_text(json.dumps(receipt))
            entry = {"version": "2.0.0", "zip": (directory / "demo.zip").as_posix(), "hub_asset_id": "demo-id"}
            release.require_listed_release(directory, {"demo": entry})
            for catalog in ({}, {"demo": dict(entry, version="1.0.0")}, {"demo": dict(entry, hub_asset_id="other")},
                            {"demo": dict(entry, zip="another.zip")}):
                with self.subTest(catalog=catalog), self.assertRaisesRegex(ValueError, "publish and verify"):
                    release.require_listed_release(directory, catalog)

    def test_historical_record_matches_only_the_named_zip(self):
        record = {"artifacts": [{"filename": "demo-local.zip", "sha256": "other"},
                                {"path": "release/1.0.0/demo.zip", "sha256": "delivery"}]}
        self.assertEqual(release.recorded_hashes(record, "demo.zip"), {"delivery"})


@unittest.skipUnless(importlib.util.find_spec("plugins_market"), "requires the pinned Hub validator")
class HubDeliveryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(tmp.name)
        self.directory = Path("apps/demo/release/1.0.0")
        self.directory.mkdir(parents=True)

    def build(self, entry="index.html", checksum=None):
        path = self.directory / "demo.zip"
        wrapper = {"name": "demo", "display_name": "测试应用", "description": "测试静态页面",
                   "version": "1.0.0", "runtime": {"type": "app"}, "metadata": {"author": "fixture"}}
        html = b"<!doctype html><html><head><title>Test</title></head><body>Test</body></html>"
        with zipfile.ZipFile(path, "w") as z:
            z.writestr("demo/plugin.yaml", yaml.safe_dump(wrapper, allow_unicode=True))
            z.writestr("demo/demo/" + entry, html)
        record = {"zip": path.name, "sha256": release.sha(path.read_bytes()),
                  "payload_sha256": {entry: checksum or release.sha(html)}}
        (self.directory / "artifact.json").write_text(json.dumps(record))

    @unittest.skipUnless(importlib.util.find_spec("mcp_package_manifest"), "requires WorkSwarm loader")
    def test_hub_compatible_multi_server_connector_is_rejected_by_host(self):
        from mcp_package_manifest import McpPackageError

        directory = Path("connectors/demo/release/1.0.0")
        directory.mkdir(parents=True)
        archive = directory / "demo.zip"
        wrapper = {"name": "demo", "version": "1.0.0", "runtime": {"type": "agent-mcp"},
                   "display_name": "测试", "description": "测试连接器", "metadata": {"author": "fixture"}}
        manifest = {"id": "demo", "name": "测试", "description": "测试连接器", "version": "1.0.0",
                    "package_type": "mcp", "integration": {"type": "remote-mcp", "file": "mcp.json"}}
        servers = {name: {"url": "https://example.invalid/mcp"} for name in ("one", "two")}
        files = {"manifest.json": json.dumps(manifest).encode(),
                 "mcp.json": json.dumps({"mcpServers": servers}).encode()}
        with zipfile.ZipFile(archive, "w") as z:
            z.writestr("demo/plugin.yaml", yaml.safe_dump(wrapper))
            for name, data in files.items():
                z.writestr("demo/demo/" + name, data)
        record = {"zip": archive.name, "sha256": release.sha(archive.read_bytes()),
                  "payload_sha256": {k: release.sha(v) for k, v in files.items()}}
        (directory / "artifact.json").write_text(json.dumps(record))
        with self.assertRaisesRegex(McpPackageError, "exactly one"):
            release.check_directory(directory)

    def test_static_entry_accepted(self):
        self.build()
        release.check_directory(self.directory)

    def test_missing_html_rejected_by_upstream(self):
        from plugins_market.core.errors import PublishError
        self.build("README.md")
        with self.assertRaisesRegex(PublishError, "index.html"):
            release.check_directory(self.directory)

    def test_stale_payload_record_rejected(self):
        self.build(checksum="0" * 64)
        with self.assertRaisesRegex(ValueError, "payload hash"):
            release.check_directory(self.directory)
