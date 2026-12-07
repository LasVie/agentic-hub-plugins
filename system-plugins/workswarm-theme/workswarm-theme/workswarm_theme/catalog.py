"""Built-in and imported themes (DESIGN.md sections 2 and 5).

Built-in themes ship converted under the package ``assets/themes/<id>/``; imported themes are
converted into the data directory ``public/themes/<id>/<version>/``. Both are re-validated with
the V1 checker when the catalog loads, so a damaged copy is listed with its errors instead of shown.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from . import BUILTIN_THEMES
from .schema import ID_RE, MANIFEST_NAME, VERSION_RE, ThemePack, ThemeValidationError, load_theme_pack

THEMES_DIR = "themes"


@dataclass(frozen=True)
class Theme:
    """One theme the page can show."""

    pack: ThemePack
    source: str  # "builtin" or "imported"

    @property
    def id(self) -> str:
        return self.pack.id

    @property
    def overrides_builtin(self) -> bool:
        return self.source == "imported" and self.id in BUILTIN_THEMES

    @property
    def asset_prefix(self) -> str:
        """Path of the theme directory for ``ops.ui.asset_url``."""
        if self.source == "builtin":
            return f"{THEMES_DIR}/{self.pack.id}"
        return f"{THEMES_DIR}/{self.pack.id}/{self.pack.version}"

    @property
    def content_stamp(self) -> str:
        """Changes whenever an imported theme is imported again, even under the same id and version.

        The host keeps a running background whose address is unchanged (host S_07), so URLs of
        imported themes carry this stamp; built-in themes change address with the package version.
        """
        if self.source == "builtin":
            return ""
        try:
            return format(self.pack.root.stat().st_mtime_ns, "x")
        except OSError:
            return ""

    @property
    def location(self) -> Path:
        """The folder the settings page shows and deleting removes: an imported theme keeps every version in it."""
        return self.pack.root if self.source == "builtin" else self.pack.root.parent


@dataclass(frozen=True)
class Failure:
    """A theme folder that could not be loaded, and where it is."""

    name: str
    errors: list[str]
    location: Path
    source: str  # "builtin" or "imported"

    @property
    def action_key(self) -> str:
        kind = "builtin_folder" if self.source == "builtin" else "folder"
        return f"{kind}:{self.name}"


@dataclass
class Catalog:
    themes: dict[str, Theme] = field(default_factory=dict)
    failures: list[Failure] = field(default_factory=list)

    def available(self, removed: list[str]) -> Catalog:
        """Apply the user's library selection to the full installation catalog."""
        if not removed:
            return self
        return Catalog({key: theme for key, theme in self.themes.items()
                        if key not in removed},
                       [failure for failure in self.failures if failure.source != "builtin" or failure.name not in removed])

    def get(self, theme_id: str | None) -> Theme | None:
        return self.themes.get(theme_id) if theme_id else None

    def ordered(self) -> list[Theme]:
        builtin = [theme for theme in self.themes.values() if theme.source == "builtin" or theme.overrides_builtin]
        imported = sorted((theme for theme in self.themes.values() if theme.source == "imported" and not theme.overrides_builtin),
                          key=lambda theme: theme.pack.name)
        return builtin + imported


def _version_key(text: str) -> tuple[int, ...]:
    return tuple(int(part) for part in text.split("."))


def load_catalog(package_root: Path, data_root: Path | None, builtin_order: tuple[str, ...] = ()) -> Catalog:
    """Scan both locations. A validated user copy takes precedence over the bundled original with the same id."""
    catalog = Catalog()
    builtin_dir = Path(package_root) / "assets" / THEMES_DIR
    names = sorted(path.name for path in builtin_dir.iterdir() if path.is_dir()) if builtin_dir.is_dir() else []
    names.sort(key=lambda name: builtin_order.index(name) if name in builtin_order else len(builtin_order))
    for name in names:
        try:
            pack = load_theme_pack(builtin_dir / name, source="builtin")
        except ThemeValidationError as exc:
            catalog.failures.append(Failure(name, exc.errors, builtin_dir / name, "builtin"))
            continue
        catalog.themes[pack.id] = Theme(pack, "builtin")
    imported_dir = Path(data_root) / "public" / THEMES_DIR if data_root is not None else None
    if imported_dir is None or not imported_dir.is_dir():
        return catalog
    for theme_dir in sorted(path for path in imported_dir.iterdir() if path.is_dir() and ID_RE.match(path.name)):
        versions = [path for path in theme_dir.iterdir()
                    if path.is_dir() and VERSION_RE.match(path.name) and (path / MANIFEST_NAME).is_file()]
        if not versions:
            continue
        latest = max(versions, key=lambda path: _version_key(path.name))
        try:
            pack = load_theme_pack(latest, source="imported")
        except ThemeValidationError as exc:
            catalog.failures.append(Failure(theme_dir.name, exc.errors, theme_dir, "imported"))
            continue
        if pack.id != theme_dir.name or pack.version != latest.name:
            catalog.failures.append(Failure(theme_dir.name, ["导入目录与主题清单的 ID 或版本不一致"], theme_dir, "imported"))
            continue
        catalog.themes[pack.id] = Theme(pack, "imported")
        catalog.failures = [f for f in catalog.failures if not (f.source == "builtin" and f.name == pack.id)]
    return catalog
