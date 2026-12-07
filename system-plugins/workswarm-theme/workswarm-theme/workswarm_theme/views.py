"""The “主题壁纸” settings page (DESIGN.md section 4.3).

The tree uses only components the Gateway accepts for application slots. Every action carries its
target in the event ``args`` so the handler never trusts browser data for identity.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from . import host
from .catalog import Catalog, Failure, Theme
from .host import RenderNode
from .prefs import MAX_OPERATOR_CHARS
from .schema import MAX_WELCOME_CHARS
from .transfer import PendingTransfer

POLICY_OPTIONS = (
    ("theme", "跟随主题"), ("session", "每次启动"), ("daily", "每天首次"), ("version", "主题更新后"), ("manual", "仅手动预览"),
)
#: Keep the stored values so existing preferences and backups select the corresponding mode.
MOTION_OPTIONS = (("system", "开启动态"), ("reduced", "关闭动态效果"))
#: Theme cards per row: equal columns that fill the page width (four built-in themes make one row).
CARDS_PER_ROW = 4
SLIDER_WIDTH = 240
#: Manifest appearance fields that change the interface colors.
COLOR_FIELDS = {"accent", "surface_opacity", "tokens", "stylesheet"}
FEATURE_LABELS = {"image": "静态背景", "video": "视频背景", "html": "动态背景", "color": "纯色背景", "gradient": "渐变背景"}
Preview = Callable[[Theme], Awaitable[str | None]]


def node(component: str, props: dict[str, Any] | None = None, children: list[RenderNode] | tuple = (),
         events: dict[str, Any] | None = None) -> RenderNode:
    return RenderNode(component=component, props=props or {}, children=tuple(children), events=events)


def text(value: str, **props: Any) -> RenderNode:
    return node("Text", {"value": value, **props})


def row(*children: RenderNode, gap: str = "sm", justify: str | None = None, align: str = "center") -> RenderNode:
    props: dict[str, Any] = {"direction": "row", "gap": gap, "align": align, "wrap": True}
    if justify:
        props["justify"] = justify
    return node("Box", props, [child for child in children if child is not None])


def column(*children: RenderNode, gap: str = "md") -> RenderNode:
    return node("Box", {"direction": "column", "gap": gap}, [child for child in children if child is not None])


def button(value: str, action: str, *, args: dict[str, str] | None = None, **props: Any) -> RenderNode:
    event: dict[str, Any] = {"id": action}
    if args:
        event["args"] = args
    return node("Button", {"value": value, **props}, events={"ui.click": event})


def card_grid(cards: list[RenderNode]) -> RenderNode:
    """Rows of equal columns; a short last row is padded so its cards keep the column width."""
    rows = []
    for start in range(0, len(cards), CARDS_PER_ROW):
        chunk = cards[start:start + CARDS_PER_ROW]
        cells = [node("Box", {"direction": "column", "flex": 1}, [card]) for card in chunk]
        cells += [node("Box", {"direction": "column", "flex": 1}) for _ in range(CARDS_PER_ROW - len(chunk))]
        rows.append(node("Box", {"direction": "row", "gap": "md", "align": "start"}, cells))
    return column(*rows, gap="md")


def setting(label: str, control: RenderNode, hint: str | None = None, **hint_props: Any) -> RenderNode:
    copy = column(text(label, strong=True), text(hint, type="secondary", **hint_props) if hint else None, gap="sm")
    return row(copy, control, gap="md", justify="between")


def slider(action: str, value: float, *, low: float, high: float, step: float, label: str) -> RenderNode:
    # A Slider has no width of its own; the box keeps it usable at the end of a setting row.
    return node("Box", {"direction": "column", "width": SLIDER_WIDTH}, [
        node("Slider", {"min": low, "max": high, "step": step, "value": value, "ariaLabel": label},
             events={"ui.change": {"id": action}})])


def _features(theme: Theme) -> list[str]:
    manifest = theme.pack.manifest
    labels = []
    background = manifest["background"]["type"]
    if background != "none":
        labels.append(FEATURE_LABELS.get(background, "背景"))
    if manifest["boot"]["type"] != "none":
        labels.append("开场动画")
    if manifest["boot"].get("audio"):
        labels.append("开场音乐")
    appearance = manifest.get("appearance", {})
    if appearance.keys() & COLOR_FIELDS:
        labels.append("界面配色")
    if host.LAYERED_APPEARANCE:
        # A host without appearance parts shows neither the logo, the welcome line nor the mascot.
        if appearance.get("logo"):
            labels.append("Logo")
        if appearance.get("welcome"):
            labels.append("欢迎语")
        if appearance.get("mascot"):
            labels.append("吉祥物")
    return labels


def info_button(name: str, args: dict[str, str], expanded: bool) -> RenderNode:
    label = "收起" if expanded else "展开"
    return button(label, "theme_info", args=args, **{"aria-label": f"{label}{name}的主题信息"})


def theme_card(theme: Theme, *, active: bool, cover: str | None, expanded: bool, pending: bool, busy: bool) -> RenderNode:
    tags = [node("Tag", {"children": "当前主题", "color": "success"})] if active else []
    if theme.source == "imported":
        tags.append(node("Tag", {"children": "官方主题修改版" if theme.overrides_builtin else "已导入"}))
    tags += [node("Tag", {"children": label}) for label in _features(theme)]
    args = {"theme": theme.id}
    actions = [
        button("正在使用" if active else "使用", "use", args={"theme": theme.id}, type="primary", disabled=active),
        button("预览开场", "preview", args=args, disabled=theme.pack.manifest["boot"]["type"] == "none"),
        info_button(theme.pack.name, args, expanded),
        delete_controls(args, pending=pending, busy=busy),
    ]
    props: dict[str, Any] = {"title": theme.pack.name, "size": "small"}
    if cover:
        props["cover"] = cover
    body = [text(theme.pack.manifest.get("description") or "没有说明", type="secondary"),
            row(*tags), row(*actions)]
    if expanded:
        source = "官方内置" if theme.source == "builtin" else "已导入"
        body.append(column(text(f"来源：{source}"), text(f"版本：{theme.pack.version}"),
                           text(f"ID：{theme.id}"), text(f"安装位置：{theme.location}"), gap="sm"))
    if pending and theme.overrides_builtin:
        body.append(text("删除后可用“恢复已删除的官方主题”找回官方原版。", type="secondary"))
    if pending and active:
        body.append(text("删除当前主题后将恢复原版界面。", type="secondary"))
    return node("Card", props, body)


def welcome_section(active: Theme | None, custom: str, colored: bool) -> RenderNode:
    """The user's own welcome line; empty keeps the active theme's lines."""
    source = (active.pack.manifest.get("appearance", {}).get("welcome") or {}) if active else {}
    placeholder = (source.get("default") or {}).get("zh") or "使用主题默认"
    # Same form pattern as the operator name: an inline form item sizes to its field, so a wrapping box
    # would only leave a gap before the buttons.
    field = node("Form", {"name": "welcome", "layout": "inline"}, [
        node("Form.Item", {"name": "welcome_text"}, [
            node("Input", {"defaultValue": custom, "maxLength": MAX_WELCOME_CHARS, "showCount": True,
                           "placeholder": placeholder, "ariaLabel": "主页欢迎语"}),
        ]),
    ])
    return column(
        node("Divider", {}),
        text("主页欢迎语", strong=True, size="large"),
        setting("欢迎语", row(
            field,
            button("保存欢迎语", "welcome", form="welcome"),
            button("恢复主题默认", "welcome_reset", disabled=not custom),
        )),
        # Only the user's line can change colour; the theme's lines keep the brand-only highlight.
        setting("使用主题配色", node("Switch", {
            "checked": colored, "ariaLabel": "欢迎语使用主题配色",
            "disabled": not custom or not source.get("highlight")}, events={"ui.change": {"id": "welcome_colored"}})),
    )


def delete_controls(args: dict[str, str], *, pending: bool, busy: bool) -> RenderNode:
    """Deleting takes two clicks: 删除, then 确认删除 (or 取消) on the same row."""
    if pending:
        return row(button("确认删除", "delete_confirm", args=args, type="primary", danger=True, disabled=busy),
                   button("取消", "delete_cancel"))
    return row(button("删除", "delete", args=args, danger=True, disabled=busy))


def broken_card(failure: Failure, *, expanded: bool, pending: bool, busy: bool) -> RenderNode:
    args = {"builtin_folder" if failure.source == "builtin" else "folder": failure.name}
    body = [node("Tag", {"children": "无法加载", "color": "error"}),
            text("；".join(failure.errors[:3]), type="danger"),
            row(info_button(failure.name, args, expanded), delete_controls(args, pending=pending, busy=busy))]
    if expanded:
        source = "官方内置" if failure.source == "builtin" else "已导入"
        body.append(column(text(f"来源：{source}"), text(f"安装位置：{failure.location}"), gap="sm"))
    return node("Card", {"title": failure.name, "size": "small"}, body)


@dataclass(frozen=True)
class Notice:
    tone: str
    message: str
    item: str = "main"

    def render(self) -> RenderNode:
        line = text(self.message, type={"error": "danger", "success": "success"}.get(self.tone, "secondary"))
        if self.item != "main" and self.tone == "error":
            return row(line, button("关闭", "dismiss_result"))
        return line


def management_help(item: str) -> RenderNode:
    if item == "pack-result":
        return text("支持导入符合主题接口 v1（theme.json）的 ZIP 或文件夹。修改已有主题时请保留原 ID，确认后替换。",
                    type="secondary")
    return text("设置备份包含主题壁纸的全部设置（当前主题、主页欢迎语、开场、背景与面板）和导入的主题包（含官方主题的修改版）。"
                "卸载插件会删除这些内容，卸载前请先导出。", type="secondary")


def overwrite_confirmation(pending: PendingTransfer, busy: bool) -> RenderNode:
    action = pending.action
    restoring = action == "restore"
    origin = "备份" if restoring else "导入"
    args = {"transfer_token": pending.token}
    lines = []
    for item in pending.conflicts:
        name = item.local_name
        if name != item.name:
            name = f"{name}（{origin}名：{item.name}）"
        lines.append(text(f"{name}（{item.theme_id}，{item.source}）　　本机版本 {item.local_version} → "
                          f"{origin}版本 {item.incoming_version}"))
    return column(
        text("以下主题 ID 与本机主题相同，是否覆盖？", strong=True),
        *lines,
        text("确认后会同时恢复备份中的其他主题和设置。", type="secondary") if restoring else None,
        row(button("取消", f"{action}_cancel", args=args, disabled=busy),
            button("确认覆盖并恢复" if restoring else "确认覆盖", f"{action}_confirm",
                   args=args, type="primary", danger=True, disabled=busy)),
    )


def settings_page(catalog: Catalog, prefs: dict[str, Any], covers: dict[str, str], *,
                  notice: Notice | None = None, busy: bool = False,
                  pending_delete: str | None = None, info_key: str | None = None, split: int = 0,
                  pending: PendingTransfer | None = None) -> dict[str, RenderNode]:
    settings = prefs["settings"]
    active = catalog.get(prefs.get("active_theme"))
    header = [text("主题", strong=True, size="large")]
    if notice and notice.item == "main":
        header.append(notice.render())
    header.append(row(
        node("FileImport", {"label": "导入主题包（ZIP）", "accept": [".zip"], "disabled": busy or bool(pending)},
             events={"ui.change": {"id": "import"}}),
        node("FileImport", {"label": "导入主题文件夹", "directory": True, "disabled": busy or bool(pending)},
             events={"ui.change": {"id": "import"}}),
        button("恢复原版界面", "original", disabled=active is None),
        button("恢复已删除的官方主题", "restore_builtins", disabled=busy) if prefs["removed_builtin_themes"] else None,
    ))
    if pending and pending.action == "import":
        header.append(overwrite_confirmation(pending, busy))
    cards = [theme_card(theme, active=theme == active, cover=covers.get(theme.id),
                        expanded=info_key == f"theme:{theme.id}", pending=pending_delete == f"theme:{theme.id}", busy=busy)
             for theme in catalog.ordered()]
    for failure in catalog.failures:
        key = failure.action_key
        cards.append(broken_card(failure, expanded=info_key == key, pending=pending_delete == key, busy=busy))
    # The host gives the expiring result its own item. Keep it just below the import controls
    # or the row from which a card was removed, without dividing a four-column row.
    boundary = ((split + CARDS_PER_ROW - 1) // CARDS_PER_ROW) * CARDS_PER_ROW
    if boundary and cards:
        header.append(card_grid(cards[:boundary]))
    sections = []
    if cards[boundary:]:
        sections.append(card_grid(cards[boundary:]))
    if not cards:
        sections.append(node("Empty", {"description": "没有可用的主题"}))
    if host.LAYERED_APPEARANCE:
        sections.append(welcome_section(active, settings["welcome_text"], settings["welcome_colored"]))

    audio = active.pack.manifest["boot"].get("audio") if active else None
    volume = settings["boot_volume"]
    if volume is None:
        volume = audio.get("volume", 0.6) if audio else 0.6
    policy = settings["boot_policy"] or "theme"
    sections.append(column(
        node("Divider", {}),
        text("开场", strong=True, size="large"),
        setting("开场动画", node("Switch", {"checked": settings["boot_enabled"], "ariaLabel": "开场动画"},
                                  events={"ui.change": {"id": "boot_enabled"}}), "应用启动时播放当前主题的开场"),
        setting("播放时机", node("Select", {
            "options": [{"value": value, "label": label} for value, label in POLICY_OPTIONS], "value": policy,
            "ariaLabel": "播放时机"}, events={"ui.change": {"id": "boot_policy"}})),
        # A Form only holds Form.Item children; the submit button references it by name. The label is the
        # row's own text, like every other setting, so the field sits with the other controls on the right.
        setting("研究员代号", row(
            node("Form", {"name": "operator", "layout": "inline"}, [
                node("Form.Item", {"name": "operator_name"}, [
                    node("Input", {"defaultValue": settings["operator_name"], "maxLength": MAX_OPERATOR_CHARS,
                                   "showCount": True, "placeholder": "研究员", "ariaLabel": "研究员代号"}),
                ]),
            ]),
            button("保存代号", "operator", form="operator"),
        ), "部分主题的开场会显示这个代号"),
        setting("开场音乐", node("Switch", {"checked": settings["boot_audio"], "ariaLabel": "开场音乐"},
                                  events={"ui.change": {"id": "boot_audio"}})),
        setting("开场音量", slider("boot_volume", round(volume * 100), low=0, high=100, step=5, label="开场音量")),
    ))

    opacity = settings["surface_opacity"]
    if opacity is None:
        opacity = (active.pack.manifest.get("appearance", {}).get("surface_opacity") if active else None) or 0.86
    background = active.pack.manifest["background"] if active else {}
    dim = settings["background_dim"]
    dim = background.get("dim", 0) if dim is None else dim
    blur = settings["background_blur"]
    blur = background.get("blur", 0) if blur is None else blur
    motion_hint = (
        "系统关闭动画时，主题开场可能缩短或跳过。Windows 11 可在「设置 → 辅助功能 → 视觉效果」中开启「动画效果」。"
        if settings["motion"] == "system" else
        "动态背景改用静态图或默认背景。启动时会跳过开场动画和音乐，仍可手动预览开场。"
    )
    sections.append(column(
        node("Divider", {}),
        text("背景与面板", strong=True, size="large"),
        setting("面板不透明度", slider("surface_opacity", round(opacity * 100), low=30, high=100, step=1,
                                      label="面板不透明度"), "有背景时侧栏与工作区的不透明度"),
        setting("背景暗化", slider("background_dim", round(dim * 100), low=0, high=90, step=1, label="背景暗化")),
        setting("背景模糊", slider("background_blur", round(blur), low=0, high=40, step=1, label="背景模糊")),
        setting("动态效果", node("Select", {
            "options": [{"value": value, "label": label} for value, label in MOTION_OPTIONS],
            "value": settings["motion"], "ariaLabel": "动态效果"}, events={"ui.change": {"id": "motion"}}),
            motion_hint, size="small"),
    ))

    if pending and pending.action == "restore":
        backup_controls = overwrite_confirmation(pending, busy)
    else:
        backup_controls = row(
            button("导出设置备份", "export", disabled=busy),
            node("FileImport", {"label": "导入设置备份", "accept": [".zip"], "disabled": busy or bool(pending)},
                 events={"ui.change": {"id": "restore"}}),
            button("恢复默认设置", "reset", danger=True, disabled=busy),
        )
    backup = column(node("Divider", {}), text("设置备份", strong=True, size="large"), backup_controls)
    return {"main": column(*header), "management": column(*sections, backup, gap="lg")}
