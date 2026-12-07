"""Gateway entry point of 主题壁纸 (DESIGN.md section 4).

One handler serves the contributions of this package: the application background, the appearance
(colors, logo, welcome line and home-page mascot, also re-applied with the background), the startup
splash (including previews) and the settings page.
"""

from __future__ import annotations

import asyncio
import datetime
import logging
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from . import BUILTIN_THEMES, PACKAGE_ID, host
from .catalog import Catalog, Theme, load_catalog
from .host import RenderMode, RenderNode, RenderTarget, UiActionOutput, UiRenderInput, trusted_connection
from .media import appearance, background_node, brand_identity, mascot_images, splash_node, with_query
from .prefs import (
    PLAYED_KEY, PREFS_KEY, defaults, normalize, record_played, splash_decision, validate_setting,
)
from .schema import ThemeValidationError
from .transfer import (
    BACKUP_NAME, PendingTransfer, build_backup, install_pack, prepare_backup, prepare_import, remove_theme, stage_upload,
)
from .views import Notice, management_help, settings_page

BACKGROUND = "application.background"
#: The background host mounts once per page with no instance key and sends its ``ui.ready`` then.
#: A package installed while the page stays open may never hear it, so its first background goes to this key.
BACKGROUND_HOST_KEY = ""
SPLASH = "application.splash"
#: Declaration only: the startup gate waits for this package to apply its appearance (host S_09 section 3.4).
#: The 0.2.9.beta3 package does not declare it; there the appearance is applied with the background.
APPEARANCE = "application.appearance"
#: What can go when the host refuses an appearance call, in order: the whole-line highlight (a host
#: without ``highlightScope`` refuses it), images it may find too large or of an unsupported type, then
#: the welcome line (a host without ``highlight`` refuses it). The colors always stay.
FALLBACKS = ("highlightScope", "mascot", "identity", "welcome")
#: Settings items share a menu, with separate revisions for controls and their transient feedback.
SETTINGS = "application.settings"
SWITCHES = {"boot_enabled", "boot_audio", "welcome_colored"}
PERCENT_SLIDERS = {"boot_volume", "surface_opacity", "background_dim"}
#: What each slider changes on the calling connection; the page itself is not re-rendered while
#: dragging, because the host rejects actions that carry an older revision of the page.
#: Deleting a theme pack takes a click on 删除 and one on 确认删除 (or 取消).
DELETE_ACTIONS = {"delete", "delete_confirm", "delete_cancel"}
SLIDER_REFRESH = {"boot_volume": None, "surface_opacity": "appearance",
                  "background_dim": "background", "background_blur": "background"}
logger = logging.getLogger("workswarm_theme")
#: How long a page that sends requests may go without announcing its background before the plugin shows the
#: theme itself. A page loaded normally announces it within a second; one that was open when the plugin was
#: installed or enabled never does on WorkSwarm 0.2.10 (DESIGN.md section 15). None turns this off.
UNANNOUNCED_GRACE_S: float | None = 2.0


def _ok(status: str) -> UiActionOutput:
    return UiActionOutput(accepted=True, status=status)


RESULT_ITEMS = ("pack-result", "backup-result")
RESULT_SECONDS = 5.0


@dataclass
class SettingsState:
    mounted: set[str] = field(default_factory=set)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    notice: Notice | None = None
    displayed: dict[str, Notice | None] = field(default_factory=dict)
    timer: asyncio.TimerHandle | None = None
    pending_transfer: PendingTransfer | None = None
    # Number of cards preceding the feedback row. For delete, keep it at the former card position.
    split: int = 0
    info_key: str | None = None
    delete_key: str | None = None
    delete_stamp: tuple[Path, int, int] | None = None

    def clear_notice(self) -> None:
        if self.timer:
            self.timer.cancel()
            self.timer = None
        self.notice = None


class ThemeExtension:
    """Per-process state; preferences live in ``ops.store`` and themes on disk."""

    def __init__(self) -> None:
        self.package_root = Path(__file__).resolve().parents[1]
        self.catalog: Catalog | None = None
        self._prefs_lock = asyncio.Lock()
        self._theme_files_lock = asyncio.Lock()
        self.settings: dict[str, SettingsState] = {}
        self.previews: dict[str, str] = {}
        self.splashes: dict[str, dict[str, Any]] = {}
        self.background_keys: dict[str, str] = {}
        self.busy: set[str] = set()
        self._tasks: set[asyncio.Task] = set()
        #: Connections whose first request was seen while their background was unknown.
        self.watched: set[str] = set()
        self.unannounced_grace: float | None = UNANNOUNCED_GRACE_S

    def register(self, registrar) -> None:
        match = {"target.package_id": PACKAGE_ID}
        for event in ("ui.ready", "ui.click", "ui.change", "ui.closed"):
            registrar.register_event_handler(event, self.on_ui, match)
        registrar.register_event_handler("gateway.request", self.on_request, {"channel_id": "web",
                                                                              "transport": "websocket"})
        registrar.register_event_handler("gateway.disconnect", self.on_disconnect)

    async def on_disconnect(self, event, ops, next_handler):
        connection = event.event_input.connection_id
        state = self.settings.pop(connection, None)
        if state:
            state.clear_notice()
            if state.pending_transfer:
                await asyncio.to_thread(state.pending_transfer.plan.workspace.cleanup)
        for table in (self.previews, self.splashes, self.background_keys):
            table.pop(connection, None)
        self.busy.discard(connection)
        self.watched.discard(connection)
        return await next_handler(event)

    async def on_request(self, event, ops, next_handler):
        """Show the theme on a page that never announced its background; the request itself goes on unchanged.

        The host sends the background ``ui.ready`` once, when the page mounts it. After the plugin is installed
        or enabled while a page stays open, that ready is lost (DESIGN.md section 15), so the page would show the
        theme only once the 主题壁纸 settings page opens. The page keeps sending requests, so the first one
        starts a short wait; if no background ready has come by then, the plugin shows the current theme.
        """
        connection = event.event_input.connection_id
        grace = self.unannounced_grace
        if grace is not None and connection and connection not in self.background_keys \
                and connection not in self.watched:
            self.watched.add(connection)
            task = asyncio.get_running_loop().create_task(self._show_unannounced(ops, connection, grace))
            self._tasks.add(task)
            task.add_done_callback(self._tasks.discard)
        return await next_handler(event)

    async def _show_unannounced(self, ops, connection: str, grace: float) -> None:
        await asyncio.sleep(grace)
        if connection in self.background_keys or connection not in self.watched:
            return  # the page announced its background meanwhile, or it closed
        try:
            await self._show_background(ops, connection)
        except Exception:  # noqa: BLE001 - the page may have gone away or the package been released meanwhile
            logger.warning("[workswarm-theme] cannot show the theme on connection %s", connection)

    # ── shared state ─────────────────────────────────────────────────────

    async def _catalog(self, ops, *, refresh: bool = False) -> Catalog:
        if self.catalog is None or refresh:
            data_root = await ops.data.root()
            self.catalog = await asyncio.to_thread(load_catalog, self.package_root, data_root, BUILTIN_THEMES)
        return self.catalog

    async def _prefs(self, ops) -> dict[str, Any]:
        return normalize(await ops.store.get(PREFS_KEY, None))

    async def _update_prefs(self, ops, change) -> dict[str, Any]:
        async with self._prefs_lock:
            prefs = await self._prefs(ops)
            change(prefs)
            prefs = normalize(prefs)
            await ops.store.set(PREFS_KEY, prefs)
            return prefs

    @staticmethod
    def _url_for(ops, theme: Theme):
        async def url(relative: str) -> str:
            if theme.source == "builtin":
                return await ops.ui.asset_url(f"{theme.asset_prefix}/{relative}")
            address = await ops.ui.asset_url(f"{theme.asset_prefix}/{relative}", source="data")
            stamp = theme.content_stamp
            return with_query(address, {"content": stamp}) if stamp else address
        return url

    @staticmethod
    async def _render(ops, slot: str, instance_key: str, root: RenderNode | None) -> None:
        await ops.ui.render(UiRenderInput(
            target=RenderTarget(session_id="", slot_id=slot, instance_key=instance_key),
            root=root, mode=RenderMode.REPLACE if root is not None else RenderMode.CLEAR,
        ))

    # ── background and appearance ────────────────────────────────────────

    async def _show_background(self, ops, connection: str, *, render: bool = True, apply_appearance: bool = True) -> None:
        """Render the background (when that slot is mounted here) and apply the matching appearance."""
        catalog = await self._catalog(ops)
        prefs = await self._prefs(ops)
        theme = catalog.get(prefs["active_theme"])
        root = await background_node(theme, prefs["settings"], self._url_for(ops, theme)) if theme else None
        if render:
            key = self.background_keys.get(connection)
            if key is None and root is not None:
                # No background ready from this page yet (the package arrived after it mounted): use the host's
                # default instance, and remember it so a later "original" clears what this put there.
                key = self.background_keys[connection] = BACKGROUND_HOST_KEY
            if key is not None:
                await self._render(ops, BACKGROUND, key, root)
        if apply_appearance:
            # Hosts without appearance parts have no place for the logo or the mascot.
            url_for = self._url_for(ops, theme) if theme and host.LAYERED_APPEARANCE else None
            mascot = await mascot_images(theme, url_for) if url_for else None
            identity = await brand_identity(theme, url_for) if url_for else None
            await self._apply_appearance(ops, theme, appearance(
                theme, prefs["settings"], has_background=root is not None, mascot=mascot, identity=identity))

    @staticmethod
    async def _apply_appearance(ops, theme: Theme | None, parts: dict[str, Any] | None) -> None:
        """Apply the parts; a part the host refuses must not cost the rest.

        The host checks a call as a whole and does not say which part it refused, so each fallback
        (``FALLBACKS``) is first tried alone, then they are combined in order; the colors always stay.
        A host without parts (0.2.9.beta3) takes the color fields alone: the colors part as one object.
        """
        if not host.LAYERED_APPEARANCE:
            await ops.appearance.apply((parts or {}).get("colors") or None)
            return
        steps = [step for step in FALLBACKS if parts and _has(parts, step)]
        attempts = [parts] + [_without(parts, step) for step in steps]
        combined = parts
        for step in steps:
            combined = _without(combined, step)
            if combined not in attempts:
                attempts.append(combined)
        for index, attempt in enumerate(attempts):
            try:
                await ops.appearance.apply(attempt)
            except ValueError:
                if index == len(attempts) - 1:
                    raise
                continue
            if index:
                dropped = [step for step in steps if not _has(attempt, step)]
                logger.warning("[workswarm-theme] %s of %s refused; applied the rest",
                               " and ".join(dropped), theme.id if theme else "?")
            return

    # ── splash ───────────────────────────────────────────────────────────

    async def _splash_ready(self, ops, connection: str, target, payload) -> UiActionOutput:
        catalog = await self._catalog(ops)
        prefs = await self._prefs(ops)
        settings = prefs["settings"]
        preview = payload.get("preview") is True
        chosen = self.previews.pop(connection, None) if preview else None
        available = catalog.available(prefs["removed_builtin_themes"])
        theme = available.get(chosen if chosen is not None else prefs["active_theme"])
        if theme is None:
            return _ok("skipped")
        reduced = payload.get("reduced_motion") is True or settings["motion"] == "reduced"
        played = await ops.store.get(PLAYED_KEY, {})
        decision = splash_decision(
            theme.pack.manifest["boot"], theme.id, theme.pack.version, settings, played if isinstance(played, dict) else {},
            today=datetime.date.today().isoformat(), preview=preview, reduced=reduced,
        )
        root = None
        if decision != "skip":
            root = await splash_node(theme, settings, self._url_for(ops, theme), decision=decision, reduced=reduced)
        if root is None:
            self.splashes.pop(connection, None)
            return _ok("skipped")
        await self._render(ops, SPLASH, target.instance_key, root)
        self.splashes[connection] = {"theme": theme.id, "version": theme.pack.version, "preview": preview}
        return _ok("playing")

    async def _splash_closed(self, ops, connection: str, payload) -> UiActionOutput:
        info = self.splashes.pop(connection, None)
        if info and not info["preview"] and payload.get("reason") in ("complete", "skip"):
            async with self._prefs_lock:
                played = await ops.store.get(PLAYED_KEY, {})
                await ops.store.set(PLAYED_KEY, record_played(played if isinstance(played, dict) else {}, info["theme"],
                                                              info["version"], datetime.date.today().isoformat()))
        return _ok("closed")

    # ── settings page ────────────────────────────────────────────────────

    async def _show_settings(self, ops, connection: str, *, ready: str | None = None,
                             feedback_only: bool = False) -> None:
        state = self.settings.get(connection)
        if state is None:
            return
        async with state.lock:
            keys = {ready} if ready else state.mounted
            if not feedback_only and keys.intersection(("main", "management")):
                catalog = await self._catalog(ops)
                prefs = await self._prefs(ops)
                catalog = catalog.available(prefs["removed_builtin_themes"])
                covers = {}
                for theme in catalog.ordered():
                    preview = theme.pack.manifest.get("preview")
                    if preview:
                        covers[theme.id] = await self._url_for(ops, theme)(preview)
                roots = settings_page(catalog, prefs, covers, notice=state.notice, split=state.split,
                                      busy=connection in self.busy, pending_delete=state.delete_key,
                                      pending=state.pending_transfer, info_key=state.info_key)
                for key, root in roots.items():
                    if key in keys:
                        await self._render(ops, SETTINGS, key, root)

            # Timers and close buttons touch only the message item. A clear must never invalidate a
            # slider, a file picker or an unsaved input in another item.
            for key in RESULT_ITEMS:
                if key not in state.mounted:
                    continue
                notice = state.notice if state.notice and state.notice.item == key else None
                if key in state.displayed and state.displayed[key] is notice and ready != key:
                    continue
                await self._render(ops, SETTINGS, key, notice.render() if notice else management_help(key))
                state.displayed[key] = notice
                if notice is None:
                    continue
                if (notice.tone == "success" and state.notice is notice and state.timer is None
                        and self.settings.get(connection) is state):
                    state.timer = asyncio.get_running_loop().call_later(
                        RESULT_SECONDS, self._expire_result, ops, connection, state, notice)

    def _expire_result(self, ops, connection: str, state: SettingsState, notice: Notice) -> None:
        if self.settings.get(connection) is not state or state.notice is not notice:
            return
        state.clear_notice()
        task = asyncio.create_task(self._clear_result_frame(ops, connection))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _clear_result_frame(self, ops, connection: str) -> None:
        try:
            await self._show_settings(ops, connection, feedback_only=True)
        except Exception:  # the page or activation can go away before the timer fires
            logger.debug("Cannot clear feedback on %s", connection, exc_info=True)

    def _notice(self, connection: str, tone: str, message: str, item: str = "main") -> None:
        state = self.settings.get(connection)
        if state is None:
            return
        if item == "main" and connection in self.busy and state.notice and state.notice.tone == "info":
            return  # keep the transfer progress visible until it has a result
        state.clear_notice()
        state.notice = Notice(tone, message, item)

    @staticmethod
    def _card_target(catalog: Catalog, args) -> str | None:
        theme = catalog.get(args.get("theme"))
        if theme:
            return f"theme:{theme.id}"
        for failure in catalog.failures:
            kind, name = failure.action_key.split(":", 1)
            if args.get(kind) == name:
                return failure.action_key
        return None

    @staticmethod
    def _delete_stamp(catalog: Catalog, target: str) -> tuple[Path, int, int] | None:
        kind, name = target.split(":", 1)
        path = (catalog.themes[name].pack.root if kind == "theme"
                else next(f.location for f in catalog.failures if f.action_key == target))
        try:
            st = path.stat()
        except FileNotFoundError:
            return None
        return path, st.st_ino, st.st_mtime_ns

    async def _delete(self, ops, connection: str, catalog: Catalog, target: str) -> None:
        state = self.settings[connection]
        kind, name = target.split(":", 1)
        theme = catalog.get(name) if kind == "theme" else None
        builtin = kind == "builtin_folder" or (theme is not None and theme.source == "builtin")

        def remove_from_library(prefs):
            if builtin or (theme and theme.overrides_builtin):
                prefs["removed_builtin_themes"].append(name)
            if prefs["active_theme"] == name and (kind != "folder" or catalog.get(name) is None):
                prefs["active_theme"] = None

        if not builtin:
            await asyncio.to_thread(remove_theme, await ops.data.root(), name)
            await self._catalog(ops, refresh=True)
        await self._update_prefs(ops, remove_from_library)
        positions = [f"theme:{item.id}" for item in catalog.ordered()] + [item.action_key for item in catalog.failures]
        if self.settings.get(connection) is not state:
            return
        state.split = positions.index(target) + 1
        if state.info_key == target:
            state.info_key = None
        label = f"主题“{theme.pack.name}”" if theme else f"无法加载的主题文件夹“{name}”"
        self._notice(connection, "success", f"已删除{label}", "pack-result")

    async def _apply_setting(self, ops, key: str, value: Any) -> None:
        normalized = validate_setting(key, value)
        await self._update_prefs(ops, lambda prefs: prefs["settings"].__setitem__(key, normalized))

    async def _action(self, ops, connection: str, event_type: str, payload) -> str:
        action = payload.get("action_id")
        args = payload.get("args") or {}
        data = payload.get("data") or {}
        catalog = await self._catalog(ops)
        if action in {"use", "preview", "theme_info", "delete"}:
            catalog = catalog.available((await self._prefs(ops))["removed_builtin_themes"])
        theme = catalog.get(args.get("theme"))
        if action == "theme_info":
            target = self._card_target(catalog, args)
            if target is None:
                return "ignored"
            state = self.settings[connection]
            state.info_key = None if state.info_key == target else target
            return "shown"
        if action == "use" and theme:
            await self._update_prefs(ops, lambda prefs: prefs.__setitem__("active_theme", theme.id))
            self._notice(connection, "success", f"已切换到“{theme.pack.name}”")
        elif action == "original":
            await self._update_prefs(ops, lambda prefs: prefs.__setitem__("active_theme", None))
            self._notice(connection, "success", "已恢复原版界面")
        elif action == "preview" and theme:
            self.previews[connection] = theme.id
            answer = await ops.splash.preview()
            if answer.get("status") != "requested":
                self.previews.pop(connection, None)
                self._notice(connection, "error", "无法播放预览，请稍后重试")
            return "previewing"
        elif action == "restore_builtins":
            if connection in self.busy:
                return "ignored"
            await self._update_prefs(ops, lambda prefs: prefs["removed_builtin_themes"].clear())
            self.settings[connection].split = 0
            self._notice(connection, "success", "已恢复官方主题，可在卡片上选择使用。", "pack-result")
            return "restored"
        elif action == "delete":
            target = self._card_target(catalog, args)
            if target is None:
                return "ignored"
            state = self.settings[connection]
            state.delete_stamp = self._delete_stamp(catalog, target)
            state.delete_key = target if state.delete_stamp else None
            return "confirm"
        elif action == "delete_cancel":
            self.settings[connection].delete_key = None
            return "confirm"
        elif action == "delete_confirm":
            state = self.settings[connection]
            expected, state.delete_key = state.delete_key, None
            if expected is None or connection in self.busy:
                return "confirm"
            stamp = state.delete_stamp
            try:
                async with self._theme_files_lock:
                    catalog = (await self._catalog(ops)).available((await self._prefs(ops))["removed_builtin_themes"])
                    target = self._card_target(catalog, args)
                    if expected != target or stamp != self._delete_stamp(catalog, target):
                        self._notice(connection, "error", "主题已变更，请重新选择要删除的主题。", "pack-result")
                        return "confirm"
                    await self._delete(ops, connection, catalog, target)
            except OSError as exc:
                self._notice(connection, "error", f"删除失败：{exc}", "pack-result")
                return "invalid"
        elif action in SWITCHES and event_type == "ui.change":
            await self._apply_setting(ops, action, data.get("checked"))
        elif action == "boot_policy":
            await self._apply_setting(ops, action, None if data.get("value") == "theme" else data.get("value"))
        elif action == "motion":
            await self._apply_setting(ops, action, data.get("value"))
        elif action == "operator":
            await self._apply_setting(ops, "operator_name", data.get("operator_name"))
            self._notice(connection, "success", "研究员代号已保存")
        elif action in ("welcome", "welcome_reset"):
            await self._apply_setting(ops, "welcome_text", data.get("welcome_text") if action == "welcome" else "")
            prefs = await self._prefs(ops)
            custom = prefs["settings"]["welcome_text"]
            message = "主页欢迎语已保存" if custom else "已使用主题默认欢迎语"
            if custom and prefs["active_theme"] is None:
                message += "，选择主题后显示"
            self._notice(connection, "success", message)
        elif action in SLIDER_REFRESH:
            value = data.get("value")
            if isinstance(value, (int, float)) and not isinstance(value, bool) and action in PERCENT_SLIDERS:
                value = value / 100
            await self._apply_setting(ops, action, value)
            return "slider"
        elif action == "reset":
            await self._update_prefs(ops, lambda prefs: prefs.update(
                defaults(), removed_builtin_themes=prefs["removed_builtin_themes"]))
            await ops.store.set(PLAYED_KEY, {})
            self._notice(connection, "success", "已恢复默认设置", "backup-result")
        elif action in ("import_cancel", "import_confirm", "restore_cancel", "restore_confirm"):
            state = self.settings[connection]
            pending = state.pending_transfer
            operation, decision = action.split("_")
            if (connection in self.busy or not pending or operation != pending.action
                    or args.get("transfer_token") != pending.token):
                return "ignored"
            state.pending_transfer = None
            if decision == "cancel":
                await asyncio.to_thread(pending.plan.workspace.cleanup)
                return "cancelled"
            await self._start_transfer(ops, connection, operation, data, pending=pending)
            return "transfer"
        elif action in ("import", "restore", "export"):
            await self._start_transfer(ops, connection, action, data)
            return "transfer"
        else:
            return "ignored"
        return "updated"

    # ── import, restore and export (DESIGN.md section 4.4) ───────────────

    async def _start_transfer(self, ops, connection: str, action: str, data, *, pending: PendingTransfer | None = None) -> None:
        """Show the busy page, then run the transfer in the background.

        The busy page is rendered before the task starts so it can never arrive after the task's final
        page: two renders in flight would make a click in between carry an outdated page revision.
        """
        state = self.settings[connection]
        if connection in self.busy or (action in ("import", "restore") and state.pending_transfer):
            return
        if action == "import":
            self.settings[connection].split = 0
        self.busy.add(connection)
        staged = None
        try:
            data_root = await ops.data.root()
            if action in ("import", "restore") and pending is None:
                staged = stage_upload(data_root, data)
            progress = {"import": "正在导入主题……", "restore": "正在导入设置备份……", "export": "正在生成设置备份……"}
            self._notice(connection, "info", progress[action], "pack-result" if action == "import" else "backup-result")
            await self._show_settings(ops, connection)
        except (Exception, asyncio.CancelledError):
            self.busy.discard(connection)
            if staged is not None:
                shutil.rmtree(staged, ignore_errors=True)
            if pending:
                await asyncio.to_thread(pending.plan.workspace.cleanup)
            raise
        task = asyncio.create_task(self._run_transfer(ops, connection, state, action, staged, data_root, pending))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _run_transfer(self, ops, connection: str, state: SettingsState, action: str, staged: Path | None,
                            data_root: Path, pending: PendingTransfer | None) -> None:
        plan = pending.plan if pending else None
        waiting = False
        try:
            if action in ("import", "restore"):
                if plan is None:
                    prepare = prepare_import if action == "import" else prepare_backup
                    plan = await asyncio.to_thread(prepare, staged)
                async with self._theme_files_lock:
                    catalog = await self._catalog(ops)
                    conflicts = await asyncio.to_thread(plan.conflicts, data_root, catalog)
                    if self.settings.get(connection) is not state:
                        return
                    if conflicts and (pending is None or conflicts != pending.conflicts):
                        state.pending_transfer = PendingTransfer(action, plan, conflicts)
                        state.clear_notice()
                        waiting = True
                    elif action == "import":
                        pack = plan.packs[0]
                        notes = await asyncio.to_thread(install_pack, pack, data_root)
                        if pack.id in BUILTIN_THEMES:
                            await self._update_prefs(ops, lambda prefs: prefs.update(removed_builtin_themes=[
                                key for key in prefs["removed_builtin_themes"] if key != pack.id]))
                        await self._catalog(ops, refresh=True)
                        message = f"已导入“{pack.name}” {pack.version}"
                        self._notice(connection, "success", message + ("；" + "；".join(notes) if notes else ""), "pack-result")
                    else:
                        restored, messages = await asyncio.to_thread(plan.install, data_root)
                        # A legacy backup can contain installed themes but no removed-IDs field.
                        prefs = await self._update_prefs(ops, lambda prefs: prefs.update(normalize(
                            plan.prefs, default_removed=[key for key in prefs["removed_builtin_themes"] if key not in restored])))
                        catalog = await self._catalog(ops, refresh=True)
                        active = catalog.get(prefs["active_theme"])
                        summary = "设置已恢复，当前使用原版界面。"
                        if active:
                            summary = f"设置已恢复，当前主题为“{active.pack.name}”。"
                        elif prefs["active_theme"]:
                            summary = "设置已恢复，备份所选主题当前不可用。"
                        if restored:
                            summary += f"同时恢复了 {len(restored)} 个导入的主题包。"
                        if messages:
                            summary += "未能恢复的主题包：" + "；".join(messages)
                        self._notice(connection, "error" if messages else "success", summary, "backup-result")
            else:
                async with self._theme_files_lock:
                    prefs = await self._prefs(ops)
                    path = await asyncio.to_thread(build_backup, data_root, prefs, await self._catalog(ops))
                answer = await ops.ui.download(path, filename=BACKUP_NAME)
                ok = answer.get("status") == "offered"
                message = "未能发起下载，请重试。"
                if ok:
                    message = "设置备份已生成，已发起下载。默认保存到“下载”文件夹，如已更改保存位置，请到所选文件夹查看。"
                self._notice(connection, "success" if ok else "error", message, "backup-result")
        except ThemeValidationError as exc:
            self._notice(connection, "error", "；".join(exc.errors[:4]),
                         "pack-result" if action == "import" else "backup-result")
        except Exception as exc:  # noqa: BLE001 - report on the page instead of failing silently
            logger.exception("[workswarm-theme] %s failed", action)
            self._notice(connection, "error", f"操作失败：{exc}",
                         "pack-result" if action == "import" else "backup-result")
        finally:
            if plan is not None and not waiting:
                await asyncio.to_thread(plan.workspace.cleanup)
            if self.settings.get(connection) is state:
                self.busy.discard(connection)
        if self.settings.get(connection) is not state:
            return
        try:
            await self._show_settings(ops, connection)
            if action != "export" and not waiting:
                await self._show_background(ops, connection)
        except Exception:  # noqa: BLE001 - the browser may have gone away meanwhile
            logger.warning("[workswarm-theme] cannot refresh connection %s after %s", connection, action)

    # ── dispatch ─────────────────────────────────────────────────────────

    async def on_ui(self, event, ops, next_handler):
        request = event.event_input
        target = request.target
        connection = trusted_connection(ops)
        payload = request.payload
        name = request.event_type
        if target.slot_id == BACKGROUND and name == "ui.ready":
            self.background_keys[connection] = target.instance_key
            await self._show_background(ops, connection)
            return _ok("ready")
        if target.slot_id == APPEARANCE and name == "ui.ready":
            # The gate asks on every page load, before the background mounts: colors and mascot show at once.
            await self._show_background(ops, connection, render=False)
            return _ok("ready")
        if target.slot_id == SPLASH and name == "ui.ready":
            return await self._splash_ready(ops, connection, target, payload)
        if target.slot_id == SPLASH and name == "ui.closed":
            return await self._splash_closed(ops, connection, payload)
        if target.slot_id == SETTINGS:
            if name == "ui.ready":
                state = self.settings.setdefault(connection, SettingsState())
                state.mounted.add(target.instance_key)
                if target.instance_key in ("main", "management"):
                    state.delete_key = None
                    state.info_key = None
                if target.instance_key != "main":
                    await self._show_settings(ops, connection, ready=target.instance_key)
                    return _ok("ready")
                # The page mounts again after the user went elsewhere: the last result is old news.
                # A running import, restore or export keeps its progress line.
                if connection not in self.busy:
                    state.clear_notice()
                await self._show_settings(ops, connection, ready="main")
                if connection not in self.background_keys:
                    # This page never asked for a background: the package was installed after it opened and the
                    # host's ready went elsewhere. Opening this page is enough to show the active theme.
                    try:
                        await self._show_background(ops, connection)
                    except Exception:  # noqa: BLE001 - the settings page itself is already shown
                        logger.warning("[workswarm-theme] cannot show the theme on connection %s", connection)
                return _ok("ready")
            action = payload.get("action_id")
            state = self.settings.get(connection)
            if state is None:
                return _ok("ignored")
            if action == "dismiss_result":
                if state.notice and state.notice.item == target.instance_key and state.notice.tone == "error":
                    state.clear_notice()
                    await self._show_settings(ops, connection, feedback_only=True)
                return _ok("dismissed")
            if action not in SLIDER_REFRESH and connection not in self.busy:
                state.clear_notice()
            if action not in DELETE_ACTIONS and action not in SLIDER_REFRESH:
                # Another action re-renders the page and abandons a deletion waiting for its confirmation;
                # a slider step does not re-render it, so the confirmation it shows stays valid.
                state.delete_key = None
            try:
                status = await self._action(ops, connection, name, payload)
            except ValueError as exc:
                item = {"import": "pack-result", "delete_confirm": "pack-result",
                        "restore": "backup-result", "export": "backup-result"}.get(action, "main")
                self._notice(connection, "error", str(exc), item)
                status = "invalid"
            if status == "slider":
                refresh = SLIDER_REFRESH[action]
                if refresh:
                    # Dim and blur only change the background; the appearance depends on the panel opacity alone.
                    await self._show_background(ops, connection, render=refresh == "background",
                                                apply_appearance=refresh == "appearance")
            elif status != "transfer":
                if status == "updated":
                    await self._show_background(ops, connection)
                if status != "ignored" or state.notice or any(state.displayed.values()):
                    await self._show_settings(ops, connection)
            return _ok(status)
        return await next_handler(event)


def _has(parts: dict[str, Any], step: str) -> bool:
    if step == "highlightScope":
        return "highlightScope" in (parts.get("welcome") or {})
    return bool(parts.get(step))


def _without(parts: dict[str, Any], step: str) -> dict[str, Any]:
    if step == "highlightScope":
        welcome = {key: value for key, value in parts["welcome"].items() if key != "highlightScope"}
        return {**parts, "welcome": welcome}
    return {**parts, step: None}


def create_extension() -> ThemeExtension:
    return ThemeExtension()
