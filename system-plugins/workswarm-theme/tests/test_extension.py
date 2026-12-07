"""The installed package inside a Gateway runtime, driven like a browser (DESIGN.md section 4)."""

import asyncio
import io
import json
import shutil
import sys
import zipfile
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi import FastAPI

from agent_gateway.extensions_v2.config import GatewayExtensionConfig
from agent_gateway.extensions_v2.loader import load_gateway_package
from agent_gateway.extensions_v2.runtime import GatewayRuntime
from agent_gateway.extensions_v2.webui.bridge import tree_nodes
from agent_gateway.extensions_v2.webui.http import attach_browser_routes
from agent_gateway.extensions_v2.webui.models import RenderTarget
from workswarm_theme import BUILTIN_THEMES, ENGINE_VERSION

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT / "theme-sources"
PACKAGE = "workswarm-theme"
BACKGROUND = "application.background"
SPLASH = "application.splash"
APPEARANCE = "application.appearance"
SETTINGS = "application.settings"
LAUNCH = {"launch_id": "launch-1", "first_visit": True, "reduced_motion": False, "preview": False}
FIRST_DAY = "workswarm-theme-first-day"
FIRST_DAY_FIXTURE = ROOT / "tests" / "fixtures" / FIRST_DAY
SETTINGS_ITEMS = [declaration["instanceKey"] for declaration in
                  json.loads((ROOT / "workswarm-theme" / "manifest.json").read_text())["ui"]["items"]
                  if declaration.get("kind") == "item" and declaration["slot"] == SETTINGS]


def _channel():
    responses, events, sockets = [], [], {}
    #: One-shot send delays per frame name, to stand in for a slow browser connection.
    delays: dict[str, float] = {}

    async def ensure_ws_id(ws):
        ws._jiuwen_ws_id = ws.name
        sockets[ws.name] = ws
        return ws.name

    async def send_event(ws, event, payload):
        if event in delays:
            await asyncio.sleep(delays.pop(event))
        events.append((ws._jiuwen_ws_id, event, payload))

    async def send_response(ws, req_id, *, ok, payload=None, error=None, code=None):
        responses.append({"ok": ok, "payload": payload, "error": error, "code": code})

    return SimpleNamespace(channel_id="web", responses=responses, events=events, ensure_ws_id=ensure_ws_id,
                           delays=delays,
                           connection_user_id=lambda ws: None, ws_by_id=sockets.get,
                           send_event=send_event, send_response=send_response)


def _target(slot: str, item: str = "main") -> dict:
    return {"scope": "application", "slot_id": slot, "package_id": PACKAGE, "instance_key": item}


class Browser:
    """One browser connection: platform frames, UI events, uploads and downloads."""

    def __init__(self, runtime: GatewayRuntime, name: str = "browser-1") -> None:
        self.runtime = runtime
        self.ws = SimpleNamespace(closed=False, name=name)

    async def call(self, method: str, params: dict) -> dict:
        before = len(self.runtime.channel.responses)
        await self.runtime.intercept(self.ws, "req", method, params)
        assert len(self.runtime.channel.responses) == before + 1, f"{method} got no response"
        return self.runtime.channel.responses[-1]

    async def ready(self, slot: str, payload: dict | None = None) -> dict:
        if slot == SETTINGS:
            for item in (key for key in SETTINGS_ITEMS if key != "main"):
                response = await self.call("webui.dispatch", {"event": "ui.ready", "payload": {},
                                                              "target": _target(slot, item)})
                assert response["ok"], response
        return (await self.call("webui.dispatch", {"event": "ui.ready", "payload": payload or {},
                                                   "target": _target(slot)}))["payload"]

    async def close_splash(self, reason: str) -> dict:
        revision = self.record(SPLASH).revision
        return (await self.call("webui.dispatch", {"event": "ui.closed", "target": _target(SPLASH),
                                                   "payload": {"reason": reason, "revision": revision}}))["payload"]

    def record(self, slot: str, item: str = "main"):
        return self.runtime.registry.get(RenderTarget(
            session_id="", slot_id=slot, package_id=PACKAGE, instance_key=item, scope="application",
            connection_id=self.ws.name))

    def root(self, slot: str, item: str = "main"):
        record = self.record(slot, item)
        return record.root if record else None

    def settings_nodes(self):
        for item in SETTINGS_ITEMS:
            root = self.root(SETTINGS, item)
            if root:
                for key, node in tree_nodes(root).items():
                    yield item, key, node

    def find_control(self, event: str, action: str, theme: str | None = None):
        for item, key, node in self.settings_nodes():
            spec = (node.events or {}).get(event)
            if spec and spec["id"] == action and (theme is None or spec.get("args", {}).get("theme") == theme):
                return item, key, node
        raise AssertionError(f"no {event} control {action} {theme or ''}")

    def control(self, event: str, action: str, theme: str | None = None):
        _, key, node = self.find_control(event, action, theme)
        return key, node

    async def act(self, event: str, action: str, data: dict | None = None, *, theme: str | None = None) -> dict:
        item, key, node = self.find_control(event, action, theme)
        payload = {"node_key": key, "revision": self.record(SETTINGS, item).revision, "action_id": action,
                   "args": dict(node.events[event].get("args", {})), "data": data or {}}
        return (await self.call("webui.dispatch", {"event": event, "target": _target(SETTINGS, item),
                                                   "payload": payload}))["payload"]

    async def upload(self, action: str, files: dict[str, bytes], *, directory: bool = False) -> dict:
        item, key, node = next((item, key, node) for item, key, node in self.settings_nodes()
                               if node.component == "FileImport" and node.events["ui.change"]["id"] == action
                               and bool(node.props.get("directory")) == directory)
        begun = await self.call("webui.upload.begin", {
            "target": _target(SETTINGS, item), "node_key": key, "revision": self.record(SETTINGS, item).revision,
            "files": [{"path": path, "size": len(body)} for path, body in files.items()]})
        assert begun["ok"], begun
        async with self.client() as client:
            for path, body in files.items():
                assert (await client.put(begun["payload"]["url"] + path, content=body)).status_code == 204
        return (await self.call("webui.dispatch", {"event": "ui.change", "target": _target(SETTINGS, item), "payload": {
            "node_key": key, "revision": self.record(SETTINGS, item).revision, "action_id": action, "args": {},
            "data": {"upload_id": begun["payload"]["upload_id"]}}}))["payload"]

    def client(self):
        app = FastAPI()
        attach_browser_routes(app, lambda: self.runtime)
        return httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 1)),
                                 base_url="http://test")

    def frames(self, name: str) -> list:
        return [payload for connection, event, payload in self.runtime.channel.events
                if connection == self.ws.name and event == name]

    def page_text(self) -> list[str]:
        return [node.props["value"] for _, _, node in self.settings_nodes()
                if node.component == "Text"]


@pytest.fixture
async def runtime(tmp_path):
    root = tmp_path / "install" / PACKAGE / ENGINE_VERSION
    shutil.copytree(ROOT / "workswarm-theme", root, ignore=shutil.ignore_patterns("__pycache__", ".DS_Store"))
    runtime = GatewayRuntime(channel=_channel(), config=GatewayExtensionConfig(
        install_dir=tmp_path / "install", data_dir=tmp_path / "data"))
    await runtime.start()
    runtime.publish(load_gateway_package(root))
    # Each test drives the mounts it needs; the request observer has its own tests below.
    _extension(runtime).unannounced_grace = None
    yield runtime
    await runtime.shutdown()


async def settle(runtime, package_tasks=True):
    """Wait for background transfers started by the package and for host clean-up."""
    extension = _extension(runtime)
    while package_tasks and extension._tasks:
        await asyncio.gather(*list(extension._tasks))
    await runtime.browser.settle()


def _extension(runtime):
    handler = next(item for item in runtime.active_packages() if item.package_id == PACKAGE).handlers[0].handler
    return handler.__self__


def _zip(folder: Path) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for path in sorted(folder.rglob("*")):
            if path.is_file() and path.name != ".DS_Store":
                archive.write(path, f"{folder.name}/{path.relative_to(folder).as_posix()}")
    return buffer.getvalue()


def _folder(folder: Path) -> dict[str, bytes]:
    return {f"{folder.name}/{path.relative_to(folder).as_posix()}": path.read_bytes()
            for path in sorted(folder.rglob("*")) if path.is_file() and path.name != ".DS_Store"}


async def test_background_and_appearance_follow_the_default_theme(runtime):
    browser = Browser(runtime)
    assert (await browser.ready(BACKGROUND))["accepted"] is True
    surface = browser.root(BACKGROUND)
    assert surface.component == "MediaSurface" and surface.props["kind"] == "html"
    assert "/workswarm-theme-research-terminal/" in surface.props["src"]
    async with browser.client() as client:
        assert (await client.get(surface.props["src"].split("?")[0])).status_code == 200
    [look] = browser.frames("webui.appearance")
    colors, mascot = look["parts"]["colors"], look["parts"]["mascot"]
    assert colors["package_id"] == PACKAGE and colors["value"]["surface"] == "translucent"
    # The theme's mascot is a package asset of this activation (host S_08 section 2.6).
    assert mascot["package_id"] == PACKAGE and mascot["value"]["hoverMs"] == 4000
    assert "/workswarm-theme-research-terminal/mascot/idle.png" in mascot["value"]["src"]
    async with browser.client() as client:
        for key in ("src", "hoverSrc"):
            assert (await client.get(mascot["value"][key])).status_code == 200
    # The sidebar uses the SVG and the browser tab uses its PNG rendition.
    identity, welcome = look["parts"]["identity"], look["parts"]["welcome"]
    assert identity["package_id"] == PACKAGE and set(identity["value"]) == {"logo", "favicon"}
    assert "/workswarm-theme-research-terminal/brand/logo.svg" in identity["value"]["logo"]
    assert identity["value"]["favicon"].endswith("/workswarm-theme-research-terminal/brand/favicon.png")
    async with browser.client() as client:
        assert (await client.get(identity["value"]["logo"])).status_code == 200
        favicon = await client.get(identity["value"]["favicon"])
        assert favicon.status_code == 200 and favicon.headers["content-type"] == "image/png"
        assert favicon.content.startswith(b"\x89PNG\r\n\x1a\n")
    assert welcome["value"]["default"]["zh"] == "严谨推进每一项研究！"
    assert welcome["value"]["modes"]["code"]["en"] == "makes every line of code reproducible!"
    assert welcome["value"]["highlight"] == ["#0d8f72", "#17b893"]


async def test_the_gate_ready_applies_the_appearance_before_the_background(runtime):
    browser = Browser(runtime)
    answer = await browser.ready(APPEARANCE)
    assert answer["accepted"] is True and answer["status"] == "ready"
    [look] = browser.frames("webui.appearance")
    assert set(look["parts"]) == {"colors", "identity", "welcome", "mascot"}
    # Without a mounted background nothing renders, but the translucent panels still follow the theme.
    assert browser.record(BACKGROUND) is None
    assert look["parts"]["colors"]["value"]["surface"] == "translucent"


async def test_switching_themes_and_original_ui_update_background_and_appearance(runtime):
    browser = Browser(runtime)
    await browser.ready(BACKGROUND)
    await browser.ready(SETTINGS)
    assert (await browser.act("ui.click", "use", theme="workswarm-theme-hive"))["status"] == "updated"
    assert "/workswarm-theme-hive/" in browser.root(BACKGROUND).props["src"]
    parts = browser.frames("webui.appearance")[-1]["parts"]
    assert parts["colors"]["value"]["accent"] == "#b45309"
    assert "/workswarm-theme-hive/mascot/fly.webp" in parts["mascot"]["value"]["hoverSrc"]
    assert "/workswarm-theme-hive/brand/logo.svg" in parts["identity"]["value"]["logo"]
    assert parts["identity"]["value"]["favicon"].endswith("/workswarm-theme-hive/brand/favicon.png")
    assert parts["welcome"]["value"]["highlight"] == ["#c2650a", "#e8a33d"]
    assert any("已切换到" in value for value in browser.page_text())
    _, used = browser.control("ui.click", "use", "workswarm-theme-hive")
    assert used.props["disabled"] is True
    await browser.act("ui.click", "original")
    assert browser.root(BACKGROUND) is None
    # The original look withdraws every part: the host default (or a lower layer) shows again.
    assert browser.frames("webui.appearance")[-1]["parts"] == {}
    stored = await runtime.data_store.get(PACKAGE, "prefs")
    assert stored["active_theme"] is None


def _host_background(browser: Browser) -> RenderTarget:
    """The background host's default instance: it mounts without an instance key."""
    return RenderTarget(session_id="", slot_id=BACKGROUND, package_id=PACKAGE, instance_key="",
                        scope="application", connection_id=browser.ws.name)


async def test_a_page_opened_before_the_install_shows_the_theme_when_the_settings_page_opens(runtime):
    """The host's background and appearance readies went out before the package existed (WorkSwarm 0.2.10)."""
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    # Opening 主题壁纸 is enough: the active theme's background and appearance follow at once.
    record = runtime.registry.get(_host_background(browser))
    assert record is not None and record.root.component == "MediaSurface"
    assert "/workswarm-theme-research-terminal/" in record.root.props["src"]
    assert browser.frames("webui.appearance")[-1]["parts"]["colors"]["value"]["surface"] == "translucent"
    shown = len(browser.frames("webui.render"))
    # Mounting the page again does not render the background a second time.
    await browser.ready(SETTINGS)
    assert [frame["target"]["slot_id"] for frame in browser.frames("webui.render")[shown:]] == [SETTINGS] * 4
    await browser.act("ui.click", "use", theme="workswarm-theme-hive")
    assert "/workswarm-theme-hive/" in runtime.registry.get(_host_background(browser)).root.props["src"]
    await browser.act("ui.click", "original")
    assert runtime.registry.get(_host_background(browser)) is None


async def _request(browser: Browser, method: str = "plugin_packages.list") -> None:
    """Any request the page sends; it is not answered here, only seen by the Gateway."""
    await browser.runtime.intercept(browser.ws, "req", method, {})


async def test_a_page_open_while_the_plugin_was_enabled_shows_the_theme_after_its_first_request(runtime):
    """WorkSwarm 0.2.10 never sends the background ready to a package enabled while the page is open."""
    extension = _extension(runtime)
    extension.unannounced_grace = 0.01
    browser = Browser(runtime)
    for _ in range(3):
        await _request(browser)
    assert len(extension._tasks) == 1, "only the first request starts the wait"
    await settle(runtime)
    record = runtime.registry.get(_host_background(browser))
    assert record is not None and "/workswarm-theme-research-terminal/" in record.root.props["src"]
    look = browser.frames("webui.appearance")[-1]
    assert look["parts"]["colors"]["value"]["surface"] == "translucent"
    # Later requests do not render it again.
    shown = len(browser.frames("webui.render"))
    await _request(browser)
    await settle(runtime)
    assert len(browser.frames("webui.render")) == shown


async def test_a_page_that_announces_its_background_in_time_is_not_rendered_twice(runtime):
    extension = _extension(runtime)
    extension.unannounced_grace = 0.05
    browser = Browser(runtime)
    await _request(browser)
    await browser.ready(BACKGROUND)
    shown = len(browser.frames("webui.render"))
    await settle(runtime)
    assert len(browser.frames("webui.render")) == shown
    assert runtime.registry.get(_host_background(browser)) is None


async def test_a_closed_page_is_not_rendered_after_the_wait(runtime):
    extension = _extension(runtime)
    extension.unannounced_grace = 0.05
    browser = Browser(runtime)
    await _request(browser)
    await runtime.on_disconnect(browser.ws)
    assert browser.ws.name not in extension.watched
    await settle(runtime)
    assert runtime.registry.get(_host_background(browser)) is None


async def test_the_original_look_renders_nothing_on_a_page_without_a_background(runtime):
    first = Browser(runtime)
    await first.ready(SETTINGS)
    await first.act("ui.click", "original")
    other = Browser(runtime, "browser-2")
    await other.ready(SETTINGS)
    await other.act("ui.click", "original")
    # Nothing was shown on the second page, so neither opening it nor the original look sends a clear.
    assert runtime.registry.get(_host_background(other)) is None
    assert not [frame for frame in other.frames("webui.render.clear") if frame["target"]["slot_id"] == BACKGROUND]


async def test_a_page_with_its_own_background_ready_is_not_rendered_again_by_the_settings_page(runtime):
    browser = Browser(runtime)
    await browser.ready(BACKGROUND)
    shown = len(browser.frames("webui.render"))
    await browser.ready(SETTINGS)
    assert [frame["target"]["slot_id"] for frame in browser.frames("webui.render")[shown:]] == [SETTINGS] * 4
    assert runtime.registry.get(_host_background(browser)) is None


async def test_the_result_line_is_gone_when_the_settings_page_mounts_again(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await browser.act("ui.click", "original")
    assert "已恢复原版界面" in browser.page_text()
    # The user opens another page and comes back: the host mounts the settings item again.
    await browser.ready(SETTINGS)
    assert "已恢复原版界面" not in browser.page_text()
    # A transfer still running keeps its progress line.
    extension = _extension(runtime)
    extension.busy.add(browser.ws.name)
    extension._notice(browser.ws.name, "info", "正在导入主题……")
    await browser.ready(SETTINGS)
    assert "正在导入主题……" in browser.page_text()
    extension.busy.discard(browser.ws.name)


async def test_launch_splash_plays_once_per_policy_and_records_completion(runtime):
    browser = Browser(runtime)
    assert (await browser.ready(SPLASH, LAUNCH))["status"] == "playing"
    surface = browser.root(SPLASH)
    assert surface.props["src"].split("?")[0].endswith("_workswarm/lab-terminal.html")
    assert "audio=synth" in surface.props["src"] and "max=" in surface.props["src"]
    assert (await browser.close_splash("complete"))["status"] == "closed"
    played = await runtime.data_store.get(PACKAGE, "played")
    assert played["workswarm-theme-research-terminal"]["version"] == "1.4.0"

    await browser.ready(SETTINGS)
    await browser.act("ui.change", "boot_policy", {"value": "daily"})
    assert (await browser.ready(SPLASH, {**LAUNCH, "launch_id": "launch-2"}))["status"] == "skipped"
    await browser.act("ui.change", "boot_policy", {"value": "theme"})
    await browser.act("ui.change", "boot_enabled", {"checked": False})
    assert (await browser.ready(SPLASH, {**LAUNCH, "launch_id": "launch-3"}))["status"] == "skipped"


async def test_preview_plays_the_chosen_theme_without_recording_it(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await browser.act("ui.change", "boot_enabled", {"checked": False})
    assert (await browser.act("ui.click", "preview", theme="workswarm-theme-aurora"))["status"] == "previewing"
    assert browser.frames("webui.splash.play") == [
        {"package_id": PACKAGE, "skippable": True, "max_duration_ms": 60000}]
    preview = {**LAUNCH, "first_visit": False, "preview": True}
    assert (await browser.ready(SPLASH, preview))["status"] == "playing"
    assert "/workswarm-theme-aurora/" in browser.root(SPLASH).props["src"]
    await browser.close_splash("complete")
    assert await runtime.data_store.get(PACKAGE, "played", {}) == {}


async def test_reduced_motion_shortens_the_sequence_and_skip_themes_stay_quiet(runtime):
    browser = Browser(runtime)
    await browser.ready(SPLASH, {**LAUNCH, "reduced_motion": True})
    assert "reduced=1" in browser.root(SPLASH).props["src"]
    await browser.close_splash("skip")
    await browser.ready(SETTINGS)
    await browser.act("ui.click", "use", theme="workswarm-theme-hive")
    await browser.act("ui.change", "boot_policy", {"value": "session"})
    assert (await browser.ready(SPLASH, {**LAUNCH, "launch_id": "l2", "reduced_motion": True}))["status"] == "skipped"
    assert (await browser.ready(SPLASH, {**LAUNCH, "launch_id": "l3", "reduced_motion": False}))["status"] == "playing"


async def test_sliders_update_appearance_without_rerendering_the_page(runtime):
    browser = Browser(runtime)
    await browser.ready(BACKGROUND)
    await browser.ready(SETTINGS)
    revision = browser.record(SETTINGS).revision
    background = browser.record(BACKGROUND).revision
    for value in (60, 55, 50):
        assert (await browser.act("ui.change", "surface_opacity", {"value": value}))["status"] == "slider"
    assert browser.frames("webui.appearance")[-1]["parts"]["colors"]["value"]["surfaceOpacity"] == 0.5
    assert browser.record(SETTINGS).revision == revision
    assert browser.record(BACKGROUND).revision == background
    looks = len(browser.frames("webui.appearance"))
    for value in (30, 35, 40):
        await browser.act("ui.change", "background_dim", {"value": value})
    await browser.act("ui.change", "background_blur", {"value": 6})
    assert browser.root(BACKGROUND).props["dim"] == 0.4 and browser.root(BACKGROUND).props["blur"] == 6
    # Dim and blur re-render the background only; the appearance does not depend on them.
    assert len(browser.frames("webui.appearance")) == looks
    await browser.act("ui.change", "boot_volume", {"value": 30})
    assert (await runtime.data_store.get(PACKAGE, "prefs"))["settings"]["boot_volume"] == 0.3
    assert browser.record(SETTINGS).revision == revision


async def test_motion_hint_follows_the_selected_preference(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    [select] = [node for node in tree_nodes(browser.root(SETTINGS, "management")).values()
                if node.component == "Select" and node.props.get("ariaLabel") == "动态效果"]
    assert [option["label"] for option in select.props["options"]] == ["开启动态", "关闭动态效果"]
    assert select.props["value"] == "system"
    hint = next(node for node in tree_nodes(browser.root(SETTINGS, "management")).values()
                if node.component == "Text" and "Windows 11" in node.props["value"])
    assert "开场可能缩短或跳过" in hint.props["value"]
    assert "「设置 → 辅助功能 → 视觉效果」中开启「动画效果」" in hint.props["value"]
    assert hint.props["type"] == "secondary" and hint.props["size"] == "small"
    assert (await browser.act("ui.change", "motion", {"value": "reduced"}))["status"] == "updated"
    assert (await runtime.data_store.get(PACKAGE, "prefs"))["settings"]["motion"] == "reduced"
    assert "动态背景改用静态图或默认背景。启动时会跳过开场动画和音乐，仍可手动预览开场。" in browser.page_text()
    assert hint.props["value"] not in browser.page_text()
    assert (await browser.ready(SPLASH, LAUNCH))["status"] == "skipped"
    assert browser.root(SPLASH) is None
    assert await runtime.data_store.get(PACKAGE, "played", {}) == {}
    await browser.act("ui.change", "motion", {"value": "system"})
    assert hint.props["value"] in browser.page_text()
    assert (await browser.ready(SPLASH, {**LAUNCH, "launch_id": "enabled"}))["status"] == "playing"


async def test_invalid_operator_name_shows_an_error_and_keeps_the_old_name(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    # The field shows how much of the limit is used, like the welcome line.
    [field] = [node for node in tree_nodes(browser.root(SETTINGS, "management")).values()
               if node.component == "Input" and node.props.get("ariaLabel") == "研究员代号"]
    assert field.props["maxLength"] == 24 and field.props["showCount"] is True
    assert (await browser.act("ui.click", "operator", {"operator_name": "林"}))["status"] == "updated"
    assert (await browser.act("ui.click", "operator", {"operator_name": "x" * 30}))["status"] == "invalid"
    assert any("最多 24 个字符" in value for value in browser.page_text())
    assert (await runtime.data_store.get(PACKAGE, "prefs"))["settings"]["operator_name"] == "林"


async def test_the_welcome_setting_replaces_the_theme_lines_until_reset(runtime):
    browser = Browser(runtime)
    await browser.ready(BACKGROUND)
    await browser.ready(SETTINGS)
    theme_lines = browser.frames("webui.appearance")[-1]["parts"]["welcome"]["value"]
    _, field = next((key, node) for key, node in tree_nodes(browser.root(SETTINGS, "management")).items()
                    if node.component == "Input" and node.props.get("ariaLabel") == "主页欢迎语")
    assert field.props["defaultValue"] == "" and field.props["placeholder"] == "严谨推进每一项研究！"
    assert browser.control("ui.click", "welcome_reset")[1].props["disabled"] is True
    # The colour switch only acts on the user's own line.
    assert browser.control("ui.change", "welcome_colored")[1].props["disabled"] is True

    assert (await browser.act("ui.click", "welcome", {"welcome_text": "  今天也要加油！ "}))["status"] == "updated"
    assert browser.frames("webui.appearance")[-1]["parts"]["welcome"]["value"] == {
        "default": {"zh": "今天也要加油！", "en": "今天也要加油！"}, "highlight": theme_lines["highlight"],
        "highlightScope": "line"}
    assert any("主页欢迎语已保存" == value for value in browser.page_text())
    assert browser.control("ui.click", "welcome_reset")[1].props["disabled"] is False
    _, switch = browser.control("ui.change", "welcome_colored")
    assert switch.props["checked"] is True and switch.props["disabled"] is False

    # Switching the colours off keeps the line and the brand name's colours.
    assert (await browser.act("ui.change", "welcome_colored", {"checked": False}))["status"] == "updated"
    assert browser.frames("webui.appearance")[-1]["parts"]["welcome"]["value"] == {
        "default": {"zh": "今天也要加油！", "en": "今天也要加油！"}, "highlight": theme_lines["highlight"]}
    assert browser.control("ui.change", "welcome_colored")[1].props["checked"] is False
    await browser.act("ui.change", "welcome_colored", {"checked": True})

    # An invalid line shows an error and keeps the saved one.
    assert (await browser.act("ui.click", "welcome", {"welcome_text": "第一行\n第二行"}))["status"] == "invalid"
    assert any("只能是一行文字" in value for value in browser.page_text())
    assert (await runtime.data_store.get(PACKAGE, "prefs"))["settings"]["welcome_text"] == "今天也要加油！"

    assert (await browser.act("ui.click", "welcome_reset"))["status"] == "updated"
    assert browser.frames("webui.appearance")[-1]["parts"]["welcome"]["value"] == theme_lines
    assert any("已使用主题默认欢迎语" == value for value in browser.page_text())

    # With the original look the line is kept for later but nothing is shown.
    await browser.act("ui.click", "original")
    await browser.act("ui.click", "welcome", {"welcome_text": "你好"})
    assert any("主页欢迎语已保存，选择主题后显示" == value for value in browser.page_text())
    assert browser.frames("webui.appearance")[-1]["parts"] == {}


async def test_refused_parts_do_not_cost_the_colors():
    from workswarm_theme.extension import ThemeExtension

    def host(refused):
        calls = []

        async def apply(parts):
            calls.append(parts)
            if any(parts.get(part) for part in refused):
                raise ValueError("image too large")
        return SimpleNamespace(appearance=SimpleNamespace(apply=apply)), calls

    welcome = {"default": {"zh": "你好"}, "highlight": ["#0d8f72"], "highlightScope": "line"}
    parts = {"colors": {"accent": "#2f6fae"}, "identity": {"logo": "logo.svg"}, "welcome": welcome,
             "mascot": {"src": "idle.png"}}
    plain = {key: value for key, value in welcome.items() if key != "highlightScope"}
    # One refused part costs only that part.
    ops, calls = host({"mascot"})
    await ThemeExtension._apply_appearance(ops, None, parts)
    assert calls[-1] == {**parts, "mascot": None}
    ops, calls = host({"identity"})
    await ThemeExtension._apply_appearance(ops, None, parts)
    assert calls[-1] == {**parts, "identity": None}

    # A host without highlightScope keeps the line and the brand name's colour.
    def refuse_scope(attempt):
        return "highlightScope" in (attempt.get("welcome") or {})
    calls = []

    async def apply(attempt):
        calls.append(attempt)
        if refuse_scope(attempt):
            raise ValueError("welcome accepts default, modes and highlight")
    await ThemeExtension._apply_appearance(SimpleNamespace(appearance=SimpleNamespace(apply=apply)), None, parts)
    assert calls[-1] == {**parts, "welcome": plain} and len(calls) == 2

    # A host that refuses the welcome part: only the welcome line goes.
    ops, calls = host({"welcome"})
    await ThemeExtension._apply_appearance(ops, None, parts)
    assert calls[-1] == {**parts, "welcome": None}
    # Two refused parts fall back to the combined attempts; the colors still apply.
    ops, calls = host({"welcome", "mascot"})
    await ThemeExtension._apply_appearance(ops, None, parts)
    assert calls[-1] == {"colors": parts["colors"], "mascot": None, "identity": None, "welcome": None}
    ops, calls = host({"colors"})
    with pytest.raises(ValueError):
        await ThemeExtension._apply_appearance(ops, None, parts)


async def test_zip_import_publishes_a_data_theme_that_can_be_used_and_deleted(runtime):
    browser = Browser(runtime)
    await browser.ready(BACKGROUND)
    await browser.ready(SETTINGS)
    answer = await browser.upload("import", {"first-day.zip": _zip(FIRST_DAY_FIXTURE)})
    assert answer["accepted"] is True
    assert any("正在导入" in value for value in browser.page_text())
    await settle(runtime)
    assert any("已导入“蜂巢第一天”" in value for value in browser.page_text()), browser.page_text()
    data = runtime.package_data_dir(PACKAGE)
    assert sorted(path.name for path in (data / "public" / "themes" / FIRST_DAY).iterdir()) == ["1.0.0"]
    assert not (data / "incoming").exists() or list((data / "incoming").iterdir()) == []
    assert not (data / ".uploads").exists() or list((data / ".uploads").iterdir()) == []

    await browser.act("ui.click", "use", theme=FIRST_DAY)
    surface = browser.root(BACKGROUND)
    assert surface.props["kind"] == "image" and ".data/themes/" in surface.props["src"]
    async with browser.client() as client:
        assert (await client.get(surface.props["src"])).status_code == 200
    await browser.ready(SPLASH, LAUNCH)
    src = browser.root(SPLASH).props["src"]
    assert "audio=file" in src and "audio_src=" in src

    # Importing the same id and version again replaces the files; the address changes with them so the
    # host, which keeps a background running while its address stays the same, loads the new content.
    first = surface.props["src"]
    assert "content=" in first
    await browser.upload("import", {"first-day.zip": _zip(FIRST_DAY_FIXTURE)})
    await settle(runtime)
    assert browser.root(BACKGROUND).props["src"] == first
    assert _controls(browser, "import_confirm")
    await browser.act("ui.click", "import_confirm")
    await settle(runtime)
    again = browser.root(BACKGROUND).props["src"]
    assert again != first and again.split("?")[0] == first.split("?")[0]
    async with browser.client() as client:
        assert (await client.get(again)).status_code == 200

    await browser.act("ui.click", "delete", theme=FIRST_DAY)
    await browser.act("ui.click", "delete_confirm", theme=FIRST_DAY)
    assert not (data / "public" / "themes" / FIRST_DAY).exists()
    assert (await runtime.data_store.get(PACKAGE, "prefs"))["active_theme"] is None
    assert browser.root(BACKGROUND) is None


async def test_folder_import_and_invalid_packs_report_on_the_page(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await browser.upload("import", _folder(FIRST_DAY_FIXTURE), directory=True)
    await settle(runtime)
    assert any("已导入" in value for value in browser.page_text())
    await browser.upload("import", {"broken.zip": b"not a zip"})
    await settle(runtime)
    assert any("ZIP" in value for value in browser.page_text()), browser.page_text()
    await browser.upload("import", _folder(KIT / "workswarm-theme-hive"), directory=True)
    await settle(runtime)
    assert any("蜂巢协同" in line and "官方内置" in line and "本机版本" in line for line in browser.page_text())
    await browser.act("ui.click", "import_cancel")
    assert not (runtime.package_data_dir(PACKAGE) / "public/themes/workswarm-theme-hive").exists()


def _controls(browser: Browser, action: str) -> list[dict]:
    """The click targets for one action, as the args each carries."""
    return [dict(node.events["ui.click"].get("args", {})) for _, _, node in browser.settings_nodes()
            if (node.events or {}).get("ui.click", {}).get("id") == action]


async def _click(browser: Browser, action: str, **args: str) -> dict:
    item, key = next((item, key) for item, key, node in browser.settings_nodes()
               if (node.events or {}).get("ui.click", {}).get("id") == action
               and node.events["ui.click"].get("args", {}) == args)
    payload = {"node_key": key, "revision": browser.record(SETTINGS, item).revision, "action_id": action,
               "args": args, "data": {}}
    return (await browser.call("webui.dispatch", {"event": "ui.click", "target": _target(SETTINGS, item),
                                                  "payload": payload}))["payload"]


async def test_each_card_shows_its_details_on_demand_and_confirms_deletion(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    builtin_dir = _extension(runtime).package_root / "assets" / "themes"
    others = Browser(runtime, "second")
    await others.ready(SETTINGS)
    for theme_id in BUILTIN_THEMES:
        assert not any(line.startswith("安装位置：") for line in browser.page_text())
        assert (await _click(browser, "theme_info", theme=theme_id))["status"] == "shown"
        assert browser.control("ui.click", "theme_info", theme_id)[1].props["value"] == "收起"
        assert f"安装位置：{builtin_dir / theme_id}" in browser.page_text()
        assert f"ID：{theme_id}" in browser.page_text()
        assert not any(line.startswith("安装位置：") for line in others.page_text())
        await _click(browser, "theme_info", theme=theme_id)
    cards = [node for _, _, node in browser.settings_nodes() if node.component == "Card"]
    assert len(cards) == len(BUILTIN_THEMES)
    for theme_id, card in zip(BUILTIN_THEMES, cards):
        actions = {n.events["ui.click"]["id"]: n for n in tree_nodes(card).values() if (n.events or {}).get("ui.click")}
        assert actions.keys() == {"theme_info", "delete", "use", "preview"}
        assert actions["theme_info"].props["value"] == "展开"
        assert card.props["title"] in actions["theme_info"].props["aria-label"]
        assert actions["delete"].events["ui.click"]["args"] == {"theme": theme_id}

    await browser.upload("import", _folder(FIRST_DAY_FIXTURE), directory=True)
    await settle(runtime)
    folder = runtime.package_data_dir(PACKAGE) / "public" / "themes" / FIRST_DAY
    await _click(browser, "theme_info", theme=FIRST_DAY)
    assert f"安装位置：{folder}" in browser.page_text()
    assert {"theme": FIRST_DAY} in _controls(browser, "delete")
    # The first click only asks for confirmation; 取消 goes back.
    assert (await _click(browser, "delete", theme=FIRST_DAY))["status"] == "confirm"
    assert folder.is_dir() and _controls(browser, "delete_confirm") == [{"theme": FIRST_DAY}]
    await _click(browser, "delete_cancel")
    assert folder.is_dir() and _controls(browser, "delete_confirm") == []
    # Another action on the page drops a confirmation that was left open.
    await _click(browser, "delete", theme=FIRST_DAY)
    await browser.act("ui.click", "use", theme="workswarm-theme-hive")
    assert _controls(browser, "delete_confirm") == []
    await _click(browser, "delete", theme=FIRST_DAY)
    assert (await _click(browser, "delete_confirm", theme=FIRST_DAY))["status"] == "updated"
    assert not folder.exists()
    assert any(value.startswith("已删除主题“") for value in browser.page_text())
    assert (await runtime.data_store.get(PACKAGE, "prefs"))["active_theme"] == "workswarm-theme-hive"


async def test_removed_official_themes_survive_reload_and_can_be_restored(runtime):
    browser = Browser(runtime)
    await browser.ready(BACKGROUND)
    await browser.ready(SETTINGS)
    await browser.act("ui.click", "operator", {"operator_name": "林"})
    for theme_id in BUILTIN_THEMES:
        await _click(browser, "delete", theme=theme_id)
        await _click(browser, "delete_cancel")
        assert {"theme": theme_id} in _controls(browser, "use")
        await _click(browser, "delete", theme=theme_id)
        await _click(browser, "delete_confirm", theme=theme_id)
        assert {"theme": theme_id} not in _controls(browser, "use")
    assert browser.root(BACKGROUND) is None
    assert browser.frames("webui.appearance")[-1]["parts"] == {}
    package_root = _extension(runtime).package_root
    assert all((package_root / "assets" / "themes" / theme_id / "theme.json").is_file() for theme_id in BUILTIN_THEMES)

    runtime.publish(load_gateway_package(package_root))
    _extension(runtime).unannounced_grace = None
    reopened = Browser(runtime, "reopened")
    await reopened.ready(BACKGROUND)
    await reopened.ready(SETTINGS)
    assert not _controls(reopened, "use")
    assert (await reopened.ready(SPLASH, LAUNCH))["status"] == "skipped"
    await _import_custom(reopened, BUILTIN_THEMES[-1], "同 ID", "2.0.0")
    assert _controls(reopened, "import_confirm")
    await reopened.act("ui.click", "import_cancel")
    await _click(reopened, "restore_builtins")
    assert not _controls(reopened, "restore_builtins")
    assert _controls(reopened, "use") == [{"theme": theme_id} for theme_id in BUILTIN_THEMES]
    prefs = await runtime.data_store.get(PACKAGE, "prefs")
    assert prefs["active_theme"] is None and prefs["settings"]["operator_name"] == "林"
    assert (await _click(reopened, "use", theme=BUILTIN_THEMES[0]))["status"] == "updated"
    assert reopened.root(BACKGROUND) is not None


async def test_removed_theme_cannot_play_a_pending_preview_or_return_with_an_old_backup(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    default, _, aurora, _ = BUILTIN_THEMES
    await _click(browser, "preview", theme=aurora)
    await _click(browser, "delete", theme=aurora)
    await _click(browser, "delete_confirm", theme=aurora)
    assert (await browser.ready(SPLASH, {**LAUNCH, "preview": True}))["status"] == "skipped"
    await _click(browser, "delete", theme=default)
    await _click(browser, "delete_confirm", theme=default)
    await _click(browser, "reset")
    await browser.upload("restore", {"old.zip": _settings_backup(default)})
    await settle(runtime)
    prefs = await runtime.data_store.get(PACKAGE, "prefs")
    assert prefs["removed_builtin_themes"] == [default, aurora] and prefs["active_theme"] is None
    await _click(browser, "export")
    await settle(runtime)
    [offer] = browser.frames("webui.download")
    async with browser.client() as client:
        backup = (await client.get(offer["url"])).content
    await _click(browser, "restore_builtins")
    await browser.upload("restore", {"backup.zip": backup})
    await settle(runtime)
    assert await runtime.data_store.get(PACKAGE, "prefs") == prefs
    assert _controls(browser, "use") == [{"theme": BUILTIN_THEMES[1]}, {"theme": BUILTIN_THEMES[3]}]


async def test_an_imported_folder_that_does_not_load_can_be_removed(runtime):
    broken = runtime.package_data_dir(PACKAGE) / "public" / "themes" / "broken-theme"
    (broken / "1.0.0").mkdir(parents=True)
    (broken / "1.0.0" / "theme.json").write_text("{}", encoding="utf-8")
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await _click(browser, "theme_info", folder="broken-theme")
    assert f"安装位置：{broken}" in browser.page_text()
    assert {"folder": "broken-theme"} in _controls(browser, "delete")
    await _click(browser, "delete", folder="broken-theme")
    assert (await _click(browser, "delete_confirm", folder="broken-theme"))["status"] == "updated"
    assert not broken.exists()
    assert "已删除无法加载的主题文件夹“broken-theme”" in browser.page_text()
    assert {"folder": "broken-theme"} not in _controls(browser, "delete")


async def test_export_and_restore_round_trip_preferences_and_imported_themes(runtime, tmp_path):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await browser.upload("import", {"first-day.zip": _zip(FIRST_DAY_FIXTURE)})
    await settle(runtime)
    await browser.act("ui.click", "use", theme=FIRST_DAY)
    await browser.act("ui.change", "boot_policy", {"value": "daily"})
    await browser.act("ui.click", "export")
    await settle(runtime)
    [offer] = browser.frames("webui.download")
    assert offer["filename"] == "WorkSwarm 主题壁纸设置备份.zip"
    async with browser.client() as client:
        backup = (await client.get(offer["url"])).content
    with zipfile.ZipFile(io.BytesIO(backup)) as archive:
        summary = json.loads(archive.read("backup.json"))
        assert summary["format"] == "workswarm-theme-backup"
        assert f"themes/{FIRST_DAY}/theme.json" in archive.namelist()

    await browser.act("ui.click", "reset")
    await browser.act("ui.click", "delete", theme=FIRST_DAY)
    await browser.act("ui.click", "delete_confirm", theme=FIRST_DAY)
    assert (await runtime.data_store.get(PACKAGE, "prefs"))["active_theme"] == "workswarm-theme-research-terminal"
    await browser.upload("restore", {"backup.zip": backup})
    await settle(runtime)
    assert any("设置已恢复，当前主题为“蜂巢第一天”。同时恢复了 1 个导入的主题包。" in value for value in browser.page_text()), browser.page_text()
    prefs = await runtime.data_store.get(PACKAGE, "prefs")
    assert prefs["active_theme"] == FIRST_DAY and prefs["settings"]["boot_policy"] == "daily"
    _, card = browser.control("ui.click", "use", FIRST_DAY)
    assert card.props["disabled"] is True


async def test_restore_refuses_files_that_are_not_backups(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await browser.upload("restore", {"first-day.zip": _zip(FIRST_DAY_FIXTURE)})
    await settle(runtime)
    assert any("backup.json" in value for value in browser.page_text()), browser.page_text()
    assert (await runtime.data_store.get(PACKAGE, "prefs", None)) is None


def _settings_backup(active, *, broken_pack=False):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr("backup.json", json.dumps({
            "format": "workswarm-theme-backup", "version": 1,
            "prefs": {"active_theme": active, "settings": {"operator_name": "恢复测试"}},
        }))
        if broken_pack:
            archive.writestr("themes/broken/theme.json", "{}")
    return output.getvalue()


@pytest.mark.parametrize(("active", "expected"), [
    ("workswarm-theme-research-terminal", "设置已恢复，当前主题为“科研终端”。"),
    (None, "设置已恢复，当前使用原版界面。"),
])
async def test_restore_settings_without_imported_packs_names_the_active_theme(runtime, active, expected):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await browser.upload("restore", {"old-name.zip": _settings_backup(active)})
    await settle(runtime)
    assert browser.root(SETTINGS, "backup-result").props["value"] == expected
    prefs = await runtime.data_store.get(PACKAGE, "prefs")
    assert prefs["active_theme"] == active and prefs["settings"]["operator_name"] == "恢复测试"


async def test_partial_restore_reports_failed_pack_and_preserves_settings(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await browser.upload("restore", {"partial.zip": _settings_backup("broken", broken_pack=True)})
    await settle(runtime)
    text, close = browser.root(SETTINGS, "backup-result").children
    assert "已恢复" in text.props["value"] and "所选主题当前不可用" in text.props["value"]
    assert "未能恢复的主题包：broken" in text.props["value"]
    assert close.events["ui.click"]["id"] == "dismiss_result"
    assert (await runtime.data_store.get(PACKAGE, "prefs"))["settings"]["operator_name"] == "恢复测试"


def _custom_pack(theme_id, name, version):
    return json.dumps({
        "theme_api": 1, "id": theme_id, "name": name, "version": version,
        "background": {"type": "color", "color": "#334455"}, "boot": {"type": "none"},
    }, ensure_ascii=False).encode()


def _backup_with_packs(*packs):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr("backup.json", json.dumps({
            "format": "workswarm-theme-backup", "version": 1,
            "prefs": {"active_theme": "custom-a", "settings": {"operator_name": "备份中的代号"}},
        }))
        for theme_id, name, version in packs:
            archive.writestr(f"themes/{theme_id}/theme.json", _custom_pack(theme_id, name, version))
    return {"backup.zip": output.getvalue()}


async def _import_custom(browser, theme_id, name, version):
    await browser.upload("import", {f"{theme_id}/theme.json": _custom_pack(theme_id, name, version)}, directory=True)
    await settle(browser.runtime)


async def test_official_theme_can_be_overridden_reloaded_backed_up_and_restored(runtime):
    browser = Browser(runtime)
    await browser.ready(BACKGROUND)
    await browser.ready(SETTINGS)
    theme = BUILTIN_THEMES[0]
    package_root = _extension(runtime).package_root
    official = package_root / "assets/themes" / theme / "theme.json"
    original_bytes = official.read_bytes()
    original_url = browser.root(BACKGROUND).props["src"]
    version = json.loads(original_bytes)["version"]
    user_manifest = runtime.package_data_dir(PACKAGE) / "public/themes" / theme / version / "theme.json"

    await _import_custom(browser, theme, "我的科研终端", version)
    assert any("科研终端" in line and "我的科研终端" in line and "官方内置" in line
               and f"本机版本 {version} → 导入版本 {version}" in line for line in browser.page_text())
    assert not user_manifest.exists() and browser.root(BACKGROUND).props["src"] == original_url
    await browser.act("ui.click", "import_confirm")
    await settle(runtime)
    assert json.loads(user_manifest.read_bytes())["name"] == "我的科研终端"
    assert official.read_bytes() == original_bytes
    assert ".data/themes/" in browser.root(BACKGROUND).props["src"]
    runtime.publish(load_gateway_package(package_root))
    browser = Browser(runtime, "new-window")
    await browser.ready(BACKGROUND)
    await browser.ready(SETTINGS)
    assert _controls(browser, "use").count({"theme": theme}) == 1
    await _click(browser, "theme_info", theme=theme)
    assert f"安装位置：{user_manifest.parent.parent}" in browser.page_text()
    assert browser.root(BACKGROUND).props["src"] != original_url
    await browser.act("ui.click", "export")
    await settle(runtime)
    [offer] = browser.frames("webui.download")
    async with browser.client() as client:
        backup = (await client.get(offer["url"])).content
    with zipfile.ZipFile(io.BytesIO(backup)) as archive:
        assert json.loads(archive.read(f"themes/{theme}/theme.json"))["name"] == "我的科研终端"

    await _click(browser, "delete", theme=theme)
    await _click(browser, "delete_confirm", theme=theme)
    assert not user_manifest.exists() and {"theme": theme} not in _controls(browser, "use")
    await _click(browser, "restore_builtins")
    await _click(browser, "use", theme=theme)
    assert ".data/themes/" not in browser.root(BACKGROUND).props["src"]
    assert official.read_bytes() == original_bytes
    await browser.upload("restore", {"themes.zip": backup})
    await settle(runtime)
    assert _controls(browser, "restore_confirm") and not user_manifest.exists()
    await browser.act("ui.click", "restore_confirm")
    await settle(runtime)
    assert json.loads(user_manifest.read_bytes())["name"] == "我的科研终端"


async def test_import_rechecks_same_version_conflict_and_cancel_leaves_newer_copy(runtime):
    first, second = Browser(runtime), Browser(runtime, "other")
    for browser in (first, second):
        await browser.ready(SETTINGS)
    await _import_custom(first, "custom-a", "初版", "1.0.0")
    await _import_custom(first, "custom-a", "待导入", "1.0.0")
    token = _controls(first, "import_confirm")
    assert token and not _controls(second, "import_confirm")
    await _import_custom(second, "custom-a", "另一个版本", "1.0.0")
    await second.act("ui.click", "import_confirm")
    await settle(runtime)
    await first.act("ui.click", "import_confirm")
    await settle(runtime)
    assert token != _controls(first, "import_confirm") and _controls(first, "import_confirm")
    assert any("另一个版本" in line and "待导入" in line for line in first.page_text())
    await first.act("ui.click", "import_cancel")
    data = runtime.package_data_dir(PACKAGE)
    assert json.loads((data / "public/themes/custom-a/1.0.0/theme.json").read_bytes())["name"] == "另一个版本"
    assert not list((data / "incoming").iterdir())


async def test_old_delete_confirmation_cannot_remove_a_new_official_override(runtime):
    first, second = Browser(runtime), Browser(runtime, "other")
    for window in (first, second):
        await window.ready(SETTINGS)
    theme = BUILTIN_THEMES[-1]
    await _click(first, "delete", theme=theme)
    await _import_custom(second, theme, "新蜂巢", "2.0.0")
    await second.act("ui.click", "import_confirm")
    await settle(runtime)
    await _click(first, "delete_confirm", theme=theme)
    assert any("主题已变更" in line for line in first.page_text())
    assert (runtime.package_data_dir(PACKAGE) / "public/themes" / theme / "2.0.0/theme.json").is_file()
    assert {"theme": theme} in _controls(first, "use")


def test_failed_replacement_keeps_installed_files(tmp_path, monkeypatch):
    from workswarm_theme.schema import load_theme_pack
    from workswarm_theme.transfer import install_pack

    source, data = tmp_path / "input", tmp_path / "data"
    source.mkdir()
    manifest = source / "theme.json"
    manifest.write_bytes(_custom_pack("custom-a", "初版", "1.0.0"))
    install_pack(load_theme_pack(source), data)
    installed = data / "public/themes/custom-a/1.0.0/theme.json"
    before = installed.read_bytes()
    manifest.write_bytes(_custom_pack("custom-a", "修改版", "1.0.0"))
    rename = Path.rename

    def fail_publish(path, target):
        if path.name == "candidate":
            raise PermissionError("simulated write failure")
        return rename(path, target)

    monkeypatch.setattr(Path, "rename", fail_publish)
    with pytest.raises(PermissionError):
        install_pack(load_theme_pack(source), data)
    assert installed.read_bytes() == before
    assert not list(data.glob(".install-*"))


@pytest.mark.parametrize("confirm", [False, True])
async def test_backup_lists_all_overwrites_before_changing_packs_or_prefs(runtime, confirm):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await _import_custom(browser, "custom-a", "本机星图", "2.0.0")
    await _import_custom(browser, "custom-b", "本机晨光", "1.0.0")
    await browser.act("ui.click", "original")
    before = await runtime.data_store.get(PACKAGE, "prefs")
    data = runtime.package_data_dir(PACKAGE)
    themes = data / "public" / "themes"
    old_file = themes / "custom-b" / "1.0.0" / "theme.json"
    previous_content = old_file.read_bytes()
    await browser.upload("restore", _backup_with_packs(
        ("additional", "新增", "1.0.0"), ("custom-a", "星图", "1.0.0"), ("custom-b", "晨光", "1.0.0")))
    await settle(runtime)

    lines = browser.page_text()
    assert any("本机星图" in line and "备份名：星图" in line and "本机版本 2.0.0" in line and "备份版本 1.0.0" in line for line in lines)
    assert any("晨光" in line and "本机版本 1.0.0" in line and "备份版本 1.0.0" in line for line in lines)
    assert not (themes / "additional").exists()
    assert (themes / "custom-a" / "2.0.0").is_dir()
    assert old_file.read_bytes() == previous_content
    assert await runtime.data_store.get(PACKAGE, "prefs") == before

    await browser.act("ui.click", "restore_confirm" if confirm else "restore_cancel")
    await settle(runtime)
    assert not _controls(browser, "restore_confirm")
    assert not list((data / "incoming").iterdir())
    if confirm:
        assert (themes / "additional" / "1.0.0").is_dir()
        assert (themes / "custom-a" / "1.0.0").is_dir() and not (themes / "custom-a" / "2.0.0").exists()
        assert json.loads(old_file.read_bytes())["name"] == "晨光"
        assert (await runtime.data_store.get(PACKAGE, "prefs"))["settings"]["operator_name"] == "备份中的代号"
    else:
        assert not (themes / "additional").exists() and (themes / "custom-a" / "2.0.0").is_dir()
        assert old_file.read_bytes() == previous_content
        assert await runtime.data_store.get(PACKAGE, "prefs") == before


async def test_backup_without_collisions_restores_immediately_and_preserves_local_only_packs(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await _import_custom(browser, "local-only", "本机独有", "1.0.0")
    await browser.upload("restore", _backup_with_packs(
        ("custom-a", "成功导入", "1.1.0")))
    await settle(runtime)
    data = runtime.package_data_dir(PACKAGE)
    assert not _controls(browser, "restore_confirm")
    assert (data / "public/themes/local-only/1.0.0").is_dir()
    assert (data / "public/themes/custom-a/1.1.0").is_dir()
    assert not (data / "public/themes/workswarm-theme-blueprint").exists()
    assert (await runtime.data_store.get(PACKAGE, "prefs"))["active_theme"] == "custom-a"


@pytest.mark.parametrize("replacement_version", ["1.0.0", "3.0.0"])
async def test_backup_rechecks_conflicts_across_windows_and_drops_abandoned_confirmation(runtime, replacement_version):
    browser, other = Browser(runtime), Browser(runtime, "other")
    for window in (browser, other):
        await window.ready(SETTINGS)
    await _import_custom(browser, "custom-a", "星图", "1.0.0")
    await browser.upload("restore", _backup_with_packs(("custom-a", "星图", "2.0.0")))
    await settle(runtime)
    previous = _controls(browser, "restore_confirm")
    assert previous and not _controls(other, "restore_confirm")
    await _import_custom(other, "custom-a", "新版星图", replacement_version)
    await other.act("ui.click", "import_confirm")
    await settle(runtime)
    await browser.act("ui.click", "restore_confirm")
    await settle(runtime)
    assert _controls(browser, "restore_confirm") and _controls(browser, "restore_confirm") != previous
    assert any(f"本机版本 {replacement_version}" in line and "备份版本 2.0.0" in line for line in browser.page_text())
    data = runtime.package_data_dir(PACKAGE)
    assert (data / "public/themes/custom-a" / replacement_version).is_dir()
    await runtime.on_disconnect(browser.ws)
    assert not list((data / "incoming").iterdir())
    assert (data / "public/themes/custom-a" / replacement_version).is_dir()


async def test_download_feedback_covers_offer_without_get_and_delivery_failure(runtime, monkeypatch):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await browser.act("ui.click", "export")
    await settle(runtime)
    # The user may cancel the save dialog. No HTTP GET (or disk save) has happened.
    assert len(browser.frames("webui.download")) == 1
    assert browser.root(SETTINGS, "backup-result").props["value"] == "设置备份已生成，已发起下载。默认保存到“下载”文件夹，如已更改保存位置，请到所选文件夹查看。"

    async def failed(*args):
        return False

    monkeypatch.setattr(runtime.webui.transport, "send_download", failed)
    await browser.act("ui.click", "export")
    await settle(runtime)
    assert "未能发起下载，请重试。" in browser.page_text()
    assert "设置备份已生成，已发起下载。默认保存到“下载”文件夹，如已更改保存位置，请到所选文件夹查看。" not in browser.page_text()


async def test_import_errors_stay_beside_import_and_are_dismissible(runtime):
    browser = Browser(runtime)
    await browser.ready(SETTINGS)
    await browser.upload("import", {"missing/readme.txt": b"no manifest"}, directory=True)
    await settle(runtime)
    state = _extension(runtime).settings[browser.ws.name]
    assert state.timer is None and state.split == 0
    assert "theme.json" in browser.root(SETTINGS, "pack-result").children[0].props["value"]
    revision = browser.record(SETTINGS).revision
    await browser.act("ui.click", "dismiss_result")
    assert state.notice is None and browser.record(SETTINGS).revision == revision
    assert not _controls(browser, "dismiss_result")

    await browser.upload("restore", {"wrong.zip": _zip(FIRST_DAY_FIXTURE)})
    await settle(runtime)
    assert "backup.json" in browser.root(SETTINGS, "backup-result").children[0].props["value"]
    assert browser.root(SETTINGS, "pack-result").component == "Text"


async def test_deleted_pack_feedback_expires_without_invalidating_controls(runtime, monkeypatch):
    browser = Browser(runtime)
    extension = _extension(runtime)
    monkeypatch.setattr(sys.modules[type(extension).__module__], "RESULT_SECONDS", 0.15)
    await browser.ready(SETTINGS)
    await browser.upload("import", _folder(FIRST_DAY_FIXTURE), directory=True)
    await settle(runtime)
    await _click(browser, "delete", theme=FIRST_DAY)
    await _click(browser, "delete_confirm", theme=FIRST_DAY)
    state = extension.settings[browser.ws.name]
    assert state.split == len(BUILTIN_THEMES) + 1
    assert SETTINGS_ITEMS == ["main", "pack-result", "management", "backup-result"]
    before_notice = [n for n in tree_nodes(browser.root(SETTINGS)).values() if n.component == "Card"]
    assert len(before_notice) == len(BUILTIN_THEMES)
    assert browser.find_control("ui.click", "export")[0] == "management"
    # The deleted card was just below the built-in pack cards, before the backup controls.
    assert browser.root(SETTINGS, "pack-result").props["value"].startswith("已删除主题")
    assert all(node.props.get("title") != "蜂巢第一天" for _, _, node in browser.settings_nodes())
    revisions = [browser.record(SETTINGS, item).revision for item in ("main", "management", "backup-result")]
    await asyncio.sleep(max(0, state.timer.when() - asyncio.get_running_loop().time()) + 0.03)
    await settle(runtime)
    assert state.notice is None
    assert browser.root(SETTINGS, "pack-result").props["type"] == "secondary"
    assert revisions == [browser.record(SETTINGS, item).revision for item in ("main", "management", "backup-result")]


async def test_old_success_timer_cannot_clear_another_result_or_connection(runtime):
    first = Browser(runtime)
    other = Browser(runtime, "second")
    for browser in (first, other):
        await browser.ready(SETTINGS)
        await browser.act("ui.click", "export")
        await settle(runtime)
    extension = _extension(runtime)
    state = extension.settings[first.ws.name]
    old = state.notice
    timer = state.timer
    await first.upload("restore", {"wrong.zip": b"not a zip"})
    await settle(runtime)
    assert timer.cancelled() and state.timer is None
    extension._expire_result(None, first.ws.name, state, old)
    assert first.root(SETTINGS, "backup-result").children[0].props["type"] == "danger"
    assert other.root(SETTINGS, "backup-result").props["type"] == "success"
    other_timer = extension.settings[other.ws.name].timer
    await runtime.on_disconnect(other.ws)
    assert other_timer.cancelled()


async def test_disconnect_drops_connection_state(runtime):
    browser = Browser(runtime)
    await browser.ready(BACKGROUND)
    await browser.ready(SETTINGS)
    extension = _extension(runtime)
    assert browser.ws.name in extension.settings
    await runtime.on_disconnect(browser.ws)
    assert browser.ws.name not in extension.settings
    assert browser.ws.name not in extension.background_keys


async def test_a_click_after_a_finished_export_carries_the_current_page(runtime):
    """The busy page goes out before the transfer starts, so the final page is the last one rendered."""
    browser = Browser(runtime)
    await browser.ready(BACKGROUND)
    await browser.ready(SETTINGS)
    start = len(runtime.channel.events)
    runtime.channel.delays["webui.appearance"] = 0.3
    await browser.act("ui.click", "export")
    await settle(runtime)
    pages = [payload for connection, event, payload in runtime.channel.events[start:]
             if event == "webui.render" and payload["target"]["slot_id"] == SETTINGS]
    finished = [page for page in pages if "设置备份已生成" in json.dumps(page, ensure_ascii=False, default=dict)]
    assert len(finished) == 1 and finished[0] is pages[-1]
    # The user clicks as soon as the finished page shows: that page's revision is still current.
    control_frame = next(page for page in reversed(pages) if page["target"]["instance_key"] == "management")
    key, node = browser.control("ui.click", "reset")
    answer = (await browser.call("webui.dispatch", {"event": "ui.click", "target": _target(SETTINGS, "management"), "payload": {
        "node_key": key, "revision": control_frame["revision"], "action_id": "reset", "args": {}, "data": {}}}))["payload"]
    assert answer["accepted"] is True, answer


def _build_module():
    import importlib.util
    spec = importlib.util.spec_from_file_location("workswarm_theme_build", ROOT / "tools" / "build.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _build_zip(output: Path, host: str | None = None) -> Path:
    overlay = ROOT / "tools" / "hosts" / f"{host}.json" if host else None
    return _build_module().build_zip(output, host=overlay)


def test_the_beta3_package_differs_only_in_its_manifest(tmp_path):
    """The 0.2.9.beta3 package ships the same files; its manifest drops the appearance slot (DESIGN.md section 12)."""
    standard, beta3 = _build_module().build_all(tmp_path / "dist")
    assert beta3.name == f"{PACKAGE}-{ENGINE_VERSION}-beta3.zip"
    sums = (tmp_path / "dist" / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines()
    assert [line.split("  ")[1] for line in sums] == [standard.name, beta3.name]
    with zipfile.ZipFile(standard) as first, zipfile.ZipFile(beta3) as second:
        assert first.namelist() == second.namelist()
        assert [name for name in first.namelist() if first.read(name) != second.read(name)] == ["manifest.json"]
        base, manifest = json.loads(first.read("manifest.json")), json.loads(second.read("manifest.json"))
    assert manifest["package"] == base["package"]
    slots = [item.get("slot") for item in manifest["ui"]["items"]]
    assert APPEARANCE not in slots and slots == [slot for slot in (item.get("slot") for item in base["ui"]["items"])
                                                 if slot != APPEARANCE]
    display = manifest["display"]
    assert "0.2.9.beta3" in display["details"]["zh"] and "0.2.9.beta3" in display["details"]["en"]
    assert not any(word in display["description"]["zh"] for word in ("Logo", "欢迎语", "吉祥物"))
    assert 2 <= len(display["tags"]) <= 4 and all(tag["zh"] and tag["en"] for tag in display["tags"])
    assert [item["name"] for item in display["events"]] == [item["name"] for item in base["display"]["events"]]


async def test_a_host_without_parts_gets_the_colors_alone(runtime, monkeypatch):
    """On 0.2.9.beta3 only the color fields are applied, and the brand settings stay off the page."""
    import sys

    loaded = sys.modules[type(_extension(runtime)).__module__]
    monkeypatch.setattr(loaded.host, "LAYERED_APPEARANCE", False)
    browser = Browser(runtime)
    await browser.ready(BACKGROUND)
    [look] = browser.frames("webui.appearance")
    assert set(look["parts"]) == {"colors"}, "one object of color fields, read by the host as the colors part"
    assert look["parts"]["colors"]["value"]["surface"] == "translucent"
    await browser.ready(SETTINGS)
    assert "主页欢迎语" not in browser.page_text()
    tags = {node.props["children"] for node in tree_nodes(browser.root(SETTINGS, "management")).values() if node.component == "Tag"}
    assert "界面配色" in tags and not tags & {"Logo", "欢迎语", "吉祥物"}
    await browser.act("ui.click", "original")
    assert browser.frames("webui.appearance")[-1]["parts"] == {}, "restoring the original look withdraws the colors"


@pytest.mark.parametrize("archive_source", ["build", "archived-release"])
async def test_the_built_zip_installs_through_package_management_and_uninstall_removes_data(tmp_path, archive_source):
    from agent_gateway.extensions_v2.management.registry import GatewayPackageManager

    if archive_source == "build":
        archive = _build_zip(tmp_path / "dist")
    else:
        version = json.loads((ROOT / "asset.json").read_text())["version"]
        wrapped = ROOT / "release" / version / f"{PACKAGE}-{version}.zip"
        archive = tmp_path / f"{PACKAGE}.zip"
        with zipfile.ZipFile(wrapped) as market, zipfile.ZipFile(archive, "w") as native:
            manifest, = [name for name in market.namelist() if name.count("/") == 1 and name.endswith("/plugin.yaml")]
            prefix = f"{manifest.split('/')[0]}/{PACKAGE}/"
            for entry in market.infolist():
                if entry.filename.startswith(prefix) and not entry.is_dir():
                    native.writestr(entry.filename[len(prefix):], market.read(entry))
    runtime = GatewayRuntime(channel=_channel(), config=GatewayExtensionConfig(
        install_dir=tmp_path / "extension_pkgs", data_dir=tmp_path / "data"))
    await runtime.start()
    try:
        manager = GatewayPackageManager(runtime, tmp_path / "extension_pkgs")
        reports = await manager.install([archive])
        assert [report.status for report in reports] == ["SUCCESS"], reports
        assert manager.query()["active"][0]["version"] == ENGINE_VERSION
        browser = Browser(runtime)
        await browser.ready(BACKGROUND)
        assert browser.root(BACKGROUND).component == "MediaSurface"
        await browser.ready(SETTINGS)
        await browser.upload("import", {"first-day.zip": _zip(FIRST_DAY_FIXTURE)})
        await settle(runtime)
        data = runtime.package_data_dir(PACKAGE)
        assert (data / "public" / "themes" / FIRST_DAY).is_dir()

        assert (await manager.uninstall(PACKAGE)).status == "SUCCESS"
        assert manager.installed() == [] and not data.exists()
    finally:
        await runtime.shutdown()


def test_the_manifest_matches_the_code():
    """The build refuses a manifest.json whose id or version differs from the code."""
    import sys

    sys.path.insert(0, str(ROOT / "tools"))
    try:
        import build
    finally:
        sys.path.pop(0)
    build.check_manifests()
    modern = json.loads((ROOT / "workswarm-theme" / "manifest.json").read_text(encoding="utf-8"))
    assert modern["package"] == {"id": PACKAGE, "version": ENGINE_VERSION, "domain": "gateway"}
    assert modern["display"]["name"]["zh"] == "主题壁纸"


def test_the_store_listing_follows_the_system_plugin_guide(tmp_path):
    """Display text, events, icon, preview and READMEs follow the host's system plugin package guide."""
    from workswarm_theme.extension import create_extension

    modern = json.loads((ROOT / "workswarm-theme" / "manifest.json").read_text(encoding="utf-8"))
    display = modern["display"]
    assert "expose" not in modern, "packages for distribution leave expose out"
    for field in ("name", "description", "details"):
        assert display[field]["zh"].strip() and display[field]["en"].strip(), field
    # The host shows the details as plain text, so a Markdown heading would show its "##" (2.2.3).
    overlay = json.loads((ROOT / "tools" / "hosts" / "beta3.json").read_text(encoding="utf-8"))
    for text in [*display["details"].values(), *overlay["display"]["details"].values()]:
        assert not [line for line in text.splitlines() if line.lstrip().startswith("#")]
    assert 2 <= len(display["tags"]) <= 4 and all(tag["zh"] and tag["en"] for tag in display["tags"])
    assert display["avatar"] == "assets/avatar.png"

    registered: list[str] = []
    create_extension().register(SimpleNamespace(register_event_handler=lambda event, *_: registered.append(event)))
    assert sorted(item["name"] for item in display["events"]) == sorted(registered)
    assert all(item["description"]["zh"] and item["description"]["en"] for item in display["events"])

    readmes = [(ROOT / "workswarm-theme" / name).read_text(encoding="utf-8") for name in ("README.md", "README_EN.md")]
    sections = [[line for line in text.splitlines() if line.startswith("## ")] for text in readmes]
    assert len(sections[0]) == len(sections[1]) == 3, "功能 / 生效机制 / 优势 in both languages"

    with zipfile.ZipFile(_build_zip(tmp_path / "dist")) as archive:
        names = archive.namelist()
    assert [name for name in names if "/" not in name] == ["manifest.json", "README.md", "README_EN.md"]
    assert {"assets/avatar.png", "assets/preview.png"} <= set(names)
    assert {f"assets/themes/{theme_id}/brand/favicon.png" for theme_id in BUILTIN_THEMES} <= set(names)
