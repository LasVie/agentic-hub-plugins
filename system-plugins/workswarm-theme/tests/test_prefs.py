"""Preferences and the splash decision (DESIGN.md sections 4.2 and 5)."""

import pytest

from workswarm_theme import DEFAULT_THEME
from workswarm_theme.prefs import defaults, effective_policy, normalize, record_played, splash_decision, validate_setting

TODAY = "2026-11-05"
BOOT = {"type": "html", "policy": "session", "reduced_motion": "shorten"}


def decide(boot=None, settings=None, played=None, *, preview=False, reduced=False, version="1.0.0"):
    merged = {**defaults()["settings"], **(settings or {})}
    return splash_decision(boot or BOOT, "theme-a", version, merged, played or {}, today=TODAY,
                           preview=preview, reduced=reduced)


def test_defaults_select_the_research_terminal_with_theme_values():
    prefs = defaults()
    assert prefs["active_theme"] == DEFAULT_THEME
    assert prefs["settings"]["boot_enabled"] is True
    assert prefs["settings"]["boot_policy"] is None and prefs["settings"]["surface_opacity"] is None


def test_normalize_drops_unknown_and_invalid_entries():
    prefs = normalize({"active_theme": "Bad Id", "settings": {
        "boot_enabled": "yes", "boot_volume": 0.4, "motion": "fast", "extra": 1, "operator_name": "  林  "}})
    assert prefs["active_theme"] == DEFAULT_THEME
    assert prefs["settings"]["boot_enabled"] is True
    assert prefs["settings"]["boot_volume"] == 0.4
    assert prefs["settings"]["motion"] == "system"
    assert prefs["settings"]["operator_name"] == "林"
    assert "extra" not in prefs["settings"]
    assert normalize({"active_theme": None})["active_theme"] is None


@pytest.mark.parametrize("key,value", [
    ("boot_enabled", 1), ("boot_policy", "always"), ("motion", "off"), ("surface_opacity", 0.1),
    ("background_dim", 0.95), ("background_blur", 41), ("boot_volume", True), ("operator_name", "x" * 25),
    ("operator_name", "a\nb"), ("unknown", 1), ("welcome_text", "x" * 65), ("welcome_text", "第一行\n第二行"),
    ("welcome_text", "a\u2028b"), ("welcome_text", 3), ("welcome_colored", "yes"),
])
def test_validate_setting_rejects_out_of_range_values(key, value):
    with pytest.raises(ValueError):
        validate_setting(key, value)


def test_validate_setting_keeps_none_for_theme_values_and_resets_blank_names():
    assert validate_setting("background_dim", None) is None
    assert validate_setting("operator_name", "   ") == "研究员"
    assert validate_setting("surface_opacity", 0.5) == 0.5


def test_a_blank_welcome_line_keeps_the_theme_lines():
    assert defaults()["settings"]["welcome_text"] == "" and defaults()["settings"]["welcome_colored"] is True
    assert validate_setting("welcome_text", "   ") == "" and validate_setting("welcome_text", None) == ""
    assert validate_setting("welcome_text", "  今天也要加油！ ") == "今天也要加油！"
    assert validate_setting("welcome_text", "x" * 64) == "x" * 64


def test_every_load_plays_once_per_launch():
    assert effective_policy({"policy": "every_load"}, {"boot_policy": None}) == "session"
    assert effective_policy({"policy": "daily"}, {"boot_policy": "version"}) == "version"


def test_policies_skip_after_a_recorded_play():
    played = record_played({}, "theme-a", "1.0.0", TODAY)
    assert decide(played=played) == "play"
    assert decide(settings={"boot_policy": "daily"}, played=played) == "skip"
    assert decide(settings={"boot_policy": "daily"}, played=record_played({}, "theme-a", "1.0.0", "2026-11-04")) == "play"
    assert decide(settings={"boot_policy": "version"}, played=played) == "skip"
    assert decide(settings={"boot_policy": "version"}, played=played, version="1.1.0") == "play"
    assert decide(settings={"boot_policy": "manual"}) == "skip"


def test_switching_the_splash_off_still_allows_previews():
    assert decide(settings={"boot_enabled": False}) == "skip"
    assert decide(settings={"boot_enabled": False, "boot_policy": "manual"}, preview=True) == "play"


def test_reduced_motion_follows_the_theme():
    assert decide(reduced=True) == "play"
    assert decide({**BOOT, "reduced_motion": "skip"}, reduced=True) == "skip"
    assert decide({**BOOT, "reduced_motion": "skip"}, reduced=True, preview=True) == "play"
    assert decide({**BOOT, "reduced_motion": "static"}, reduced=True) == "static"
    assert decide({"type": "none"}, preview=True) == "skip"


@pytest.mark.parametrize("mode", ["skip", "shorten", "static"])
def test_motion_off_skips_automatic_startup_and_keeps_explicit_preview(mode):
    boot = {**BOOT, "reduced_motion": mode}
    settings = {"motion": "reduced", "boot_policy": "session"}
    assert decide(boot, settings=settings, reduced=True) == "skip"
    assert decide(boot, settings=settings, reduced=True, preview=True) == ("static" if mode == "static" else "play")
