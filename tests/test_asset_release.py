import importlib.util
import io
import json
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("asset_release", Path(__file__).parents[1] / "tools/asset_release.py")
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)


class PackagingContractTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)

    def fixture(self, kind="skill"):
        asset = self.base / kind
        shutil.copytree(release.ROOT / "templates" / kind, asset)
        c = release.read_json(asset / "asset.json")
        c.update(publisher="fixture-author", display_name="Packaging fixture", description="A synthetic fixture for archive contract tests.")
        (asset / "asset.json").write_text(json.dumps(c))
        (asset / "SOURCE_REVIEW.md").write_text("Synthetic test fixture written for archive validation; no upstream implementation copied.")
        (asset / "NATIVE_DESIGN.md").write_text("Synthetic instruction/manifest fixture; not a real plugin or Hub submission.")
        (asset / "TEST_REPORT.md").write_text("Synthetic contract test fixture. These checks do not assert any production plugin functionality.")
        return asset

    def test_market_image_and_single_current_copy_are_verified(self):
        slug, version, public_id = "example-skill", "1.0.0", "test-market-id"
        relative = f"releases/skill/{slug}/{version}/{slug}-{version}.zip"
        item = {"type": "skill", "version": version, "hub_asset_id": public_id, "zip": relative}
        target = self.base / relative
        release.pack(self.fixture(), target.parent)
        icon = b"\x89PNG\r\n\x1a\nfixture"
        with zipfile.ZipFile(target, "a") as archive:
            archive.writestr(f"{slug}/icon.png", icon)
        record = target.parent / "artifact.json"
        data = release.read_json(record)
        data.update(hub_asset_id=public_id, hub_url=f"https://agentichub.openjiuwen.com/assets/{public_id}?version={version}",
                    hub_download_sha256="a" * 64, hub_icon_sha256=release.sha(icon), sha256=release.sha(target.read_bytes()))
        record.write_text(json.dumps(data))
        index = self.base / "published/catalog.json"
        index.parent.mkdir()
        index.write_text(json.dumps({slug: item}))
        self.assertIn(slug, release.published_records(self.base))

        discarded = target.parent.parent / "0.0.1/old.zip"
        discarded.parent.mkdir()
        discarded.touch()
        with self.assertRaisesRegex(ValueError, "unregistered delivery"):
            release.published_records(self.base)
        discarded.unlink()
        old_report = discarded.with_name("TEST_REPORT.md")
        old_report.write_text("Results from the retired edition.")
        with self.assertRaisesRegex(ValueError, "retired release"):
            release.published_records(self.base)
        old_report.unlink()
        discarded.parent.rmdir()

        pending = target.parent.parent / "2.0.0"
        pending.mkdir()
        (pending / "candidate.zip").write_bytes(b"unpublished fixture")
        pending_record = {"version": "2.0.0", "zip": "candidate.zip", "pending_publication_for": public_id}
        (pending / "artifact.json").write_text(json.dumps(pending_record))
        self.assertIn(slug, release.published_records(self.base))
        pending_record["hub_icon_sha256"] = data["hub_icon_sha256"]
        (pending / "artifact.json").write_text(json.dumps(pending_record))
        with self.assertRaisesRegex(ValueError, "superseded delivery"):
            release.published_records(self.base)
        shutil.rmtree(pending)

        data = release.read_json(record)
        data["hub_icon_sha256"] = "0" * 64
        record.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "public icon mismatch"):
            release.published_records(self.base)

    def test_skill_wrapper_has_skill_entry_and_reproducible_bytes(self):
        asset = self.fixture()
        p = release.pack(asset, self.base / "out")
        first = p.read_bytes()
        self.assertEqual(first, release.pack(asset, self.base / "out").read_bytes())
        c, payload = release.inspect_zip(first)
        self.assertEqual(c["runtime"]["type"], "skill")
        self.assertIn("SKILL.md", payload)
        with zipfile.ZipFile(io.BytesIO(first)) as z:
            self.assertIn("example-skill/plugin.yaml", z.namelist())
            self.assertIn("example-skill/example-skill/SKILL.md", z.namelist())

    def test_plugin_uses_manifest_and_matching_version(self):
        asset = self.fixture("plugin")
        p = release.pack(asset, self.base / "out")
        c, payload = release.inspect_zip(p.read_bytes())
        self.assertEqual(c["runtime"]["type"], "agent-plugin")
        self.assertIn("manifest.json", payload)
        m = asset / "example-plugin/manifest.json"
        data = release.read_json(m)
        data["version"] = "9.0.0"
        m.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "version mismatch"):
            release.check_asset(asset)

    def test_declared_missing_skill_rejected(self):
        asset = self.fixture("plugin")
        shutil.rmtree(asset / "example-plugin/skills/example-action")
        with self.assertRaisesRegex(ValueError, "missing"):
            release.check_asset(asset)

    def test_native_plugin_tags_reject_strings_and_incomplete_localization(self):
        asset = self.fixture("plugin")
        path = asset / "example-plugin/manifest.json"
        manifest = release.read_json(path)
        for tags in (["编程教学"], [{"zh": "编程教学"}], [{"zh": "编程教学", "en": " "}],
                     [{"zh": 123, "en": "Teaching"}], None, {"zh": "编程教学", "en": "Teaching"}):
            with self.subTest(tags=tags):
                manifest["tags"] = tags
                path.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "manifest.tags"):
                    release.check_asset(asset)

    def test_localized_native_plugin_tags_preserve_outer_string_tags(self):
        asset = self.fixture("plugin")
        metadata_path = asset / "asset.json"
        metadata = release.read_json(metadata_path)
        metadata["tags"] = ["开发测试"]
        metadata_path.write_text(json.dumps(metadata, ensure_ascii=False), encoding="utf-8")
        path = asset / "example-plugin/manifest.json"
        manifest = release.read_json(path)
        manifest["tags"] = [{"zh": "编程教学", "en": "Programming education"}]
        path.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        archive = release.pack(asset, self.base / "out")
        wrapper, _ = release.inspect_zip(archive.read_bytes())
        self.assertEqual(wrapper["metadata"]["tags"], release.read_json(asset / "asset.json")["tags"])
        self.assertTrue(all(isinstance(tag, str) for tag in wrapper["metadata"]["tags"]))
        with zipfile.ZipFile(archive) as z:
            self.assertEqual(json.loads(z.read("example-plugin/example-plugin/manifest.json"))["tags"], manifest["tags"])

    def test_historical_archive_inspection_retains_string_tag_compatibility(self):
        asset = self.fixture("plugin")
        manifest_path = asset / "example-plugin/manifest.json"
        manifest = release.read_json(manifest_path)
        manifest["tags"] = ["historical-tag"]
        manifest_path.write_text(json.dumps(manifest))
        # Existing ZIPs retain their recorded bytes; only current source checks
        # enforce the native frontend's localized-tag contract before packaging.
        body, _ = release.build_bytes(release.read_json(asset / "asset.json"), manifest_path.parent)
        wrapper, payload = release.inspect_zip(body)
        self.assertEqual(wrapper["name"], "example-plugin")
        self.assertIn("manifest.json", payload)

    def test_declared_traversal_rejected(self):
        asset = self.fixture("plugin")
        f = asset / "example-plugin/manifest.json"
        m = release.read_json(f)
        m["skills"][0]["dir"] = "../other"
        f.write_text(json.dumps(m))
        with self.assertRaisesRegex(ValueError, "unsafe path"):
            release.check_asset(asset)

    def test_unknown_permission_cannot_be_ported(self):
        asset = self.fixture()
        f = asset / "provenance.json"
        p = release.read_json(f)
        p.update(mode="ported", permission_status="unknown")
        f.write_text(json.dumps(p))
        with self.assertRaisesRegex(ValueError, "unknown permission"):
            release.check_asset(asset)

    def test_native_cannot_claim_copied_path(self):
        asset = self.fixture()
        f = asset / "provenance.json"
        p = release.read_json(f)
        p["reused_paths"] = ["SKILL.md"]
        f.write_text(json.dumps(p))
        with self.assertRaisesRegex(ValueError, "copied implementation"):
            release.check_asset(asset)

    def test_team_skill_market_alias(self):
        asset = self.fixture()
        metadata = release.read_json(asset / "asset.json")
        metadata["type"] = "swarmskill"
        (asset / "asset.json").write_text(json.dumps(metadata))
        (asset / "example-skill/SKILL.md").write_text(
            "---\nname: example-skill\ndescription: synthetic\nkind: team-skill\n"
            "roles:\n  - id: author\n  - id: reviewer\n---\n")
        path = release.pack(asset, self.base / "out")
        self.assertEqual(release.inspect_zip(path.read_bytes())[0]["runtime"]["type"], "skill")

    def test_swarm_duplicate_role_ids_rejected(self):
        asset = self.fixture()
        c = release.read_json(asset / "asset.json")
        c["type"] = "swarmskill"
        (asset / "asset.json").write_text(json.dumps(c))
        (asset / "example-skill/SKILL.md").write_text('---\nname: example-skill\ndescription: synthetic\nkind: swarm-skill\nroles:\n  - id: a\n  - id: a\n---\n')
        with self.assertRaisesRegex(ValueError, "duplicate"):
            release.check_asset(asset)

    def test_expert_fields_rejected_in_plugin(self):
        asset = self.fixture("plugin")
        f = asset / "example-plugin/manifest.json"
        m = release.read_json(f)
        m["persona"] = {"dir": "persona"}
        f.write_text(json.dumps(m))
        with self.assertRaisesRegex(ValueError, "expert-only"):
            release.check_asset(asset)

    def test_archive_traversal_rejected_without_extracting(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("../escape", "x")
        with self.assertRaisesRegex(ValueError, "unsafe ZIP"):
            release.inspect_zip(buf.getvalue())

    def test_preflight_rejects_known_vendor_signatures_in_both_zip_forms(self):
        asset = self.fixture("plugin")
        payload = asset / "example-plugin"
        scripts = {
            "web/vendor/mapshaper.js": "(0,eval (source));",
            "vendor/rdkit/RDKit_minimal.js": 'new\nFunction("return 1")();',
        }
        for name, source in scripts.items():
            file = payload / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(source, encoding="utf-8")
        native = self.base / "native.zip"
        with zipfile.ZipFile(native, "w") as archive:
            for file in payload.rglob("*"):
                if file.is_file():
                    archive.write(file, file.relative_to(payload).as_posix())
        with self.assertRaisesRegex(ValueError, "known Hub JavaScript signatures"):
            release.pack(asset, self.base / "out")
        self.assertFalse((self.base / "out").exists())
        metadata, _, _ = release.check_asset(asset)
        wrapped = self.base / "historical.zip"
        wrapped.write_bytes(release.build_bytes(metadata, payload)[0])
        for path in (payload, native, wrapped):
            with self.subTest(path=path), self.assertRaises(ValueError) as error:
                release.preflight(path)
            for filename, reason in zip(scripts, ("eval", "Function")):
                self.assertIn(f"{filename}:1: {reason} dynamic code execution", str(error.exception))

    def test_preflight_matches_published_raw_text_rules(self):
        (self.base / "regex.MJS").write_text("const match = /x/.exec(source);", encoding="utf-8")
        (self.base / "NOTES.md").write_text("Do not ship eval(source).", encoding="utf-8")
        self.assertEqual(release.preflight(self.base)["javascript_files_scanned"], 1)
        (self.base / "regex.MJS").write_text("// old code: eval(source)", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, r"regex\.MJS:1: eval"):
            release.preflight(self.base)

    def test_existing_version_cannot_silently_change(self):
        asset = self.fixture()
        release.pack(asset, self.base / "out")
        f = asset / "example-skill/SKILL.md"
        f.write_text(f.read_text() + "\nA changed instruction.\n")
        with self.assertRaisesRegex(ValueError, "bump version"):
            release.pack(asset, self.base / "out")

    def test_scan_has_no_automatic_permission_grant(self):
        f = self.base / "LICENSE"
        f.write_text("Apache License Version 2.0")
        result = release.audit_upstream(self.base)
        self.assertEqual(result["permission_status"], "unknown")
        self.assertTrue(result["automatic_detection_only"])
        self.assertEqual(len(result["evidence"]), 1)

    def test_ported_permission_record_checks_actual_evidence_bytes(self):
        asset = self.fixture()
        payload = asset / "example-skill"
        evidence = payload / "LICENSE"
        evidence.write_text("Synthetic test-only permission evidence, not a production license.")
        p = release.read_json(asset / "provenance.json")
        p.update(mode="ported", permission_status="verified", reused_paths=["SKILL.md"], sources=[{"url": "https://example.com/test-fixture", "revision": "test-only-fixed-revision", "license_expression": "LicenseRef-TestOnly", "license_evidence": [{"path": "LICENSE", "sha256": "wrong"}]}])
        (asset / "provenance.json").write_text(json.dumps(p))
        with self.assertRaisesRegex(ValueError, "hash mismatch"):
            release.check_asset(asset)
        p["sources"][0]["license_evidence"][0]["sha256"] = release.sha(evidence.read_bytes())
        (asset / "provenance.json").write_text(json.dumps(p))
        release.check_asset(asset)

    def test_payload_symlinks_are_rejected(self):
        asset = self.fixture()
        outside = self.base / "outside.txt"
        outside.write_text("not a payload file")
        (asset / "example-skill/linked.txt").symlink_to(outside)
        with self.assertRaisesRegex(ValueError, "symlink"):
            release.check_asset(asset)

    def test_pack_requires_a_functional_test_report(self):
        asset = self.fixture()
        (asset / "TEST_REPORT.md").unlink()
        with self.assertRaisesRegex(ValueError, "missing"):
            release.pack(asset, self.base / "out")

    def test_main_source_needs_a_corresponding_release_zip(self):
        asset = self.fixture()
        root = self.base / "repo"
        target = root / "skills/example-skill"
        target.parent.mkdir(parents=True)
        shutil.move(str(asset), target)
        with self.assertRaisesRegex(ValueError, "requires a tested release ZIP"):
            release.check_repo(root)

    def test_repo_rejects_misplaced_installation_archives(self):
        for relative in ("plugin-workswarm.zip", "test-packages/batch/plugin-workswarm.zip"):
            with self.subTest(relative=relative), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                archive = root / relative
                archive.parent.mkdir(parents=True, exist_ok=True)
                with zipfile.ZipFile(archive, "w") as z:
                    z.writestr("manifest.json", '{"id":"example-plugin","version":"1.0.0"}')
                with self.assertRaisesRegex(ValueError, "archives in wrong repository location"):
                    release.check_repo(root)


if __name__ == "__main__":
    unittest.main()
