"""Built-in conversion, background, splash and appearance mapping (DESIGN.md sections 2 to 4)."""

import asyncio
import filecmp
import json
import shutil
from pathlib import Path

import pytest

from agent_gateway.extensions_v2.webui.appearance import validate_appearance, validate_welcome
from agent_gateway.extensions_v2.webui.schema import validate_root
from workswarm_theme import BUILTIN_THEMES
from workswarm_theme.catalog import Theme, load_catalog
from workswarm_theme.convert import convert_pack
from workswarm_theme.media import (
    accent_hex, appearance, background_node, brand_identity, mascot_images, operator_code, position, splash_node,
)
from workswarm_theme.sanitize import check_svg
from workswarm_theme.prefs import defaults
from workswarm_theme.schema import load_theme_pack
from workswarm_theme.views import CARDS_PER_ROW, Notice, card_grid, node, settings_page

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "workswarm-theme"
KIT = ROOT / "theme-sources"


async def url_for(relative: str) -> str:
    return f"/extension-assets/workswarm-theme/g/{relative}"


def test_builtin_assets_match_a_fresh_conversion_of_the_kit(tmp_path):
    for theme_id in BUILTIN_THEMES:
        convert_pack(load_theme_pack(KIT / theme_id, source="builtin"), tmp_path / theme_id)
        comparison = filecmp.dircmp(tmp_path / theme_id, PACKAGE / "assets" / "themes" / theme_id)
        pending = [comparison]
        while pending:
            current = pending.pop()
            assert not (current.left_only or current.right_only or current.diff_files), (theme_id, current.left)
            pending.extend(current.subdirs.values())


def test_catalog_lists_the_builtins_in_order_without_failures():
    catalog = load_catalog(PACKAGE, None, BUILTIN_THEMES)
    assert [theme.id for theme in catalog.ordered()] == list(BUILTIN_THEMES)
    assert catalog.failures == []


@pytest.mark.parametrize("theme_id", BUILTIN_THEMES)
def test_every_builtin_maps_to_valid_host_trees_and_appearance(theme_id):
    theme = load_catalog(PACKAGE, None, BUILTIN_THEMES).get(theme_id)
    settings = defaults()["settings"]
    background = asyncio.run(background_node(theme, settings, url_for))
    if background is not None:
        assert validate_root(background).ok, validate_root(background).message
    look = appearance(theme, settings, has_background=background is not None)
    if look is not None:
        validate_appearance(look)
    if theme.pack.manifest["boot"]["type"] != "none":
        for decision, reduced in (("play", False), ("play", True)):
            splash = asyncio.run(splash_node(theme, settings, url_for, decision=decision, reduced=reduced))
            assert splash is not None and validate_root(splash).ok


def test_settings_page_is_a_valid_tree_with_notices_and_busy_state():
    catalog = load_catalog(PACKAGE, None, BUILTIN_THEMES)
    covers = {theme.id: f"/cover/{theme.id}.png" for theme in catalog.ordered()}
    for notice, busy in ((None, False), (Notice("error", "失败", "pack-result"), True),
                         (Notice("success", "好"), False)):
        roots = list(settings_page(catalog, defaults(), covers, notice=notice, busy=busy).values())
        if notice:
            roots.append(notice.render())
        for root in roots:
            report = validate_root(root)
            assert report.ok, report.message


def test_reduced_motion_shows_the_poster_of_a_moving_background():
    theme = load_catalog(PACKAGE, None, BUILTIN_THEMES).get("workswarm-theme-hive")
    settings = {**defaults()["settings"], "motion": "reduced"}
    node = asyncio.run(background_node(theme, settings, url_for))
    poster = theme.pack.manifest["background"].get("poster") or theme.pack.manifest["background"].get(
        "reduced_motion_src")
    assert poster and node.props["kind"] == "image" and node.props["src"].endswith(poster)


@pytest.mark.parametrize("kind", ["html", "video"])
def test_motion_off_omits_moving_background_without_a_still(kind):
    theme = load_catalog(PACKAGE, None, BUILTIN_THEMES).get("workswarm-theme-hive")
    theme.pack.manifest["background"] = {"type": kind, "src": "wallpaper"}
    assert asyncio.run(background_node(theme, {"motion": "reduced"}, url_for)) is None


def test_translucent_surface_only_with_a_background_and_user_opacity_wins():
    theme = load_catalog(PACKAGE, None, BUILTIN_THEMES).get("workswarm-theme-research-terminal")
    settings = {**defaults()["settings"], "surface_opacity": 0.5}
    assert appearance(theme, settings, has_background=True)["colors"]["surfaceOpacity"] == 0.5
    assert "surface" not in appearance(theme, settings, has_background=False)["colors"]
    assert appearance(None, settings, has_background=True) is None


def test_v1_value_helpers():
    assert accent_hex("#ABC") == "#aabbcc"
    assert accent_hex("rgb(16, 32, 48)") == "#102030"
    assert accent_hex("hsl(1, 2%, 3%)") is None
    assert position("50% 20%") == "top" and position("80% 50%") == "right" and position("50% 50%") == "center"
    assert operator_code("研究员") == operator_code("研究员") and len(operator_code("x")) == 4


@pytest.mark.parametrize("count", [1, 4, 5, 9])
def test_theme_cards_fill_rows_of_equal_columns(count):
    grid = card_grid([node("Card", {"title": f"theme {index}"}) for index in range(count)])
    rows = grid.children
    assert len(rows) == -(-count // CARDS_PER_ROW)
    for row in rows:
        assert row.props["direction"] == "row" and len(row.children) == CARDS_PER_ROW
        assert all(cell.props == {"direction": "column", "flex": 1} for cell in row.children)
    cards = [cell.children[0] for row in rows for cell in row.children if cell.children]
    assert [card.props["title"] for card in cards] == [f"theme {index}" for index in range(count)]
    assert validate_root(grid).ok


def test_a_declared_mascot_is_sent_as_the_mascot_part(tmp_path):
    root = tmp_path / "workswarm-theme-sample"
    root.mkdir()
    for name in ("idle.png", "fly.webp"):
        shutil.copy(ROOT / "tools" / "mascot" / "hive" / name, root / name)
    (root / "theme.json").write_text(json.dumps({
        "theme_api": 1, "id": "workswarm-theme-sample", "name": "样例", "version": "1.0.0",
        "appearance": {"accent": "#2f6fae", "mascot": {"src": "idle.png", "hover_src": "fly.webp", "hover_ms": 4000}},
    }), encoding="utf-8")
    theme = Theme(load_theme_pack(root, source="import"), "imported")
    mascot = asyncio.run(mascot_images(theme, url_for))
    base = "/extension-assets/workswarm-theme/g/"
    assert mascot == {"src": base + "idle.png", "hoverSrc": base + "fly.webp", "hoverMs": 4000}
    look = appearance(theme, defaults()["settings"], has_background=False, mascot=mascot)
    # A theme without logo or welcome lines withdraws those parts, like a missing mascot below.
    assert validate_appearance(look) == {"colors": {"accent": "#2f6fae"}, "identity": None, "welcome": None,
                                         "mascot": mascot}
    # node_tags walks the card from its last child, so the labels come back in reverse order.
    assert [item.props["children"] for item in node_tags(theme)] == ["吉祥物", "界面配色", "已导入"]
    # Without a mascot the part is withdrawn, so a lower layer or the host default shows.
    assert appearance(theme, defaults()["settings"], has_background=False)["mascot"] is None


def test_every_built_in_theme_brings_its_mascot():
    catalog = load_catalog(PACKAGE, None, BUILTIN_THEMES)
    for theme_id in BUILTIN_THEMES:
        mascot = catalog.get(theme_id).pack.manifest["appearance"]["mascot"]
        assert mascot["hover_ms"] == 4000
        for key in ("src", "hover_src"):
            path = PACKAGE / "assets" / "themes" / theme_id / mascot[key]
            # Host S_08 section 2.7: mascot images are at most 4 MiB each.
            assert path.is_file() and path.stat().st_size <= 4 << 20


SAMPLE_WELCOME = {
    "default": {"zh": "严谨推进每一项研究！", "en": "moves every study forward, rigorously!"},
    "modes": {"code": {"zh": "让每一行代码都可复现！"}},
    "highlight": ["#0D8F72", "#17b893"],
}


def test_a_declared_logo_and_welcome_become_the_identity_and_welcome_parts(tmp_path):
    root = tmp_path / "workswarm-theme-sample"
    (root / "brand").mkdir(parents=True)
    shutil.copy(KIT / "workswarm-theme-hive" / "brand" / "logo.svg", root / "brand" / "logo.svg")
    (root / "theme.json").write_text(json.dumps({
        "theme_api": 1, "id": "workswarm-theme-sample", "name": "样例", "version": "1.0.0",
        "appearance": {"accent": "#2f6fae", "logo": "brand/logo.svg", "welcome": SAMPLE_WELCOME},
    }), encoding="utf-8")
    theme = Theme(load_theme_pack(root, source="import"), "imported")
    identity = asyncio.run(brand_identity(theme, url_for))
    logo = "/extension-assets/workswarm-theme/g/brand/logo.svg"
    settings = defaults()["settings"]
    look = validate_appearance(appearance(theme, settings, has_background=False, identity=identity))
    # The brand name stays the host's; the tab icon follows the logo (host S_08 section 2.4).
    assert look["identity"] == {"logo": logo, "favicon": logo}
    assert look["welcome"] == {**SAMPLE_WELCOME, "highlight": ["#0d8f72", "#17b893"]}
    # The user's own line is one line for every mode and language; the brand name keeps the theme's colours.
    custom = validate_appearance(appearance(theme, {**settings, "welcome_text": "今天也要加油！"},
                                            has_background=False, identity=identity))
    assert custom["welcome"] == {"default": {"zh": "今天也要加油！", "en": "今天也要加油！"},
                                 "highlight": ["#0d8f72", "#17b893"], "highlightScope": "line"}
    # With the switch off only the brand name keeps the theme's colours.
    plain = validate_appearance(appearance(theme, {**settings, "welcome_text": "今天也要加油！", "welcome_colored": False},
                                           has_background=False, identity=identity))
    assert "highlightScope" not in plain["welcome"] and plain["welcome"]["highlight"] == ["#0d8f72", "#17b893"]
    # The theme's own lines never colour the second half.
    assert "highlightScope" not in look["welcome"]
    assert [item.props["children"] for item in node_tags(theme)] == ["欢迎语", "Logo", "界面配色", "已导入"]


@pytest.mark.parametrize("size,expected", [(None, "logo"), (68, "favicon"), ((1 << 20) + 1, "logo")])
def test_a_png_beside_the_logo_becomes_the_tab_icon_within_the_host_limit(tmp_path, size, expected):
    root = tmp_path / "workswarm-theme-sample"
    (root / "brand").mkdir(parents=True)
    shutil.copy(KIT / "workswarm-theme-hive" / "brand" / "logo.svg", root / "brand" / "logo.svg")
    if size is not None:
        # A valid PNG header padded to the size under test; the host checks the size, not the pixels.
        png = (KIT / "workswarm-theme-hive" / "brand" / "favicon.png").read_bytes()
        (root / "brand" / "favicon.png").write_bytes(png[:size].ljust(size, b"\x00"))
    (root / "theme.json").write_text(json.dumps({
        "theme_api": 1, "id": "workswarm-theme-sample", "name": "样例", "version": "1.0.0",
        "appearance": {"accent": "#2f6fae", "logo": "brand/logo.svg"},
    }), encoding="utf-8")
    theme = Theme(load_theme_pack(root, source="import"), "imported")
    identity = asyncio.run(brand_identity(theme, url_for))
    base = "/extension-assets/workswarm-theme/g/brand/"
    look = validate_appearance(appearance(theme, defaults()["settings"], has_background=False, identity=identity))
    # Without a usable PNG the host takes the tab icon from the logo (host S_08 section 2.4).
    assert look["identity"] == {"logo": base + "logo.svg", "favicon": base + ("favicon.png" if expected == "favicon" else "logo.svg")}


def test_a_user_line_alone_is_sent_for_a_theme_without_welcome_lines(tmp_path):
    root = tmp_path / "workswarm-theme-sample"
    root.mkdir()
    (root / "theme.json").write_text(json.dumps({
        "theme_api": 1, "id": "workswarm-theme-sample", "name": "样例", "version": "1.0.0",
        "background": {"type": "color", "color": "#ffffff"}}), encoding="utf-8")
    theme = Theme(load_theme_pack(root, source="import"), "imported")
    look = appearance(theme, {**defaults()["settings"], "welcome_text": "你好"}, has_background=False)
    assert validate_appearance(look) == {"colors": None, "identity": None, "mascot": None,
                                         "welcome": {"default": {"zh": "你好", "en": "你好"}}}


def test_every_built_in_theme_brings_its_logo_and_welcome_lines():
    catalog = load_catalog(PACKAGE, None, BUILTIN_THEMES)
    highlights = set()
    for theme_id in BUILTIN_THEMES:
        source = catalog.get(theme_id).pack.manifest["appearance"]
        path = PACKAGE / "assets" / "themes" / theme_id / source["logo"]
        # Host S_08 section 2.7: identity images are at most 1 MiB; the SVG passes the theme safety check.
        assert path.suffix == ".svg" and path.stat().st_size <= 1 << 20
        check_svg(path.read_bytes())
        welcome = validate_welcome(source["welcome"])
        assert set(welcome["default"]) == {"zh", "en"} and set(welcome["modes"]) == {"code", "design"}
        assert len(welcome["highlight"]) == 2
        highlights.add(tuple(welcome["highlight"]))
    assert len(highlights) == len(BUILTIN_THEMES)


@pytest.mark.parametrize("field,value,error", [
    ("logo", "logo.jpg", "appearance.logo 只能是 png、webp、svg 或 gif 图片"),
    ("logo", "missing.svg", "appearance.logo 引用的文件不存在"),
    ("welcome", {}, "appearance.welcome 至少需要 default、modes 或 highlight 之一"),
    ("welcome", {"title": "x"}, "appearance.welcome 含有未知字段：title"),
    ("welcome", {"default": {}}, "appearance.welcome.default 至少需要 zh 或 en 之一"),
    ("welcome", {"default": {"fr": "bonjour"}}, "appearance.welcome.default 含有未知字段：fr"),
    ("welcome", {"default": {"zh": " "}}, "appearance.welcome.default.zh 必须是 1～64 个字符的单行文字"),
    ("welcome", {"default": {"zh": "x" * 65}}, "appearance.welcome.default.zh 必须是 1～64 个字符的单行文字"),
    ("welcome", {"default": {"en": "a\nb"}}, "appearance.welcome.default.en 必须是 1～64 个字符的单行文字"),
    ("welcome", {"modes": {}}, "appearance.welcome.modes 至少需要 work、code 或 design 之一"),
    ("welcome", {"modes": {"chat": {"zh": "你好"}}}, "appearance.welcome.modes 含有未知字段：chat"),
    ("welcome", {"highlight": ["#fff"]}, "appearance.welcome.highlight 必须是 1～2 个 #RRGGBB 颜色"),
    ("welcome", {"highlight": []}, "appearance.welcome.highlight 必须是 1～2 个 #RRGGBB 颜色"),
    ("welcome", {"highlight": ["#000000", "#111111", "#222222"]}, "appearance.welcome.highlight 必须是 1～2 个"),
])
def test_invalid_logo_and_welcome_declarations_are_reported(tmp_path, field, value, error):
    from workswarm_theme.schema import ThemeValidationError
    root = tmp_path / "workswarm-theme-sample"
    root.mkdir()
    (root / "logo.jpg").write_bytes(b"\x00")
    (root / "theme.json").write_text(json.dumps({
        "theme_api": 1, "id": "workswarm-theme-sample", "name": "样例", "version": "1.0.0",
        "appearance": {"accent": "#2f6fae", field: value},
    }), encoding="utf-8")
    with pytest.raises(ThemeValidationError) as failure:
        load_theme_pack(root, source="import")
    assert any(error in message for message in failure.value.errors), failure.value.errors


def node_tags(theme):
    from workswarm_theme.views import theme_card
    card = theme_card(theme, active=False, cover=None, expanded=False, pending=False, busy=False)
    found, pending = [], [card]
    while pending:
        current = pending.pop()
        if current.component == "Tag":
            found.append(current)
        pending.extend(child for child in (current.children or ()) if hasattr(child, "component"))
    return found


@pytest.mark.parametrize("mascot,error", [
    ({"src": "mascot.png", "hover_src": "fly.webp"}, "hover_src 与 hover_ms 需要同时提供"),
    ({"src": "mascot.png", "hover_ms": 1000}, "hover_src 与 hover_ms 需要同时提供"),
    ({"src": "mascot.mp4"}, "appearance.mascot.src 的文件类型不允许"),
    ({"src": "../mascot.png"}, "appearance.mascot.src 路径无效"),
    ({"src": "mascot.png", "hover_src": "fly.webp", "hover_ms": 200}, "appearance.mascot.hover_ms 必须在 500 到 10000 之间"),
    ({"src": "mascot.png", "alt": "bee"}, "appearance.mascot 含有未知字段：alt"),
    ({"hover_src": "fly.webp", "hover_ms": 1000}, "缺少 appearance.mascot.src"),
])
def test_invalid_mascot_declarations_are_reported(tmp_path, mascot, error):
    from workswarm_theme.schema import ThemeValidationError
    root = tmp_path / "workswarm-theme-sample"
    root.mkdir()
    for name in ("mascot.png", "fly.webp", "mascot.mp4"):
        (root / name).write_bytes(b"\x00")
    (root / "theme.json").write_text(json.dumps({
        "theme_api": 1, "id": "workswarm-theme-sample", "name": "样例", "version": "1.0.0",
        "appearance": {"accent": "#2f6fae", "mascot": mascot},
    }), encoding="utf-8")
    with pytest.raises(ThemeValidationError) as failure:
        load_theme_pack(root, source="import")
    assert any(error in message for message in failure.value.errors), failure.value.errors
