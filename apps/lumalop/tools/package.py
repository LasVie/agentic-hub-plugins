"""Build a clean LumaLop installable ZIP, offline, using the official App CLI."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

APP = Path(__file__).resolve().parents[1]
SLUG = "lumalop"
VERSION = "1.0.0"
PIN = "a74bed0b35f9e00fa7f87737702b122b36b17dd5"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hub-source", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=APP / "release" / VERSION)
    parser.add_argument(
        "--rehearse",
        action="store_true",
        help="Validate without issuing a release record",
    )
    args = parser.parse_args()
    hub = args.hub_source.resolve()
    rev = subprocess.check_output(
        ["git", "-C", str(hub), "rev-parse", "HEAD"], text=True
    ).strip()
    if rev != PIN:
        raise ValueError("Wrong Hub packer revision")
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join(map(str, [hub / "cli", hub / "marketplace"])),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    source = APP / SLUG
    args.output.mkdir(parents=True, exist_ok=True)
    archive = args.output / f"{SLUG}-{VERSION}.zip"
    if archive.exists():
        raise FileExistsError(
            f"Preserve the existing archive. Choose a new output directory: {archive}"
        )
    expected = {}
    with tempfile.TemporaryDirectory(prefix="lumalop-pack-") as tmp:
        stage = Path(tmp) / SLUG
        payload = stage / SLUG
        payload.mkdir(parents=True)
        for name in ["icon.png", "plugin.yaml"]:
            shutil.copyfile(APP / name, stage / name)
        for member in sorted(source.rglob("*")):
            rel = member.relative_to(source)
            if (
                "__pycache__" in rel.parts
                or member.suffix == ".pyc"
                or member.name == ".DS_Store"
            ):
                continue
            if member.is_symlink() or any(p.startswith(".") for p in rel.parts):
                raise ValueError(f"Unexpected runtime entry: {rel}")
            if member.is_file():
                dest = payload / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(member, dest)
                expected[rel.as_posix()] = digest(dest.read_bytes())
        cli = [sys.executable, "-m", "openjiuwen_agentichub.main"]
        subprocess.run(cli + ["validate", str(stage)], env=env, check=True)
        subprocess.run(
            cli + ["pack", str(stage), "--output", str(Path(tmp) / "out")],
            env=env,
            check=True,
        )
        built = Path(tmp) / "out" / archive.name
        root = f"{SLUG}-{VERSION}/"
        prefix = root + SLUG + "/"
        with zipfile.ZipFile(built) as z:
            if z.testzip():
                raise ValueError("ZIP CRC check failed")
            members = [entry.filename for entry in z.infolist() if not entry.is_dir()]
            expected_members = {root + "icon.png", root + "plugin.yaml"} | {
                prefix + name for name in expected
            }
            if len(members) != len(set(members)) or set(members) != expected_members:
                raise ValueError("Packaged paths do not match the source")
            for rel, sha in expected.items():
                if digest(z.read(prefix + rel)) != sha:
                    raise ValueError(f"Payload mismatch: {rel}")
            if z.read(root + "icon.png") != z.read(prefix + "assets/app-icon.png"):
                raise ValueError("Marketplace and runtime icons differ")
        validator = (
            "from plugins_market.validation import extract_plugin_metadata; "
            "from pathlib import Path; import sys; "
            "m=extract_plugin_metadata(Path(sys.argv[1]).read_bytes()); "
            "assert (m['plugin_type'],m['name'],m['version'])==('app','lumalop','1.0.0')"
        )
        subprocess.run(
            [sys.executable, "-c", validator, str(built)], env=env, check=True
        )
        record = {
            "schema_version": 1,
            "asset_id": "repo:app:lumalop",
            "name": SLUG,
            "type": "app",
            "display_name": "绒光修图 · LumaLop",
            "version": VERSION,
            "task_id": "AH-20261211-lumalop",
            "zip": archive.name,
            "sha256": digest(built.read_bytes()),
            "payload_sha256": expected,
            "icon_sha256": expected["assets/app-icon.png"],
            "hub_validator_revision": PIN,
        }
        if not args.rehearse:
            for field, name in [
                ("source_review_sha256", "SOURCE_REVIEW.md"),
                ("functional_test_report_sha256", "TEST_REPORT.md"),
            ]:
                record[field] = digest((APP / name).read_bytes())
        shutil.copyfile(built, archive)
        if not args.rehearse:
            (args.output / "artifact.json").write_text(
                json.dumps(record, ensure_ascii=False, indent=2) + "\n"
            )
        print(f"{archive}: {record['sha256']} ({len(expected)} verified payload files)")


if __name__ == "__main__":
    main()
