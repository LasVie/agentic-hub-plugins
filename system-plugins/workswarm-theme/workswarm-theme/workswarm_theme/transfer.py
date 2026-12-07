"""Theme import, backup export and restore (DESIGN.md section 4.4).

The host hands an import over as ``.uploads/<id>`` inside the data directory and deletes it when the
handler returns, so the handler only moves it to ``incoming/``; everything else here runs in a
worker thread afterwards. ZIP handling reuses the V1 guards from ``archive.py``.
"""

from __future__ import annotations

import json
import shutil
import stat
import tempfile
import time
import zipfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any
from uuid import uuid4

from . import ENGINE_VERSION
from .archive import MAX_ARCHIVE_BYTES, MAX_ENTRY_RATIO, _entry_parts, extract_theme_archive
from .catalog import THEMES_DIR, Catalog
from .convert import convert_pack
from .schema import MANIFEST_NAME, VERSION_RE, MAX_FILE_BYTES, MAX_PACK_BYTES, ThemePack, ThemeValidationError, load_theme_pack

INCOMING_DIR = "incoming"
EXPORTS_DIR = "exports"
BACKUP_FILE = "backup.json"
BACKUP_FORMAT = "workswarm-theme-backup"
#: The backup holds the settings and the imported themes, not the built-in ones.
BACKUP_NAME = "WorkSwarm 主题壁纸设置备份.zip"
MAX_BACKUP_FILES = 4000


def stage_upload(data_root: Path, descriptor: dict[str, Any]) -> Path:
    """Move the host's upload directory out of its reach; a rename on one disk is instant."""
    source = (data_root / descriptor["path"]).resolve()
    if not source.is_relative_to(data_root.resolve()) or not source.is_dir():
        raise ThemeValidationError(["导入的文件不可用"])
    target = data_root / INCOMING_DIR / descriptor["upload_id"]
    target.parent.mkdir(parents=True, exist_ok=True)
    source.rename(target)
    return target


def _theme_root(folder: Path) -> Path:
    """The folder holding theme.json: the upload itself or its only sub-folder."""
    current = folder
    for _ in range(2):
        if (current / MANIFEST_NAME).is_file():
            return current
        children = [child for child in current.iterdir() if not child.name.startswith(".")]
        if len(children) != 1 or not children[0].is_dir():
            break
        current = children[0]
    raise ThemeValidationError([f"文件夹根目录（或唯一的子文件夹）中必须包含 {MANIFEST_NAME}"])


def install_pack(pack: ThemePack, data_root: Path) -> list[str]:
    """Convert and validate privately before replacing the complete per-ID directory."""
    themes = data_root / "public" / THEMES_DIR
    themes.mkdir(parents=True, exist_ok=True)
    target = themes / pack.id
    work = Path(tempfile.mkdtemp(prefix=".install-", dir=data_root))
    candidate, previous = work / "candidate", work / "previous"
    try:
        notes = convert_pack(pack, candidate / pack.version)
        load_theme_pack(candidate / pack.version, source="imported")
        if target.exists():
            target.rename(previous)
        try:
            candidate.rename(target)
        except OSError:
            if previous.exists():
                previous.rename(target)
            raise
        if previous.exists():
            shutil.rmtree(previous, ignore_errors=True)
        return notes + pack.warnings
    finally:
        # If even rollback fails, preserve the previous copy for recovery.
        if not previous.exists():
            shutil.rmtree(work, ignore_errors=True)


def remove_theme(data_root: Path, theme_id: str) -> None:
    target = data_root / "public" / THEMES_DIR / theme_id
    if target.is_dir() and not target.is_symlink():
        shutil.rmtree(target)


# ── backup ──────────────────────────────────────────────────────────────


def build_backup(data_root: Path, prefs: dict[str, Any], catalog: Catalog) -> str:
    """Write the backup ZIP under ``exports/`` and return its path relative to the data directory."""
    exports = data_root / EXPORTS_DIR
    if exports.exists():
        shutil.rmtree(exports)
    exports.mkdir(parents=True)
    imported = [theme for theme in catalog.ordered() if theme.source == "imported"]
    summary = {
        "format": BACKUP_FORMAT, "version": 1, "engine": ENGINE_VERSION,
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "prefs": prefs, "themes": [{"id": theme.id, "version": theme.pack.version} for theme in imported],
    }
    target = exports / "backup.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(BACKUP_FILE, json.dumps(summary, ensure_ascii=False, indent=2))
        for theme in imported:
            for item in theme.pack.files:
                archive.write(theme.pack.root / item.path, f"{THEMES_DIR}/{theme.id}/{item.path}")
    return f"{EXPORTS_DIR}/backup.zip"


def _extract_backup(archive_path: Path, workdir: Path) -> Path:
    if archive_path.stat().st_size > MAX_ARCHIVE_BYTES:
        raise ThemeValidationError(["设置备份文件超过 200 MiB"])
    try:
        bundle = zipfile.ZipFile(archive_path)
    except zipfile.BadZipFile as exc:
        raise ThemeValidationError(["文件不是有效的 ZIP 压缩包"]) from exc
    with bundle:
        entries = []
        total = 0
        for info in bundle.infolist():
            if info.is_dir():
                continue
            if stat.S_ISLNK(info.external_attr >> 16) or info.flag_bits & 0x1:
                raise ThemeValidationError(["设置备份中不能包含符号链接或加密条目"])
            parts = _entry_parts(info)
            if parts is None:
                continue
            if info.file_size > MAX_FILE_BYTES or (
                    info.compress_size and info.file_size / info.compress_size > MAX_ENTRY_RATIO
                    and info.file_size > 1024 * 1024):
                raise ThemeValidationError([f"设置备份中的文件异常：{info.filename}"])
            total += info.file_size
            entries.append((info, parts))
        if len(entries) > MAX_BACKUP_FILES or total > MAX_PACK_BYTES:
            raise ThemeValidationError(["设置备份过大"])
        root = workdir / "backup"
        for info, parts in entries:
            target = root.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(info) as source, open(target, "wb") as handle:
                shutil.copyfileobj(source, handle, 1024 * 1024)
        return root


@dataclass(frozen=True)
class ThemeConflict:
    theme_id: str
    name: str
    local_name: str
    source: str
    local_version: str
    incoming_version: str
    # Replacing a pack under the same version must also invalidate an earlier confirmation.
    directory_stamp: tuple[int, int]


@dataclass
class PreparedTransfer:
    workspace: tempfile.TemporaryDirectory
    prefs: dict[str, Any]
    packs: list[ThemePack]
    errors: list[str]

    def conflicts(self, data_root: Path, catalog: Catalog) -> tuple[ThemeConflict, ...]:
        conflicts = []
        for pack in self.packs:
            local = catalog.get(pack.id)
            directory = data_root / "public" / THEMES_DIR / pack.id
            if directory.is_dir():
                versions = sorted(p.name for p in directory.iterdir() if p.is_dir() and VERSION_RE.fullmatch(p.name))
                version = "、".join(versions) or "版本未知"
                source = "官方主题修改版" if local and local.overrides_builtin else "已导入"
                name = local.pack.name if local and local.source == "imported" else pack.id
            elif local and local.source == "builtin":
                directory = local.location
                version, name, source = local.pack.version, local.pack.name, "官方内置"
            else:
                broken = next((f for f in catalog.failures if f.source == "builtin" and f.name == pack.id), None)
                if broken is None:
                    continue
                directory, name, version, source = broken.location, broken.name, "版本未知", "官方内置"
            st = directory.stat()
            conflicts.append(ThemeConflict(pack.id, pack.name, name, source, version, pack.version,
                                           (st.st_ino, st.st_mtime_ns)))
        return tuple(conflicts)

    def install(self, data_root: Path) -> tuple[list[str], list[str]]:
        restored, messages = [], self.errors.copy()
        for pack in self.packs:
            try:
                install_pack(pack, data_root)
                restored.append(pack.id)
            except ThemeValidationError as exc:
                messages.append(f"{pack.id}：{'；'.join(exc.errors[:2])}")
            except OSError as exc:
                messages.append(f"{pack.id}：{exc}")
        return restored, messages


@dataclass(frozen=True)
class PendingTransfer:
    action: str
    plan: PreparedTransfer
    conflicts: tuple[ThemeConflict, ...]
    token: str = field(default_factory=lambda: uuid4().hex)


def prepare_import(staged: Path) -> PreparedTransfer:
    """Keep the validated upload privately until the user confirms or cancels."""
    workspace = tempfile.TemporaryDirectory(prefix=".import-", dir=staged.parent)
    try:
        upload = Path(workspace.name) / "upload"
        staged.rename(upload)
        entries = [p for p in upload.iterdir() if not p.name.startswith(".")]
        if len(entries) == 1 and entries[0].is_file() and entries[0].suffix.lower() == ".zip":
            unpacked = Path(workspace.name) / "unpacked"
            unpacked.mkdir()
            source = extract_theme_archive(entries[0], unpacked)
        else:
            source = _theme_root(upload)
        pack = load_theme_pack(source, source="imported")
        return PreparedTransfer(workspace, {}, [pack], [])
    except BaseException:
        workspace.cleanup()
        raise
    finally:
        shutil.rmtree(staged, ignore_errors=True)


def prepare_backup(staged: Path) -> PreparedTransfer:
    """Read the uploaded files into a private workspace before changing any installed pack or setting."""
    workspace = tempfile.TemporaryDirectory(prefix=".restore-", dir=staged.parent)
    try:
        entries = [path for path in staged.rglob("*") if path.is_file()]
        if len(entries) != 1 or entries[0].suffix.lower() != ".zip":
            raise ThemeValidationError(["请选择导出的设置备份文件（.zip）"])
        root = _extract_backup(entries[0], Path(workspace.name))
        try:
            summary = json.loads((root / BACKUP_FILE).read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise ThemeValidationError(["设置备份中缺少有效的 backup.json"]) from exc
        if not isinstance(summary, dict) or summary.get("format") != BACKUP_FORMAT or summary.get("version") != 1:
            raise ThemeValidationError(["这不是主题壁纸的设置备份文件"])
        plan = PreparedTransfer(workspace, summary.get("prefs") or {}, [], [])
        ids = set()
        themes_dir = root / THEMES_DIR
        for folder in sorted(themes_dir.iterdir()) if themes_dir.is_dir() else []:
            if not folder.is_dir():
                continue
            try:
                pack = load_theme_pack(folder, source="imported")
            except ThemeValidationError as exc:
                plan.errors.append(f"{folder.name}：{'；'.join(exc.errors[:2])}")
                continue
            if pack.id in ids:
                raise ThemeValidationError([f"备份中有多个主题包使用同一 ID（{pack.id}），无法恢复。"])
            ids.add(pack.id)
            plan.packs.append(pack)
        return plan
    except BaseException:
        workspace.cleanup()
        raise
    finally:
        shutil.rmtree(staged, ignore_errors=True)


def page_relative(path: str) -> str:
    return PurePosixPath(path).as_posix()
