"""Build or verify the local native and official Agentic Hub archives."""
import argparse
import ast
from hashlib import sha256
import json
from pathlib import Path
import stat
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_STORED, ZipFile, ZipInfo

ASSET = Path(__file__).resolve().parent
CLI_VERSION = "0.0.1"
CLI_COMMIT = "c8ee4ef44be0453470114aa5a19f4e1017462907"


def digest(data):
    return sha256(data).hexdigest()


def simple_frontmatter(text):
    values = {}
    for line in text.splitlines():
        if not line.strip():
            continue
        key, separator, value = line.partition(":")
        if not separator:
            raise ValueError("Invalid skill frontmatter")
        values[key.strip()] = value.strip()
    return values


def wrapper_yaml(meta):
    lines = [
        f"name: {meta['name']}",
        f"version: {json.dumps(meta['version'])}",
        f"display_name: {json.dumps(meta['display_name'], ensure_ascii=False)}",
        f"description: {json.dumps(meta['description'], ensure_ascii=False)}",
        "runtime:",
        "  type: agent-group",
        "metadata:",
        f"  author: {json.dumps(meta['publisher'], ensure_ascii=False)}",
        f"  tags: {json.dumps(meta['tags'], ensure_ascii=False)}",
    ]
    return ("\n".join(lines) + "\n").encode("utf-8")


def payload_files(root, meta):
    files = {}
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root)
        if path.is_symlink() or any(part.startswith(".") or part == "__pycache__" for part in rel.parts):
            raise ValueError(f"Invalid payload path: {rel}")
        if path.is_file():
            if path.suffix not in {".md", ".json", ".csv", ".py"}:
                raise ValueError(f"Unexpected file type: {rel}")
            key = rel.as_posix()
            files[key] = path.read_bytes()
            if "[TODO" in files[key].decode("utf-8"):
                raise ValueError(f"Unfinished payload: {rel}")
    manifest = json.loads(files["manifest.json"])
    expected = (meta["name"], meta["version"], "agent_group", meta["display_name"], meta["members"])
    actual = (manifest["name"], manifest["version"], manifest["package_type"], manifest["display_name"]["zh"], manifest["agents"])
    if actual != expected or len(set(meta["members"])) != len(meta["members"]) or "leader" not in meta["members"]:
        raise ValueError("Incorrect native group identity or roster")
    for role in manifest["agents"]:
        base = f"agents/{role}/"
        member = json.loads(files[base + "manifest.json"])
        if (member["name"], member["package_type"], member["persona"]["dir"]) != (role, "agent_template", "persona"):
            raise ValueError(f"Invalid member manifest: {role}")
        if base + f"persona/{role}.md" not in files or ((base + "AGENT.md" in files) != (role == "leader")):
            raise ValueError(f"Invalid persona or AGENT.md: {role}")
        if not all(member[key][lang].strip() for key in ("display_name", "display_description") for lang in ("zh", "en")):
            raise ValueError(f"Missing member display metadata: {role}")
        for tool in member.get("tools", []):
            tool_key = base + tool["file"]
            if tool_key not in files:
                raise ValueError(f"Missing member tool: {tool_key}")
            tree = ast.parse(files[tool_key].decode("utf-8"), filename=tool_key)
            if tool["class"] not in {node.name for node in tree.body if isinstance(node, ast.ClassDef)}:
                raise ValueError(f"Missing tool class: {role}/{tool['class']}")
    skills = {Path(key).parent.name for key in files if key.startswith("skills/") and key.endswith("/SKILL.md")}
    if set(manifest["skills"]) != skills:
        raise ValueError("Declared skills do not match payload")
    for skill in manifest["skills"]:
        opening, frontmatter, body = files[f"skills/{skill}/SKILL.md"].decode("utf-8").split("---", 2)
        info = simple_frontmatter(frontmatter)
        if opening or not body.strip() or info["name"] != skill or not info["description"].strip():
            raise ValueError(f"Invalid skill: {skill}")
    if not files["README.md"].strip() or not {"scripts/seating.py", "scripts/seating_tools.py"}.issubset(files):
        raise ValueError("Missing README or runtime scripts")
    return files


def verify_zip(path, expected):
    with ZipFile(path) as archive:
        entries = archive.infolist()
        names = [entry.filename for entry in entries]
        if len(names) != len({name.casefold() for name in names}) or set(names) != set(expected):
            raise ValueError(f"{path.name}: file list mismatch")
        if path.stat().st_size > 95 * 1024**2 or len(entries) > 1000 or sum(entry.file_size for entry in entries) > 512 * 1024**2:
            raise ValueError(f"{path.name}: size or count limit exceeded")
        for entry in entries:
            key = entry.filename
            if any(part in ("", ".", "..") for part in key.split("/")) or ":" in key or "\\" in key:
                raise ValueError(f"Unsafe name: {key}")
            if stat.S_ISLNK(entry.external_attr >> 16) or entry.file_size > 50 * max(entry.compress_size, 1):
                raise ValueError(f"Unsafe entry type or ratio: {key}")
            if archive.read(entry) != expected[key]:
                raise ValueError(f"Source and ZIP differ: {key}")
    return {"path": path.relative_to(ASSET).as_posix(), "sha256": digest(path.read_bytes())}


def build(destinations, slug, wrapper, payload, scratch):
    if any(path.exists() for path in destinations.values()):
        raise ValueError("Archives already exist; use --verify instead of overwriting")
    with TemporaryDirectory(prefix="seating-pack-", dir=scratch) as folder:
        root = Path(folder)
        stage = root / "stage"
        staged = {"plugin.yaml": wrapper, **{f"{slug}/{key}": value for key, value in payload.items()}}
        for key, data in staged.items():
            path = stage / key
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        cli = [sys.executable, "-B", "-m", "openjiuwen_agentichub.main"]
        subprocess.run([*cli, "validate", str(stage)], check=True)
        subprocess.run([*cli, "pack", str(stage), "--output", str(root / "wrapped")], check=True)
        zipped, = (root / "wrapped").glob("*.zip")
        native = root / "native.zip"
        with ZipFile(native, "w", compression=ZIP_STORED) as archive:
            for key, data in payload.items():
                archive.writestr(ZipInfo(key), data)
        for name, path in {"wrapper": zipped, "native": native}.items():
            destination = destinations[name]
            destination.parent.mkdir(parents=True, exist_ok=True)
            with destination.open("xb") as stream:
                stream.write(path.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scratch", type=Path)
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--record", action="store_true", help="Record archive and review hashes after testing")
    args = parser.parse_args()
    if not args.verify and not args.scratch:
        parser.error("--scratch is required for a fresh build")
    meta = json.loads((ASSET / "asset.json").read_bytes())
    slug, version = meta["name"], meta["version"]
    payload = payload_files(ASSET / slug, meta)
    wrapper = wrapper_yaml(meta)
    prefix = f"{slug}-{version}"
    release = ASSET / "release" / version
    paths = {
        "wrapper": release / f"{prefix}-agent-group.zip",
        "native": ASSET / "test-packages" / f"{prefix}-native.zip",
    }
    if not args.verify:
        build(paths, slug, wrapper, payload, args.scratch)
    expected_wrapper = {f"{prefix}/plugin.yaml": wrapper, **{
        f"{prefix}/{slug}/{key}": value for key, value in payload.items()
    }}
    archives = {
        "wrapper": verify_zip(paths["wrapper"], expected_wrapper),
        "native": verify_zip(paths["native"], payload),
    }
    if args.record:
        artifact = {
            "name": slug,
            "version": version,
            "type": "agent-group",
            "official_cli_version": CLI_VERSION,
            "official_cli_ref": CLI_COMMIT,
            "archives": archives,
            "payload_sha256": {key: digest(value) for key, value in payload.items()},
            "source_review_sha256": digest((ASSET / "SOURCE_REVIEW.md").read_bytes()),
            "test_report_sha256": digest((ASSET / "TEST_REPORT.md").read_bytes()),
        }
        release.mkdir(parents=True, exist_ok=True)
        with (release / "artifact.json").open("w", encoding="utf-8", newline="\n") as stream:
            stream.write(json.dumps(artifact, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps(archives, indent=2))


if __name__ == "__main__":
    main()
