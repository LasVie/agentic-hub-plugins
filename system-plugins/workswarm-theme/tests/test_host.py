"""The host API module across Gateway layouts (DESIGN.md section 12)."""

import importlib.util
import sys
from pathlib import Path
from types import ModuleType

import pytest

HOST = Path(__file__).resolve().parents[1] / "workswarm-theme" / "workswarm_theme" / "host.py"
OLD = "jiuwenswarm.gateway.extensions_v2.webui"
MODEL_NAMES = ("RenderMode", "RenderNode", "RenderTarget", "UiActionOutput", "UiRenderInput")


def _load_host():
    spec = importlib.util.spec_from_file_location("workswarm_theme_host_probe", HOST)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _hide_agent_gateway(monkeypatch) -> None:
    """Make ``agent_gateway`` look absent, as on a host released before the Gateway split."""
    for name in [name for name in sys.modules if name == "agent_gateway" or name.startswith("agent_gateway.")]:
        monkeypatch.delitem(sys.modules, name)
    monkeypatch.setitem(sys.modules, "agent_gateway", None)


def _old_layout(monkeypatch) -> dict[str, object]:
    """Stand-ins for the 0.2.9.beta3 modules; that host has no appearance ``PARTS``."""
    markers = {name: type(name, (), {}) for name in MODEL_NAMES}
    appearance = ModuleType(f"{OLD}.appearance")
    appearance.TOKEN_NAMES = frozenset({"--color-border-accent"})
    appearance.valid_color = lambda value: True
    call_context = ModuleType(f"{OLD}.call_context")
    call_context.trusted_connection = lambda ops: "old-connection"
    models = ModuleType(f"{OLD}.models")
    for name, marker in markers.items():
        setattr(models, name, marker)
    webui = ModuleType(OLD)
    webui.__path__ = []
    webui.appearance, webui.call_context, webui.models = appearance, call_context, models
    for module in (webui, appearance, call_context, models):
        monkeypatch.setitem(sys.modules, module.__name__, module)
    return markers


def test_the_merged_gateway_takes_parts():
    host = _load_host()
    assert host.LAYERED_APPEARANCE is True
    assert host.RenderNode.__module__.startswith("agent_gateway.")


def test_a_host_before_the_gateway_split_uses_the_old_modules(monkeypatch):
    _hide_agent_gateway(monkeypatch)
    markers = _old_layout(monkeypatch)
    host = _load_host()
    assert host.LAYERED_APPEARANCE is False
    assert all(getattr(host, name) is marker for name, marker in markers.items())
    assert host.trusted_connection(None) == "old-connection"
    assert host.TOKEN_NAMES == {"--color-border-accent"}


def test_another_missing_module_is_not_taken_for_the_old_layout(monkeypatch):
    """A broken Gateway install is reported as it is, not as a missing old layout."""
    _old_layout(monkeypatch)
    monkeypatch.setitem(sys.modules, "agent_gateway.extensions_v2.webui.models", None)
    with pytest.raises(ModuleNotFoundError) as raised:
        _load_host()
    assert raised.value.name == "agent_gateway.extensions_v2.webui.models"
