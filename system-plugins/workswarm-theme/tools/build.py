"""Convert the built-in themes and build the installable packages (DESIGN.md sections 2 and 12).

    python tools/build.py            convert the themes into workswarm-theme/assets/themes and write dist/*.zip
    python tools/build.py --themes   only refresh workswarm-theme/assets/themes

Besides the standard package, each host overlay in tools/hosts/ gives a package for an older host
(``workswarm-theme-<version>-<suffix>.zip``): the same files with a rewritten manifest.json.

The V1 theme sources stay untouched in theme-sources/.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "workswarm-theme"
KIT = ROOT / "theme-sources"
#: Manifest overlays for older hosts; each one gives an extra package.
HOSTS = ROOT / "tools" / "hosts"
#: Fixed timestamp so the same sources always give the same ZIP.
ZIP_TIME = (2026, 11, 5, 0, 0, 0)
#: Store files and limits from the host's system plugin package guide, section 4.
READMES = ("README.md", "README_EN.md")
STOREFRONT_LIMITS = {"assets/avatar.png": 1024 * 1024, "assets/preview.png": 5 * 1024 * 1024,
                     "README.md": 64 * 1024, "README_EN.md": 64 * 1024}

sys.path.insert(0, str(PACKAGE))
from workswarm_theme import BUILTIN_THEMES, ENGINE_VERSION, PACKAGE_ID  # noqa: E402
from workswarm_theme.convert import convert_pack  # noqa: E402
from workswarm_theme.schema import load_theme_pack  # noqa: E402


def convert_builtin(kit: Path = KIT, output: Path = PACKAGE / "assets" / "themes") -> dict[str, list[str]]:
    """Rewrite workswarm-theme/assets/themes from the V1 sources; return the notes per theme."""
    if output.exists():
        shutil.rmtree(output)
    output.mkdir(parents=True)
    notes: dict[str, list[str]] = {}
    for theme_id in BUILTIN_THEMES:
        pack = load_theme_pack(kit / theme_id, source="builtin")
        if pack.id != theme_id:
            raise SystemExit(f"{theme_id}: theme.json declares {pack.id}")
        notes[theme_id] = convert_pack(pack, output / theme_id)
    return notes


def check_manifests(package: Path = PACKAGE) -> None:
    """Refuse to build when manifest.json and the code disagree on the package id or version."""
    modern = json.loads((package / "manifest.json").read_text(encoding="utf-8"))
    if modern["package"]["id"] != PACKAGE_ID or modern["package"]["version"] != ENGINE_VERSION:
        raise SystemExit("manifest id or version differs from workswarm_theme.PACKAGE_ID / ENGINE_VERSION")


def check_storefront(package: Path = PACKAGE) -> None:
    """Refuse to build when the market files are missing, over their limits or not PNG."""
    modern = json.loads((package / "manifest.json").read_text(encoding="utf-8"))
    if modern["display"].get("avatar") != "assets/avatar.png":
        raise SystemExit("display.avatar must be assets/avatar.png, the only icon SkillHub accepts")
    for name, limit in STOREFRONT_LIMITS.items():
        path = package / name
        if not path.is_file() or path.stat().st_size > limit:
            raise SystemExit(f"{name} is missing or larger than {limit} bytes")
        if name.endswith(".png") and path.read_bytes()[:8] != b"\x89PNG\r\n\x1a\n":
            raise SystemExit(f"{name} is not a PNG file")


def host_manifest(overlay_path: Path) -> tuple[str, bytes]:
    """The suffix and manifest.json of a host overlay: slots dropped, display fields replaced."""
    manifest = json.loads((PACKAGE / "manifest.json").read_text(encoding="utf-8"))
    overlay = json.loads(overlay_path.read_text(encoding="utf-8"))
    dropped = set(overlay.get("drop_slots", ()))
    manifest["ui"]["items"] = [item for item in manifest["ui"]["items"] if item.get("slot") not in dropped]
    manifest["display"].update(overlay.get("display", {}))
    return overlay["suffix"], (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def package_files() -> list[Path]:
    files = [PACKAGE / "manifest.json", *(PACKAGE / name for name in READMES)]
    files += sorted(path for path in (PACKAGE / "workswarm_theme").glob("*.py"))
    files += sorted(path for path in (PACKAGE / "assets").rglob("*") if path.is_file() and path.name != ".DS_Store")
    return files


def build_zip(output_dir: Path = ROOT / "dist", host: Path | None = None) -> Path:
    """Write the standard package, or with ``host`` the package of that host overlay."""
    check_manifests()
    check_storefront()
    output_dir.mkdir(parents=True, exist_ok=True)
    name = f"{PACKAGE_ID}-{ENGINE_VERSION}"
    manifest = None
    if host is not None:
        suffix, manifest = host_manifest(host)
        name = f"{name}-{suffix}"
    target = output_dir / f"{name}.zip"
    with ZipFile(target, "w", ZIP_DEFLATED) as archive:
        for path in package_files():
            info = ZipInfo(path.relative_to(PACKAGE).as_posix(), date_time=ZIP_TIME)
            info.compress_type = ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            data = manifest if manifest is not None and path.name == "manifest.json" and path.parent == PACKAGE else None
            archive.writestr(info, data if data is not None else path.read_bytes())
    return target


def build_all(output_dir: Path = ROOT / "dist") -> list[Path]:
    """Write the standard package and one package per host overlay, then their checksums."""
    targets = [build_zip(output_dir)]
    targets += [build_zip(output_dir, overlay) for overlay in sorted(HOSTS.glob("*.json"))]
    sums = "".join(f"{hashlib.sha256(target.read_bytes()).hexdigest()}  {target.name}\n" for target in targets)
    (output_dir / "SHA256SUMS.txt").write_text(sums, encoding="utf-8")
    return targets


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--themes", action="store_true", help="only convert the built-in themes")
    args = parser.parse_args()
    notes = convert_builtin()
    print(json.dumps(notes, ensure_ascii=False, indent=2))
    if not args.themes:
        for target in build_all():
            print(target)


if __name__ == "__main__":
    main()
