"""Stage the exact App payload, pack with Agentic Hub CLI, and verify hashes."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

APP = Path(__file__).resolve().parents[1]
SLUG = "gaussian-splatting-studio"
VERSION = "1.0.0"
EXCLUDE = {"__pycache__", ".DS_Store"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--validator-source", type=Path, required=True, help="Pinned official SkillHub source directory.")
    parser.add_argument("--python", required=True, help="Python with official CLI and validator dependencies.")
    parser.add_argument("--output", type=Path, default=APP / "release" / VERSION)
    args = parser.parse_args()

    hub = args.validator_source.resolve()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    path = output / f"{SLUG}-{VERSION}.zip"
    root = Path(__file__).resolve().parents[3]
    with TemporaryDirectory(prefix="gaussian-studio-pack-", dir=output.parent) as temporary:
        work = Path(temporary)
        stage = work / SLUG
        payload = stage / SLUG
        stage.mkdir()
        for name in ("icon.png", "plugin.yaml"):
            shutil.copyfile(APP / name, stage / name)
        if any(path.is_symlink() for path in (APP / SLUG).rglob("*")):
            raise ValueError("Source payload contains a symbolic link")
        shutil.copytree(APP / SLUG, payload, ignore=shutil.ignore_patterns(*EXCLUDE, "*.pyc", "*.pyo"))
        for item in payload.rglob("*"):
            if any(component.startswith(".") for component in item.relative_to(payload).parts):
                raise ValueError(f"Unexpected private payload path: {item.relative_to(payload)}")
        env = {"PYTHONPATH": str(hub / "cli"), "PYTHONDONTWRITEBYTECODE": "1"}
        import os
        env = {**os.environ, **env}
        command = [args.python, "-m", "openjiuwen_agentichub.main"]
        subprocess.run([*command, "validate", str(stage)], check=True, cwd=root, env=env)
        subprocess.run([*command, "pack", str(stage), "--output", str(work)], check=True, cwd=root, env=env)
        source = work / path.name
        prefix = f"{SLUG}-{VERSION}"
        inner = f"{prefix}/{SLUG}/"
        expected = {p.relative_to(payload).as_posix(): digest(p.read_bytes())
                    for p in sorted(payload.rglob("*")) if p.is_file()}
        with ZipFile(source) as archive:
            assert archive.testzip() is None, "ZIP integrity check failed"
            assert len(archive.namelist()) == len(set(archive.namelist()))
            observed = {}
            for member in archive.infolist():
                rel = PurePosixPath(member.filename)
                assert len(rel.parts) >= 2 and rel.parts[0] == prefix and ".." not in rel.parts
                if member.is_dir():
                    continue
                if member.filename.startswith(inner):
                    observed[member.filename.removeprefix(inner)] = digest(archive.read(member))
                elif rel.name in {"plugin.yaml", "icon.png"} and len(rel.parts) == 2:
                    assert archive.read(member) == (stage / rel.name).read_bytes()
                else:
                    raise ValueError(f"Unexpected ZIP member: {rel}")
            assert observed == expected, "Pack output differs from the staged native payload"
        data = source.read_bytes()
        assert len(data) <= 95 * 1024**2
        validator_env = {**env, "PYTHONPATH": str(hub / "marketplace")}
        subprocess.run([
            args.python, "-c",
            "from pathlib import Path; from plugins_market.validation import extract_plugin_metadata;"
            " import sys; result=extract_plugin_metadata(Path(sys.argv[1]).read_bytes());"
            " assert (result['plugin_type'],result['name'],result['version'])"
            " == ('app','gaussian-splatting-studio','1.0.0'); print('Pinned Hub App validator passed')",
            str(source),
        ], cwd=root, check=True, env=validator_env)
        source.replace(path)
        record = {
            "schema_version": 1, "asset_id": f"repo:app:{SLUG}", "type": "app", "name": SLUG,
            "version": VERSION, "zip": path.name, "sha256": digest(data), "payload_sha256": expected,
            "icon_sha256": digest((APP / "icon.png").read_bytes()),
            "test_status": "local-test-package",
        }
        for filename, key in [("SOURCE_REVIEW.md", "source_review_sha256"),
                              ("TEST_REPORT.md", "functional_test_report_sha256")]:
            record[key] = digest((APP / filename).read_bytes())
        temporary_record = work / "artifact.json"
        temporary_record.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temporary_record.replace(output / "artifact.json")
    print(f"{path}\nSHA-256 {record['sha256']}")


if __name__ == "__main__":
    main()
