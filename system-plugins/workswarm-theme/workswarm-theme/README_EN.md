# Theme Wallpaper

Animated backgrounds, interface colors, a home-page logo, welcome line and mascot, and startup animations for WorkSwarm, with 4 built-in themes and support for importing your own theme packs.

On WorkSwarm 0.2.9.beta3, released before the Gateway moved to its own repository, the plugin provides the background, startup animation, interface colors and settings page; that version has no home-page brand places, so no theme logo, welcome line or mascot is shown.

## Features

- The application background supports images, videos and animated pages with adjustable dimming, blur and panel opacity. 开启动态 (Motion on) respects the system animation preference. 关闭动态效果 (Motion off) uses a still image or the default background and skips the automatic startup animation and its music. Manual preview remains available.
- Interface colors: a per-theme accent color and translucent panels.
- Home-page mascot: each theme brings a 3D mascot that replaces the default bee on the welcome page and animates on hover; it changes with the theme.
- Logo and welcome line: each theme brings a logo in its own style (sidebar and browser tab icon) and a home-page welcome line with WorkSwarm highlighted in the theme's colors. The line changes with the work mode; you can also enter your own on the settings page, optionally in the theme's colors, and go back to the theme's lines at any time.
- Startup animation: the current theme's animation plays when the app starts, with optional music and volume; play it on every start, on the first start of the day or only on manual preview, and hold Space to skip.
- Built-in themes: Research Terminal (科研终端), Blueprint (晨雾蓝图), Aurora (流光极昼) and Hive (蜂巢协同).
- Theme packs: import theme packs for theme API v1 (`theme.json`) as a ZIP or folder. Imports with a matching ID show both versions and ask for confirmation. Edited official themes can keep their ID and are included in backups. Click 展开 (Expand) on a card for its source, version, ID and installation folder. Confirm deletion on the card. Removing the active theme restores the original look. Removed built-in themes can be added back. Deleting an imported theme removes its local files. Export a settings backup (all settings plus the imported themes) and restore from it.

## How it works

The plugin runs on the Gateway (`package.domain: gateway`) and uses the host's application-level UI capabilities:

1. Background: when the host mounts `application.background` it sends `ui.ready`; the plugin renders a media surface with `ops.ui.render`, using asset URLs from `ops.ui.asset_url`.
2. Colors and home-page brand places: the host's startup gate sends `ui.ready` to plugins that declare `application.appearance`; the plugin calls `ops.appearance.apply` with four appearance parts (colors, an identity part with the logo only, the welcome line and the mascot). The host derives the interface colors and shows the theme's logo, welcome line and mascot in the sidebar, the browser tab and on the home page; restoring the original look revokes them. The brand name always stays WorkSwarm; when other plugins provide the same parts, the one installed later wins.
3. Startup animation: the host's startup gate sends `ui.ready` on `application.splash` to each splash provider in turn; the plugin plays or skips according to the play setting and receives `ui.closed` when the animation completes, is skipped or times out. "Preview startup" on the settings page calls `ops.splash.preview`.
4. Settings: the "Theme Wallpaper" entry in the settings navigation is declared on `application.settings`, and its interactions arrive as `ui.click` and `ui.change`. Preferences are kept in `ops.store`, imported themes in the plugin data directory from `ops.data.root()`, and backups are downloaded through `ops.ui.download`.
5. When a browser connection closes (`gateway.disconnect`), the plugin drops that connection's view state.

## Benefits

- No changes to the host page: backgrounds and startup animations run in sandboxed surfaces whose placement, timing, time limits and skipping are controlled by the host, so host upgrades are not broken by plugin styles.
- Text stays readable: the host adjusts the accent colors and the brand name's colors in the welcome line for contrast, translucency applies only while a background is shown, and popups and text stay legible.
- The home page never shows before the startup animation, and refreshing or reconnecting does not replay it.
- Suited to teams that want a consistent visual identity, or a custom startup animation for demos and showcases.
