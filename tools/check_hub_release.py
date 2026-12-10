"""Check changed canonical releases against the upstream Hub upload contract."""
import argparse
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

from asset_release import KINDS, MAX_BYTES, read_json, require, safe_zip_entries, sha

OWNERS = {"connectors": "agent-mcp", "expert-teams": "agent-group", "experts": "agent-template",
          "system-plugins": "system-plugin", "apps": "app"}


def release_directory(path):
    parts = path.parts
    if len(parts) != 5 or not (path.suffix == ".zip" or path.name == "artifact.json"):
        return None
    if parts[0] == "published" and parts[1] in KINDS.union(OWNERS.values()):
        return path.parent
    if parts[0] == "releases" and parts[1] in KINDS:
        return path.parent
    if parts[0] in OWNERS and parts[2] == "release":
        return path.parent
    return None


def changed_releases(base):
    args = ["git", "diff", "--no-renames", "--name-only", "-z", base, "HEAD"]
    if not base or not base.strip("0"):
        args = ["git", "ls-files", "-z"]
    names = os.fsdecode(subprocess.check_output(args)).split("\0")
    return sorted({d for name in names if (d := release_directory(Path(name))) and d.exists()})


def require_listed_release(directory, catalog):
    """New or updated delivery directories in a PR must be the exact public archive."""
    receipt = read_json(directory / "artifact.json")
    entry = catalog.get(receipt.get("name"), {})
    archive = (directory / receipt["zip"]).as_posix()
    require(receipt.get("hub_asset_id") and entry.get("hub_asset_id") == receipt["hub_asset_id"]
            and entry.get("version") == receipt.get("version") and entry.get("zip") == archive,
            f"{directory}: publish and verify this exact version before submitting the delivery PR")


def recorded_hashes(record, filename):
    # Existing releases use a flat record, a list of artifacts, or named archive records.
    entries = [record, record.get("wrapped", {})]
    for key in ("artifacts", "archives"):
        items = record.get(key, [])
        entries.extend(items.values() if isinstance(items, dict) else items)
    return {entry.get("sha256") for entry in entries if isinstance(entry, dict)
            and any(Path(str(entry.get(k, ""))).name == filename for k in ("zip", "path", "filename"))}


def check_directory(directory):
    from plugins_market.validation import extract_plugin_metadata

    require(release_directory(directory / "artifact.json") == directory, f"{directory}: invalid release path")
    paths = sorted(directory.glob("*.zip"))
    require(len(paths) == 1, f"{directory}: expected one canonical ZIP with artifact.json")
    path, = paths
    record_path = directory / "artifact.json"
    require(not any(p.is_symlink() for p in (*directory.parents, directory, path, record_path)),
            f"{directory}: unexpected symbolic link")
    record = read_json(record_path)
    require(path.stat().st_size <= MAX_BYTES, f"{path}: exceeds repository ZIP limit")
    data = path.read_bytes()
    require(recorded_hashes(record, path.name) == {sha(data)}, f"{path}: recorded ZIP SHA-256 mismatch")
    parts = directory.parts
    kind, slug = (parts[1], parts[2]) if parts[0] in ("releases", "published") else (OWNERS[parts[0]], parts[1])
    version = parts[3]
    metadata = extract_plugin_metadata(data)
    require((metadata["plugin_type"], metadata["name"], metadata["version"]) == (kind, slug, version),
            f"{path}: Hub type/name/version does not match release directory")

    with zipfile.ZipFile(path) as archive:
        entries = safe_zip_entries(archive)
        for entry in entries:
            name = entry.filename.removesuffix("/")
            require(name and all(part not in ("", ".", "..") for part in name.split("/")),
                    f"{path}: noncanonical ZIP member path")
        wrapper, = [f.filename for f in entries if len(Path(f.filename).parts) == 2
                    and f.filename.endswith("/plugin.yaml")]
        prefix = wrapper.split("/")[0] + "/" + slug + "/"
        files = {f.filename[len(prefix):]: f for f in entries if not f.is_dir() and f.filename.startswith(prefix)}
        require(files and {name: sha(archive.read(f)) for name, f in files.items()} == record["payload_sha256"],
                f"{path}: payload hash map differs from the release record")
        if kind == "agent-mcp":
            from mcp_package_manifest import load_mcp_package

            with tempfile.TemporaryDirectory() as temp:
                root = Path(temp) / slug
                for name, member in files.items():
                    target = root / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with archive.open(member) as source, target.open("xb") as dest:
                        shutil.copyfileobj(source, dest)
                loaded = load_mcp_package(root, expected_id=slug)
                manifest = read_json(root / "manifest.json")
                require(loaded.credentials_type == (manifest.get("credentials") or {}).get("type", "none"),
                        f"{path}: host downgraded the declared credentials")
                require(loaded.integration_type != "skill-only" or loaded.skill_dirs,
                        f"{path}: skill-only Connector has no usable Skill")
    print(f"Verified {kind} {slug} {version}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Git base revision for changed release files")
    parser.add_argument("directories", nargs="*", type=Path, help="release paths relative to repository root")
    args = parser.parse_args()
    if not args.directories and args.base is None:
        parser.error("provide release directories or --base")
    directories = args.directories or changed_releases(args.base)
    # Existing pre-policy archives stay in Git history or their original location until individually reconciled.
    # Explicit directory checks also serve local pre-publication package testing.
    is_delivery_diff = args.base is not None and bool(args.base.strip("0"))
    catalog = read_json(Path("published/catalog.json")) if is_delivery_diff and directories else {}
    for directory in directories:
        if is_delivery_diff:
            require_listed_release(directory, catalog)
        check_directory(directory)
    print(f"Checked {len(directories)} release directories")
